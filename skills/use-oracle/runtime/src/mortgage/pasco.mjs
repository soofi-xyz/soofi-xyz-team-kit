/**
 * Pasco County FL Clerk official records (in-house classic ASP at app.pascoclerk.com).
 *
 * Verified 2026-12-15: there is no date-only search, but the Instrument list
 * (`POST appdot-public-sup-svcs-results-or-instrument-list-v2.asp` with instrStart) returns
 * 100 documents in instrument order starting at any number, one row per document. Pasco numbers
 * every recorded document in one sequence (e.g. 2026190000, 2026190001, …), so a day is read by
 * finding its first instrument and walking forward 100 at a time until the date moves past the
 * window. A window is complete only when the walk saw the day before and the day after, and the
 * instrument numbers in between run without a gap; mortgages are then kept by document type.
 *
 * Plain requests with an honest User-Agent: no robots.txt (404), no CAPTCHA, no account, no terms.
 * The list shows the first party pair of each document (name and cross-party name).
 */

const DEFAULT_USER_AGENT = "prism-oracle-mortgage-index/1.0 (public records research)";
const LIST = "appdot-public-sup-svcs-results-or-instrument-list-v2.asp";

/** @param {string} s */
const text = (s) =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/**
 * @param {string} html - One Instrument list page.
 * @returns {Array<{instrument: number, name: string, crossName: string, recordDate: string, time: string, book: string, page: string, docType: string, legal: string}>}
 */
export function parsePascoList(html) {
  const rows = [];
  for (const tr of html.split(/<tr>/i).slice(1)) {
    const cells = [...tr.split(/<\/tr>/i)[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => text(m[1]));
    if (cells.length < 10) continue;
    const [name, crossName, , instr, date, time, book, page, docType, legal] = cells;
    const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
    if (!/^\d{6,}$/.test(instr) || !d) continue;
    rows.push({
      instrument: Number(instr),
      name,
      crossName,
      recordDate: `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}`,
      time,
      book,
      page,
      docType,
      legal,
    });
  }
  return rows;
}

/**
 * @param {{
 *   baseUrl: string,
 *   docTypes: readonly string[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   fetchImpl?: typeof fetch,
 *   userAgent?: string,
 *   now?: () => Date,
 *   pageDelayMs?: number,
 * }} options
 */
export function pascoFetcher(options) {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const wanted = new Set(options.docTypes.map((t) => t.toUpperCase()));
  /** @type {Map<number, ReturnType<typeof parsePascoList>>} */
  const cache = new Map();
  let first = true;
  /** @param {number} start */
  const list = async (start) => {
    if (cache.has(start)) return cache.get(start);
    if (!first) await wait(options.pageDelayMs ?? 1500);
    first = false;
    const body = new URLSearchParams({ instrStart: String(start), sort: "instrument", dir: "asc" });
    const response = await fetchImpl(`${baseUrl}/${LIST}?${body}`, {
      method: "POST",
      signal: AbortSignal.timeout(120_000),
      headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (response.status >= 400) throw new Error(`Pasco instrument list returned HTTP ${response.status}`);
    const rows = parsePascoList(await response.text());
    cache.set(start, rows);
    return rows;
  };
  /** First instrument recorded on or after `day` (YYYY-MM-DD), by bisection on instrument numbers. */
  const firstOnOrAfter = async (day) => {
    const year = Number(day.slice(0, 4));
    let lo = year * 1_000_000;
    let hi = (year + 1) * 1_000_000;
    while (hi - lo > 100) {
      const mid = Math.floor((lo + hi) / 2);
      const rows = await list(mid);
      if (!rows.length || rows[0].recordDate >= day) hi = mid;
      else if (rows[rows.length - 1].recordDate < day) lo = rows[rows.length - 1].instrument;
      else return rows.find((r) => r.recordDate >= day)?.instrument ?? mid;
    }
    const rows = await list(lo);
    return rows.find((r) => r.recordDate >= day)?.instrument ?? hi;
  };
  return async (from, to) => {
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    if (lo.slice(0, 4) !== hi.slice(0, 4)) throw new Error("Pasco windows must stay inside one calendar year");
    const start = await firstOnOrAfter(lo);
    // The row before the first one must be from an earlier day.
    const before = (await list(start - 1)).find((r) => r.instrument === start - 1);
    let sawBefore = !before || before.recordDate < lo;
    /** @type {ReturnType<typeof parsePascoList>} */
    const day = [];
    let cursor = start;
    let sawAfter = false;
    for (let guard = 0; guard < 2000 && !sawAfter; guard += 1) {
      const rows = await list(cursor);
      if (!rows.length) break;
      for (const r of rows) {
        if (r.recordDate > hi) {
          sawAfter = true;
          break;
        }
        if (r.recordDate >= lo) day.push(r);
      }
      const next = rows[rows.length - 1].instrument + 1;
      if (next <= cursor) break;
      cursor = next;
    }
    const numbers = [...new Set(day.map((r) => r.instrument))].sort((a, b) => a - b);
    const contiguous = numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1);
    if (!sawBefore || !sawAfter || !contiguous) return { records: [], complete: false, expected: null };
    const capturedAt = now().toISOString();
    const records = day
      .filter((r) => wanted.has(r.docType.toUpperCase()))
      .map((r) => ({
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.instrument}`,
        instrumentNumber: String(r.instrument),
        recordDate: r.recordDate,
        book: r.book || null,
        page: r.page || null,
        bookType: "OR",
        pageCount: null,
        docType: r.docType,
        grantors: r.name ? [r.name] : [],
        grantees: r.crossName ? [r.crossName] : [],
        consideration: null,
        legalDescriptions: r.legal ? [r.legal] : [],
        source: {
          vendor: "pasco-clerk",
          url: `${baseUrl}/appdot-public-sup-svcs-results-or-instr-detail-v2.asp?tbqs=${r.instrument}`,
          recordTime: r.time,
          firstPartyPairOnly: true,
          dayInstrumentRange: [numbers[0], numbers[numbers.length - 1]],
          capturedAt,
        },
      }));
    return { records, complete: true, expected: records.length };
  };
}
