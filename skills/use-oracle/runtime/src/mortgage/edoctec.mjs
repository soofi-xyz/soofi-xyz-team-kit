/**
 * eDocTec "Public Records" county clerk index (`https://www.edoctecinc.com/<County>PublicRecords`).
 *
 * The index is free to search with no account (sign-in only buys document copies). The reader does
 * what the Advanced Search page does:
 *   1. GET `Search/AdvanceSearch` for the session cookie, the anti-forgery token and the Document Type
 *      list (id -> name),
 *   2. POST `Search/AdvanceSearch` with one date range, all document types and 200 rows a page,
 *   3. GET `Search/AdvancePagedSearch?page=N` for the next pages.
 * The page reports its own totals ("N Documents", "M Total Records", "Page x of y"). A window is
 * complete only when every row is read, the rows equal M and the distinct instruments equal N. The
 * whole day is read, then the mortgage types are kept by name, so a type missing from the profile
 * never makes a window look complete with fewer documents.
 * Each result row is one party of one instrument; rows are grouped back into one record per instrument.
 * `DateTo` does not include its own day, so the search is sent with the day after the window.
 *
 * @module src/mortgage/edoctec
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
const PAGE_SIZE = 200;

const decode = (s) =>
  String(s ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t\r]+/g, " ")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .join("\n");

/**
 * The Document Type list of the Advanced Search form.
 *
 * @param {string} html
 * @returns {Map<string, string>} id -> name
 */
export function edoctecDocTypes(html) {
  const i = html.indexOf('id="InstrumentTypeID"');
  if (i < 0) return new Map();
  const s = html.slice(i, html.indexOf("</select>", i));
  return new Map([...s.matchAll(/<option value="(\d+)"[^>]*>([^<]*)/g)].map((m) => [m[1], decode(m[2])]));
}

/**
 * The search's own totals.
 *
 * @param {string} html
 * @returns {{documents: number, rows: number, page: number, pages: number}|null}
 */
export function edoctecTotals(html) {
  const d = /(\d[\d,]*)\s*Documents\s*</.exec(html);
  const r = /(\d[\d,]*)\s*Total Records\s*</.exec(html);
  const p = /Page\s+(\d+)\s+of\s+(\d+)/.exec(html);
  if (!d || !r) return null;
  const n = (x) => Number(x.replace(/,/g, ""));
  return { documents: n(d[1]), rows: n(r[1]), page: p ? Number(p[1]) : 1, pages: p ? Number(p[2]) : 1 };
}

/**
 * The result rows of one page.
 *
 * @param {string} html
 * @returns {{instrument: string, filed: string, book: string, page: string, partyType: string, name: string, docType: string, legal: string[], pages: string}[]}
 */
export function edoctecRows(html) {
  const out = [];
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (!/ViewDetails\?instrumentNo=/.test(m[1])) continue;
    const cells = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
    if (cells.length < 9) continue;
    const t = cells.map(decode);
    out.push({ instrument: t[0], filed: t[1], book: t[2], page: t[3], partyType: t[4], name: t[5], docType: t[6], legal: t[7] ? t[7].split("\n") : [], pages: t[8] });
  }
  return out;
}

/** @param {string} s - MM/DD/YYYY. @returns {string|null} */
const mdy = (s) => {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s ?? "");
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
};

/**
 * One index record per instrument from its party rows.
 *
 * @param {ReturnType<typeof edoctecRows>} rows - all rows of one instrument
 * @param {{county: string, state: string, requestIdentifierPrefix: string}} profile
 * @param {string} office
 * @param {string} capturedAt
 */
export function normalizeEdoctec(rows, profile, office, capturedAt) {
  const r = rows[0];
  const names = (type) => [...new Set(rows.filter((x) => x.partyType.toLowerCase() === type).map((x) => x.name))];
  return {
    schemaVersion: "elephant.mortgage-index.v1",
    county: profile.county,
    state: profile.state,
    requestIdentifier: `${profile.requestIdentifierPrefix}:${r.instrument}`,
    instrumentNumber: r.instrument,
    recordDate: mdy(r.filed),
    book: r.book || null,
    page: r.page || null,
    bookType: null,
    docTypeCode: r.docType || null,
    docType: r.docType || null,
    grantors: names("grantor"),
    grantees: names("grantee"),
    consideration: null,
    legalDescriptions: [...new Set(rows.flatMap((x) => x.legal))],
    source: { vendor: "edoctec", documentId: r.instrument, office, capturedAt },
  };
}

/**
 * @param {{baseUrl: string, docTypeIds: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number, now?: () => Date}} options
 *   `baseUrl` is the site's `.../<County>PublicRecords`; `docTypeIds` are ids of its Document Type list.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function edoctecFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 2000;
  if (!options.docTypeIds?.length) throw new Error(`${options.profile.county}: eDocTec doc type ids not set`);
  /** @type {Map<string, string>} */
  const cookies = new Map();
  let first = true;
  const call = async (path, form) => {
    if (!first) await new Promise((r) => setTimeout(r, delay));
    first = false;
    const response = await fetchImpl(`${base}${path}`, {
      method: form === undefined ? "GET" : "POST",
      redirect: "follow",
      signal: AbortSignal.timeout(120_000),
      headers: {
        "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(form === undefined ? {} : { "content-type": "application/x-www-form-urlencoded" }),
      },
      body: form === undefined ? undefined : new URLSearchParams(form).toString(),
    });
    const set = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const c of set) {
      const [pair] = c.split(";");
      const k = pair.indexOf("=");
      if (k > 0) cookies.set(pair.slice(0, k).trim(), pair.slice(k + 1).trim());
    }
    if (response.status >= 400) throw new Error(`eDocTec ${base}${path} returned HTTP ${response.status}`);
    const text = await response.text();
    if (/g-recaptcha|h-captcha|cf-chl|Attention Required|Human Verification/i.test(text)) throw new Error("eDocTec: the site showed a human check; stopping");
    if (/Account\/Login\?ReturnUrl/i.test(response.url ?? "")) throw new Error("eDocTec: the search now asks for a login; stopping");
    return text;
  };
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const nextDay = (d) => {
    const t = new Date(`${iso(d)}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() + 1);
    return t.toISOString().slice(0, 10);
  };
  return async (from, to) => {
    const form = await call("/Search/AdvanceSearch");
    const token = /name="__RequestVerificationToken" type="hidden" value="([^"]+)"/.exec(form)?.[1];
    const types = edoctecDocTypes(form);
    if (!token || !types.size) return { records: [], complete: false, expected: null };
    const wanted = new Set(options.docTypeIds.map((id) => types.get(String(id))).filter(Boolean));
    if (wanted.size !== new Set(options.docTypeIds).size) throw new Error(`${options.profile.county}: eDocTec doc type id not on the site's list`);
    let html = await call("/Search/AdvanceSearch", {
      __RequestVerificationToken: token,
      DateFrom: iso(from),
      DateTo: nextDay(to),
      FirstName: "",
      LastName: "",
      PartyTypeID: "0",
      InstrumentNo: "",
      InstrumentTypeID: "",
      LegalDescription: "",
      BookVolume: "",
      PageLine: "",
      PageSize: String(PAGE_SIZE),
    });
    const capturedAt = now().toISOString();
    if (/No (?:records|results) found/i.test(html) && !edoctecTotals(html)) return { records: [], complete: true, expected: 0 };
    const totals = edoctecTotals(html);
    if (!totals) return { records: [], complete: false, expected: null };
    const rows = [];
    for (let page = 1; ; page += 1) {
      const t = edoctecTotals(html);
      if (!t || t.page !== page || t.rows !== totals.rows || t.documents !== totals.documents) return { records: [], complete: false, expected: totals.documents };
      rows.push(...edoctecRows(html));
      if (page >= t.pages) break;
      html = await call(`/Search/AdvancePagedSearch?page=${page + 1}`);
    }
    if (rows.length !== totals.rows) return { records: [], complete: false, expected: totals.documents };
    /** @type {Map<string, typeof rows>} */
    const byInstrument = new Map();
    const lo = iso(from);
    const hi = iso(to);
    for (const row of rows) {
      const d = mdy(row.filed);
      if (!d || d < lo || d > hi) return { records: [], complete: false, expected: totals.documents };
      byInstrument.set(row.instrument, [...(byInstrument.get(row.instrument) ?? []), row]);
    }
    if (byInstrument.size !== totals.documents) return { records: [], complete: false, expected: totals.documents };
    const records = [...byInstrument.values()].filter((g) => wanted.has(g[0].docType)).map((g) => normalizeEdoctec(g, options.profile, base, capturedAt));
    return { records, complete: true, expected: records.length };
  };
}
