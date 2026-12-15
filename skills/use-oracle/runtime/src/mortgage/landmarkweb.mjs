/**
 * Pioneer Technology Group / Catalis "LandmarkWeb" official records (`<host>/LandmarkWeb`).
 *
 * The index is searched anonymously, the way the page itself does it:
 *   1. GET the site for its session cookie,
 *   2. POST `Search/SetDisclaimer` (the "Accept" button of the plain as-is disclaimer),
 *   3. POST `Search/DocumentTypeSearch` with the document-type ids and one date range; the HTML that
 *      comes back holds the result columns and the search's own total ("Returned _TOTAL_ records of N"),
 *   4. POST `Search/GetSearchResults` (DataTables server-side paging) until every row is read.
 * One search returns at most `recordCount` (2000) rows, so a window is complete only when the rows
 * read equal N and N is under that cap. Sites with a reCAPTCHA key on the search panel are not read.
 *
 * @module src/mortgage/landmarkweb
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const LANDMARK_RECORD_CAP = 2000;

const decode = (s) =>
  String(s ?? "")
    .replace(/<div class='nameSeperator'><\/div>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t\r]+/g, " ")
    .trim();

/** Strip the page's display prefixes ("nobreak_", "hidden_", "unclickable_", "legalfield_"). */
const clean = (v) => decode(String(v ?? "").replace(/^(?:unclickable_|hidden_|nobreak_|legalfield_)+/g, ""));
const lines = (v) =>
  clean(v)
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * The result columns, in data order, from the DocumentTypeSearch HTML (`<th column="..." class="headerrow ...">`).
 *
 * @param {string} html
 * @returns {string[]} Column names (the placeholder column is "").
 */
export function landmarkColumns(html) {
  return [...html.matchAll(/<th\b([^>]*\bclass="[^"]*\bheaderrow\b[^"]*"[^>]*)>/gi)].map((m) => /\bcolumn="([^"]*)"/i.exec(m[1])?.[1] ?? "");
}

/**
 * The search's own total, from "Returned _TOTAL_ records of N".
 *
 * @param {string} html
 * @returns {number|null}
 */
export function landmarkTotal(html) {
  const m = /records of\s*([\d,]+)/i.exec(html);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

/** @param {string} s - MM/DD/YYYY. @returns {string|null} */
const mdy = (s) => {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s ?? "");
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
};

/**
 * One index record from a GetSearchResults row.
 *
 * @param {Record<string, string>} row
 * @param {string[]} columns
 * @param {{county: string, state: string, requestIdentifierPrefix: string}} profile
 * @param {string} office
 * @param {string} capturedAt
 */
export function normalizeLandmarkRow(row, columns, profile, office, capturedAt) {
  const at = (name) => {
    const i = columns.indexOf(name);
    return i >= 0 ? row[String(i)] : undefined;
  };
  const documentId = /doc_(\d+)/.exec(row.DT_RowId ?? "")?.[1] ?? null;
  const instrument = clean(at("instrumentnumber")) || null;
  const book = clean(at("book")) || null;
  const page = clean(at("page")) || null;
  const id = instrument ?? (book && page ? `${clean(at("booktype"))}${book}-${page}` : documentId);
  return {
    schemaVersion: "elephant.mortgage-index.v1",
    county: profile.county,
    state: profile.state,
    requestIdentifier: `${profile.requestIdentifierPrefix}:${id}`,
    instrumentNumber: instrument,
    recordDate: mdy(clean(at("recorddate"))),
    book,
    page,
    bookType: clean(at("booktype")) || null,
    docTypeCode: clean(at("documenttype")) || null,
    docType: clean(at("documenttype")) || null,
    // "Direct" is the grantor side (the borrower on a mortgage), "Indirect" the grantee (the lender).
    grantors: lines(at("directname")),
    grantees: lines(at("reversename")),
    consideration: null,
    legalDescriptions: lines(at("legal")),
    source: { vendor: "landmarkweb", documentId, office, capturedAt },
  };
}

/**
 * @param {{baseUrl: string, docTypeIds: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number, pageSize?: number, now?: () => Date}} options
 *   `baseUrl` is the site's `.../LandmarkWeb`; `docTypeIds` are the ids of its Document Type list.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function landmarkWebFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 2000;
  const pageSize = options.pageSize ?? 500;
  if (!options.docTypeIds?.length) throw new Error(`${options.profile.county}: LandmarkWeb doc type ids not set`);
  /** @type {Map<string, string>} */
  const cookies = new Map();
  let first = true;
  const call = async (path, form) => {
    if (!first) await new Promise((r) => setTimeout(r, delay));
    first = false;
    const body = form === undefined ? undefined : new URLSearchParams(form).toString();
    const response = await fetchImpl(`${base}${path}`, {
      method: form === undefined ? "GET" : "POST",
      redirect: "follow",
      signal: AbortSignal.timeout(120_000),
      headers: {
        "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(form === undefined ? {} : { "content-type": "application/x-www-form-urlencoded; charset=UTF-8", "x-requested-with": "XMLHttpRequest" }),
      },
      body,
    });
    const set = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const c of set) {
      const [pair] = c.split(";");
      const k = pair.indexOf("=");
      if (k > 0) cookies.set(pair.slice(0, k).trim(), pair.slice(k + 1).trim());
    }
    if (response.status >= 400) throw new Error(`LandmarkWeb ${base}${path} returned HTTP ${response.status}`);
    const text = await response.text();
    if (/g-recaptcha|ReCaptchaSiteKeyV3Active\s*=\s*'True'|cf-chl|Attention Required|Human Verification/i.test(text)) {
      throw new Error("LandmarkWeb: the site showed a human check; stopping");
    }
    return text;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  let ready = false;
  return async (from, to) => {
    if (!ready) {
      await call("/");
      await call("/Search/SetDisclaimer", {});
      ready = true;
    }
    const html = await call("/Search/DocumentTypeSearch", {
      doctype: options.docTypeIds.join(","),
      beginDate: us(from),
      endDate: us(to),
      recordCount: String(LANDMARK_RECORD_CAP),
      exclude: "false",
      ReturnIndexGroups: "false",
      townName: "",
      mobileHomesOnly: "false",
    });
    const total = landmarkTotal(html);
    const columns = landmarkColumns(html);
    if (total === null || !columns.includes("recorddate")) return { records: [], complete: false, expected: null };
    // A window at the cap may be cut short: it is never called complete (split it smaller).
    if (total >= LANDMARK_RECORD_CAP) return { records: [], complete: false, expected: total };
    /** @type {Map<string, object>} */
    const byId = new Map();
    const capturedAt = now().toISOString();
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    for (let start = 0, draw = 1; start < total; start += pageSize, draw += 1) {
      const page = JSON.parse(await call("/Search/GetSearchResults", { draw: String(draw), start: String(start), length: String(pageSize) }));
      if (Number(page.recordsTotal) !== total) return { records: [], complete: false, expected: total };
      const rows = Array.isArray(page.data) ? page.data : [];
      if (!rows.length) break;
      for (const row of rows) {
        const rec = normalizeLandmarkRow(row, columns, options.profile, base, capturedAt);
        if (!rec.recordDate || rec.recordDate < lo || rec.recordDate > hi) return { records: [], complete: false, expected: total };
        byId.set(rec.source.documentId ?? rec.requestIdentifier, rec);
      }
    }
    if (byId.size !== total) return { records: [], complete: false, expected: total };
    return { records: [...byId.values()], complete: true, expected: total };
  };
}
