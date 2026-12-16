/**
 * Dutchess County NY Clerk Document Search (apps.dutchessny.gov/County-Clerk-Document-Search).
 *
 * A search is a plain GET of `Search.aspx?q=<doubly encoded criteria>&page=N`, the same shareable URL
 * the page's own Search button lands on: category Mortgages (`doccats=1`), type Mortgage
 * (`doctypes=1`) and a recorded-date range. The answer is one HTML grid of 100 rows a page, one row
 * per party (Mortgagor or Mortgagee) of each document, with the page count in `TotalPageCount`.
 * The site shows no row total, so every page but the last must hold exactly 100 rows and the page
 * count must not change while paging. Some party rows repeat within a document; records are per document. The page's `Ajax.ashx` helper is never called (the county's
 * main-site robots.txt disallows that path on its older copy of this app). No login, no disclaimer,
 * no CAPTCHA; apps.dutchessny.gov has no robots.txt.
 *
 * @module src/mortgage/dutchess-clerk
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const DUTCHESS_PAGE_ROWS = 100;

const clean = (value) =>
  String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/**
 * @param {string} base - App root, e.g. https://apps.dutchessny.gov/County-Clerk-Document-Search.
 * @param {{category: string, type: string, from: string, to: string, page: number}} criteria
 *   `from`/`to` are MM/DD/YYYY.
 * @returns {string} The search URL as the page builds it (criteria encoded twice).
 */
export function dutchessSearchUrl(base, criteria) {
  const inner = `doccats=${criteria.category}&doctypes=${criteria.type}&startdate=${encodeURIComponent(criteria.from)}&enddate=${encodeURIComponent(criteria.to)}`;
  return `${base.replace(/\/+$/, "")}/Search.aspx?q=${encodeURIComponent(inner)}&page=${criteria.page}`;
}

/**
 * @param {string} html - A result page.
 * @returns {{rows: {party: string, docType: string, year: string, docNumber: string, liber: string, page: string,
 *   municipality: string, partyType: string, date: string | null, other: string}[], totalPages: number | null}}
 */
export function parseDutchessResults(html) {
  const rows = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
    if (cells.length < 13 || !/^\d{4}$/.test(cells[4]) || !/^\d+$/.test(cells[5])) continue;
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(cells[10]);
    rows.push({
      party: cells[0],
      docType: cells[3],
      year: cells[4],
      docNumber: cells[5],
      liber: cells[6],
      page: cells[7],
      municipality: cells[8],
      partyType: cells[9],
      date: us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : null,
      other: cells[12],
    });
  }
  const pages = /name="[^"]*TotalPageCount"[^>]*value="(\d*)"|value="(\d*)"[^>]*name="[^"]*TotalPageCount"/.exec(html);
  const totalPages = pages ? Number(pages[1] ?? pages[2]) : null;
  return { rows, totalPages: Number.isFinite(totalPages) ? totalPages : null };
}

/**
 * @param {{baseUrl: string, category?: string, docType?: string,
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number, maxPages?: number}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function dutchessClerkFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  const maxPages = options.maxPages ?? 30;
  const category = options.category ?? "1";
  const docType = options.docType ?? "1";
  let calls = 0;
  const get = async (url) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(180_000),
      headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT },
    });
    if (!response.ok) throw new Error(`Dutchess search returned HTTP ${response.status}`);
    return response.text();
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

  return async (from, to) => {
    const lo = iso(from);
    const hi = iso(to);
    const rows = [];
    let totalPages = null;
    for (let page = 1; ; page += 1) {
      const html = await get(dutchessSearchUrl(base, { category, type: docType, from: us(from), to: us(to), page }));
      const parsed = parseDutchessResults(html);
      if (parsed.totalPages === null) {
        if (page === 1 && parsed.rows.length === 0 && /DocumentCategoryList/.test(html)) break; // no match
        throw new Error("Dutchess answered without a page count");
      }
      if (totalPages !== null && parsed.totalPages !== totalPages) return { records: [], complete: false, expected: null };
      totalPages = parsed.totalPages;
      if (totalPages > maxPages) return { records: [], complete: false, expected: null };
      const last = page >= totalPages;
      if (!last && parsed.rows.length !== DUTCHESS_PAGE_ROWS) return { records: [], complete: false, expected: null };
      if (last && (parsed.rows.length > DUTCHESS_PAGE_ROWS || (totalPages > 0 && parsed.rows.length === 0 && page > 1))) {
        return { records: [], complete: false, expected: null };
      }
      rows.push(...parsed.rows);
      if (last) break;
    }
    // The grid repeats some party rows of one document (one per party pairing), so rows are not unique;
    // documents are, and parties are collected once each.
    const docs = new Map();
    for (const row of rows) {
      const key = `${row.year}-${row.docNumber}`;
      if (!row.date || row.date < lo || row.date > hi) return { records: [], complete: false, expected: null };
      let doc = docs.get(key);
      if (!doc) {
        doc = { ...row, key, grantors: [], grantees: [] };
        docs.set(key, doc);
      }
      const list = /mortgagee/i.test(row.partyType) ? doc.grantees : doc.grantors;
      if (row.party && !list.includes(row.party)) list.push(row.party);
    }
    const capturedAt = now().toISOString();
    const records = [...docs.values()].map((doc) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${doc.key}`,
      instrumentNumber: doc.key,
      recordDate: doc.date,
      book: doc.liber || null,
      page: doc.page || null,
      bookType: doc.liber ? "Liber" : null,
      pageCount: null,
      docType: doc.docType,
      grantors: doc.grantors,
      grantees: doc.grantees,
      consideration: null,
      legalDescriptions: doc.municipality ? [doc.municipality] : [],
      source: {
        vendor: "dutchess-clerk",
        globalId: doc.key,
        detailUrl: dutchessSearchUrl(base, { category, type: docType, from: us(from), to: us(to), page: 1 }),
        capturedAt,
      },
    }));
    return { records, complete: true, expected: docs.size };
  };
}
