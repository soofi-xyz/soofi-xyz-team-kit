/**
 * Black Mountain Software county records on webx.mtcounty.com (Montana clerks and recorders).
 *
 * The Document Search (`bmsrdl.php`, `body_include=doc_search_list`) is a plain GET with a document type
 * (`DOC_TYPE`, e.g. 30 = MORTGAGE) and a recording-date range. It answers every match on one page, one
 * `<tr>` per document: Document #, Document Date, Receipt Date, Document Type, Grantor, Grantee, Legal.
 * There is no total and no paging (a year of Lincoln County mortgages, 919, came back whole). A window is
 * complete when every row has the type asked for and a receipt date inside the window; a window with
 * BLACK_MOUNTAIN_SPLIT_ROWS rows or more is split anyway, as a guard against a limit the site does not show.
 * The list page is served with HTTP 500 but a complete body, so a 500 is accepted only when the body
 * is a result list. The reader opens the search form first and keeps its session cookie.
 * No login, no disclaimer, no terms page, no CAPTCHA; robots.txt is 404.
 *
 * @module src/mortgage/black-mountain
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const BLACK_MOUNTAIN_SPLIT_ROWS = 900;

const clean = (value) =>
  String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');
const names = (cell) => [...new Set(clean(cell).split(/\r?\n/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))];

/**
 * @param {string} html - A `doc_search_list` page.
 * @returns {{docNumber: string, documentDate: string | null, receiptDate: string | null, docType: string,
 *   grantors: string[], grantees: string[], legal: string}[] | null} Null when the page is not a result list.
 */
export function parseBlackMountainResults(html) {
  if (!/Doc Search List/.test(html)) return null;
  const iso = (s) => {
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s.trim());
    return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
  };
  const rows = [];
  for (const tr of html.matchAll(/<tr>\s*<td class="docColumn">([\s\S]*?)<\/tr>/g)) {
    const cells = [...`<td class="docColumn">${tr[1]}`.matchAll(/<td class="(?:docColumn|docGrant)">([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (cells.length < 7) continue;
    const docNumber = clean(cells[0]).trim();
    if (!/^\d+$/.test(docNumber)) continue;
    rows.push({
      docNumber,
      documentDate: iso(clean(cells[1])),
      receiptDate: iso(clean(cells[2])),
      docType: clean(cells[3]).trim(),
      grantors: names(cells[4]),
      grantees: names(cells[5]),
      legal: clean(cells[6]).replace(/\s+/g, " ").trim(),
    });
  }
  return rows;
}

/**
 * @param {{customerId: number | string, docTypes: readonly {code: string, label: string}[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   baseUrl?: string, userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number}} options
 *   `docTypes` pairs the select value with the type label the list prints (e.g. {code: "30", label: "MORTGAGE"}).
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function blackMountainFetcher(options) {
  const base = (options.baseUrl ?? "https://webx.mtcounty.com").replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: Black Mountain document types not set`);
  let calls = 0;
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    const lo = iso(from);
    const hi = iso(to);
    const byNumber = new Map();
    // Open the search form first, as a person does, and keep its session cookie.
    const jar = new CookieJar();
    const get = async (url) => {
      if (calls > 0 && delay > 0) await sleep(delay);
      calls += 1;
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(300_000),
        headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, ...(jar.header() ? { cookie: jar.header() } : {}) },
      });
      jar.store(response.headers);
      const text = await response.text();
      // The list page comes back with HTTP 500 and a complete body; any other failure is an error.
      if (!response.ok && !(response.status === 500 && /Doc Search List/.test(text))) {
        throw new Error(`Black Mountain returned HTTP ${response.status}`);
      }
      return text;
    };
    await get(`${base}/bmsrdl.php?customer_id=${options.customerId}&current_app=doc&header_text=Document%20Search&body_include=doc_search_form`);
    for (const { code, label } of options.docTypes) {
      const url = new URL(`${base}/bmsrdl.php`);
      const params = {
        DOC_NUMB: "", GRANTOR: "", GRANTEE: "", LDSTARTDATE: us(from), LDENDDATE: us(to), DOC_TYPE: code,
        cbook: "", cpage: "", ctown: "", crange: "", csection: "", btnTaxSearch: "Begin Search",
        customer_id: String(options.customerId), header_text: "Doc Search List", body_include: "doc_search_list", current_app: "doc",
      };
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      const rows = parseBlackMountainResults(await get(url.toString()));
      if (rows === null) throw new Error("Black Mountain answered without a result list");
      if (rows.length >= BLACK_MOUNTAIN_SPLIT_ROWS) return { records: [], complete: false, expected: null };
      for (const row of rows) {
        if (row.docType !== label || !row.receiptDate || row.receiptDate < lo || row.receiptDate > hi || byNumber.has(row.docNumber)) {
          return { records: [], complete: false, expected: null };
        }
        byNumber.set(row.docNumber, row);
      }
    }
    const capturedAt = now().toISOString();
    const records = [...byNumber.values()].map((row) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${row.docNumber}`,
      instrumentNumber: row.docNumber,
      recordDate: row.receiptDate,
      book: null,
      page: null,
      bookType: null,
      pageCount: null,
      docType: row.docType,
      grantors: row.grantors,
      grantees: row.grantees,
      consideration: null,
      legalDescriptions: row.legal ? [row.legal] : [],
      source: {
        vendor: "black-mountain",
        globalId: row.docNumber,
        instrumentDate: row.documentDate,
        detailUrl: `${base}/bmsrdl.php?customer_id=${options.customerId}&doc_numb=${row.docNumber}&header_text=Detail&body_include=doc_search_selection&current_app=doc&func=webdoc2`,
        capturedAt,
      },
    }));
    return { records, complete: true, expected: byNumber.size };
  };
}
