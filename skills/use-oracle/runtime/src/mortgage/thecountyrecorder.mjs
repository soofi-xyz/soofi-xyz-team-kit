/**
 * theCountyRecorder.com (Saul's Creek Engineering): one shared ASP.NET site that serves the
 * recorder index for small Arizona and Colorado counties. A county is chosen with
 * `Introduction.aspx?CK=N`.
 *
 * How the site answers: the first page asks the visitor to accept an as-is disclaimer (no
 * login). `Search.aspx` takes a recording-date range and a Document Group; "Execute Search"
 * goes to `Results.aspx`, which shows "Document Count: N" and one row per document with its
 * names and their Grantor/Grantee roles. More pages come from the "Next Page" link.
 *
 * The reader searches the county's Mortgage group, checks it read every one of the site's N
 * documents, then keeps only the types named in the profile (deeds of trust and mortgages;
 * the group also holds subordinations, modifications and the like).
 *
 * Plain HTTP, honest user agent, one request at a time (the site is shared by every county,
 * so never run two counties at once).
 */

import { CookieJar } from "./acclaim.mjs";
import { formState } from "./nebraska-deeds.mjs";

export const TCR_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const TCR_ORIGIN = "https://www.thecountyrecorder.com";

const unescape = (s) =>
  String(s)
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");

const text = (s) => unescape(String(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const lines = (cell) => String(cell).split(/<br\s*\/?>/i).map(text).filter(Boolean);

/**
 * @param {string} html - Any page of the site.
 * @returns {string|null} The county picker's selected value, such as "18|COCHISE".
 */
export function selectedCounty(html) {
  const select = /<select\b[^>]*name="[^"]*cboCounties"[^>]*>([\s\S]*?)<\/select>/i.exec(html)?.[1] ?? "";
  const option = /<option\b[^>]*\bselected="selected"[^>]*\bvalue="([^"]*)"/i.exec(select);
  return option ? unescape(option[1]) : null;
}

/**
 * @param {string} html - The search page.
 * @returns {Array<[string, string]>} Document Group option values and names.
 */
export function readDocumentGroups(html) {
  const select = /<select\b[^>]*name="[^"]*cboDocumentGroup"[^>]*>([\s\S]*?)<\/select>/i.exec(html)?.[1] ?? "";
  return [...select.matchAll(/<option\b[^>]*value="([^"]*)"[^>]*>([^<]*)/gi)]
    .filter((m) => !m[1].startsWith("-1"))
    .map((m) => [unescape(m[1]), text(m[2])]);
}

/**
 * @param {string} html - One Results.aspx page.
 * @returns {{total: number|null, county: string|null, pageField: string|null, pageValues: string[], currentPage: string|null,
 *   rows: Array<{documentId: string, detailPath: string|null, recordDate: string|null, type: string, grantors: string[], grantees: string[], others: string[]}>}}
 */
export function parseTcrResults(html) {
  const count = /Document Count:\s*([\d,]+)/i.exec(html);
  const none = /No (?:documents|records) (?:were )?found/i.test(html);
  const total = count ? Number(count[1].replace(/,/g, "")) : none ? 0 : null;
  const county = selectedCounty(html);
  // Pages are chosen with the "Page" picker (its "Next Page" link stays disabled).
  const picker = /<select\b[^>]*name="([^"]*cboPage)"[^>]*>([\s\S]*?)<\/select>/i.exec(html);
  const pageField = picker?.[1] ?? null;
  const pageValues = picker ? [...picker[2].matchAll(/<option\b[^>]*value="([^"]*)"/gi)].map((m) => unescape(m[1])) : [];
  const currentPage = picker ? (/<option\b[^>]*selected="selected"[^>]*value="([^"]*)"/i.exec(picker[2])?.[1] ?? null) : null;
  const rows = [];
  for (const tr of html.matchAll(/<tr\b[^>]*class="results-data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
    if (cells.length < 6) continue;
    const documentId = text(cells[1]);
    if (!documentId) continue;
    const detailPath = /href="([^"]*Document\.aspx\?[^"]*)"/i.exec(cells[1])?.[1] ?? null;
    const us = /(\d{2})-(\d{2})-(\d{4})/.exec(text(cells[2]));
    const names = lines(cells[4]);
    const roles = lines(cells[5]);
    const grantors = [];
    const grantees = [];
    const others = [];
    names.forEach((name, i) => {
      const role = (roles[i] ?? "").toUpperCase();
      if (role.startsWith("GRANTOR")) grantors.push(name);
      else if (role.startsWith("GRANTEE")) grantees.push(name);
      else others.push(roles[i] ? `${name} (${roles[i]})` : name);
    });
    rows.push({
      documentId,
      detailPath: detailPath ? unescape(detailPath) : null,
      recordDate: us ? `${us[3]}-${us[1]}-${us[2]}` : null,
      type: text(cells[3]),
      grantors,
      grantees,
      others,
    });
  }
  return { total, county, pageField, pageValues, currentPage, rows };
}

/**
 * @param {{countyKey: string|number, countyName: string, typeNames: readonly string[], docGroup?: string,
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, requestDelayMs?: number}} options
 * countyName is spelled as the county picker shows it, such as COCHISE.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null, siteCount?: number}>}
 */
export function theCountyRecorderFetcher(options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.requestDelayMs ?? 1500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!options.typeNames?.length) throw new Error(`${options.profile.county}: theCountyRecorder type names not set`);
  if (!options.countyName) throw new Error(`${options.profile.county}: theCountyRecorder county name not set`);
  const wanted = new Set(options.typeNames.map((t) => t.toUpperCase()));
  const groupName = (options.docGroup ?? "Mortgage").toUpperCase();
  const introUrl = `${TCR_ORIGIN}/Introduction.aspx?CK=${encodeURIComponent(String(options.countyKey))}`;
  let requests = 0;

  const call = async (jar, url, fields) => {
    if (requests > 0 && delay > 0) await sleep(delay);
    requests += 1;
    let target = url;
    let body = fields ? new URLSearchParams([...fields]).toString() : undefined;
    for (let hop = 0; hop < 6; hop += 1) {
      const response = await fetchImpl(target, {
        method: body ? "POST" : "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
        headers: {
          "user-agent": options.userAgent ?? TCR_USER_AGENT,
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
      if (response.status === 403 || response.status === 429) throw new Error(`theCountyRecorder refused (HTTP ${response.status}); stop`);
      if (response.status >= 400) throw new Error(`theCountyRecorder ${target} returned HTTP ${response.status}`);
      const html = await response.text();
      if (/captcha|Human Verification/i.test(html)) throw new Error("theCountyRecorder showed a CAPTCHA; stop");
      return { url: target, html };
    }
    throw new Error("theCountyRecorder: too many redirects");
  };

  /** Accept the as-is disclaimer (approved by Richard) and select the county. */
  const open = async (jar) => {
    let page = await call(jar, introUrl);
    if (/Disclaimer\.aspx/i.test(page.url)) {
      const state = formState(page.html);
      const accept = /name="([^"]+btnAccept)"/.exec(page.html)?.[1];
      if (!accept) throw new Error("theCountyRecorder disclaimer has no accept button");
      state.set(accept, "Yes, I Accept");
      await call(jar, page.url, state);
      page = await call(jar, introUrl);
    }
    const shown = selectedCounty(page.html);
    if (shown !== `${options.countyKey}|${options.countyName.toUpperCase()}`) {
      throw new Error(`theCountyRecorder opened "${shown}", expected ${options.countyKey}|${options.countyName.toUpperCase()}`);
    }
  };

  return async (from, to) => {
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
    const jar = new CookieJar();
    await open(jar);
    const search = await call(jar, `${TCR_ORIGIN}/Search.aspx`);
    const group = readDocumentGroups(search.html).find(([, name]) => name.toUpperCase() === groupName);
    if (!group) throw new Error(`${options.profile.county}: no "${groupName}" document group on theCountyRecorder`);
    const state = formState(search.html);
    const field = (suffix) => [...state.keys()].find((k) => k.endsWith(suffix));
    for (const suffix of ["tbDateStart", "tbDateEnd", "cboDocumentGroup"]) {
      if (!field(suffix)) throw new Error(`theCountyRecorder search form has no ${suffix}`);
    }
    state.set(field("tbDateStart"), us(from));
    state.set(field("tbDateEnd"), us(to));
    state.set(field("cboDocumentGroup"), group[0]);
    const submit = /name="([^"]+btnSearchDocuments)"/.exec(search.html)?.[1];
    if (!submit) throw new Error("theCountyRecorder search form has no search button");
    state.set(submit, "Execute Search");
    let page = await call(jar, `${TCR_ORIGIN}/Search.aspx`, state);
    if (!/Results\.aspx/i.test(page.url)) throw new Error("theCountyRecorder search did not open results");
    let parsed = parseTcrResults(page.html);
    if (parsed.total === null) throw new Error("theCountyRecorder results show no document count");
    const total = parsed.total;
    const byId = new Map(parsed.rows.map((r) => [r.documentId, r]));
    const pageValues = parsed.pageValues;
    for (const value of pageValues.slice(1)) {
      if (byId.size >= total) break;
      const next = formState(page.html);
      next.set("__EVENTTARGET", parsed.pageField);
      next.set("__EVENTARGUMENT", "");
      next.set(parsed.pageField, value);
      page = await call(jar, page.url, next);
      parsed = parseTcrResults(page.html);
      if (parsed.currentPage !== value) throw new Error(`theCountyRecorder did not open page ${value}`);
      for (const r of parsed.rows) byId.set(r.documentId, r);
    }
    const all = [...byId.values()];
    if (all.length !== total || all.some((r) => !r.recordDate || r.recordDate < lo || r.recordDate > hi)) {
      return { records: [], complete: false, expected: null, siteCount: total };
    }
    const kept = all.filter((r) => wanted.has(r.type.toUpperCase()));
    const capturedAt = now().toISOString();
    const records = kept.map((r) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.documentId}`,
      instrumentNumber: r.documentId,
      recordDate: r.recordDate,
      book: null,
      page: null,
      bookType: null,
      pageCount: null,
      docType: r.type || null,
      grantors: r.grantors,
      grantees: r.grantees,
      otherParties: r.others,
      consideration: null,
      legalDescriptions: [],
      source: {
        vendor: "thecountyrecorder",
        countyKey: String(options.countyKey),
        detailUrl: r.detailPath ? new URL(r.detailPath, `${TCR_ORIGIN}/`).toString() : null,
        siteGroupCount: total,
        capturedAt,
      },
    }));
    return { records, complete: true, expected: records.length, siteCount: total };
  };
}
