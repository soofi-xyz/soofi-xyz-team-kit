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
  const total = found ? Number(found[1].replace(/,/g, "")) : none ? 0 : null;
  const rows = [];
  const rowRe = /<tr[^>]*>\s*<td>\s*<strong>\s*<a href=['"][^'"]*viewDoc\.jsp\?node=([^'"&]+)['"]>([\s\S]*?)<\/a>\s*<\/strong>\s*<\/td>\s*<td>\s*<a [^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(rowRe)) {
    const [docType, docNumber] = m[2].split(/<br\s*\/?>/i).map(decode);
    const detail = m[3];
    const date = /(\d{2})\/(\d{2})\/(\d{4})/.exec(detail);
    const grantor = /Grantor:\s*<b>([\s\S]*?)<\/b>/i.exec(detail);
    const grantee = /Grantee:\s*<b>([\s\S]*?)<\/b>/i.exec(detail);
    rows.push({
      node: m[1],
      docType: docType ?? "",
      docNumber: docNumber ?? "",
      recordDate: date ? `${date[3]}-${date[1]}-${date[2]}` : null,
      grantor: grantor ? decode(grantor[1]) : "",
      grantee: grantee ? decode(grantee[1]) : "",
    });
  }
  return { total, rows };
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
    loggedIn = true;
  };
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  return async (from, to) => {
    if (!loggedIn) await login();
    const body = new URLSearchParams();
    for (const code of options.docTypes) body.append("__search_select", code);
    body.append("RecDateIDStart", us(from));
    body.append("RecDateIDEnd", us(to));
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
        legalDescriptions: [],
        source: { vendor: "eagleweb", node: r.node, detailUrl: `${base}/eagleweb/viewDoc.jsp?node=${r.node}`, capturedAt },
      });
    }
    return { records, complete: true, expected: parsed.total };
  };
}
