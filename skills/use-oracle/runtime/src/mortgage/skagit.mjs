/**
 * Skagit County WA Auditor recording search (classic.skagitcountywa.gov/search/Recording/).
 * Free, no account, no CAPTCHA, robots.txt 404.
 *
 * The search page posts (ASP.NET cross-page postback) to Results.aspx with one document type and a
 * recording-date range; the Referer must be the search page or the site answers "No query parameters
 * provided". Results say "The search returned N records. Currently displaying page X of Y"; later pages
 * come from posting the Results form back with its Next button. A window is complete when the rows read
 * for every type equal that type's N and every row is inside the window.
 *
 * @module src/mortgage/skagit
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";

const decode = (s) =>
  String(s ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
const clean = (s) => decode(String(s ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** @param {string} html @returns {[string, string][]} */
export function aspHidden(html) {
  return [...html.matchAll(/<input type="hidden" name="([^"]+)"[^>]*value="([^"]*)"/g)].map((m) => [m[1], decode(m[2])]);
}

/** @param {string} html @returns {{total: number, page: number, pages: number} | null} */
export function skagitTotals(html) {
  const m = /The search returned (\d+) records?\.\s*Currently displaying page (\d+) of (\d+)/.exec(html);
  if (m) return { total: Number(m[1]), page: Number(m[2]), pages: Number(m[3]) };
  // A search with no hits echoes its query: "<query>" returned no results.
  if (/content_lblError[^>]*>[^<]*returned no results\.?\s*</i.test(html)) return { total: 0, page: 1, pages: 1 };
  return null;
}

/**
 * Result rows: cells assessor link, references, image, "file#<br/>date<br/>type", grantor, grantee, filer, comment, legal, parcel.
 *
 * @param {string} html
 */
export function skagitRows(html) {
  const out = [];
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
    if (cells.length < 9) continue;
    const head = cells[3].split(/<br\s*\/?>/i).map(clean);
    if (!/^\d{6,}$/.test(head[0] ?? "")) continue;
    const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(head[1] ?? "");
    const list = (s) =>
      clean(s)
        .split(/,\s(?=[A-Z])/)
        .map((x) => x.trim())
        .filter((x) => x && x !== "-");
    out.push({
      fileNumber: head[0],
      recordDate: d ? `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : null,
      docType: head.slice(2).join(" "),
      grantors: list(cells[4]),
      grantees: list(cells[5]),
      filer: clean(cells[6]) || null,
      legal: clean(cells[8]),
      parcels: cells[9] ? [...cells[9].matchAll(/\b(P\d+)\b/g)].map((x) => x[1]) : [],
    });
  }
  return out;
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number, now?: () => Date}} options
 *   `baseUrl` is `https://classic.skagitcountywa.gov/search/Recording/`; `docTypes` are the site's type names.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function skagitFetcher(options) {
  const base = options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`;
  const results = `${base}Results.aspx`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 2000;
  /** @type {Map<string, string>} */
  const cookies = new Map();
  let first = true;
  const call = async (url, referer, form) => {
    if (!first) await new Promise((r) => setTimeout(r, delay));
    first = false;
    const response = await fetchImpl(url, {
      method: form ? "POST" : "GET",
      signal: AbortSignal.timeout(120_000),
      headers: {
        "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(referer ? { referer } : {}),
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const set = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const c of set) {
      const [pair] = c.split(";");
      const k = pair.indexOf("=");
      if (k > 0) cookies.set(pair.slice(0, k).trim(), pair.slice(k + 1).trim());
    }
    if (response.status >= 400) throw new Error(`Skagit ${url} returned HTTP ${response.status}`);
    const html = await response.text();
    if (/g-recaptcha|h-captcha|cf-chl|Human Verification/i.test(html)) throw new Error("Skagit: the site showed a human check; stopping");
    return html;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    /** @type {Map<string, ReturnType<typeof skagitRows>[number]>} */
    const byFile = new Map();
    for (const type of options.docTypes) {
      const form = await call(base);
      let html = await call(results, base, [
        ...aspHidden(form),
        ["ctl00$content$txtFileNumber", ""],
        ["ctl00$content$txtPartyName", ""],
        ["ctl00$content$ddlDocumentType", type],
        ["ctl00$content$txtStartDate", us(from)],
        ["ctl00$content$txtEndDate", us(to)],
        ["ctl00$content$ddlSortBy", "FileNumber"],
        ["ctl00$content$ddlSortOrder", "ASC"],
        ["ctl00$content$btnSearchRecording", "Search"],
      ]);
      const totals = skagitTotals(html);
      if (!totals) return { records: [], complete: false, expected: null };
      const rows = skagitRows(html);
      for (let page = totals.page; page < totals.pages; page += 1) {
        html = await call(results, results, [...aspHidden(html), ["ctl00$content$btnNext", "Next >>"]]);
        const t = skagitTotals(html);
        if (!t || t.page !== page + 1) return { records: [], complete: false, expected: totals.total };
        rows.push(...skagitRows(html));
      }
      const files = new Set(rows.map((r) => r.fileNumber));
      if (files.size !== totals.total || rows.some((r) => !r.recordDate || r.recordDate < iso(from) || r.recordDate > iso(to))) {
        return { records: [], complete: false, expected: totals.total };
      }
      for (const r of rows) byFile.set(r.fileNumber, r);
    }
    const capturedAt = now().toISOString();
    const records = [...byFile.values()].map((r) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.fileNumber}`,
      instrumentNumber: r.fileNumber,
      recordDate: r.recordDate,
      book: null,
      page: null,
      bookType: null,
      docTypeCode: r.docType,
      docType: r.docType,
      grantors: r.grantors,
      grantees: r.grantees,
      consideration: null,
      legalDescriptions: r.legal ? [r.legal] : [],
      parcelIds: r.parcels,
      source: { vendor: "skagit-recording", documentId: r.fileNumber, office: base, filer: r.filer, capturedAt },
    }));
    return { records, complete: true, expected: records.length };
  };
}
