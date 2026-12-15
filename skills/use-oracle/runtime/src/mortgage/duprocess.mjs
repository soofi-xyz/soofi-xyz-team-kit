/**
 * DuProcess Web Inquiry (Mississippi chancery clerks and others) official-records index.
 *
 * The page's own search calls two JSON endpoints with one `criteria_array` query parameter:
 *   - `Home/CriteriaSearchCount` answers `{"Count": N, "Max": M}` (as a JSON string);
 *   - `Home/CriteriaSearch` answers the result rows (at most M).
 * One request pair per instrument-type code and date window. A window is complete only when
 * every code's rows match its own Count and no Count is over Max.
 *
 * The disclaimer is a plain as-is / indemnity notice (approved); no login, no CAPTCHA.
 *
 * @module src/mortgage/duprocess
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";

/**
 * @param {string} instType - One instrument-type code.
 * @param {string} from - MM/DD/YYYY.
 * @param {string} to - MM/DD/YYYY.
 * @returns {Record<string, string | boolean>[]} The page's own criteria array, one entry.
 */
export function duProcessCriteria(instType, from, to) {
  const blank = (names) => Object.fromEntries(names.map((n) => [n, ""]));
  const off = (names) => Object.fromEntries(names.map((n) => [n, false]));
  return [
    {
      direction: "",
      name_direction: true,
      full_name: "",
      file_date_start: from,
      file_date_end: to,
      inst_type: instType,
      ...blank(["inst_book_type_id", "location_id", "book_reel", "page_image"]),
      greater_than_page: false,
      ...blank([
        "inst_num", "description", "consideration_value_min", "consideration_value_max", "parcel_id",
        "legal_section", "legal_township", "legal_range", "legal_square", "subdivision_code", "block", "lot_from",
      ]),
      ...off(["q_ne", "q_nw", "q_se", "q_sw", "q_q_ne", "q_q_nw", "q_q_se", "q_q_sw", "q_q_search_type"]),
      ...blank(["address_street", "address_number", "address_parcel", "address_ppin", "patent_number"]),
    },
  ];
}

/**
 * @param {unknown} body - CriteriaSearchCount answer (a JSON string holding an object).
 * @returns {{count: number, max: number}} Count and cap.
 */
export function parseDuProcessCount(body) {
  const data = typeof body === "string" ? JSON.parse(body) : body;
  if (data?.Error !== undefined) throw new Error(`DuProcess: ${data.Error}`);
  const count = Number(data?.Count);
  const max = Number(data?.Max);
  if (!Number.isInteger(count) || !Number.isInteger(max)) throw new Error("DuProcess: count answer has no Count/Max");
  return { count, max };
}

/**
 * "12/1/2026 10:46:21 AM" -> "2026-12-01".
 *
 * @param {string} value - DuProcess file_date.
 * @returns {string | null} ISO date.
 */
export function duProcessDate(value) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(value ?? ""));
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

/**
 * @param {Record<string, unknown>} row - One CriteriaSearch row.
 * @param {{county: string, state: string, requestIdentifierPrefix: string}} profile
 * @param {string} base - Site root (…/DuProcessWebInquiry).
 * @param {string} capturedAt - ISO time.
 * @returns {Record<string, unknown>} Mortgage index record.
 */
export function duProcessRecord(row, profile, base, capturedAt) {
  const text = (v) => String(v ?? "").trim();
  const legal = [
    text(row.subdivision_name) && `SUBDIVISION ${text(row.subdivision_name).replace(/\s+/g, " ")}`,
    text(row.block) && `BLOCK ${text(row.block)}`,
    text(row.lot_from) && `LOT ${text(row.lot_from)}`,
    text(row.legal_section) && `SECTION ${text(row.legal_section)}`,
    text(row.legal_township) && `TOWNSHIP ${text(row.legal_township)}`,
    text(row.legal_range) && `RANGE ${text(row.legal_range)}`,
    text(row.legal_remarks),
  ].filter(Boolean);
  const pages = Number(row.num_pages);
  return {
    schemaVersion: "elephant.mortgage-index.v1",
    county: profile.county,
    state: profile.state,
    requestIdentifier: `${profile.requestIdentifierPrefix}:${text(row.inst_num) || text(row.gin)}`,
    instrumentNumber: text(row.inst_num) || null,
    recordDate: duProcessDate(row.file_date),
    book: text(row.book_reel) || null,
    page: text(row.page) || null,
    bookType: text(row.book_name) || null,
    pageCount: Number.isFinite(pages) && pages > 0 ? pages : null,
    docType: text(row.instrument_type) || null,
    // The grid shows each side as one joined string; kept whole, not split.
    grantors: text(row.from_party) ? [text(row.from_party)] : [],
    grantees: text(row.to_party) ? [text(row.to_party)] : [],
    consideration: null,
    legalDescriptions: legal.length ? [legal.join(" ")] : [],
    source: { vendor: "duprocess", globalId: text(row.gin), detailUrl: `${base}/Home/Index`, capturedAt },
  };
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number}} options
 *   `baseUrl` is the app root, e.g. https://chancery.lamarcountyms.gov/DuProcessWebInquiry.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function duProcessFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: DuProcess instrument types not set`);
  let calls = 0;
  const getJson = async (endpoint, criteria) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
    const url = new URL(`${base}/Home/${endpoint}`);
    url.searchParams.set("criteria_array", JSON.stringify(criteria));
    url.searchParams.set("user_id", "");
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(120_000),
      headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, accept: "application/json" },
    });
    if (!response.ok) throw new Error(`DuProcess ${endpoint} returned HTTP ${response.status}`);
    return response.json();
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  return async (from, to) => {
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const capturedAt = now().toISOString();
    /** @type {Map<string, Record<string, unknown>>} */
    const byGin = new Map();
    let expected = 0;
    for (const code of options.docTypes) {
      const criteria = duProcessCriteria(code, us(from), us(to));
      const { count, max } = parseDuProcessCount(await getJson("CriteriaSearchCount", criteria));
      if (count > max) return { records: [], complete: false, expected: null };
      if (count === 0) continue;
      const rows = await getJson("CriteriaSearch", criteria);
      if (!Array.isArray(rows)) throw new Error("DuProcess: CriteriaSearch did not answer a list");
      const gins = new Set(rows.map((r) => String(r.gin)));
      if (gins.size !== count) return { records: [], complete: false, expected: null };
      for (const row of rows) {
        const record = duProcessRecord(row, options.profile, base, capturedAt);
        if (!record.recordDate || record.recordDate < lo || record.recordDate > hi) {
          return { records: [], complete: false, expected: null };
        }
        byGin.set(String(row.gin), record);
      }
      expected += count;
    }
    return { records: [...byGin.values()], complete: true, expected };
  };
}
