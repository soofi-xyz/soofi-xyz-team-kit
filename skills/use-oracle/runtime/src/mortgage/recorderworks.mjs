/**
 * RecorderWorks Internet (eRetrieval): the public Grantor/Grantee index several California
 * recorders run (Orange, San Mateo, Stanislaus, Merced, Imperial, Modoc).
 *
 * How the site answers: the home page lists every document type as a checkbox (a numeric id
 * and a name). "Search By Document Type" posts the date range and the chosen type ids to
 * `Presentors/AjaxPresentor.aspx` (after `Presentors/SearchHelpPresentor.aspx`), which answers
 * an HTML fragment: "N Result(s)" and 20 documents a page, each with one block per type it
 * carries (grantors, grantees, type). Further pages are the same post with `PageNum=N`.
 * No login, no CAPTCHA, robots.txt 404.
 *
 * A window is ready only when every one of the site's N documents was read.
 * Plain HTTP, honest user agent, one request at a time per site.
 */

import { CookieJar } from "./acclaim.mjs";

export const RW_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";

const unescape = (s) =>
  String(s)
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");

const text = (s) => unescape(String(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const paras = (html) => [...String(html).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => text(m[1])).filter(Boolean);

/**
 * @param {string} html - The RecorderWorks home page.
 * @returns {Array<[string, string]>} Document type ids and names, as the type checkboxes list them.
 */
export function readRecorderWorksTypes(html) {
  const out = [];
  for (const m of html.matchAll(/<input\b[^>]*id="[^"]*SearchByDocType1_DocumentTypes1_chType\d+"[^>]*>/gi)) {
    const value = /\bvalue="([^"]*)"/.exec(m[0])?.[1];
    const name = /\bdoctypename="([^"]*)"/i.exec(m[0])?.[1];
    if (value && name) out.push([unescape(value), unescape(name).trim()]);
  }
  return out;
}

/**
 * @param {string} html - One AjaxPresentor results fragment.
 * @returns {{total: number|null, pages: number[], rows: Array<{documentNumber: string, docId: string|null, recordDate: string|null, pageCount: number|null,
 *   parts: Array<{type: string, grantors: string[], grantees: string[]}>}>}}
 */
export function parseRecorderWorksResults(html) {
  const count = /id="SearchResultsTitle1_resultCount"[^>]*>\s*([\d,]+)\s*</i.exec(html);
  const total = count ? Number(count[1].replace(/,/g, "")) : /No\s+(?:records|results|documents)/i.test(html) ? 0 : null;
  const pages = [...new Set([...html.matchAll(/search\.OnPage\(&#39;(\d+)&#39;/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  const rows = [];
  const starts = [...html.matchAll(/<tr\b[^>]*class="searchResultRow"[^>]*>/gi)].map((m) => m.index);
  starts.forEach((start, i) => {
    const chunk = html.slice(start, starts[i + 1] ?? html.length);
    const documentNumber = text(/id="EntityTitleDocNum_docNumber"[^>]*>([\s\S]*?)<\/span>/i.exec(chunk)?.[1] ?? "");
    if (!documentNumber) return;
    const docId = /id="EntityTitleDocNum_docId"[^>]*value="([^"]*)"/i.exec(chunk)?.[1] ?? null;
    const date = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text(/id="recDate"[^>]*>([\s\S]*?)<\/td>/i.exec(chunk)?.[1] ?? ""));
    const pagesCell = text(/id="numOfPages"[^>]*>([\s\S]*?)<\/td>/i.exec(chunk)?.[1] ?? "");
    const parts = [];
    for (const block of chunk.split(/<div class='docTypeGrtGrteeContainer'/i).slice(1)) {
      const grt = /<div class='GrtContainer'[^>]*>([\s\S]*?)<\/div>/i.exec(block)?.[1] ?? "";
      const grtee = /<div class='GrteeContainer'[^>]*>([\s\S]*?)<\/div>/i.exec(block)?.[1] ?? "";
      const type = text(/<div class='DocTypeContainer'[^>]*>([\s\S]*?)<\/div>/i.exec(block)?.[1] ?? "");
      parts.push({ type, grantors: paras(grt), grantees: paras(grtee) });
    }
    rows.push({
      documentNumber,
      docId,
      recordDate: date ? `${date[3]}-${date[1].padStart(2, "0")}-${date[2].padStart(2, "0")}` : null,
      pageCount: /^\d+$/.test(pagesCell) ? Number(pagesCell) : null,
      parts,
    });
  });
  return { total, pages, rows };
}

/**
 * @param {{baseUrl: string, typeNames: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, requestDelayMs?: number}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function recorderWorksFetcher(options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.requestDelayMs ?? 1500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!options.typeNames?.length) throw new Error(`${options.profile.county}: RecorderWorks type names not set`);
  const base = options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`;
  const wanted = new Set(options.typeNames.map((t) => t.toUpperCase()));
  let requests = 0;
  let jar = null;
  let types = null;

  const call = async (path, body) => {
    if (requests > 0 && delay > 0) await sleep(delay);
    requests += 1;
    const response = await fetchImpl(new URL(path, base).toString(), {
      method: body === undefined ? "GET" : "POST",
      signal: AbortSignal.timeout(180_000),
      headers: {
        "user-agent": options.userAgent ?? RW_USER_AGENT,
        cookie: jar.header(),
        ...(body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded; charset=UTF-8", "x-requested-with": "XMLHttpRequest" }),
      },
      body,
    });
    jar.store(response.headers);
    if (response.status === 403 || response.status === 429) throw new Error(`RecorderWorks refused (HTTP ${response.status}); stop`);
    if (response.status >= 400) throw new Error(`RecorderWorks ${path || base} returned HTTP ${response.status}`);
    const html = await response.text();
    if (/captcha|Human Verification/i.test(html) && !/RecorderWorks/i.test(html.slice(0, 2000))) throw new Error("RecorderWorks showed a CAPTCHA; stop");
    return html;
  };

  const start = async () => {
    jar = new CookieJar();
    const home = await call("");
    const offered = readRecorderWorksTypes(home);
    if (!offered.length) throw new Error(`${options.profile.county}: RecorderWorks home page lists no document types`);
    const picked = offered.filter(([, name]) => wanted.has(name.toUpperCase()));
    const missing = [...wanted].filter((w) => !picked.some(([, name]) => name.toUpperCase() === w));
    if (missing.length) throw new Error(`${options.profile.county}: types not offered by RecorderWorks: ${missing.join(", ")}`);
    types = picked;
  };

  return async (from, to) => {
    if (!types) await start();
    const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const ids = types.map(([id]) => id);
    const names = types.map(([, name]) => name);
    const query =
      `&FromDate=${us(from)}&ToDate=${us(to)}&DocumentTypes=${encodeURIComponent(`${ids.join(",")},`)}` +
      `&DocumentNames=${encodeURIComponent(`${names.join(",")},`)}&ERetrievalGroup=1&SearchMode=3&IsNewSearch=true`;
    await call("Presentors/SearchHelpPresentor.aspx", query);
    let parsed = parseRecorderWorksResults(await call("Presentors/AjaxPresentor.aspx", query));
    if (parsed.total === null) throw new Error("RecorderWorks results show no count");
    const total = parsed.total;
    const byNumber = new Map(parsed.rows.map((r) => [r.documentNumber, r]));
    const lastPage = Math.ceil(total / 20);
    for (let n = 2; n <= lastPage; n += 1) {
      const body =
        `PageNum=${n}&DocumentTypes=${encodeURIComponent(ids.join(","))}&DocumentNames=${encodeURIComponent(names.join(","))}&FromDate=${us(from)}&ToDate=${us(to)}` +
        `&MapPrior=False&ERetrievalGroup=1&SearchMode=3`;
      parsed = parseRecorderWorksResults(await call("Presentors/AjaxPresentor.aspx", body));
      for (const r of parsed.rows) byNumber.set(r.documentNumber, r);
    }
    const all = [...byNumber.values()];
    if (all.length !== total || all.some((r) => !r.recordDate || r.recordDate < lo || r.recordDate > hi)) {
      return { records: [], complete: false, expected: null };
    }
    const capturedAt = now().toISOString();
    const records = all.map((r) => {
      const loan = r.parts.filter((p) => wanted.has(p.type.toUpperCase()));
      const parts = loan.length ? loan : r.parts;
      const uniq = (list) => [...new Set(list)];
      return {
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.documentNumber}`,
        instrumentNumber: r.documentNumber,
        recordDate: r.recordDate,
        book: null,
        page: null,
        bookType: null,
        pageCount: r.pageCount,
        docType: uniq(parts.map((p) => p.type)).join(" / ") || null,
        grantors: uniq(parts.flatMap((p) => p.grantors)),
        grantees: uniq(parts.flatMap((p) => p.grantees)),
        otherDocTypes: uniq(r.parts.map((p) => p.type).filter((t) => !wanted.has(t.toUpperCase()))),
        consideration: null,
        legalDescriptions: [],
        source: { vendor: "recorderworks", baseUrl: base, docId: r.docId, capturedAt },
      };
    });
    return { records, complete: true, expected: total };
  };
}
