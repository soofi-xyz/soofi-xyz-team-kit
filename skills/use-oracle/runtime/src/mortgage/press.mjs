/**
 * PRESS public records search (e.g. Burlington County NJ Clerk, press.co.burlington.nj.us/press/clerk/).
 * Free, no account, no CAPTCHA, robots.txt 404; terms are an as-is disclaimer only.
 *
 * "By Document Type" (tab 2) posts the ASP.NET form back with a municipality ("COUNTY WIDE"), one
 * document type and a date range, a page size (100) and a total-records limit (the largest, 2,000).
 * Rows are one per party pair (type, direct party, indirect party, instrument #, recorded, town,
 * block, lot, qualifier, book, page); later pages come from the grid's numbered pager links. The site
 * prints no total, so a window is complete only when every pager page was read and the rows stay
 * under the total-records limit.
 *
 * @module src/mortgage/press
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const PRESS_TOTAL_LIMIT = 2000;
const P = "ctl00$ContentPlaceHolder1$";

const decode = (s) =>
  String(s ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
const clean = (s) => decode(String(s ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/**
 * Every field the browser would send for the form, minus buttons: inputs with their values and each
 * select's selected (or first) option.
 *
 * @param {string} html
 * @returns {[string, string][]}
 */
export function pressFormFields(html) {
  const out = [];
  for (const m of html.matchAll(/<input[^>]*>/g)) {
    const tag = m[0];
    const name = /name="([^"]+)"/.exec(tag)?.[1];
    const type = (/type="([^"]+)"/.exec(tag)?.[1] ?? "text").toLowerCase();
    if (!name || ["submit", "image", "checkbox", "radio", "button"].includes(type)) continue;
    out.push([name, decode(/value="([^"]*)"/.exec(tag)?.[1] ?? "")]);
  }
  for (const m of html.matchAll(/<select[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const sel = /<option[^>]*selected="selected"[^>]*value="([^"]*)"/.exec(m[2]) ?? /<option[^>]*value="([^"]*)"/.exec(m[2]);
    out.push([m[1], decode(sel?.[1] ?? "")]);
  }
  return out;
}

/** @param {string} html */
export function pressRows(html) {
  const out = [];
  for (const m of html.matchAll(/<tr class="(?:itemstyle|altitemstyle)"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const c = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => clean(x[1]));
    if (c.length < 11) continue;
    const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(c[4]);
    out.push({
      docType: c[0],
      direct: c[1],
      indirect: c[2],
      instrument: c[3],
      recordDate: d ? `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : null,
      town: c[5] || null,
      block: c[6] || null,
      lot: c[7] || null,
      qualifier: c[8] || null,
      book: c[9] || null,
      page: c[10] || null,
    });
  }
  return out;
}

/** @param {string} html @returns {{current: number, links: Map<number, string>}} the grid pager */
export function pressPager(html) {
  const footer = /<tr class="footer"[^>]*>([\s\S]*?)<\/tr>/.exec(html)?.[1] ?? "";
  const current = Number(/<span>(\d+)<\/span>/.exec(footer)?.[1] ?? 1);
  const links = new Map();
  for (const m of footer.matchAll(/__doPostBack\(&#39;([^&]+)&#39;,&#39;&#39;\)"[^>]*>(\d+)<\/a>/g)) links.set(Number(m[2]), m[1]);
  return { current, links };
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], municipality?: string,
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number, now?: () => Date}} options
 *   `baseUrl` is the clerk search page, e.g. `https://press.co.burlington.nj.us/press/clerk/ClerkHome.aspx?op=basic`.
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function pressFetcher(options) {
  const url = options.baseUrl;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const delay = options.pageDelayMs ?? 2000;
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
    if (response.status >= 400) throw new Error(`PRESS ${url} returned HTTP ${response.status}`);
    const html = await response.text();
    if (/g-recaptcha|h-captcha|cf-chl|Human Verification/i.test(html)) throw new Error("PRESS: the site showed a human check; stopping");
    return html;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    /** @type {Map<string, ReturnType<typeof pressRows>>} */
    const byInstrument = new Map();
    for (const type of options.docTypes) {
      const form = await call();
      const set = {
        [`${P}ddlMunTab2`]: options.municipality ?? "COUNTY WIDE",
        [`${P}ddlDocTypeTab2`]: type,
        [`${P}txtFromTab2`]: us(from),
        [`${P}txtToTab2`]: us(to),
        [`${P}ddlShowRecTab2`]: "100",
        [`${P}ddlTotalRecTab2`]: String(PRESS_TOTAL_LIMIT),
      };
      const fields = pressFormFields(form);
      if (!fields.some(([k]) => k === `${P}ddlDocTypeTab2`)) return { records: [], complete: false, expected: null };
      let html = await call([...fields.map(([k, v]) => [k, k in set ? set[k] : v]), [`${P}btnSearchTab2`, "Search"]]);
      const rows = pressRows(html);
      for (let pager = pressPager(html); pager.links.has(pager.current + 1); pager = pressPager(html)) {
        const target = pager.links.get(pager.current + 1);
        const fields2 = pressFormFields(html).map(([k, v]) => [k, k === "__EVENTTARGET" ? target : k === "__EVENTARGUMENT" ? "" : v]);
        if (!fields2.some(([k]) => k === "__EVENTTARGET")) fields2.push(["__EVENTTARGET", target], ["__EVENTARGUMENT", ""]);
        const next = await call(fields2);
        if (pressPager(next).current !== pager.current + 1) return { records: [], complete: false, expected: null };
        html = next;
        rows.push(...pressRows(html));
      }
      if (rows.length >= PRESS_TOTAL_LIMIT) return { records: [], complete: false, expected: null };
      for (const r of rows) {
        if (!r.recordDate || r.recordDate < iso(from) || r.recordDate > iso(to) || !r.instrument) return { records: [], complete: false, expected: null };
        byInstrument.set(r.instrument, [...(byInstrument.get(r.instrument) ?? []), r]);
      }
    }
    const capturedAt = now().toISOString();
    const uniq = (a) => [...new Set(a.filter(Boolean))];
    const records = [...byInstrument.entries()].map(([instrument, group]) => {
      const r = group[0];
      return {
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${instrument}`,
        instrumentNumber: instrument,
        recordDate: r.recordDate,
        book: r.book,
        page: r.page,
        bookType: null,
        docTypeCode: r.docType,
        docType: r.docType,
        grantors: uniq(group.map((x) => x.direct)),
        grantees: uniq(group.map((x) => x.indirect)),
        consideration: null,
        legalDescriptions: uniq(group.map((x) => [x.town, x.block && `Block ${x.block}`, x.lot && `Lot ${x.lot}`, x.qualifier && `Qual ${x.qualifier}`].filter(Boolean).join(" "))),
        source: { vendor: "press", documentId: instrument, office: url, capturedAt },
      };
    });
    return { records, complete: true, expected: records.length };
  };
}
