/**
 * Dimensional Concepts Inc. county clerk index (search.cogov.net/<site>, Oklahoma county clerks).
 *
 * The "Document Information" search (`SBase.aspx`) posts to `results.aspx` with one instrument type
 * (`instrtype_t`, e.g. M = Mortgage) and a file-date range, and answers every match on one page: a
 * `<tr id="a<id>">` row per document (DocNum, BookNum, FirstPage, page Count, FileDate, InstrType,
 * InstrDate, Remark, Amount) followed by `<tr id="b<id>">` with grantors, grantees and the legal
 * description. The page shows no total and has no paging; the clerk's own help counts a quarter of
 * mortgages on one page. A window is complete when every row is of the type asked for and filed
 * inside the window. The disclaimer is an as-is / indemnity notice; no login, no CAPTCHA, no robots.txt.
 *
 * @module src/mortgage/dci-cogov
 */

const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";
const FIELDS =
  "~m_marker~t_searchType~t_docyear_n~t_docnumber_lo_n~t_docnumber_hi_n~t_booknumber_t~t_firstpage_lo_t~t_firstpage_hi_t~t_filedate_lo_d~t_filedate_hi_d~t_amount_lo_n~t_amount_hi_n";

const clean = (value) =>
  String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const cellsOf = (html) => [...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));

/** Rows of one inner table (`<table class="grantor">…`) as arrays of cell text. */
function innerTable(html, cls) {
  const start = html.search(new RegExp(`<table class="${cls}"`));
  if (start < 0) return [];
  const end = html.indexOf("</table>", start);
  const body = html.slice(start, end);
  return [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => cellsOf(m[1])).filter((c) => c.some(Boolean));
}

/**
 * @param {string} html - results.aspx answer.
 * @returns {{id: string, docNumber: string, book: string, page: string, pageCount: number | null, fileDate: string | null,
 *   instrType: string, instrDate: string | null, amount: number | null, grantors: string[], grantees: string[], legal: string[]}[] | null}
 *   Empty for "No records found."; null when the answer is not a result page.
 */
export function parseCogovResults(html) {
  if (!/class="recbase"/.test(html)) return /No records found\./.test(html) ? [] : null;
  const docs = [];
  for (const m of html.matchAll(/<tr id="a(\d+)">([\s\S]*?)<\/tr>/g)) {
    const c = cellsOf(m[2]);
    const detailStart = html.indexOf(`<tr id="b${m[1]}">`, m.index);
    const nextDoc = html.indexOf('<tr id="a', detailStart + 1);
    const detail = detailStart >= 0 ? html.slice(detailStart, nextDoc < 0 ? undefined : nextDoc) : "";
    const file = /^(\d{2})-(\d{2})-(\d{4})/.exec(c[5] ?? "");
    const instr = /^(\d{2})-(\d{2})-(\d{4})/.exec(c[7] ?? "");
    const amount = Number(String(c[9] ?? "").replace(/,/g, ""));
    const legal = [
      ...innerTable(detail, "landsubd").map(([lot, block, name]) =>
        [name, block && `BLOCK ${block}`, lot && `LOT ${lot}`].filter(Boolean).join(" "),
      ),
      ...innerTable(detail, "landstr").map((cells) => cells.filter(Boolean).join(" ")),
    ].filter(Boolean);
    docs.push({
      id: m[1],
      docNumber: c[1] ?? "",
      book: c[2] ?? "",
      page: c[3] ?? "",
      pageCount: Number(c[4]) > 0 ? Number(c[4]) : null,
      fileDate: file ? `${file[3]}-${file[1]}-${file[2]}` : null,
      instrType: c[6] ?? "",
      instrDate: instr ? `${instr[3]}-${instr[1]}-${instr[2]}` : null,
      amount: c[9] && Number.isFinite(amount) ? amount : null,
      grantors: [...new Set(innerTable(detail, "grantor").map((r) => r[0]).filter(Boolean))],
      grantees: [...new Set(innerTable(detail, "grantee").map((r) => r[0]).filter(Boolean))],
      legal: [...new Set(legal)],
    });
  }
  return docs;
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, callDelayMs?: number}} options
 *   `baseUrl` is the site root (e.g. https://search.cogov.net/Okcana); `docTypes` the instrument codes (e.g. M).
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function cogovFetcher(options) {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const delay = options.callDelayMs ?? 1500;
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: cogov instrument types not set`);
  let calls = 0;
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return async (from, to) => {
    const lo = iso(from);
    const hi = iso(to);
    const byId = new Map();
    for (const code of options.docTypes) {
      if (calls > 0 && delay > 0) await sleep(delay);
      calls += 1;
      const body = new URLSearchParams({
        fields: FIELDS,
        table: "",
        marker: "",
        sendto: "",
        searchType: "base1",
        doctype_t: "null",
        docyear_n: "",
        docnumber_lo_n: "",
        docnumber_hi_n: "",
        booktype_t: "null",
        booknumber_t: "",
        firstpage_lo_t: "",
        firstpage_hi_t: "",
        filedate_lo_d: us(from),
        filedate_hi_d: us(to),
        instrtype_t: code,
        amount_lo_n: "",
        amount_hi_n: "",
      });
      const response = await fetchImpl(`${base}/results.aspx`, {
        method: "POST",
        signal: AbortSignal.timeout(300_000),
        headers: { "user-agent": options.userAgent ?? DEFAULT_USER_AGENT, "content-type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      if (!response.ok) throw new Error(`cogov results.aspx returned HTTP ${response.status}`);
      const docs = parseCogovResults(await response.text());
      if (docs === null) throw new Error("cogov answered without a result table");
      for (const doc of docs) {
        if (doc.instrType !== code || !doc.fileDate || doc.fileDate < lo || doc.fileDate > hi || byId.has(doc.id)) {
          return { records: [], complete: false, expected: null };
        }
        byId.set(doc.id, doc);
      }
    }
    const capturedAt = now().toISOString();
    const records = [...byId.values()].map((doc) => ({
      schemaVersion: "elephant.mortgage-index.v1",
      county: options.profile.county,
      state: options.profile.state,
      requestIdentifier: `${options.profile.requestIdentifierPrefix}:${doc.docNumber || doc.id}`,
      instrumentNumber: doc.docNumber || null,
      recordDate: doc.fileDate,
      book: doc.book.replace(/^[A-Z]+-/, "") || null,
      page: doc.page || null,
      bookType: /^([A-Z]+)-/.exec(doc.book)?.[1] ?? null,
      pageCount: doc.pageCount,
      docType: doc.instrType,
      grantors: doc.grantors,
      grantees: doc.grantees,
      consideration: doc.amount,
      legalDescriptions: doc.legal,
      source: { vendor: "dci-cogov", globalId: doc.id, instrumentDate: doc.instrDate, detailUrl: `${base}/SBase.aspx`, capturedAt },
    }));
    return { records, complete: true, expected: byId.size };
  };
}
