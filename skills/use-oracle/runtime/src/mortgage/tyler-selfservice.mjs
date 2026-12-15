/**
 * Tyler Technologies Recorder "Self-Service Web" (…/web/) document-type search by recording date.
 *
 * Verified 2026-12-15 on Pima AZ (DOCSEARCH55S8) and San Bernardino CA (DOCSEARCH516S3):
 *   1. POST /web/searchPost/<searchId> with the recording-date range and one
 *      `field_selfservice_documentTypes-holderInput` / `-holderValue` pair per document type.
 *      The answer is JSON: {validationMessages, totalPages, currentPage}.
 *   2. GET /web/searchResults/<searchId>?page=N for N = 1..totalPages. Each document is one
 *      `<li class="ss-search-row" data-documentid=…>` with number, type, recording date and parties.
 *   3. The page's "Description" filter lists each document type with its count; their sum is the
 *      site's own total. A window is complete only when the distinct documents read equal it.
 *
 * Both sites ask for a reCAPTCHA before their disclaimer, so this runs only inside the operator's
 * own Chrome tab (real-browser-session, --cdp): the operator ticks the box and accepts; this code
 * never touches the check.
 */

/** @param {string} s */
const decode = (s) =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#149;/g, "•")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Read one results page.
 * @param {string} html
 * @returns {{total: number | null, rows: Array<{documentId: string, docNumber: string, docType: string, recordDate: string | null, recordedAt: string | null, grantors: string[], grantees: string[], legal: string}>}}
 */
export function parseTylerResults(html) {
  /** @type {number | null} */
  let total = null;
  // The header says "Showing page 1 of N for T Total Results" on most sites.
  const header = /Showing page\s*\d+\s*of\s*\d+\s*for\s*([\d,]+)\s*Total Results/i.exec(decode(html));
  if (header) total = Number(header[1].replace(/,/g, ""));
  const facet = /Description\s*\(\d+\)([\s\S]*?)(?:<h2>|Grantor\s*\(|Grantee\s*\(|<\/ul>\s*<\/div>\s*<\/div>)/i.exec(html);
  if (total === null && facet) {
    const counts = [...decode(facet[1]).matchAll(/(\d+)\s*,\s*\d+\s+results?/gi)].map((m) => Number(m[1]));
    if (counts.length) total = counts.reduce((a, b) => a + b, 0);
  }
  const rows = [];
  for (const chunk of html.split(/<li class="ss-search-row"/i).slice(1)) {
    const id = /data-documentid="([^"]+)"/i.exec(chunk);
    const h1 = /<h1>([\s\S]*?)<\/h1>/i.exec(chunk);
    if (!id || !h1) continue;
    const [docNumber, ...headParts] = decode(h1[1]).split("•").map((s) => s.trim());
    // Heading is "number • type" on some sites, "number • book/page • date" on others.
    const isDate = (/** @type {string} */ x) => /^\d{1,2}\/\d{1,2}\/\d{4}/.test(x);
    const isBook = (/** @type {string} */ x) => /^(BT:|B:|Book\b|Bk\b)/i.test(x);
    const typeParts = headParts.filter((x) => !isDate(x) && !isBook(x));
    /** @param {string} label */
    const column = (label) => {
      const re = new RegExp(`<li>\\s*${label}\\b[^<]*</li>([\\s\\S]*?)</ul>`, "i");
      const m = re.exec(chunk);
      return m ? [...m[1].matchAll(/<b>([\s\S]*?)<\/b>/gi)].map((b) => decode(b[1])).filter(Boolean) : [];
    };
    // Date column is "Recording Date" on most sites, plain "Recording" on Sonoma; else the heading.
    const when = column("Recording(?: Date)?")[0] ?? column("Rec(?:orded|\\.)? Date")[0] ?? headParts.find(isDate) ?? "";
    const d = /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM))?/i.exec(when);
    let recordedAt = null;
    if (d && d[4]) {
      let hour = Number(d[4]) % 12;
      if (/pm/i.test(d[6])) hour += 12;
      recordedAt = `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}T${String(hour).padStart(2, "0")}:${d[5]}`;
    }
    rows.push({
      documentId: id[1],
      // Rio Arriba leaves the heading's number empty and lists it in a "Document Number" column.
      docNumber: docNumber || column("Document Number")[0] || "",
      docType: (typeParts.join(" ").trim() || column("Document Type")[0]) ?? "",
      recordDate: d ? `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : null,
      recordedAt,
      grantors: column("Grantor"),
      grantees: column("Grantee"),
      legal: column("Legal").join(" | "),
    });
  }
  return { total, rows };
}

/**
 * @param {{
 *   baseUrl: string,
 *   searchId: string,
 *   docTypes: ReadonlyArray<readonly [string, string]>,
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   fetchImpl: typeof fetch,
 *   dateField?: string,
 *   now?: () => Date,
 *   pageDelayMs?: number,
 * }} options
 */
export function tylerSelfServiceFetcher(options) {
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: no Tyler document types configured`);
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const now = options.now ?? (() => new Date());
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const xhr = { "x-requested-with": "XMLHttpRequest" };
  return async (from, to) => {
    const form = new URLSearchParams();
    // Offices name the recording-date field differently (RecordingDateID / RecDateID).
    const dateField = options.dateField ?? "field_RecordingDateID_DOT";
    form.append(`${dateField}_StartDate`, us(from));
    form.append(`${dateField}_EndDate`, us(to));
    for (const [code, label] of options.docTypes) {
      form.append("field_selfservice_documentTypes-holderInput", code);
      form.append("field_selfservice_documentTypes-holderValue", label);
    }
    form.append("field_selfservice_documentTypes-containsInput", "Contains Any");
    form.append("field_selfservice_documentTypes", "");
    const post = await options.fetchImpl(`${baseUrl}/searchPost/${options.searchId}`, {
      method: "POST",
      headers: { ...xhr, accept: "application/json", "content-type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: form.toString(),
    });
    if (post.status >= 400) throw new Error(`Tyler searchPost returned HTTP ${post.status}`);
    const text = await post.text();
    if (/recaptcha|disclaimer/i.test(text) && !text.trim().startsWith("{")) {
      throw new Error("Tyler: the site wants its disclaimer or human check again; the operator must accept it in Chrome");
    }
    /** @type {{totalPages?: number, validationMessages?: Record<string, unknown>}} */
    const state = JSON.parse(text);
    if (state.validationMessages && Object.keys(state.validationMessages).length) {
      return { records: [], complete: false, expected: null };
    }
    const pages = Number(state.totalPages ?? 0);
    if (pages === 0) return { records: [], complete: true, expected: 0 };
    /** @type {number | null} */
    let total = null;
    const byId = new Map();
    for (let page = 1; page <= pages; page += 1) {
      await wait(options.pageDelayMs ?? 1500);
      const res = await options.fetchImpl(`${baseUrl}/searchResults/${options.searchId}?page=${page}`, { headers: xhr });
      if (res.status >= 400) throw new Error(`Tyler searchResults page ${page} returned HTTP ${res.status}`);
      const parsed = parseTylerResults(await res.text());
      if (page === 1) total = parsed.total;
      for (const row of parsed.rows) byId.set(row.documentId, row);
    }
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const rows = [...byId.values()];
    const inWindow = rows.every((r) => r.recordDate && r.recordDate >= lo && r.recordDate <= hi);
    if (total === null || rows.length !== total || !inWindow) return { records: [], complete: false, expected: total };
    const capturedAt = now().toISOString();
    const records = rows.map((r) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.docNumber || r.documentId}`,
      instrumentNumber: r.docNumber || null,
      recordDate: r.recordDate,
      book: null,
      page: null,
      bookType: null,
      pageCount: null,
      docType: r.docType || null,
      grantors: r.grantors,
      grantees: r.grantees,
      consideration: null,
      legalDescriptions: r.legal ? [r.legal] : [],
      source: {
        vendor: "tyler-selfservice",
        url: `${baseUrl}/document/${r.documentId}`,
        documentId: r.documentId,
        recordedAt: r.recordedAt,
        capturedAt,
      },
    }));
    return { records, complete: true, expected: total };
  };
}

/**
 * Plain-HTTP session for a Tyler Self-Service site with no human check: read the disclaimer page,
 * POST its own accept form (the same request the I Accept button sends), and keep the session cookie.
 * Sites behind reCAPTCHA keep the operator's-Chrome route instead.
 * @param {{baseUrl: string, userAgent: string, fetchImpl?: typeof fetch}} options
 * @returns {Promise<typeof fetch>}
 */
export async function tylerHttpSession(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const origin = new URL(base).origin;
  const raw = options.fetchImpl ?? fetch;
  /** @type {Map<string, string>} */
  const jar = new Map();
  /** @type {typeof fetch} */
  const call = async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    headers.set("user-agent", options.userAgent);
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await raw(String(url), { ...init, headers, redirect: "manual" });
    const set = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const c of set) {
      const m = /^([^=;\s]+)=([^;]*)/.exec(c);
      if (m) jar.set(m[1], m[2]);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      return call(new URL(res.headers.get("location"), String(url)).toString(), { headers: init.headers });
    }
    return res;
  };
  const page = await (await call(`${base}/user/disclaimer`)).text();
  // Every Tyler page carries an aria helper that names ".g-recaptcha"; only a real widget or the
  // reCAPTCHA/hCaptcha script counts as a human check.
  // AWS WAF answers programs with its own "Human Verification" CAPTCHA page (awswaf.com scripts).
  if (/class="[^"]*\bg-recaptcha\b|class="[^"]*\bh-captcha\b|src="[^"]*(recaptcha\/api|hcaptcha\.com|awswaf\.com)|<title>\s*Human Verification/i.test(page)) throw new Error("Tyler: this site has a human check; use --cdp with the operator's Chrome");
  const action = /<form[^>]*id="[^"]*disclaimerForm"[^>]*action="([^"]+)"/i.exec(page)?.[1]
    ?? /<form[^>]*action="([^"]+)"[^>]*id="[^"]*disclaimerForm"/i.exec(page)?.[1];
  // With no form tag, the button's $.ajax has no url and posts to the disclaimer page itself.
  {
    const res = await call(action ? new URL(action, origin).toString() : `${base}/user/disclaimer`, {
      method: "POST",
      headers: { "x-requested-with": "XMLHttpRequest", accept: "application/json" },
    });
    if (res.status >= 400) throw new Error(`Tyler disclaimer accept returned HTTP ${res.status}`);
    await res.text();
  }
  return call;
}
