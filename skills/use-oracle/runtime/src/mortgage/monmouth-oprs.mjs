/**
 * Monmouth County NJ Clerk "Open Public Records Search System" (OPRS), Document Type search.
 *
 * The page is one ASP.NET form. Its "By Document Type" tab searches the whole county (municipality
 * "COUNTY WIDE") for one document type and a recorded-date range. The answer is a paged grid with one
 * row per mortgagor and mortgagee pair (Type, Mortgagor, Mortgagee, Instrument #, Recorded, Town, Block,
 * Lot, Book, Page). Later pages are form postbacks of the grid's pager links. The site shows no total;
 * it stops silently at the result limit the form asks for (2000 rows at most), so a window that reaches
 * it is split. No login, no disclaimer, no CAPTCHA, and no robots.txt.
 *
 * @module src/mortgage/monmouth-oprs
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const MONMOUTH_ROW_LIMIT = 2000;
const P = "ctl00$ContentPlaceHolder1$";
const GRID = "ctl00_ContentPlaceHolder1_dgdDeedMort";

const clean = (value) =>
  String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const decode = (value) =>
  String(value ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

/** @param {string} html @returns {Record<string, string>} The form's hidden fields (view state and friends). */
export function monmouthHiddenFields(html) {
  const fields = {};
  for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
    const name = /name="([^"]+)"/.exec(m[0])?.[1];
    if (name) fields[name] = decode(/value="([^"]*)"/.exec(m[0])?.[1] ?? "");
  }
  return fields;
}

/**
 * @param {string} html - A result page.
 * @returns {{rows: {docType: string, grantor: string, grantee: string, instrument: string, date: string | null,
 *   town: string, block: string, lot: string, book: string, page: string}[], nextTarget: string | null, hasGrid: boolean}}
 *   `nextTarget` is the postback target of the page after the current one, or null on the last page.
 */
export function parseMonmouthResults(html) {
  const start = html.indexOf(`id="${GRID}"`);
  if (start < 0) return { rows: [], nextTarget: null, hasGrid: false };
  const end = html.indexOf("</table>", start);
  const grid = html.slice(start, end < 0 ? undefined : end);
  const rows = [];
  let nextTarget = null;
  for (const tr of grid.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    if (/DataGridPagingBg/.test(tr[1])) {
      // The current page is a <span>; the next page is the first link after it (a number or "...").
      const after = tr[2].slice(Math.max(0, tr[2].search(/<span>\d+<\/span>/)));
      const link = /__doPostBack\((?:&#39;|')([^'&]+)(?:&#39;|')/.exec(after.slice(after.indexOf("</span>")));
      if (link) nextTarget = link[1];
      continue;
    }
    const cells = [...tr[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
    if (cells.length < 10 || !/^\d{6,}$/.test(cells[3])) continue;
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(cells[4]);
    rows.push({
      docType: cells[0],
      grantor: cells[1],
      grantee: cells[2],
      instrument: cells[3],
      date: us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : null,
      town: cells[5],
      block: cells[6],
      lot: cells[7],
      book: cells[8],
      page: cells[9],
    });
  }
  return { rows, nextTarget, hasGrid: true };
}

/** Group the per-party rows into one record per instrument, parties in first-seen order. */
export function groupMonmouthRows(rows) {
  const byInstrument = new Map();
  for (const row of rows) {
    let doc = byInstrument.get(row.instrument);
    if (!doc) {
      doc = { ...row, grantors: [], grantees: [], legal: [] };
      byInstrument.set(row.instrument, doc);
    }
    if (row.grantor && !doc.grantors.includes(row.grantor)) doc.grantors.push(row.grantor);
    if (row.grantee && !doc.grantees.includes(row.grantee)) doc.grantees.push(row.grantee);
    const legal = [row.town, row.block && `BLOCK ${row.block}`, row.lot && `LOT ${row.lot}`].filter(Boolean).join(" ");
    if (legal && !doc.legal.includes(legal)) doc.legal.push(legal);
  }
  return [...byInstrument.values()];
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number, maxPages?: number}} options
 *   `baseUrl` is the search page (…/oprs/clerk/ClerkHome.aspx?op=basic); `docTypes` the form's own codes (e.g. MTG).
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function monmouthOprsFetcher(options) {
  const url = options.baseUrl;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  const maxPages = options.maxPages ?? 25;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: OPRS document types not set`);
  let calls = 0;
  const call = async (jar, form) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
    const response = await fetchImpl(url, {
      method: form ? "POST" : "GET",
      signal: AbortSignal.timeout(120_000),
      headers: {
        "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(jar.header() ? { cookie: jar.header() } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    jar.store(response.headers);
    if (!response.ok) throw new Error(`OPRS ${url} returned HTTP ${response.status}`);
    return response.text();
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

  return async (from, to) => {
    const lo = iso(from);
    const hi = iso(to);
    const all = [];
    for (const code of options.docTypes) {
      const jar = new CookieJar();
      const home = await call(jar, null);
      let html = await call(jar, {
        ...monmouthHiddenFields(home),
        [`${P}ddlMunTab2`]: "COUNTY WIDE",
        [`${P}ddlDocTypeTab2`]: code,
        [`${P}txtFromTab2`]: us(from),
        [`${P}txtToTab2`]: us(to),
        [`${P}ddlShowRecTab2`]: "100",
        [`${P}ddlTotalRecTab2`]: String(MONMOUTH_ROW_LIMIT),
        [`${P}btnSearchTab2`]: "Search",
        hidCurrTab: "2",
      });
      const rows = [];
      for (let page = 1; ; page += 1) {
        const parsed = parseMonmouthResults(html);
        // A day with no match answers with the search form and no grid; anything else without a grid is wrong.
        if (!parsed.hasGrid && !/ddlDocTypeTab2/.test(html)) throw new Error("OPRS answered without a result grid or search form");
        rows.push(...parsed.rows);
        if (!parsed.nextTarget) break;
        if (page >= maxPages) return { records: [], complete: false, expected: null };
        html = await call(jar, { ...monmouthHiddenFields(html), __EVENTTARGET: parsed.nextTarget, __EVENTARGUMENT: "" });
      }
      if (rows.length >= MONMOUTH_ROW_LIMIT) return { records: [], complete: false, expected: null };
      for (const row of rows) {
        if (!row.date || row.date < lo || row.date > hi) return { records: [], complete: false, expected: null };
      }
      all.push(...rows);
    }
    const docs = groupMonmouthRows(all);
    const capturedAt = now().toISOString();
    const records = docs.map((doc) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${doc.instrument}`,
      instrumentNumber: doc.instrument,
      recordDate: doc.date,
      book: doc.book.replace(/^OR-/, "") || null,
      page: doc.page || null,
      bookType: /^OR-/.test(doc.book) ? "OR" : null,
      pageCount: null,
      docType: doc.docType,
      grantors: doc.grantors,
      grantees: doc.grantees,
      consideration: null,
      legalDescriptions: doc.legal,
      source: { vendor: "monmouth-oprs", globalId: doc.instrument, detailUrl: url, capturedAt },
    }));
    return { records, complete: true, expected: new Set(all.map((r) => r.instrument)).size };
  };
}
