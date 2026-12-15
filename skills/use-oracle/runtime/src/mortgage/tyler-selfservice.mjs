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
  const facet = /Description\s*\(\d+\)([\s\S]*?)(?:Grantor\s*\(|Grantee\s*\(|<\/ul>\s*<\/div>\s*<\/div>)/i.exec(html);
  if (facet) {
    const counts = [...decode(facet[1]).matchAll(/(\d+)\s*,\s*\d+\s+results?/gi)].map((m) => Number(m[1]));
    if (counts.length) total = counts.reduce((a, b) => a + b, 0);
  }
  const rows = [];
  for (const chunk of html.split(/<li class="ss-search-row"/i).slice(1)) {
    const id = /data-documentid="([^"]+)"/i.exec(chunk);
    const h1 = /<h1>([\s\S]*?)<\/h1>/i.exec(chunk);
    if (!id || !h1) continue;
    const [docNumber, ...typeParts] = decode(h1[1]).split("•").map((s) => s.trim());
    /** @param {string} label */
    const column = (label) => {
      const re = new RegExp(`<li>\\s*${label}\\b[^<]*</li>([\\s\\S]*?)</ul>`, "i");
      const m = re.exec(chunk);
      return m ? [...m[1].matchAll(/<b>([\s\S]*?)<\/b>/gi)].map((b) => decode(b[1])).filter(Boolean) : [];
    };
    const when = column("Recording Date")[0] ?? "";
    const d = /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM))?/i.exec(when);
    let recordedAt = null;
    if (d && d[4]) {
      let hour = Number(d[4]) % 12;
      if (/pm/i.test(d[6])) hour += 12;
      recordedAt = `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}T${String(hour).padStart(2, "0")}:${d[5]}`;
    }
    rows.push({
      documentId: id[1],
      docNumber: docNumber ?? "",
      docType: typeParts.join(" ").trim(),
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
    form.append("field_RecordingDateID_DOT_StartDate", us(from));
    form.append("field_RecordingDateID_DOT_EndDate", us(to));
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
