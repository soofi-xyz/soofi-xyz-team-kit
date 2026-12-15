/**
 * New York City ACRIS (Department of Finance, City Register) through NYC Open Data.
 *
 * The ACRIS website's document search (`a836-acris.nyc.gov/DS/`) is closed to robots by its
 * robots.txt, so it is never read. The City publishes the same index as open data on
 * data.cityofnewyork.us (Socrata), whose robots.txt allows the API:
 *   - Real Property Master  `bnx9-e6tj`: one row per document (type, recorded date, amount, borough)
 *   - Real Property Parties `636b-3b5g`: party 1 (mortgagor) and party 2 (mortgagee) per document
 *   - Real Property Legals  `8h5j-fqxa`: borough/block/lot and street address per document
 * `recorded_borough` on the master row is the office that recorded the document, not where the
 * property is (most documents are e-recorded in Manhattan), so a document belongs to a county when
 * one of its Legals rows is in that borough. A window is read for all boroughs at once: complete
 * only when the master rows read equal the dataset's own count(*) and every document has its
 * Legals. A day is read only once the dataset's `good_through_date` reaches it.
 * Staten Island (Richmond County) records are kept by the Richmond County Clerk, not ACRIS.
 *
 * @module src/mortgage/acris
 */

export const ACRIS_OPEN_DATA = "https://data.cityofnewyork.us";
const MASTER = "bnx9-e6tj";
const PARTIES = "636b-3b5g";
const LEGALS = "8h5j-fqxa";
const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";

/** @param {string} d - YYYYMMDD. @returns {string} YYYY-MM-DD */
const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
/** @param {string} s - SoQL string literal. */
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * The SoQL filter for a set of document types and one inclusive recorded-day range (all boroughs).
 *
 * @param {{docTypes: readonly string[], from: string, to: string}} q
 * @returns {string}
 */
export function acrisWhere(q) {
  return [
    `doc_type in(${q.docTypes.map(lit).join(",")})`,
    `recorded_datetime between ${lit(`${iso(q.from)}T00:00:00`)} and ${lit(`${iso(q.to)}T23:59:59`)}`,
  ].join(" AND ");
}

/**
 * One index record from a master row and its parties and legals.
 *
 * @param {Record<string, string>} m - Master row.
 * @param {Array<Record<string, string>>} parties - Party rows of this document.
 * @param {Array<Record<string, string>>} legals - Legal rows of this document.
 * @param {{county: string, state: string, requestIdentifierPrefix: string}} profile
 * @param {string} capturedAt
 */
export function normalizeAcris(m, parties, legals, profile, capturedAt) {
  const day = (v) => (v ? String(v).slice(0, 10) : null);
  const amount = Number(m.document_amt);
  const names = (type) => [...new Set(parties.filter((p) => p.party_type === type).map((p) => String(p.name ?? "").trim()).filter(Boolean))];
  return {
    schemaVersion: "elephant.mortgage-index.v1",
    county: profile.county,
    state: profile.state,
    requestIdentifier: `${profile.requestIdentifierPrefix}:${m.document_id}`,
    instrumentNumber: m.document_id,
    recordDate: day(m.recorded_datetime),
    book: m.reel_nbr && m.reel_nbr !== "0" ? m.reel_nbr : null,
    page: m.reel_pg && m.reel_pg !== "0" ? m.reel_pg : null,
    docTypeCode: m.doc_type,
    docType: m.doc_type,
    // Party 1 is the mortgagor (borrower), party 2 the mortgagee (lender).
    grantors: names("1"),
    grantees: names("2"),
    consideration: Number.isFinite(amount) && amount > 0 ? amount : null,
    legalDescriptions: legals.map((l) =>
      [`BBL ${l.borough}-${l.block}-${l.lot}`, [l.street_number, l.street_name].filter(Boolean).join(" "), l.unit ? `UNIT ${l.unit}` : ""]
        .filter(Boolean)
        .join(", "),
    ),
    source: {
      vendor: "nyc-acris",
      crfn: m.crfn ?? null,
      documentDate: day(m.document_date),
      goodThrough: day(m.good_through_date),
      parcels: legals.map((l) => ({ borough: l.borough, block: l.block, lot: l.lot })),
      capturedAt,
    },
  };
}

/**
 * @param {{profile: {county: string, state: string, requestIdentifierPrefix: string, acrisBorough?: string},
 *   docTypes: readonly string[], baseUrl?: string, userAgent?: string, fetchImpl?: typeof fetch,
 *   pageDelayMs?: number, pageSize?: number, now?: () => Date}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function acrisFetcher(options) {
  const base = options.baseUrl ?? ACRIS_OPEN_DATA;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 1000;
  const pageSize = options.pageSize ?? 1000;
  const borough = options.profile.acrisBorough;
  if (!borough) throw new Error(`${options.profile.county}: ACRIS borough not set`);
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: ACRIS doc types not set`);
  let first = true;
  const get = async (dataset, params) => {
    if (!first) await new Promise((r) => setTimeout(r, delay));
    first = false;
    const url = `${base}/resource/${dataset}.json?${new URLSearchParams(params)}`;
    const response = await fetchImpl(url, {
      headers: { accept: "application/json", "user-agent": options.userAgent ?? DEFAULT_USER_AGENT },
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new Error(`ACRIS open data ${dataset} returned HTTP ${response.status}`);
    return response.json();
  };
  /** Rows of a child dataset for a list of document ids, in chunks the URL can carry. */
  const children = async (dataset, ids) => {
    /** @type {Map<string, Array<Record<string, string>>>} */
    const by = new Map();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      for (let offset = 0; ; offset += pageSize) {
        const rows = await get(dataset, {
          $where: `document_id in(${chunk.map(lit).join(",")})`,
          $order: "document_id",
          $limit: String(pageSize),
          $offset: String(offset),
        });
        for (const r of rows) by.set(r.document_id, [...(by.get(r.document_id) ?? []), r]);
        if (rows.length < pageSize) break;
      }
    }
    return by;
  };
  return async (from, to) => {
    const [fresh] = await get(MASTER, { $select: "max(good_through_date) as g" });
    const goodThrough = String(fresh?.g ?? "").slice(0, 10);
    if (!goodThrough || iso(to) > goodThrough) return { records: [], complete: false, expected: null };
    const where = acrisWhere({ docTypes: options.docTypes, from, to });
    const [counted] = await get(MASTER, { $select: "count(*) as n", $where: where });
    const all = Number(counted?.n);
    if (!Number.isFinite(all)) return { records: [], complete: false, expected: null };
    /** @type {Map<string, Record<string, string>>} */
    const masters = new Map();
    for (let offset = 0; ; offset += pageSize) {
      const rows = await get(MASTER, { $where: where, $order: "document_id", $limit: String(pageSize), $offset: String(offset) });
      for (const r of rows) masters.set(r.document_id, r);
      if (rows.length < pageSize) break;
    }
    if (masters.size !== all) return { records: [], complete: false, expected: null };
    const legals = await children(LEGALS, [...masters.keys()]);
    // A document not yet given its Legals cannot be placed in a borough: the window is not complete.
    if ([...masters.keys()].some((id) => !legals.get(id)?.length)) return { records: [], complete: false, expected: null };
    const ids = [...masters.keys()].filter((id) => legals.get(id).some((l) => String(l.borough) === String(borough)));
    const parties = await children(PARTIES, ids);
    const capturedAt = now().toISOString();
    const records = ids.map((id) =>
      normalizeAcris(masters.get(id), parties.get(id) ?? [], legals.get(id).filter((l) => String(l.borough) === String(borough)), options.profile, capturedAt),
    );
    const expected = records.length;
    return { records, complete: true, expected };
  };
}
