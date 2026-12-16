/**
 * eDocTechnologies "Public Records" county clerk search (e.g. Coryell County TX, 24.173.220.132/CoryellPublicRecords).
 *
 * The Advanced Search posts a filed-date range (end date exclusive: the reader sends the day after the
 * window) with every document type, 200 rows a page; the answer states "N Documents M Total Records
 * Page p of P", one row per document and party (Instrument No, Filed Date, Book, Page, Party Type, Full
 * Name, Document Type, Legal Description, Pages). Later pages are GETs of `AdvancePagedSearch?page=k` in
 * the same session. The index carries some 1,900 historical type spellings, so the reader reads every
 * document of the window, checks that it read exactly N documents and M rows, and keeps the mortgage types
 * by name (isEdocMortgageType). No login for the search (a login is only for buying copies), no terms, no
 * CAPTCHA; robots.txt is 404.
 *
 * @module src/mortgage/edoc-public-records
 */

import { CookieJar } from "./acclaim.mjs";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
export const EDOC_PAGE_SIZE = 200;

const KEEP = /DEED OF TRUST|DEED\/TRUST|\bD\/T\b|\bMORTGAGE\b|SECURITY INSTRUMENT|LIEN CONTRACT/;
const DROP =
  /RELEASE|\bREL\b|ASSIGN|ASSIN|ASGMT|ASGN|ASSGN|\bTRAN\b|MODIF|\bMOD\b|AMEND|TRANSFER|AFFIDAVIT|\bAFF\b|CORR|\bCOR\b|PARTIAL|EXTEN|RENEW|\bREN\b|NOTICE|APPOINT|SUBSTITUTE|RATIF|SATISF|SUBORDINATION|\bSUBORD\b|\bSUB\b|ACCEPT|TRUSTEE DEED|MEMO|ASSUMP|UCC|ABSTRACT|RECONVEY|CANCEL|MORTGAGEE|WAIVER|POWER OF ATTORNEY|QUIT CLAIM|RE[- ]?R(?:E)?C|ADDENDUM|\bADD\b/;

/**
 * Whether a document type is a new mortgage: deeds of trust (purchase money, subordinate, home equity),
 * mortgages, home equity security instruments and lien contracts with power of sale. Releases,
 * assignments, modifications, renewals, corrections, re-recordings, additional-collateral papers,
 * subordinations, affidavits, notices, trustee papers and assumptions are not.
 * @param {string} type
 */
export function isEdocMortgageType(type) {
  const t = String(type ?? "").toUpperCase();
  return KEEP.test(t) && !DROP.test(t);
}

const clean = (value) =>
  String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/**
 * @param {string} html
 * @returns {{documents: number, rows: number, page: number, pages: number, token: string | null,
 *   items: {instrument: string, date: string | null, book: string, page: string, partyType: string, name: string,
 *   docType: string, legal: string, pageCount: number | null, detailId: string | null}[]} | null}
 *   Null when the answer has no "N Documents M Total Records" line.
 */
export function parseEdocResults(html) {
  const plain = clean(html);
  const counts = /(\d+) Documents (\d+) Total Records(?: Page (\d+) of (\d+))?/.exec(plain);
  if (!counts) return null;
  const token = /name="__RequestVerificationToken" type="hidden" value="([^"]+)"/.exec(html)?.[1] ?? null;
  const items = [];
  const start = html.indexOf("<tbody");
  const body = start >= 0 ? html.slice(start, html.indexOf("</tbody>", start)) : "";
  for (const tr of body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const raw = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (raw.length < 9) continue;
    const c = raw.map(clean);
    if (!/^\d+$/.test(c[0])) continue;
    const us = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(c[1]);
    items.push({
      instrument: c[0],
      date: us ? `${us[3]}-${us[1]}-${us[2]}` : null,
      book: c[2],
      page: c[3],
      partyType: c[4],
      name: c[5],
      docType: c[6],
      legal: c[7],
      pageCount: Number(c[8]) > 0 ? Number(c[8]) : null,
      detailId: /documentIndexingId=(\d+)/.exec(raw[9] ?? "")?.[1] ?? null,
    });
  }
  return {
    documents: Number(counts[1]),
    rows: Number(counts[2]),
    page: Number(counts[3] ?? 1),
    pages: Number(counts[4] ?? (Number(counts[2]) > 0 ? 1 : 0)),
    token,
    items,
  };
}

/**
 * @param {{baseUrl: string, profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   isMortgageType?: (type: string) => boolean, userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date,
 *   callDelayMs?: number, maxPages?: number}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function edocPublicRecordsFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const keep = options.isMortgageType ?? isEdocMortgageType;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  const maxPages = options.maxPages ?? 25;
  let calls = 0;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const dayAfter = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8) + 1)).toISOString().slice(0, 10);
  return async (from, to) => {
    const jar = new CookieJar();
    const call = async (path, body) => {
      if (calls > 0 && delay > 0) await sleep(delay);
      calls += 1;
      const response = await fetchImpl(`${base}${path}`, {
        method: body ? "POST" : "GET",
        signal: AbortSignal.timeout(180_000),
        headers: {
          "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
          ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
          ...(jar.header() ? { cookie: jar.header() } : {}),
        },
        body: body ? new URLSearchParams(body).toString() : undefined,
      });
      jar.store(response.headers);
      if (!response.ok) throw new Error(`eDoc Public Records returned HTTP ${response.status}`);
      return response.text();
    };
    const form = await call("/Search/AdvanceSearch", null);
    const token = /name="__RequestVerificationToken" type="hidden" value="([^"]+)"/.exec(form)?.[1];
    if (!token) throw new Error("eDoc Public Records search form has no verification token");
    const first = parseEdocResults(
      await call("/Search/AdvanceSearch", {
        __RequestVerificationToken: token,
        DateFrom: iso(from),
        DateTo: dayAfter(to),
        FirstName: "", LastName: "", PartyTypeID: "", InstrumentNo: "", InstrumentTypeID: "",
        LegalDescription: "", BookVolume: "", PageLine: "", PageSize: String(EDOC_PAGE_SIZE),
      }),
    );
    if (!first) throw new Error("eDoc Public Records answered without a result count");
    if (first.pages > maxPages) return { records: [], complete: false, expected: null };
    const items = [...first.items];
    for (let page = 2; page <= first.pages; page += 1) {
      const next = parseEdocResults(await call(`/Search/AdvancePagedSearch?page=${page}`, null));
      if (!next || next.page !== page || next.documents !== first.documents || next.rows !== first.rows) {
        return { records: [], complete: false, expected: null };
      }
      items.push(...next.items);
    }
    const lo = iso(from);
    const hi = iso(to);
    const byInstrument = new Map();
    for (const item of items) {
      if (!item.date || item.date < lo || item.date > hi) return { records: [], complete: false, expected: null };
      const doc = byInstrument.get(item.instrument) ?? { ...item, grantors: [], grantees: [] };
      if (/grantor/i.test(item.partyType) && !doc.grantors.includes(item.name)) doc.grantors.push(item.name);
      if (/grantee/i.test(item.partyType) && !doc.grantees.includes(item.name)) doc.grantees.push(item.name);
      byInstrument.set(item.instrument, doc);
    }
    if (items.length !== first.rows || byInstrument.size !== first.documents) {
      return { records: [], complete: false, expected: null };
    }
    const capturedAt = now().toISOString();
    const records = [...byInstrument.values()]
      .filter((doc) => keep(doc.docType))
      .map((doc) => ({
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${doc.instrument}`,
        instrumentNumber: doc.instrument,
        recordDate: doc.date,
        book: doc.book && doc.book !== "0" ? doc.book : null,
        page: doc.page && doc.page !== "0" ? doc.page : null,
        bookType: null,
        pageCount: doc.pageCount,
        docType: doc.docType,
        grantors: doc.grantors,
        grantees: doc.grantees,
        consideration: null,
        legalDescriptions: doc.legal ? [doc.legal] : [],
        source: {
          vendor: "edoc-public-records",
          globalId: doc.detailId ?? doc.instrument,
          detailUrl: doc.detailId ? `${base}/Home/ViewDetails?documentIndexingId=${doc.detailId}` : `${base}/Search/AdvanceSearch`,
          capturedAt,
        },
      }));
    return { records, complete: true, expected: records.length };
  };
}
