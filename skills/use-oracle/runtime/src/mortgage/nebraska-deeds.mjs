/**
 * Nebraska Deeds Online (MIPS Inc., www.nebraskadeedsonline.us): one statewide ASP.NET site
 * that serves the Register of Deeds index for many Nebraska counties (`search.aspx?county=N`).
 *
 * How the site answers: on the search page, "Advanced Options" shows a record-date range,
 * and choosing "Instrument" type shows four type boxes. A search with only dates and types
 * (no name) goes to `results.aspx`, which lists 20 rows per page with "N Records Found".
 * A window is ready only when every one of the N instruments was read. More than four
 * types are searched four at a time and joined.
 *
 * Plain HTTP, honest user agent, one request at a time (the site is shared by every county,
 * so never run two counties at once).
 */

import { CookieJar } from "./acclaim.mjs";

export const NDO_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const NDO_ORIGIN = "https://www.nebraskadeedsonline.us";

const unescape = (s) =>
  String(s)
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");

const text = (s) => unescape(String(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/**
 * Every value an ASP.NET page would post back: hidden and text inputs, checked boxes and
 * radios, and the selected option of each select.
 *
 * @param {string} html - Page.
 * @returns {Map<string, string>} Form fields.
 */
export function formState(html) {
  const fields = new Map();
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    const name = /\bname="([^"]+)"/.exec(tag)?.[1];
    if (!name) continue;
    const type = (/\btype="([^"]+)"/i.exec(tag)?.[1] ?? "text").toLowerCase();
    const value = unescape(/\bvalue="([^"]*)"/.exec(tag)?.[1] ?? "");
    if (type === "hidden" || type === "text") fields.set(name, value);
    else if ((type === "checkbox" || type === "radio") && /\bchecked\b/i.test(tag)) fields.set(name, type === "checkbox" ? "on" : value);
  }
  for (const m of html.matchAll(/<select\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gi)) {
    const selected =
      /<option\b[^>]*\bselected="selected"[^>]*\bvalue="([^"]*)"/i.exec(m[2]) ?? /<option\b[^>]*\bvalue="([^"]*)"/i.exec(m[2]);
    if (selected) fields.set(m[1], unescape(selected[1]));
  }
  return fields;
}

/**
 * @param {string} html - The search page after choosing Instrument type.
 * @returns {Array<[string, string]>} Instrument type codes and names.
 */
export function readInstrumentTypes(html) {
  const select = /<select\b[^>]*name="cmbType1"[^>]*>([\s\S]*?)<\/select>/i.exec(html)?.[1] ?? "";
  return [...select.matchAll(/<option\b[^>]*value="([^"]*)"[^>]*>([^<]*)/gi)]
    .filter((m) => m[1] !== "")
    .map((m) => [unescape(m[1]), text(m[2])]);
}

/**
 * @param {string} html - One results page.
 * @returns {{total: number|null, rows: Array<{instrument: string, recordDate: string|null, documentPath: string|null, legals: string[], grantors: string[], grantees: string[], type: string}>, pages: number[]}}
 */
export function parseNdoResults(html) {
  const totalMatch = /(\d[\d,]*)\s+Records?\s+Found/i.exec(html);
  const none = /No\s+Records\s+Found/i.test(html);
  const total = totalMatch ? Number(totalMatch[1].replace(/,/g, "")) : none ? 0 : null;
  const table = /<table\b[^>]*id="gvResults"[^>]*>([\s\S]*?)<\/table>\s*<\/div>/i.exec(html)?.[1] ?? "";
  const rows = [];
  for (const tr of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
    if (cells.length !== 5 || !/Link\$\d+/.test(cells[0])) continue;
    const instrument = text(/<a href=document\.aspx[^>]*>([^<]*)<\/a>/i.exec(cells[0])?.[1] ?? "");
    const documentPath = /<a href=(document\.aspx\?[^ >]+)>/i.exec(cells[0])?.[1] ?? null;
    const us = /(\d{2})\/(\d{2})\/(\d{4})/.exec(text(cells[0]));
    const lines = (cell) => cell.split(/<br\s*\/?>/i).map(text).filter(Boolean);
    rows.push({
      instrument,
      recordDate: us ? `${us[3]}-${us[1]}-${us[2]}` : null,
      documentPath,
      legals: lines(cells[1]),
      grantors: lines(cells[2]),
      grantees: lines(cells[3]),
      type: text(cells[4]),
    });
  }
  const pages = [...html.matchAll(/__doPostBack\(&#39;gvResults&#39;,&#39;Page\$(\d+)&#39;\)/g)].map((m) => Number(m[1]));
  return { total, rows, pages };
}

/**
 * @param {{countyId: string|number, typeCodes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, requestDelayMs?: number}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function nebraskaDeedsFetcher(options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.requestDelayMs ?? 1500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!options.typeCodes?.length) throw new Error(`${options.profile.county}: Nebraska Deeds Online type codes not set`);
  const searchUrl = `${NDO_ORIGIN}/search.aspx?county=${encodeURIComponent(String(options.countyId))}`;
  let requests = 0;

  const call = async (jar, url, fields) => {
    if (requests > 0 && delay > 0) await sleep(delay);
    requests += 1;
    let target = url;
    let body = fields ? new URLSearchParams([...fields]).toString() : undefined;
    for (let hop = 0; hop < 5; hop += 1) {
      const response = await fetchImpl(target, {
        method: body ? "POST" : "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
        headers: {
          "user-agent": options.userAgent ?? NDO_USER_AGENT,
          cookie: jar.header(),
          ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        },
        body,
      });
      jar.store(response.headers);
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        target = new URL(location, target).toString();
        body = undefined;
        continue;
      }
      if (response.status === 403 || response.status === 429) throw new Error(`Nebraska Deeds Online refused (HTTP ${response.status}); stop`);
      if (response.status >= 400) throw new Error(`Nebraska Deeds Online ${target} returned HTTP ${response.status}`);
      return { url: target, html: await response.text() };
    }
    throw new Error("Nebraska Deeds Online: too many redirects");
  };

  /** One search for up to four types; returns every row and the site's count. */
  const searchTypes = async (from, to, codes) => {
    const jar = new CookieJar();
    const first = await call(jar, searchUrl);
    let state = formState(first.html);
    state.set("__EVENTTARGET", "btnAdvanced1");
    state.set("__EVENTARGUMENT", "");
    const advanced = await call(jar, searchUrl, state);
    state = formState(advanced.html);
    state.set("__EVENTTARGET", "rdoInstrumentType");
    state.set("__EVENTARGUMENT", "");
    state.set("rdoType", "rdoInstrumentType");
    const typed = await call(jar, searchUrl, state);
    const offered = new Set(readInstrumentTypes(typed.html).map(([code]) => code));
    const missing = codes.filter((c) => !offered.has(c));
    if (missing.length) throw new Error(`${options.profile.county}: types not offered by the site: ${missing.join(", ")}`);
    state = formState(typed.html);
    state.set("__EVENTTARGET", "");
    state.set("__EVENTARGUMENT", "");
    state.set("cmbMonth1", from.slice(4, 6));
    state.set("cmbDay1", from.slice(6, 8));
    state.set("cmbYear1", from.slice(0, 4));
    state.set("cmbMonth2", to.slice(4, 6));
    state.set("cmbDay2", to.slice(6, 8));
    state.set("cmbYear2", to.slice(0, 4));
    for (let i = 0; i < 4; i += 1) state.set(`cmbType${i + 1}`, codes[i] ?? "");
    state.set("txtGrantor", "");
    state.set("txtGrantee", "");
    state.set("btnSubmit1", "Submit");
    let page = await call(jar, searchUrl, state);
    if (!/results\.aspx/i.test(page.url)) {
      const error = text(/<div class="error">([\s\S]*?)<\/div>/i.exec(page.html)?.[1] ?? "");
      throw new Error(`Nebraska Deeds Online search did not open results${error ? `: ${error}` : ""}`);
    }
    let parsed = parseNdoResults(page.html);
    if (parsed.total === null) throw new Error("Nebraska Deeds Online results show no record count");
    const rows = [...parsed.rows];
    const lastPage = Math.ceil(parsed.total / 20);
    for (let n = 2; n <= lastPage; n += 1) {
      if (!parsed.pages.includes(n)) throw new Error(`Nebraska Deeds Online: no link to page ${n}`);
      const next = formState(page.html);
      next.set("__EVENTTARGET", "gvResults");
      next.set("__EVENTARGUMENT", `Page$${n}`);
      page = await call(jar, page.url, next);
      parsed = parseNdoResults(page.html);
      rows.push(...parsed.rows);
    }
    return { rows, total: parseNdoResults(page.html).total ?? 0 };
  };

  return async (from, to) => {
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const codes = [...options.typeCodes];
    const byInstrument = new Map();
    let expected = 0;
    for (let i = 0; i < codes.length; i += 4) {
      const part = await searchTypes(from, to, codes.slice(i, i + 4));
      const unique = new Set(part.rows.map((r) => r.instrument));
      if (unique.size !== part.total || part.rows.some((r) => !r.recordDate || r.recordDate < lo || r.recordDate > hi)) {
        return { records: [], complete: false, expected: null };
      }
      expected += part.total;
      for (const r of part.rows) byInstrument.set(r.instrument, r);
    }
    if (byInstrument.size !== expected) {
      // An instrument listed under two searched types would be counted twice by the site.
      throw new Error(`Nebraska Deeds Online ${lo}..${hi}: ${byInstrument.size} instruments but the site counted ${expected}`);
    }
    const capturedAt = now().toISOString();
    const records = [...byInstrument.values()].map((r) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.instrument}`,
      instrumentNumber: r.instrument,
      recordDate: r.recordDate,
      book: null,
      page: null,
      bookType: null,
      pageCount: null,
      docType: r.type || null,
      // Names as the site prints them, with its role suffixes (TR trustee, BF beneficiary, LNDR lender).
      grantors: r.grantors,
      grantees: r.grantees,
      consideration: null,
      legalDescriptions: r.legals,
      source: {
        vendor: "nebraska-deeds-online",
        countyId: String(options.countyId),
        detailUrl: r.documentPath ? `${NDO_ORIGIN}/${r.documentPath}` : null,
        capturedAt,
      },
    }));
    return { records, complete: true, expected };
  };
}
