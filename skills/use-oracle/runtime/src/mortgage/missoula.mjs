/**
 * Missoula County MT Clerk & Recorder "Land Research" (gis.missoulacounty.us/research).
 *
 * The page's own Advanced search calls a public JSON endpoint with no account or key:
 *   GET ResearchAPI/api/ResearchAPI/GetRecordsByAdvanced/?recname=&docCode=<code>&startdate=MMDDYYYY&enddate=MMDDYYYY
 * It answers an array of documents, one document type per call, at most 500 rows and no paging. So a
 * window is complete only when every type's answer is under 500 rows and every row is inside the window.
 *
 * @module src/mortgage/missoula
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const MISSOULA_ROW_CAP = 500;

const split = (s) =>
  String(s ?? "")
    .split("|")
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * @param {Record<string, any>} row - one element of the GetRecordsByAdvanced answer
 * @param {{county: string, state: string, requestIdentifierPrefix: string}} profile
 * @param {string} office
 * @param {string} capturedAt
 */
export function normalizeMissoula(row, profile, office, capturedAt) {
  const instrument = row.DocumentTitle || row.DocumentNumber || null;
  return {
    schemaVersion: "elephant.mortgage-index.v1",
    county: profile.county,
    state: profile.state,
    requestIdentifier: `${profile.requestIdentifierPrefix}:${instrument ?? row.DocumentId}`,
    instrumentNumber: instrument,
    recordDate: /^\d{4}-\d{2}-\d{2}/.exec(row.DateFiled ?? "")?.[0] ?? null,
    book: row.Book || null,
    page: row.Page || null,
    bookType: row.BookType || null,
    docTypeCode: row.DocumentType || null,
    docType: row.DocumentTypeDesc || row.DocumentType || null,
    grantors: split(row.Grantor),
    grantees: split(row.Grantee),
    consideration: null,
    legalDescriptions: [row.DocumentLegalSummary, row.LegalRemarks].map((x) => String(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean),
    parcelId: row.Parcel || null,
    source: { vendor: "missoula-research", documentId: row.DocumentId ?? null, office, capturedAt },
  };
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number, now?: () => Date}} options
 *   `baseUrl` is `https://gis.missoulacounty.us/ResearchAPI/api/ResearchAPI`.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function missoulaFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 2000;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: Missoula doc types not set`);
  let first = true;
  const mdy = (d) => `${d.slice(4, 6)}${d.slice(6, 8)}${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    /** @type {Map<string, object>} */
    const byId = new Map();
    const capturedAt = now().toISOString();
    for (const code of options.docTypes) {
      if (!first) await new Promise((r) => setTimeout(r, delay));
      first = false;
      const url = `${base}/GetRecordsByAdvanced/?recname=&docCode=${encodeURIComponent(code)}&startdate=${mdy(from)}&enddate=${mdy(to)}`;
      const response = await fetchImpl(url, { headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, accept: "application/json" }, signal: AbortSignal.timeout(120_000) });
      if (response.status >= 400) throw new Error(`Missoula ${url} returned HTTP ${response.status}`);
      const rows = await response.json();
      if (!Array.isArray(rows)) return { records: [], complete: false, expected: null };
      // The endpoint stops at 500 rows without saying so: a full answer may be cut short.
      if (rows.length >= MISSOULA_ROW_CAP) return { records: [], complete: false, expected: null };
      for (const row of rows) {
        const rec = normalizeMissoula(row, options.profile, base, capturedAt);
        if (!rec.recordDate || rec.recordDate < iso(from) || rec.recordDate > iso(to) || rec.docTypeCode !== code) {
          return { records: [], complete: false, expected: null };
        }
        byId.set(rec.source.documentId ?? rec.requestIdentifier, rec);
      }
    }
    return { records: [...byId.values()], complete: true, expected: byId.size };
  };
}
