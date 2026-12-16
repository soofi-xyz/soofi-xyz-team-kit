/**
 * BIS (Business Information Systems) county land records, Kentucky layout (`<host>/landrecords/index.php`,
 * e.g. fayettedeeds.com). Free search, no account, no disclaimer step.
 *
 * The page's "Search" does one POST back to index.php with the record-date range, every instrument
 * group checkbox (the page's own script ticks them all before sending) and the wanted instrument types
 * (`instDocType[$k][<code>]`, names literal). The answer holds every row in one table, one row per
 * document, and says "Record Count: N". The site stops at 1,000 records, so a window is complete only
 * when the rows read equal N, N is under 1,000 and every row is inside the window.
 *
 * @module src/mortgage/bis
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const BIS_RECORD_CAP = 1000;

const text = (s) =>
  String(s ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t\r]+/g, " ")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

/** @param {string} html @returns {[string, string][]} the instrument group checkboxes (name, value) */
export function bisGroupBoxes(html) {
  return [...html.matchAll(/<input[^>]*type="checkbox"[^>]*name="(instType\[[^"]*)"[^>]*value="([^"]*)"/g)].map((m) => [m[1], m[2]]);
}

/** @param {string} html @returns {number|null} */
export function bisRecordCount(html) {
  const m = /Record Count:\s*(\d+)/.exec(html);
  return m ? Number(m[1]) : null;
}

/**
 * The result rows (`<tr id="<instrument>">`): book/page, date, grantors, grantees, type, legal, cross refs, consideration.
 *
 * @param {string} html
 */
export function bisRows(html) {
  const body = html.slice(html.indexOf("<tbody"));
  const out = [];
  for (const m of body.matchAll(/<tr id="(\d+)"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
    if (cells.length < 9) continue;
    const [, bookPage, date, grantors, grantees, type, legal, , consideration] = cells;
    const bp = /(\d+)\s*\/\s*(\d+)/.exec(text(bookPage).join(" "));
    const d = /(\d{4})\/(\d{2})\/(\d{2})/.exec(text(date).join(" "));
    const amount = Number(text(consideration).join("").replace(/[$,]/g, ""));
    out.push({
      instrument: m[1],
      book: bp?.[1] ?? null,
      page: bp?.[2] ?? null,
      recordDate: d ? `${d[1]}-${d[2]}-${d[3]}` : null,
      grantors: text(grantors),
      grantees: text(grantees),
      docType: text(type).join(" "),
      legal: text(legal),
      consideration: Number.isFinite(amount) && amount > 0 ? amount : null,
    });
  }
  return out;
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number, now?: () => Date}} options
 *   `baseUrl` is the site's `.../landrecords/index.php`; `docTypes` are its instrument type codes.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function bisKentuckyFetcher(options) {
  const url = options.baseUrl;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 2000;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: BIS doc types not set`);
  /** @type {Map<string, string>} */
  const cookies = new Map();
  let first = true;
  const call = async (form) => {
    if (!first) await new Promise((r) => setTimeout(r, delay));
    first = false;
    const response = await fetchImpl(url, {
      method: form ? "POST" : "GET",
      signal: AbortSignal.timeout(120_000),
      headers: {
        "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
        referer: url,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const set = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const c of set) {
      const [pair] = c.split(";");
      const k = pair.indexOf("=");
      if (k > 0) cookies.set(pair.slice(0, k).trim(), pair.slice(k + 1).trim());
    }
    if (response.status >= 400) throw new Error(`BIS ${url} returned HTTP ${response.status}`);
    const html = await response.text();
    if (/g-recaptcha|h-captcha|cf-chl|Human Verification/i.test(html)) throw new Error("BIS: the site showed a human check; stopping");
    return html;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    const page = await call();
    const groups = bisGroupBoxes(page);
    if (!groups.length) return { records: [], complete: false, expected: null };
    const form = [
      ["searchType", "davidson"],
      ["show_pick_list", "off"],
      ["party_type", ""],
      ["search_type", "Both"],
      ["start_date", us(from)],
      ["end_date", us(to)],
      ["InstGroupSelect", "DocType"],
      ...groups,
      ...options.docTypes.map((c) => [`instDocType[$k][${c}]`, c]),
    ];
    const html = await call(form);
    const total = bisRecordCount(html);
    if (total === null || total >= BIS_RECORD_CAP) return { records: [], complete: false, expected: total };
    const rows = bisRows(html);
    if (rows.length !== total || rows.some((r) => !r.recordDate || r.recordDate < iso(from) || r.recordDate > iso(to))) {
      return { records: [], complete: false, expected: total };
    }
    const capturedAt = now().toISOString();
    const records = rows.map((r) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.instrument}`,
      instrumentNumber: r.instrument,
      recordDate: r.recordDate,
      book: r.book,
      page: r.page,
      bookType: null,
      docTypeCode: r.docType || null,
      docType: r.docType || null,
      grantors: r.grantors,
      grantees: r.grantees,
      consideration: r.consideration,
      legalDescriptions: r.legal,
      source: { vendor: "bis", documentId: r.instrument, office: url, capturedAt },
    }));
    return { records, complete: true, expected: total };
  };
}
