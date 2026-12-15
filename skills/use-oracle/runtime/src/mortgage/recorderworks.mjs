/**
 * RecorderWorks (crsecurepayment.com/RW, California county recorders) official-records index.
 *
 * The page's own "Document Type" search posts to `Presentors/AjaxPresentor.aspx`:
 *   FromDate, ToDate (MM/DD/YYYY), DocumentTypes (the site's type ids, comma-joined),
 *   DocumentNames (their names), ERetrievalGroup=1, SearchMode=3, IsNewSearch=true.
 * The answer is an HTML fragment with "<span id=SearchResultsTitle1_resultCount>N</span> Result(s)"
 * and 20 rows a page; later pages post the same fields with PageNum=k. A window is complete only
 * when the distinct documents read equal N. No login, no disclaimer, no CAPTCHA; robots.txt 404.
 *
 * @module src/mortgage/recorderworks
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const RECORDERWORKS_PAGE_SIZE = 20;

const clean = (value) =>
  String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const paragraphs = (html) => [...String(html ?? "").matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => clean(m[1])).filter(Boolean);

/**
 * @param {string} html - AjaxPresentor answer.
 * @returns {{total: number | null, rows: {docId: string, docNumber: string, grantors: string[], grantees: string[],
 *   docType: string, date: string | null, pages: number | null}[]}}
 */
export function parseRecorderWorksResults(html) {
  const totalText = /id="SearchResultsTitle1_resultCount"[^>]*>\s*([\d,]+)\s*</.exec(html)?.[1];
  const parts = html.split(/<tr id="row\d+"/).slice(1);
  const rows = [];
  for (const part of parts) {
    const docId = /class="EntityTitleDocId" value="(\d+)"/.exec(part)?.[1];
    const docNumber = clean(/id="EntityTitleDocNum_docNumber"[^>]*>([^<]*)</.exec(part)?.[1]);
    if (!docId || !docNumber) continue;
    const us = /id="recDate"[^>]*>\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(part);
    const pages = Number(clean(/id="numOfPages"[^>]*>([^<]*)</.exec(part)?.[1]));
    rows.push({
      docId,
      docNumber,
      grantors: paragraphs(/class='GrtContainer[^']*'[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1]),
      grantees: paragraphs(/class='GrteeContainer[^']*'[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1]),
      docType: paragraphs(/class='DocTypeContainer[^']*'[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1])[0] ?? "",
      date: us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : null,
      pages: Number.isFinite(pages) && pages > 0 ? pages : null,
    });
  }
  return { total: totalText === undefined ? null : Number(totalText.replace(/,/g, "")), rows };
}

/**
 * @param {{baseUrl: string, docTypes: ReadonlyArray<readonly [string, string]>,
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, pageDelayMs?: number, maxPages?: number}} options
 *   `baseUrl` is the RecorderWorks root (https://crsecurepayment.com/RW); `docTypes` are the
 *   site's own [type id, name] pairs of new-loan types.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function recorderWorksFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.pageDelayMs ?? 1500;
  const maxPages = options.maxPages ?? 50;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: RecorderWorks document types not set`);
  const jar = new CookieJar();
  let opened = false;
  let calls = 0;
  const request = async (url, body) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
    const response = await fetchImpl(url, {
      method: body ? "POST" : "GET",
      signal: AbortSignal.timeout(120_000),
      headers: {
        "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
        cookie: jar.header(),
        ...(body ? { "content-type": "application/x-www-form-urlencoded", "x-requested-with": "XMLHttpRequest" } : {}),
      },
      body,
    });
    jar.store(response.headers);
    if (!response.ok) throw new Error(`RecorderWorks ${url} returned HTTP ${response.status}`);
    return response.text();
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const ids = options.docTypes.map(([id]) => id).join(",");
  const names = options.docTypes.map(([, name]) => name).join(",");
  const keep = new Set(options.docTypes.map(([, name]) => name.toUpperCase()));
  return async (from, to) => {
    if (!opened) {
      await request(`${base}/?ln=en`);
      opened = true;
    }
    const lo = iso(from);
    const hi = iso(to);
    const fields = [
      ["FromDate", us(from)],
      ["ToDate", us(to)],
      ["DocumentTypes", ids],
      ["DocumentNames", names],
      ["ERetrievalGroup", "1"],
      ["SearchMode", "3"],
    ];
    const post = (extra) => request(`${base}/Presentors/AjaxPresentor.aspx`, new URLSearchParams([...extra, ...fields]).toString());
    const first = parseRecorderWorksResults(await post([["IsNewSearch", "true"]]));
    const total = first.total;
    if (total === null) throw new Error(`${options.profile.county}: RecorderWorks answer has no result count`);
    const pages = Math.ceil(total / RECORDERWORKS_PAGE_SIZE);
    if (pages > maxPages) return { records: [], complete: false, expected: null };
    /** @type {Map<string, ReturnType<typeof parseRecorderWorksResults>["rows"][number]>} */
    const byId = new Map(first.rows.map((r) => [r.docId, r]));
    for (let page = 2; page <= pages; page += 1) {
      const next = parseRecorderWorksResults(await post([["PageNum", String(page)], ["MapPrior", "False"]]));
      for (const row of next.rows) byId.set(row.docId, row);
    }
    if (byId.size !== total) return { records: [], complete: false, expected: null };
    const capturedAt = now().toISOString();
    const records = [];
    for (const row of byId.values()) {
      if (!row.date || row.date < lo || row.date > hi) return { records: [], complete: false, expected: null };
      if (!keep.has(row.docType.toUpperCase())) throw new Error(`${options.profile.county}: RecorderWorks returned type ${row.docType}`);
      records.push({
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${row.docNumber}`,
        instrumentNumber: row.docNumber,
        recordDate: row.date,
        book: null,
        page: null,
        bookType: null,
        pageCount: row.pages,
        docType: row.docType,
        grantors: row.grantors,
        grantees: row.grantees,
        consideration: null,
        legalDescriptions: [],
        source: { vendor: "recorderworks", globalId: row.docId, detailUrl: `${base}/?ln=en`, capturedAt },
      });
    }
    return { records, complete: true, expected: total };
  };
}
