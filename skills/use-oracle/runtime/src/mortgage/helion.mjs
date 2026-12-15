/**
 * Helion Software Digital Research Room (Oregon and Nevada county clerks/recorders).
 *
 * Plain HTML (ASP.NET MVC) with anti-forgery tokens:
 *   1. GET  {base}/Disclaimer, POST it back with Agreed=True (plain as-is notice, approved),
 *      then POST {base}/Disclaimer/Redirecting: the session cookie is now accepted.
 *   2. GET  {base}/?mode=Advanced for a fresh token, POST the advanced form with one filter
 *      (a document subtype key, or on some sites a document-type group such as MTG) and one
 *      recording-date range.
 *   3. The answer says "N Results Found" and lists 50 rows; later pages come from
 *      POST {base}/RecordingSearch/NextResults with SearchId and Start. A search with
 *      exactly one result redirects to that document's Document/Details page instead.
 *
 * A window is complete only when every one of each search's N rows was read. Where a site
 * only filters by a whole type group (MTG holds deeds of trust and also reconveyances and
 * assignments), the group is read in full and only rows whose "Doc Type" is a new loan
 * named in the profile are kept.
 *
 * @module src/mortgage/helion
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";

const decode = (s) =>
  String(s)
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/**
 * @param {string} html - Any page.
 * @returns {string | null} The first anti-forgery token on it.
 */
export function helionToken(html) {
  return /name="__RequestVerificationToken" type="hidden" value="([^"]+)"/.exec(html)?.[1] ?? null;
}

/**
 * @param {string} html - One results page.
 * @returns {{total: number | null, searchId: string | null, rows: Array<{year: string, document: string, number: string,
 *   recorded: string | null, docType: string, direct: string[], indirect: string[]}>}}
 */
export function parseHelionResults(html) {
  const found = /([\d,]+) Results? Found/i.exec(html);
  const none = /No (?:matching )?(?:Results|Records|Documents) (?:Found|were found)/i.test(html);
  const total = found ? Number(found[1].replace(/,/g, "")) : none ? 0 : null;
  const searchId =
    /name="SearchId" value="(\d+)"/i.exec(html)?.[1] ?? /value="(\d+)" name="SearchId"/i.exec(html)?.[1] ?? null;
  const rows = [];
  for (const chunk of html.split(/<div class="table search-result">/).slice(1)) {
    const link = /Document\/Details\?year=(\d+)&(?:amp;)?document=(\d+)"[^>]*>([^<]+)</.exec(chunk);
    if (!link) continue;
    // Two layouts: newer sites use <strong> labels, older ones <span class="bold-light">.
    const date = /Date Recorded:<\/(?:strong|span)>\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(chunk);
    const docType = /Doc Type:\s*<\/(?:strong|span)>\s*(?:<span>)?([^<]*)</.exec(chunk)?.[1];
    const side = (label) =>
      [...chunk.matchAll(new RegExp(`<(?:strong|span)[^>]*>${label}:</(?:strong|span)>([^<]*)<`, "g"))]
        .map((m) => decode(m[1]))
        .filter(Boolean);
    rows.push({
      year: link[1],
      document: link[2],
      number: decode(link[3]),
      recorded: date ? `${date[3]}-${date[1]}-${date[2]}` : null,
      docType: decode(docType ?? ""),
      direct: side("DIRECT"),
      indirect: side("INDIRECT"),
    });
  }
  return { total, searchId, rows };
}

/**
 * A search with exactly one result redirects to that document's details page.
 *
 * @param {string} url - Final URL (…/Document/Details?year=Y&document=N).
 * @param {string} html - The details page.
 * @returns {{year: string, document: string, number: string, recorded: string | null, docType: string,
 *   direct: string[], indirect: string[]} | null} The one row, or null when this is not a details page.
 */
export function parseHelionDetails(url, html) {
  const id = /Document\/Details\?year=(\d+)&document=(\d+)/.exec(url);
  // Two layouts: newer sites use <p>/<h4>/<li>, older ones <label>/<ul>/<p>.
  const number = decode(/label-document-number"[^>]*>\s*(?:<span>)?([^<]*)</.exec(html)?.[1] ?? "");
  if (!id || !number) return null;
  const date = /Recording Date<\/(?:p|label)>[\s\S]*?(\d{2})\/(\d{2})\/(\d{4})/.exec(html);
  const docType = /Document Type<\/(?:p|label)>[\s\S]*?<(?:p|li)>([^<]*)</.exec(html)?.[1];
  const side = (label) => {
    const block = new RegExp(`>${label}</(?:h4|label)>([\\s\\S]*?)</div>`).exec(html)?.[1] ?? "";
    return [...block.matchAll(/<(?:li|p)>([^<]*)<\/(?:li|p)>/g)].map((m) => decode(m[1])).filter(Boolean);
  };
  return {
    year: id[1],
    document: id[2],
    number,
    recorded: date ? `${date[3]}-${date[1]}-${date[2]}` : null,
    docType: decode(docType ?? ""),
    direct: side("DIRECT"),
    indirect: side("INDIRECT"),
  };
}

/**
 * @param {{baseUrl: string, searches: ReadonlyArray<readonly [string, string]>, keepDocTypes?: readonly string[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, pageDelayMs?: number}} options
 *   `baseUrl` is the app root, e.g. https://records.harneycountyor.gov/DigitalResearchRoomPublic.
 *   `searches` are form filters, one search each: ["Criteria.Filter.SubtypeKey", "140"] or
 *   ["Criteria.Filter.DocumentType", "MTG"]. `keepDocTypes`, when set, are the row "Doc Type"
 *   names to keep (for whole-group searches).
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function helionFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const keep = options.keepDocTypes?.length ? new Set(options.keepDocTypes.map((t) => t.toUpperCase())) : null;
  if (!options.searches?.length) throw new Error(`${options.profile.county}: Helion searches not set`);
  const jar = new CookieJar();
  let opened = false;
  const call = async (url, form) => {
    let target = url;
    for (let hop = 0; hop < 5; hop += 1) {
      const post = form && hop === 0;
      const response = await fetchImpl(target, {
        method: post ? "POST" : "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
        headers: {
          "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
          cookie: jar.header(),
          ...(post ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        },
        body: post ? new URLSearchParams(form).toString() : undefined,
      });
      jar.store(response.headers);
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        target = new URL(location, target).toString();
        continue;
      }
      if (response.status >= 400) throw new Error(`Helion ${target} returned HTTP ${response.status}`);
      return { url: target, html: await response.text() };
    }
    throw new Error("Helion: too many redirects");
  };
  const open = async () => {
    const disclaimer = await call(`${base}/Disclaimer`);
    const returnUrl = new URL(base).pathname;
    const agreed = await call(`${base}/Disclaimer`, [
      ["ReturnUrl", returnUrl],
      ["Agreed", "True"],
      ["__RequestVerificationToken", helionToken(disclaimer.html) ?? ""],
    ]);
    if (/Redirecting/.test(agreed.html)) {
      await call(`${base}/Disclaimer/Redirecting`, [
        ["returnUrl", returnUrl],
        ["__RequestVerificationToken", helionToken(agreed.html) ?? ""],
      ]);
    }
    opened = true;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const searchOne = async ([field, value], from, to) => {
    const form = await call(`${base}/?mode=Advanced`);
    if (/Disclaimer/i.test(new URL(form.url).pathname)) {
      opened = false;
      throw new Error("Helion session lost the disclaimer");
    }
    const first = await call(`${base}/?mode=Advanced`, [
      ["__RequestVerificationToken", helionToken(form.html) ?? ""],
      ["Criteria.View", "Document"],
      [field, value],
      ["Criteria.Filter.RecordingDateStart", us(from)],
      ["Criteria.Filter.RecordingDateEnd", us(to)],
    ]);
    const single = parseHelionDetails(first.url, first.html);
    if (single) return { total: 1, rows: [single] };
    const parsed = parseHelionResults(first.html);
    if (parsed.total === null) return null;
    const rows = [...parsed.rows];
    let page = first;
    while (rows.length < parsed.total && parsed.searchId) {
      await sleep(options.pageDelayMs ?? 1500);
      page = await call(`${base}/RecordingSearch/NextResults`, [
        ["__RequestVerificationToken", helionToken(page.html) ?? ""],
        ["SearchId", parsed.searchId],
        ["NumberToShow", "50"],
        ["ViewType", "Document"],
        ["Start", String(rows.length + 1)],
      ]);
      const more = parseHelionResults(page.html).rows;
      if (!more.length) break;
      rows.push(...more);
    }
    return { total: parsed.total, rows };
  };
  return async (from, to) => {
    if (!opened) await open();
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const capturedAt = now().toISOString();
    const records = new Map();
    for (const search of options.searches) {
      const result = await searchOne(search, from, to);
      if (!result) return { records: [], complete: false, expected: null };
      const ids = new Set(result.rows.map((r) => `${r.year}-${r.document}`));
      if (ids.size !== result.total || result.rows.some((r) => !r.recorded || r.recorded < lo || r.recorded > hi)) {
        return { records: [], complete: false, expected: null };
      }
      for (const r of result.rows) {
        if (keep && !keep.has(r.docType.toUpperCase())) continue;
        records.set(`${r.year}-${r.document}`, {
          schemaVersion: "elephant.mortgage-index.v1",
          county: options.profile.county,
          state: options.profile.state,
          requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.number}`,
          instrumentNumber: r.number,
          recordDate: r.recorded,
          book: null,
          page: null,
          bookType: null,
          pageCount: null,
          docType: r.docType,
          grantors: r.direct,
          grantees: r.indirect,
          consideration: null,
          legalDescriptions: [],
          source: {
            vendor: "helion",
            globalId: `${r.year}-${r.document}`,
            detailUrl: `${base}/Document/Details?year=${r.year}&document=${r.document}`,
            capturedAt,
            siteSearchTotal: result.total,
          },
        });
      }
    }
    // Each search matched the site's own count above; kept rows of a whole-group read are a filter of it.
    return { records: [...records.values()], complete: true, expected: records.size };
  };
}
