/**
 * Greenwood County SC Register of Deeds "Document Search" (www.greenwoodsc.gov/docsearchrod).
 *
 * The page is a React app over one JSON endpoint, `asp/webAPI`. A Name search with blank text, only the
 * Mortgages category ticked, and a recorded-date range (both ends inclusive) answers `{totRec, details}`:
 * up to 300 documents a page, paged by `offsetRows`. The category also holds satisfactions, assignments,
 * modifications, releases and UCC papers, so the reader reads every document of the window, checks that the
 * distinct ids equal `totRec` and every date is inside, then keeps the new-mortgage document types.
 * The disclaimer is a plain accuracy notice; no login, no CAPTCHA; robots.txt does not disallow the app.
 *
 * @module src/mortgage/greenwood-docsearch
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const GREENWOOD_PAGE_ROWS = 300;
export const GREENWOOD_KEEP_TYPES = Object.freeze(["Mortgage"]);

/** @param {string} s - "M/D/YYYY" */
const isoOf = (s) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? "").trim());
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
};

/** The request body the page's own Name search sends, for the Mortgages category only. */
export function greenwoodSearchBody(from, to, offsetRows) {
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  return {
    id: -1, offsetRows, fetchRows: GREENWOOD_PAGE_ROWS, action: "getResults", txt: "", isValidIP: false,
    searchType: "Name", exactSearch: false, name2: "", startsWith1: true, startsWith2: true,
    partyDirection1: "Either", partyDirection2: "Either", deeds: false, mortgages: true, plats: false, taxLiens: false,
    fromDate: us(from), toDate: us(to), includePartyName: false, historyText: "",
  };
}

/**
 * @param {{profile: {county: string, state: string, requestIdentifierPrefix: string}, baseUrl?: string,
 *   keepTypes?: readonly string[], userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date,
 *   callDelayMs?: number, maxPages?: number}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function greenwoodDocSearchFetcher(options) {
  const base = (options.baseUrl ?? "https://www.greenwoodsc.gov/docsearchrod").replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const keep = new Set(options.keepTypes ?? GREENWOOD_KEEP_TYPES);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  const maxPages = options.maxPages ?? 20;
  let calls = 0;
  return async (from, to) => {
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const byId = new Map();
    let total = null;
    for (let page = 0; page < maxPages; page += 1) {
      if (calls > 0 && delay > 0) await sleep(delay);
      calls += 1;
      const response = await fetchImpl(`${base}/asp/webAPI`, {
        method: "POST",
        signal: AbortSignal.timeout(180_000),
        headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, "content-type": "application/json" },
        body: JSON.stringify(greenwoodSearchBody(from, to, page * GREENWOOD_PAGE_ROWS)),
      });
      if (!response.ok) throw new Error(`Greenwood webAPI returned HTTP ${response.status}`);
      const data = await response.json();
      if (!data || typeof data.totRec !== "number" || !Array.isArray(data.details)) {
        throw new Error("Greenwood webAPI answered without totRec");
      }
      if (data.errMsg) throw new Error(`Greenwood webAPI: ${data.errMsg}`);
      if (total === null) total = data.totRec;
      if (data.totRec !== total) return { records: [], complete: false, expected: null };
      for (const d of data.details) byId.set(String(d.id), d);
      if (byId.size >= total || data.details.length === 0) break;
    }
    if (byId.size !== total) return { records: [], complete: false, expected: null };
    for (const d of byId.values()) {
      const date = isoOf(d.recorded);
      if (!date || date < lo || date > hi) return { records: [], complete: false, expected: null };
    }
    const capturedAt = now().toISOString();
    const records = [...byId.values()]
      .filter((d) => keep.has(String(d.documentType ?? "").trim()))
      .map((d) => {
        const [book, page] = String(d.bookPage ?? "").split("-");
        return {
          schemaVersion: "elephant.mortgage-index.v1",
          county: options.profile.county,
          state: options.profile.state,
          requestIdentifier: `${options.profile.requestIdentifierPrefix}:${d.instrumentNumber || d.id}`,
          instrumentNumber: d.instrumentNumber || null,
          recordDate: isoOf(d.recorded),
          book: book || null,
          page: page || null,
          bookType: d.volume || null,
          pageCount: Number(d.numPages) > 0 ? Number(d.numPages) : null,
          docType: d.documentType,
          grantors: [...new Set((d.fromNames ?? []).map((n) => n.name).filter(Boolean))],
          grantees: [...new Set((d.toNames ?? []).map((n) => n.name).filter(Boolean))],
          consideration: Number(String(d.amount ?? "").replace(/[$,]/g, "")) || null,
          legalDescriptions: d.legalDescription ? [d.legalDescription] : [],
          source: {
            vendor: "greenwood-docsearch",
            globalId: String(d.id),
            recordedTime: d.recordedTime || null,
            imageUrl: d.imagePath ? `https://www.greenwoodsc.gov/ClerkOfCourtHome/${d.imagePath}` : null,
            detailUrl: `${base}/`,
            capturedAt,
          },
        };
      });
    return { records, complete: true, expected: records.length };
  };
}
