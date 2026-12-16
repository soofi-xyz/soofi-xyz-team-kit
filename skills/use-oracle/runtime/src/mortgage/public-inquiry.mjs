/**
 * Clerk "Public Inquiry" official-records search (e.g. www.gadsdenclerk.com/PublicInquiry, Florida).
 *
 * The "Document" search (`Search.aspx?Type=Document`) takes one document type and a filing-date range
 * whose end date is exclusive (the reader sends the day after the window).
 * Its Search button makes an ASP.NET partial postback (ScriptManager update panel, `__ASYNCPOST=true`);
 * the answer carries the site's own "N Results" and, with "Show All Results", one grid row per
 * document: From Party, To Party, Book #, Page #, # Of Pages, Instrument #, Filing Date, Instrument
 * Type, Legal Description. Rows must equal N. The disclaimer is an as-is / no-liability notice;
 * no login, no CAPTCHA, robots.txt 404.
 *
 * @module src/mortgage/public-inquiry
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
const P = "ctl00$ContentPlaceHolder_DefaultContent$";
const D = `${P}ctlSearchByDocType$`;

const clean = (value) =>
  String(value ?? "")
    .replace(/<br\s*\/?>/gi, "|")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t\r\f\v]+/g, " ")
    .trim();

/** @param {string} html @returns {Record<string, string>} Hidden and text inputs as the browser would post them. */
export function publicInquiryFormFields(html) {
  const fields = {};
  for (const m of html.matchAll(/<input[^>]*>/gi)) {
    const tag = m[0];
    const name = /name="([^"]+)"/.exec(tag)?.[1];
    const type = (/type="([^"]+)"/.exec(tag)?.[1] ?? "text").toLowerCase();
    if (!name || !["hidden", "text"].includes(type)) continue;
    fields[name] = (/value="([^"]*)"/.exec(tag)?.[1] ?? "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  }
  return fields;
}

/** Hidden fields an update-panel answer sends back (`|hiddenField|NAME|VALUE|`). */
function deltaHiddenFields(text) {
  const out = {};
  const re = /\|(\d+)\|hiddenField\|([^|]+)\|/g;
  let m;
  while ((m = re.exec(text))) {
    const length = Number(m[1]);
    out[m[2]] = text.slice(re.lastIndex, re.lastIndex + length);
    re.lastIndex += length;
  }
  return out;
}

/**
 * @param {string} text - The partial-postback answer (or a full page).
 * @returns {{total: number | null, rows: {grantors: string[], grantees: string[], book: string, page: string,
 *   pageCount: number | null, instrument: string, date: string | null, docType: string, legal: string}[]}}
 */
export function parsePublicInquiryResults(text) {
  const total = /id="[^"]*lblSearchResultsCount"[^>]*>\s*(\d+)\s*</.exec(text);
  const start = text.search(/<table[^>]*id="[^"]*grdSearchResults"/);
  const rows = [];
  if (start >= 0) {
    const grid = text.slice(start, text.indexOf("</table>", start));
    for (const tr of grid.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
      if (cells.length < 9 || !/^\d+$/.test(cells[5])) continue;
      const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(cells[6]);
      const split = (s) => [...new Set(s.split(/\s*[|\n]\s*/).map((x) => x.trim()).filter(Boolean))];
      rows.push({
        grantors: split(cells[0]),
        grantees: split(cells[1]),
        book: cells[2].replace(/^#/, ""),
        page: cells[3],
        pageCount: Number(cells[4]) > 0 ? Number(cells[4]) : null,
        instrument: cells[5],
        date: us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : null,
        docType: cells[7],
        legal: cells[8],
      });
    }
  }
  return { total: total ? Number(total[1]) : null, rows };
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number}} options
 *   `baseUrl` is the app root (e.g. https://www.gadsdenclerk.com/PublicInquiry); `docTypes` the select's values (e.g. "68").
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function publicInquiryFetcher(options) {
  const url = `${options.baseUrl.replace(/\/+$/, "")}/Search.aspx?Type=Document`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: Public Inquiry document types not set`);
  let calls = 0;
  const call = async (jar, body, async = true) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
    const response = await fetchImpl(url, {
      method: body ? "POST" : "GET",
      signal: AbortSignal.timeout(180_000),
      headers: {
        "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
        ...(body ? { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" } : {}),
        ...(body && async ? { "x-microsoftajax": "Delta=true" } : {}),
        ...(jar.header() ? { cookie: jar.header() } : {}),
      },
      body: body ? new URLSearchParams(body).toString() : undefined,
    });
    jar.store(response.headers);
    if (!response.ok) throw new Error(`Public Inquiry returned HTTP ${response.status}`);
    return response.text();
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const dayAfter = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8) + 1)).toISOString().slice(0, 10).replace(/-/g, "");
  return async (from, to) => {
    const lo = iso(from);
    const hi = iso(to);
    const jar = new CookieJar();
    // The page opens on the Name search; its "Document" link is a postback that swaps in the
    // document-type criteria, as a person's click does.
    const home = await call(jar, null);
    const docPage = /ctlSearchByDocType/.test(home)
      ? home
      : await call(jar, { ...publicInquiryFormFields(home), __EVENTTARGET: "ctl00$btnSearchDocument", __EVENTARGUMENT: "" }, false);
    if (!/ctlSearchByDocType/.test(docPage)) throw new Error("Public Inquiry did not open the Document search");
    let fields = publicInquiryFormFields(docPage);
    const byInstrument = new Map();
    let expected = 0;
    for (const code of options.docTypes) {
      const text = await call(jar, {
        ...fields,
        "ctl00$ToolkitScriptManager1": `${P}updatepanelCriteria|${P}btnSearch`,
        [`${D}ddlDocType`]: code,
        [`${D}txtStartDate`]: us(from),
        // The site's end date is exclusive (a 11/10-11/10 search is empty), so it gets the day after `to`.
        [`${D}txtEndDate`]: us(dayAfter(to)),
        [`${D}txtInstrumentNumber`]: "",
        [`${D}txtBook`]: "",
        [`${D}txtPage`]: "",
        [`${P}rbLimit`]: "rbLimitAll",
        [`${P}ddlFilterColumn`]: "",
        __EVENTTARGET: "",
        __EVENTARGUMENT: "",
        __ASYNCPOST: "true",
        [`${P}btnSearch`]: "Search",
      });
      fields = { ...fields, ...deltaHiddenFields(text) };
      const { total, rows } = parsePublicInquiryResults(text);
      if (total === null) throw new Error("Public Inquiry answered without a result count");
      if (rows.length !== total) return { records: [], complete: false, expected: null };
      for (const row of rows) {
        if (!row.date || row.date < lo || row.date > hi || byInstrument.has(row.instrument)) {
          return { records: [], complete: false, expected: null };
        }
        byInstrument.set(row.instrument, row);
      }
      expected += total;
    }
    const capturedAt = now().toISOString();
    const records = [...byInstrument.values()].map((row) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${row.instrument}`,
      instrumentNumber: row.instrument,
      recordDate: row.date,
      book: row.book || null,
      page: row.page || null,
      bookType: "OR",
      pageCount: row.pageCount,
      docType: row.docType,
      grantors: row.grantors,
      grantees: row.grantees,
      consideration: null,
      legalDescriptions: row.legal ? [row.legal] : [],
      source: { vendor: "public-inquiry", globalId: row.instrument, detailUrl: url, capturedAt },
    }));
    return { records, complete: true, expected };
  };
}
