/**
 * Laserfiche WebLink public search (e.g. Cowlitz County WA Auditor, www.cowlitzinfo.net/WLAudPublic/).
 * Free, no account, no CAPTCHA, robots.txt 404.
 *
 * The site's custom search calls `SearchService.aspx/GetSearchListing` with a Laserfiche search string.
 * The reader lists every recorded document in the window (no type filter, because one document can
 * carry several types such as "AGRMT, ASGREN, DTRUST, FIX"), pages with startIdx/endIdx on the same
 * searchUUID, checks the rows read against the site's hitCount, then keeps documents whose type codes
 * include a wanted one. Before the first search the site sets a cookie on its CookieCheck redirect.
 *
 * @module src/mortgage/laserfiche
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
const PAGE = 200;

/** @param {{metadata?: {name: string, values: string[]}[]}} result */
export function laserficheFields(result) {
  return Object.fromEntries((result.metadata ?? []).map((m) => [m.name, m.values ?? []]));
}

const splitNames = (values) =>
  values
    .flatMap((v) => String(v).split(/,\s(?=[A-Z0-9])/))
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * @param {{baseUrl: string, repo: string, searchPath: string, docTypes: readonly string[],
 *   fields?: {date?: string, type?: string, typeDesc?: string, number?: string, grantor?: string, grantee?: string, parcel?: string},
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number, now?: () => Date}} options
 *   `baseUrl` is the WebLink root (e.g. `https://www.cowlitzinfo.net/WLAudPublic/`); `searchPath` the custom
 *   search page (e.g. `CustomSearch.aspx?SearchName=SearchAuditorsPublicRecords&dbid=0&repo=CCIMAGES`).
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function laserficheFetcher(options) {
  const base = options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 2000;
  const f = {
    date: "Rec Doc Recording Date",
    type: "Rec Doc Document Type",
    typeDesc: "Rec Doc Type Desc",
    number: "Rec Doc AFN",
    grantor: "Rec Doc Grantor",
    grantee: "Rec Doc Grantee",
    parcel: "Rec Doc Parcel",
    ...(options.fields ?? {}),
  };
  const wanted = new Set(options.docTypes.map((x) => x.toUpperCase()));
  /** @type {Map<string, string>} */
  const cookies = new Map();
  let first = true;
  let ready = false;
  const call = async (url, init = {}) => {
    if (!first) await new Promise((r) => setTimeout(r, delay));
    first = false;
    const response = await fetchImpl(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(120_000),
      headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...(init.headers ?? {}) },
    });
    const set = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const c of set) {
      const [pair] = c.split(";");
      const k = pair.indexOf("=");
      if (k > 0) cookies.set(pair.slice(0, k).trim(), pair.slice(k + 1).trim());
    }
    if (response.status >= 400) throw new Error(`Laserfiche ${url} returned HTTP ${response.status}`);
    return response;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    if (!ready) {
      let url = new URL(options.searchPath, base).toString();
      for (let hop = 0; hop < 3; hop += 1) {
        const r = await call(url);
        const loc = r.headers.get("location");
        if (!loc) {
          const html = await r.text();
          if (/g-recaptcha|h-captcha|cf-chl|Human Verification/i.test(html)) throw new Error("Laserfiche: the site showed a human check; stopping");
          break;
        }
        url = new URL(loc, url).toString();
      }
      ready = true;
    }
    const searchSyn = `({[]:[${f.date}]>="${us(from)}", [${f.date}]<="${us(to)}"})`;
    let uuid = "";
    let hitCount = null;
    const results = [];
    for (let start = 0; ; start += PAGE) {
      const r = await call(`${base}SearchService.aspx/GetSearchListing`, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8", "x-requested-with": "XMLHttpRequest" },
        body: JSON.stringify({ repoName: options.repo, searchSyn, searchUuid: uuid, sortColumn: "", startIdx: start, endIdx: start + PAGE, getNewListing: start === 0, sortOrder: 2, displayInGridView: true }),
      });
      const data = (await r.json())?.data;
      if (!data || data.failed || typeof data.hitCount !== "number" || !Array.isArray(data.results)) return { records: [], complete: false, expected: null };
      if (hitCount !== null && data.hitCount !== hitCount) return { records: [], complete: false, expected: hitCount };
      hitCount = data.hitCount;
      uuid = data.searchUUID ?? uuid;
      results.push(...data.results);
      if (results.length >= hitCount || data.results.length === 0) break;
    }
    if (results.length !== hitCount) return { records: [], complete: false, expected: hitCount };
    const capturedAt = now().toISOString();
    const records = [];
    for (const result of results) {
      const m = laserficheFields(result);
      const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(m[f.date]?.[0] ?? "");
      const recordDate = d ? `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : null;
      if (!recordDate || recordDate < iso(from) || recordDate > iso(to)) return { records: [], complete: false, expected: hitCount };
      const codes = (m[f.type] ?? []).flatMap((v) => String(v).split(/,\s*/)).map((x) => x.trim().toUpperCase());
      if (!codes.some((c) => wanted.has(c))) continue;
      const number = m[f.number]?.[0] ?? result.name;
      records.push({
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${number}`,
        instrumentNumber: number,
        recordDate,
        book: null,
        page: null,
        bookType: null,
        docTypeCode: codes.join(", "),
        docType: (m[f.typeDesc] ?? []).join(", ") || codes.join(", "),
        grantors: splitNames(m[f.grantor] ?? []),
        grantees: splitNames(m[f.grantee] ?? []),
        consideration: null,
        legalDescriptions: [],
        parcelIds: (m[f.parcel] ?? []).flatMap((v) => String(v).split(/,\s*/)).filter(Boolean),
        source: { vendor: "laserfiche-weblink", documentId: result.entryId ?? null, office: base, capturedAt },
      });
    }
    return { records, complete: true, expected: records.length };
  };
}
