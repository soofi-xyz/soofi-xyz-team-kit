/**
 * Tyler EagleWeb (classic `/recorder/web` + `/eagleweb`) official-records index.
 *
 * The site's own "Public Login" button (no account) opens a session; a document search posts
 * doc-type codes and one record-date range to `eagleweb/docSearchPOST.jsp`, which redirects to
 * `docSearchResults.jsp?searchId=N`. Results come 100 per page with "N items found"; a window
 * is complete only when every one of the N rows was read.
 *
 * Only for sites whose disclaimer is a plain no-warranty notice. Tyler Self-Service sites
 * (`/web/user/disclaimer` with an indemnity clause) are a different product and not handled.
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "prism-oracle-mortgage-index/1.0 (public records research)";

const decode = (s) =>
  String(s)
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/**
 * @param {string} html - One results page.
 * @returns {{total: number|null, rows: Array<{node: string, docType: string, docNumber: string, recordDate: string|null, grantor: string, grantee: string}>}}
 */
export function parseEagleWebResults(html) {
  const found = /([\d,]+) items? found/i.exec(html);
  const none = /No results found|0 items found/i.test(html);
  const one = /\bOne item found/i.test(html);
  const total = found ? Number(found[1].replace(/,/g, "")) : one ? 1 : none ? 0 : null;
  const rows = [];
  const body = /<table[^>]*id="searchResultsTable"[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/i.exec(html)?.[1] ?? html;
  // Result rows are the top-level odd/even rows; some sites nest a small table inside the summary cell.
  const chunks = body.split(/<tr class="(?:odd|even)"[^>]*>/i).slice(1);
  for (const chunk of chunks) {
    const node = /viewDoc\.jsp\?node=([^'"&]+)/.exec(chunk)?.[1];
    if (!node) continue;
    const firstCell = /<td[^>]*>([\s\S]*?)<\/td>/i.exec(chunk)?.[1] ?? "";
    const [docType, docNumber] = firstCell.split(/<br\s*\/?>/i).map(decode);
    const date = /(\d{2})\/(\d{2})\/(\d{4})/.exec(chunk) ?? javaDate(chunk);
    const side = (label) => {
      const m = new RegExp(`${label}:\\s*(?:</b>)?\\s*(?:<b>)?([\\s\\S]*?)(?:</b>|<br|</td>|</a>)`, "i").exec(chunk);
      return m ? decode(m[1]) : "";
    };
    const legal = /<td[^>]*valign="top">((?:(?!Grantor)[\s\S])*?)<\/td>\s*<\/tr>\s*<\/table>/i.exec(chunk)?.[1];
    rows.push({
      node,
      docType: docType ?? "",
      docNumber: docNumber ?? "",
      recordDate: date ? `${date[3]}-${date[1]}-${date[2]}` : null,
      grantor: side("Grantor"),
      grantee: side("Grantee"),
      legal: legal ? decode(legal) : "",
    });
  }
  return { total, rows };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Some sites print the date as Java does: "Tue Dec 01 07:43:48 CST 2026".
 *
 * @param {string} text
 * @returns {string[] | null} Same shape as the MM/DD/YYYY match: [whole, MM, DD, YYYY].
 */
function javaDate(text) {
  const m = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{2}) \d{2}:\d{2}:\d{2} [A-Z]{2,4} (\d{4})\b/.exec(text);
  if (!m) return null;
  return [m[0], String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0"), m[2], m[3]];
}

/**
 * Sites name the record-date fields differently (RecDateID, RecordingDateID, recordingDateID).
 *
 * @param {string} html - The eagleweb/docSearch.jsp page.
 * @returns {{start: string, end: string, hidden: Array<[string, string]>}}
 */
export function readSearchForm(html) {
  const names = [...html.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
  const start =
    names.find((n) => /^rec\w*IDStart$/i.test(n)) ?? names.find((n) => /^FilingDate(ID)?Start$/i.test(n)) ?? "RecDateIDStart";
  const end = start.replace(/Start$/, "End");
  const hidden = [...html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)]
    .map((m) => [/name="([^"]+)"/.exec(m[0])?.[1], /value="([^"]*)"/.exec(m[0])?.[1] ?? ""])
    .filter(([n]) => n && !/^__search_select$/.test(n));
  return { start, end, hidden: /** @type {Array<[string, string]>} */ (hidden) };
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, pageDelayMs?: number}} options
 *   `baseUrl` is the recorder root that holds `web/` and `eagleweb/` (e.g. https://x/recorder).
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function eagleWebFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const origin = new URL(base).origin;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: EagleWeb doc types not set`);
  const jar = new CookieJar();
  let loggedIn = false;
  /** Field names and hidden defaults read from this site's own search form. */
  let form = { start: "RecDateIDStart", end: "RecDateIDEnd", hidden: [] };
  const call = async (url, body) => {
    let target = url;
    for (let hop = 0; hop < 5; hop += 1) {
      const response = await fetchImpl(target, {
        method: body && hop === 0 ? "POST" : "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
        headers: {
          "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
          cookie: jar.header(),
          ...(body && hop === 0 ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        },
        body: body && hop === 0 ? body : undefined,
      });
      jar.store(response.headers);
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        target = new URL(location, target).toString();
        continue;
      }
      if (response.status >= 400) throw new Error(`EagleWeb ${target} returned HTTP ${response.status}`);
      return { url: target, html: await response.text() };
    }
    throw new Error("EagleWeb: too many redirects");
  };
  const login = async () => {
    await call(`${base}/web/loginPOST.jsp`, "guest=true&submit=Public+Login");
    const page = await call(`${base}/eagleweb/docSearch.jsp`);
    if (!/name="docSearch"/.test(page.html)) throw new Error("EagleWeb: public session did not open the document search");
    form = readSearchForm(page.html);
    loggedIn = true;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  return async (from, to) => {
    if (!loggedIn) await login();
    const body = new URLSearchParams();
    for (const [name, value] of form.hidden) body.append(name, value);
    for (const code of options.docTypes) body.append("__search_select", code);
    body.append(form.start, us(from));
    body.append(form.end, us(to));
    const first = await call(`${base}/eagleweb/docSearchPOST.jsp`, body.toString());
    if (/loginPOST|login\.jsp/i.test(first.url)) {
      loggedIn = false;
      throw new Error("EagleWeb session expired");
    }
    const searchId = /searchId=(\d+)/.exec(first.url)?.[1];
    const parsed = parseEagleWebResults(first.html);
    if (parsed.total === null || searchId === undefined) return { records: [], complete: false, expected: null };
    const rows = [...parsed.rows];
    for (let page = 2; rows.length < parsed.total && page <= Math.ceil(parsed.total / 100) + 1; page += 1) {
      await sleep(options.pageDelayMs ?? 1500);
      const next = await call(`${origin}${new URL(first.url).pathname}?searchId=${searchId}&page=${page}`);
      const more = parseEagleWebResults(next.html).rows;
      if (!more.length) break;
      rows.push(...more);
    }
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const nodes = new Set(rows.map((r) => r.node));
    if (nodes.size !== parsed.total || rows.some((r) => !r.recordDate || r.recordDate < lo || r.recordDate > hi)) {
      return { records: [], complete: false, expected: null };
    }
    const capturedAt = now().toISOString();
    const seen = new Set();
    const records = [];
    for (const r of rows) {
      if (seen.has(r.node)) continue;
      seen.add(r.node);
      records.push({
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${r.docNumber || r.node}`,
        instrumentNumber: r.docNumber || null,
        recordDate: r.recordDate,
        book: null,
        page: null,
        bookType: null,
        pageCount: null,
        docType: r.docType || null,
        // The results grid shows each side as one comma-joined string; kept whole, not split.
        grantors: r.grantor ? [r.grantor] : [],
        grantees: r.grantee ? [r.grantee] : [],
        consideration: null,
        legalDescriptions: r.legal ? [r.legal] : [],
        source: { vendor: "eagleweb", node: r.node, detailUrl: `${base}/eagleweb/viewDoc.jsp?node=${r.node}`, capturedAt },
      });
    }
    return { records, complete: true, expected: parsed.total };
  };
}
