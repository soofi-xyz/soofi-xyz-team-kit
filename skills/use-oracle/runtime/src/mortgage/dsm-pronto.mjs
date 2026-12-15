/**
 * Data Systems Management "ProntoRecInq" land-records inquiry (rec.dsmgov.com, Mississippi chancery clerks).
 *
 * The page is a Sencha app whose searches are one JSON GET to `/pri?action=getRecs&client=<id>` with
 * the form's fields. A search by one instrument type (`isinst`) and a date range on the index's
 * instrument date (`dateradio=1`, the only date besides "last updated") answers `{recs, totalCount}`,
 * paged with `start`/`limit`. From and To are both inclusive days. Each type's rows must equal its
 * `totalCount`. No login for the index; the disclaimer is an as-is / hold-harmless notice. robots.txt is 404.
 *
 * @module src/mortgage/dsm-pronto
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const DSM_PAGE_SIZE = 500;

const clean = (value) =>
  String(value ?? "")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** @param {string} list - "A</br>B" as the inquiry lists parties. @returns {string[]} */
export function splitDsmParties(list) {
  return [...new Set(String(list ?? "").split(/<\/?br\s*\/?>/i).map(clean).filter(Boolean))];
}

/**
 * @param {{baseUrl?: string, clientId: string, docTypes: readonly string[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number, maxPages?: number}} options
 *   `docTypes` are the inquiry's own instrument names of new loans (e.g. "Deed of Trust").
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function dsmProntoFetcher(options) {
  const base = (options.baseUrl ?? "https://rec.dsmgov.com").replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  const maxPages = options.maxPages ?? 20;
  if (!options.clientId || !options.docTypes?.length) {
    throw new Error(`${options.profile.county}: DSM client id and instrument types not set`);
  }
  let calls = 0;
  const search = async (type, from, to, start) => {
    if (calls > 0 && delay > 0) await sleep(delay);
    calls += 1;
    const url = new URL(`${base}/pri`);
    for (const [k, v] of [
      ["start", String(start)],
      ["page", String(Math.floor(start / DSM_PAGE_SIZE) + 1)],
      ["isgrlname", ""],
      ["ggrb", "B"],
      ["INQNAMMOD", "0"],
      ["issection", ""],
      ["istownship", ""],
      ["isrange", ""],
      ["issubdivision", ""],
      ["islot", ""],
      ["isblock", ""],
      ["isvolume", ""],
      ["isinst", type],
      ["isbook", ""],
      ["ispage", ""],
      ["isfrom", `${from}T00:00:00`],
      ["isto", `${to}T00:00:00`],
      ["dateradio", "1"],
      ["action", "getRecs"],
      ["completedOnly", "true"],
      ["limit", String(DSM_PAGE_SIZE)],
      ["client", String(options.clientId)],
    ]) {
      url.searchParams.set(k, v);
    }
    const response = await fetchImpl(url.toString(), {
      signal: AbortSignal.timeout(120_000),
      headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, accept: "application/json" },
    });
    if (!response.ok) throw new Error(`DSM ${url.pathname} returned HTTP ${response.status}`);
    const body = await response.json();
    if (!body?.success || !Array.isArray(body.recs) || !Number.isFinite(Number(body.totalCount))) {
      throw new Error("DSM answered without recs and totalCount");
    }
    return { recs: body.recs, total: Number(body.totalCount) };
  };
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

  return async (from, to) => {
    const lo = iso(from);
    const hi = iso(to);
    const rows = new Map();
    let expected = 0;
    for (const type of options.docTypes) {
      let total = null;
      const seen = new Map();
      for (let page = 0; total === null || seen.size < total; page += 1) {
        if (page >= maxPages) return { records: [], complete: false, expected: null };
        const answer = await search(type, lo, hi, page * DSM_PAGE_SIZE);
        if (total !== null && answer.total !== total) return { records: [], complete: false, expected: null };
        total = answer.total;
        if (answer.recs.length === 0) break;
        for (const rec of answer.recs) seen.set(String(rec.index_id), rec);
      }
      if (seen.size !== total) return { records: [], complete: false, expected: null };
      for (const rec of seen.values()) {
        // The instrument date is local midnight sent as UTC (06:00Z or 05:00Z): its first ten characters are the day.
        const day = String(rec.instrument_date ?? "").slice(0, 10);
        if (!day || day < lo || day > hi || clean(rec.index_instrument) !== type) {
          return { records: [], complete: false, expected: null };
        }
        rows.set(String(rec.index_id), rec);
      }
      expected += total;
    }
    if (rows.size !== expected) return { records: [], complete: false, expected: null };
    const capturedAt = now().toISOString();
    const records = [...rows.values()].map((rec) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${rec.index_id}`,
      instrumentNumber: String(rec.index_id),
      recordDate: String(rec.instrument_date).slice(0, 10),
      book: rec.index_book != null ? String(rec.index_book) : null,
      page: rec.index_page != null ? String(rec.index_page) : null,
      bookType: clean(rec.index_volume) || null,
      pageCount: Number.isFinite(Number(rec.page_count)) && Number(rec.page_count) > 0 ? Number(rec.page_count) : null,
      docType: clean(rec.index_instrument),
      grantors: splitDsmParties(rec.list_grantors),
      grantees: splitDsmParties(rec.list_grantees),
      consideration: null,
      legalDescriptions: [],
      source: {
        vendor: "dsm-pronto",
        globalId: String(rec.index_id),
        detailUrl: `${base}/?client=${options.clientId}`,
        capturedAt,
      },
    }));
    return { records, complete: true, expected };
  };
}
