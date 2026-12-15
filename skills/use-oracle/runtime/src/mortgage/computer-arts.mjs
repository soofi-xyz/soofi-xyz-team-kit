/**
 * Computer Arts, Inc. "Recorded Documents" index (Idaho county recorders).
 *
 * The page's own search is one GET to the site root with a document group (`GCODE`, e.g.
 * "MORTGAGES      ", padded as the site's select lists it) and a recording-date range. The answer
 * is one HTML table with every match: instrument number, recorded date, pages, received from and
 * document type. The site shows no total and stops silently at 1000 rows, so a window that reaches
 * 1000 is split. Rows of the kept document types are then read one by one from
 * `Home/InstDetails/<n>` for parties and legal description. No login, no disclaimer, no CAPTCHA.
 *
 * @module src/mortgage/computer-arts
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const COMPUTER_ARTS_ROW_CAP = 1000;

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
 * @param {string} html - Search answer.
 * @returns {{instrument: string, date: string | null, pages: number | null, receivedFrom: string, docType: string, description: string}[]}
 */
export function parseComputerArtsList(html) {
  const start = html.indexOf("<tbody");
  const body = start >= 0 ? html.slice(start, html.indexOf("</tbody>", start)) : "";
  const rows = [];
  for (const match of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...match[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
    const instrument = /InstDetails\/(\d+)/.exec(match[1])?.[1];
    if (!instrument) continue;
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(cells[1] ?? "");
    const pages = Number(cells[2]);
    rows.push({
      instrument,
      date: us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : null,
      pages: Number.isFinite(pages) && pages > 0 ? pages : null,
      receivedFrom: cells[3] ?? "",
      docType: cells[5] ?? "",
      description: cells[6] ?? "",
    });
  }
  return rows;
}

/**
 * @param {string} html - Home/InstDetails page.
 * @returns {{grantors: string[], grantees: string[], legal: string}} Parties and description.
 */
export function parseComputerArtsDetails(html) {
  const grantors = [];
  const grantees = [];
  for (const row of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
    if (cells.length < 2 || !cells[0]) continue;
    if (/^R\b/i.test(cells[1]) && !grantors.includes(cells[0])) grantors.push(cells[0]);
    else if (/^E\b/i.test(cells[1]) && !grantees.includes(cells[0])) grantees.push(cells[0]);
  }
  // The description is the read-only textarea INDES1.
  const legal = clean(/<textarea[^>]*id="INDES1"[^>]*>([\s\S]*?)<\/textarea>/i.exec(html)?.[1]);
  return { grantors, grantees, legal };
}

/**
 * @param {{baseUrl: string, group: string, keepDocTypes: readonly string[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number}} options
 *   `baseUrl` is the app root (e.g. https://documentsearch.payettecounty.org:444/Recording_New);
 *   `group` the site's document group; `keepDocTypes` the list's own type names of new loans.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function computerArtsFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  if (!options.group || !options.keepDocTypes?.length) {
    throw new Error(`${options.profile.county}: Computer Arts group and types not set`);
  }
  const keep = new Set(options.keepDocTypes.map((t) => t.toUpperCase()));
  let calls = 0;
  const get = async (url) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(120_000),
      headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT },
    });
    if (!response.ok) throw new Error(`Computer Arts ${url} returned HTTP ${response.status}`);
    return response.text();
  };
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    const lo = iso(from);
    const hi = iso(to);
    const url = new URL(`${base}/`);
    for (const [k, v] of [
      ["InstSearch", ""],
      ["GCODE", options.group.padEnd(15)],
      ["NameSearch", ""],
      ["FromDate", lo],
      ["ToDate", hi],
      ["filterbtn", "Search"],
    ]) {
      url.searchParams.set(k, v);
    }
    const rows = parseComputerArtsList(await get(url.toString()));
    if (rows.length >= COMPUTER_ARTS_ROW_CAP) return { records: [], complete: false, expected: null };
    if (new Set(rows.map((r) => r.instrument)).size !== rows.length) return { records: [], complete: false, expected: null };
    for (const row of rows) {
      if (!row.date || row.date < lo || row.date > hi) return { records: [], complete: false, expected: null };
    }
    const kept = rows.filter((r) => keep.has(r.docType.toUpperCase()));
    const capturedAt = now().toISOString();
    const records = [];
    for (const row of kept) {
      const detailUrl = `${base}/Home/InstDetails/${row.instrument}`;
      const details = parseComputerArtsDetails(await get(detailUrl));
      const legal = details.legal || row.description;
      records.push({
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${row.instrument}`,
        instrumentNumber: row.instrument,
        recordDate: row.date,
        book: null,
        page: null,
        bookType: null,
        pageCount: row.pages,
        docType: row.docType,
        grantors: details.grantors,
        grantees: details.grantees,
        consideration: null,
        legalDescriptions: legal ? [legal] : [],
        source: { vendor: "computer-arts", globalId: row.instrument, detailUrl, capturedAt },
      });
    }
    return { records, complete: true, expected: kept.length };
  };
}
