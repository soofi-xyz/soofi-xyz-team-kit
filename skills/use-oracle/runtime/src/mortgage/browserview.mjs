/**
 * BrowserView (NewVision Systems) official-records index: one JSON POST per date window.
 *
 * `POST {baseUrl}/api/search` with `{DocTypes, FromDate, ToDate}` returns one row per
 * party (D = direct, R = reverse), so a document appears once per party. Each row carries
 * `_total_rows`, the portal's own count of party rows for the search; a window is complete
 * only when every party row arrived. Rows are grouped by `doc_id` into one record per
 * document, and `expected` is the number of distinct documents.
 *
 * Sites that set `encryptData` in `api/search/clientinfo` encrypt the search fields in the
 * browser; this fetcher refuses them instead of reproducing that step.
 */

const DEFAULT_USER_AGENT = "prism-oracle-mortgage-index/1.0 (public records research)";

/**
 * @param {Array<Record<string, unknown>>} rows - Party rows of one document.
 * @param {{county: string, state: string, requestIdentifierPrefix: string, baseUrl: string}} profile
 * @param {string} capturedAt - ISO time of capture.
 * @returns {Record<string, unknown>} One elephant.mortgage-index.v1 record.
 */
export function normalizeBrowserViewDocument(rows, profile, capturedAt) {
  const first = rows[0];
  const names = (code) => [...new Set(rows.filter((r) => r.party_code === code).map((r) => String(r.party_name ?? "").trim()).filter(Boolean))];
  const fileNum = String(first.file_num ?? "").trim();
  const date = /^(\d{4}-\d{2}-\d{2})/.exec(String(first.rec_date ?? ""));
  const legals = [...new Set(rows.map((r) => String(r.legal_1 ?? "").trim()).filter(Boolean))];
  return {
    schemaVersion: "elephant.mortgage-index.v1",
    county: profile.county,
    state: profile.state,
    requestIdentifier: `${profile.requestIdentifierPrefix}:${fileNum || first.doc_id}`,
    instrumentNumber: fileNum || null,
    recordDate: date ? date[1] : null,
    book: first.book == null ? null : String(first.book),
    page: first.page == null ? null : String(first.page),
    bookType: null,
    pageCount: null,
    docType: first.doc_type ?? null,
    grantors: names("D"),
    grantees: names("R"),
    consideration: null,
    legalDescriptions: legals,
    source: {
      vendor: "browserview",
      docId: first.doc_id ?? null,
      docStatus: first.doc_status ?? null,
      capturedAt,
    },
  };
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: object,
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function browserViewFetcher(options) {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const headers = { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, accept: "application/json" };
  let checked = false;
  return async (from, to) => {
    if (!checked) {
      const info = await fetchImpl(`${baseUrl}/api/search/clientinfo`, { headers, signal: AbortSignal.timeout(60_000) });
      if (info.status >= 400) throw new Error(`BrowserView clientinfo returned HTTP ${info.status}`);
      const body = await info.json();
      if ((Number(body.encryptData) === 1 || body.encryptData === true) && !options.encryptsInBrowser) {
        throw new Error("BrowserView site encrypts search fields in the browser; not supported");
      }
      checked = true;
    }
    const response = await fetchImpl(`${baseUrl}/api/search`, {
      method: "POST",
      signal: AbortSignal.timeout(180_000),
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ DocTypes: options.docTypes.join(","), FromDate: from, ToDate: to, MaxRows: 0, RowsPerPage: 0, StartRow: 0 }),
    });
    if (response.status >= 400) throw new Error(`BrowserView search returned HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) return { records: [], complete: false, expected: null };
    if (rows.length === 0) return { records: [], complete: true, expected: 0 };
    const total = Number(rows[0]._total_rows);
    // Every party row must be here, or the window is not complete.
    if (!Number.isFinite(total) || rows.length < total) return { records: [], complete: false, expected: null };
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const wanted = new Set(options.docTypes);
    const byDoc = new Map();
    for (const row of rows) {
      const day = String(row.rec_date ?? "").slice(0, 10);
      if (day < lo || day > hi || !wanted.has(row.doc_type)) return { records: [], complete: false, expected: null };
      const list = byDoc.get(row.doc_id) ?? [];
      list.push(row);
      byDoc.set(row.doc_id, list);
    }
    const capturedAt = now().toISOString();
    const records = [...byDoc.values()].map((list) => normalizeBrowserViewDocument(list, options.profile, capturedAt));
    return { records, complete: true, expected: byDoc.size };
  };
}

/**
 * A fetch for BrowserView sites that encrypt search fields (Polk FL): every request runs in the
 * operator's own Chrome tab (real-browser-session). For `api/search` the page's own
 * `documentService.Encrypt` (its JSEncrypt with the site's key) encrypts DocTypes, FromDate and
 * ToDate exactly as the site's search button does; the answer is the same plain JSON row list.
 *
 * @param {any} page - puppeteer Page already open on the site.
 * @returns {typeof fetch}
 */
export function browserViewPageFetch(page) {
  return /** @type {any} */ (async (url, init = {}) => {
    const result = await page.evaluate(
      async ({ url, method, body }) => {
        let payload = body;
        if (method === "POST" && /\/api\/search$/.test(url)) {
          // @ts-ignore angular is the page's own global
          const ds = angular.element(document.body).injector().get("documentService");
          const plain = JSON.parse(body);
          payload = JSON.stringify({
            Party: "",
            DocTypes: ds.Encrypt(plain.DocTypes),
            FromDate: ds.Encrypt(plain.FromDate),
            ToDate: ds.Encrypt(plain.ToDate),
            MaxRows: 0,
            RowsPerPage: 0,
            StartRow: 0,
          });
        }
        const r = await fetch(url, {
          method,
          credentials: "include",
          headers: { accept: "application/json", ...(payload ? { "content-type": "application/json;charset=UTF-8" } : {}) },
          body: payload,
        });
        return { status: r.status, text: await r.text() };
      },
      { url: String(url), method: init.method ?? "GET", body: init.body ?? undefined },
    );
    return {
      status: result.status,
      headers: { get: () => null },
      text: async () => result.text,
      json: async () => JSON.parse(result.text),
    };
  });
}

