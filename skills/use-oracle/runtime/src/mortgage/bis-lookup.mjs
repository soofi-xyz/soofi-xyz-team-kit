/**
 * BIS "The Lookup" register-of-deeds index (search.<county>deeds.com, North Carolina and others).
 *
 * Flow, as the page does it: GET the site, POST `index.php` with `Accept=Accept` (a plain as-is
 * disclaimer, approved), then POST the "Instrument Types" form (`searchType=it`, begin/end date,
 * one `instType[InstCodes][CODE]=CODE` per mortgage code) to `content.php?<random>`. The answer
 * is one HTML index list: one table row per document and party, `<tr id="<doc id>">`, plus the
 * site's own "Record Count: N" (rows). The list stops at 2000 rows; a window that reaches it is
 * split. No login, no CAPTCHA.
 *
 * @module src/mortgage/bis-lookup
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const BIS_ROW_CAP = 2000;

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
 * @param {string} html - Search page after the disclaimer.
 * @returns {string | null} The `random` value the Instrument Types form posts to.
 */
export function bisFormToken(html) {
  const form = /<form[^>]*id="it_form"[^>]*>/i.exec(html)?.[0] ?? "";
  return /content\.php\?(\d+)/.exec(form)?.[1] ?? /name="random" value="(\d+)"/.exec(html)?.[1] ?? null;
}

/**
 * @param {string} html - content.php answer.
 * @returns {{count: number | null, rows: {id: string, date: string | null, book: string, docType: string,
 *   legal: string, partyType: string, party: string, otherParty: string, imageKey: string | null}[]}}
 *   The site's own row count and every parsed row.
 */
export function parseBisResults(html) {
  const countText = /Record Count: (\d+)/.exec(html)?.[1];
  const start = html.indexOf("<tbody");
  const body = start >= 0 ? html.slice(start, html.indexOf("</tbody>", start)) : "";
  const rows = [];
  for (const match of body.matchAll(/<tr id="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...match[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const ymd = /invisibleText[^>]*>(\d{8})</.exec(cells[0] ?? "")?.[1];
    rows.push({
      id: match[1],
      date: ymd ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}` : null,
      book: clean(cells[1]),
      docType: clean(cells[2]),
      legal: clean(cells[3]),
      partyType: clean(cells[4]).toUpperCase(),
      party: clean(cells[5]),
      otherParty: clean(cells[6]),
      imageKey: /view_image\.php\?key=([0-9a-f]+)/i.exec(match[2])?.[1] ?? null,
    });
  }
  return { count: countText === undefined ? null : Number(countText), rows };
}

/**
 * Join the party rows of each document into one record.
 *
 * @param {ReturnType<typeof parseBisResults>["rows"]} rows - Rows of one search.
 * @param {{county: string, state: string, requestIdentifierPrefix: string}} profile
 * @param {string} base - Site root.
 * @param {string} capturedAt - ISO time.
 * @returns {Map<string, Record<string, any>>} Records by document id.
 */
export function bisRecords(rows, profile, base, capturedAt) {
  const docs = new Map();
  for (const row of rows) {
    let record = docs.get(row.id);
    if (!record) {
      const [book, page] = row.book.split(/\s+/).slice(-2);
      record = {
        schemaVersion: "elephant.mortgage-index.v1",
        county: profile.county,
        state: profile.state,
        requestIdentifier: `${profile.requestIdentifierPrefix}:${row.id}`,
        instrumentNumber: row.id,
        recordDate: row.date,
        book: book ?? null,
        page: page ?? null,
        bookType: row.book.split(/\s+/).length > 2 ? row.book.split(/\s+/)[0] : null,
        pageCount: null,
        docType: row.docType || null,
        grantors: [],
        grantees: [],
        consideration: null,
        legalDescriptions: row.legal ? [row.legal] : [],
        source: {
          vendor: "bis-lookup",
          globalId: row.id,
          detailUrl: row.imageKey ? `${base}/view_image.php?key=${row.imageKey}&type=pdf` : `${base}/index.php`,
          capturedAt,
        },
      };
      docs.set(row.id, record);
    }
    const [mine, theirs] = row.partyType.startsWith("GRANTEE") ? ["grantees", "grantors"] : ["grantors", "grantees"];
    if (row.party && !record[mine].includes(row.party)) record[mine].push(row.party);
    if (row.otherParty && !record[theirs].includes(row.otherParty)) record[theirs].push(row.otherParty);
    if (row.legal && !record.legalDescriptions.includes(row.legal)) record.legalDescriptions.push(row.legal);
  }
  return docs;
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number}} options
 *   `baseUrl` is the site root, e.g. https://search.yanceydeeds.com. `docTypes` are the site's own
 *   Instrument Types codes for new loans.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function bisLookupFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: BIS instrument types not set`);
  const jar = new CookieJar();
  let token = null;
  let calls = 0;
  const call = async (url, form) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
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
      if (response.status >= 400) throw new Error(`BIS ${target} returned HTTP ${response.status}`);
      return response.text();
    }
    throw new Error("BIS: too many redirects");
  };
  const open = async () => {
    await call(`${base}/`);
    const page = await call(`${base}/index.php`, [["Accept", "Accept"]]);
    token = bisFormToken(page);
    if (!token) throw new Error(`${options.profile.county}: BIS search form not found after the disclaimer`);
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  return async (from, to) => {
    if (!token) await open();
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const form = [
      ["searchType", "it"],
      ["start_date", us(from)],
      ["end_date", us(to)],
      ...options.docTypes.map((code) => [`instType[InstCodes][${code}]`, code]),
    ];
    const html = await call(`${base}/content.php?${token}`, form);
    const { count, rows } = parseBisResults(html);
    if (count === null) throw new Error(`${options.profile.county}: BIS answer has no Record Count`);
    if (count >= BIS_ROW_CAP) return { records: [], complete: false, expected: null };
    if (rows.length !== count) return { records: [], complete: false, expected: null };
    const keep = new Set(options.docTypes.map((c) => c.toUpperCase()));
    for (const row of rows) {
      if (!row.date || row.date < lo || row.date > hi) return { records: [], complete: false, expected: null };
      if (!keep.has(row.docType.toUpperCase())) throw new Error(`${options.profile.county}: BIS returned type ${row.docType}`);
    }
    const docs = bisRecords(rows, options.profile, base, now().toISOString());
    return { records: [...docs.values()], complete: true, expected: docs.size };
  };
}
