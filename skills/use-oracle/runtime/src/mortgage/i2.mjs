/**
 * Avenu "20/20 Perfect Vision Land Records I2" (`i2*.uslandrecords.com/<ST>/<Office>/D/Default.aspx`).
 *
 * Searching is free with no account on these sites (only printing and downloads cost money).
 * The app is one ASP.NET WebForms page. A window is read the way the page itself is used:
 * pick "Date Search", open "Advanced", choose the mortgage document types and one date range,
 * press Search. The header says "N rows"; the grid shows 20 rows a page and "Next" pages on.
 * Each row's detail (clicking its document number) gives the parties, page count, book/page
 * and instrument date. A window is complete only when every one of the N rows was read and
 * every row's detail opened.
 */

// ASP.NET only allows partial postbacks for User-Agents in the "Mozilla/5.0 (compatible; ...)" form. This is the
// usual honest crawler form (it still names us); it does not pretend to be a browser.
const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";

const decode = (s) =>
  String(s)
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

const attr = (tag, name) => new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag)?.[1];

/**
 * Every field the browser would post back: inputs (not buttons) and each select's chosen option.
 *
 * @param {string} html
 * @returns {Array<[string, string]>}
 */
export function readI2Form(html) {
  /** @type {Array<[string, string]>} */
  const out = [];
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    const name = attr(tag, "name");
    const type = (attr(tag, "type") ?? "text").toLowerCase();
    if (!name || ["submit", "image", "button", "file"].includes(type)) continue;
    if ((type === "checkbox" || type === "radio") && !/\bchecked\b/i.test(tag)) continue;
    out.push([decode(name), decode(attr(tag, "value") ?? (type === "checkbox" ? "on" : ""))]);
  }
  for (const m of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const name = attr(m[1], "name");
    if (!name) continue;
    const options = [...m[2].matchAll(/<option\b([^>]*)>/gi)].map((o) => o[1]);
    const chosen = options.filter((o) => /\bselected\b/i.test(o));
    for (const o of chosen.length ? chosen : options.slice(0, 1)) out.push([decode(name), decode(attr(o, "value") ?? "")]);
  }
  return out;
}

/**
 * An ASP.NET partial-page response is a run of `length|type|id|content|` pieces.
 *
 * @param {string} text
 * @returns {Array<{type: string, id: string, content: string}>}
 */
export function parseDelta(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const a = text.indexOf("|", i);
    const b = text.indexOf("|", a + 1);
    const c = text.indexOf("|", b + 1);
    if (a < 0 || b < 0 || c < 0) break;
    const len = Number(text.slice(i, a));
    if (!Number.isFinite(len)) break;
    out.push({ type: text.slice(a + 1, b), id: text.slice(b + 1, c), content: text.slice(c + 1, c + 1 + len) });
    i = c + 1 + len + 1;
  }
  return out;
}

/**
 * @param {string} html - One results page.
 * @returns {{total: number|null, rows: Array<{index: number, target: string, docNumber: string, recordDate: string|null, bookPage: string, docType: string}>}}
 */
/**
 * The last day an office's index is certified through, from "Certified Date Range: … thru MM/DD/YYYY".
 * @param {string} html
 * @returns {string | null} YYYY-MM-DD
 */
export function i2CertifiedThrough(html) {
  const m = /Certified Date Range:[^<]*?thru\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(html);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

export function parseI2Results(html) {
  const text = decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ""));
  const m = /Total:\s*[\d.]+\s*seconds,\s*([\d,]+)\s*rows?\b/i.exec(text);
  const none = /No (records|documents|results) (were )?found|\b0 rows\b|resulted in 0 hits/i.test(text);
  const total = m ? Number(m[1].replace(/,/g, "")) : none ? 0 : null;
  const rows = [];
  const grid = /id="DocList1_GridView_Document"[\s\S]*?<\/table>/i.exec(html)?.[0] ?? "";
  // Offices label columns differently ("Doc #" / "Doc. #" / "Instrument #", "Book/Vol/Page" / "Book/Page"); match by meaning.
  const kind = (label) =>
    /doc|instrument|instr\b/i.test(label) && /#|num/i.test(label)
      ? "doc"
      : /date/i.test(label)
        ? "date"
        : /book|page/i.test(label)
          ? "book"
          : /type/i.test(label)
            ? "type"
            : "other";
  for (const chunk of grid.split(/<tr class="DataGrid(?:Alternating|Selected)?Row"[^>]*>/i).slice(1)) {
    /** @type {Record<string, {target: string, index: number, text: string}>} */
    const cells = {};
    for (const a of chunk.matchAll(/__doPostBack\(&#39;([^&]*ButtonRow_(.+?)_(\d+))&#39;[^>]*>([^<]*)</gi)) {
      const k = kind(decode(a[2]));
      if (!cells[k]) cells[k] = { target: decode(a[1]), index: Number(a[3]), text: decode(a[4]) };
    }
    if (!cells.doc) continue;
    const date = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(cells.date?.text ?? "");
    rows.push({
      index: cells.doc.index,
      target: cells.doc.target,
      docNumber: cells.doc.text,
      recordDate: date ? `${date[3]}-${date[1].padStart(2, "0")}-${date[2].padStart(2, "0")}` : null,
      bookPage: cells.book?.text ?? "",
      docType: cells.type?.text ?? "",
    });
  }
  return { total, rows };
}

/**
 * @param {string} html - A page with one document's detail panel open.
 * @returns {{docNumber: string, pageCount: number|null, bookPage: string, instrumentDate: string|null, status: string, grantors: string[], grantees: string[], properties: string}|null}
 */
export function parseI2Detail(html) {
  const details = /id="DocDetails1_GridView_Details"[\s\S]*?<\/table>/i.exec(html)?.[0];
  if (!details) return null;
  const head = [...details.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((c) => decode(c[1]));
  const row = /<tr class="DataGridRow"[^>]*>([\s\S]*?)<\/tr>/i.exec(details)?.[1] ?? "";
  const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => decode(c[1]));
  const find = (re) => head.findIndex((h) => re.test(h));
  const col = {
    "Doc #": find(/^(?:doc\.?|instrument|instr\.?)\s*(?:#|num)/i),
    "# of Pgs.": find(/pgs|pages/i),
    "Book/Page": find(/book/i),
    "Doc. Status": find(/status/i),
    "Instr. Date": find(/instr[^#]*date/i),
  };
  const get = (name) => cells[col[name]] ?? "";
  const grantors = [];
  const grantees = [];
  const parties = /id="DocDetails1_GridView_GrantorGrantee"[\s\S]*?<\/table>/i.exec(html)?.[0] ?? "";
  for (const p of parties.matchAll(/<tr class="DataGrid(?:Alternating)?Row"[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const [name, role] = [...p[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => decode(c[1]));
    if (!name) continue;
    if (/grantee/i.test(role ?? "")) grantees.push(name);
    else grantors.push(name);
  }
  const props = /id="DocDetails1_PropertiesCell"[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/i.exec(html)?.[1] ?? "";
  const inst = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(get("Instr. Date"));
  const pages = Number(get("# of Pgs."));
  return {
    docNumber: get("Doc #"),
    pageCount: Number.isFinite(pages) && pages > 0 ? pages : null,
    bookPage: get("Book/Page"),
    instrumentDate: inst ? `${inst[3]}-${inst[1].padStart(2, "0")}-${inst[2].padStart(2, "0")}` : null,
    status: get("Doc. Status"),
    grantors,
    grantees,
    properties: decode(props),
  };
}

/**
 * @param {{baseUrl: string, docTypes: readonly string[], profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, fetchImpl?: typeof fetch, now?: () => Date, pageDelayMs?: number}} options
 *   `baseUrl` is the office's `.../D/Default.aspx`; `docTypes` are the values of the site's
 *   "Document Type" list (read from the page itself).
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function i2Fetcher(options) {
  const url = options.baseUrl;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!options.docTypes?.length) throw new Error(`${options.profile.county}: I2 doc types not set`);
  /** @type {Map<string, string>} */
  const cookies = new Map();
  let first = true;
  /** Where the form posts: the page's own address after any redirects (some offices add a cookie-check query). */
  let postUrl = url;
  const call = async (fields) => {
    if (!first) await wait(options.pageDelayMs ?? 1500);
    first = false;
    const body = fields ? new URLSearchParams(fields).toString() : undefined;
    let target = body ? postUrl : url;
    for (let hop = 0; hop < 5; hop += 1) {
      const post = body && hop === 0;
      const response = await fetchImpl(target, {
        method: post ? "POST" : "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
        headers: {
          "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
          cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(post ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        },
        body: post ? body : undefined,
      });
      const set = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
      for (const c of set) {
        const [pair] = c.split(";");
        const k = pair.indexOf("=");
        if (k > 0) cookies.set(pair.slice(0, k).trim(), pair.slice(k + 1).trim());
      }
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        target = new URL(location, target).toString();
        continue;
      }
      if (response.status >= 400) throw new Error(`I2 ${target} returned HTTP ${response.status}`);
      if (!body) postUrl = target;
      const html = await response.text();
      if (/captcha|cf-chl|Access denied/i.test(html) && !/__VIEWSTATE|\|hiddenField\|/.test(html)) {
        throw new Error("I2: the site showed a bot check; stopping");
      }
      return html;
    }
    throw new Error("I2: too many redirects");
  };
  /** Fields the browser would post now: the last full page's form, updated by every partial response. */
  /** @type {Array<[string, string]>} */
  let state = [];
  /** Post back a full page (used up to the search itself). */
  const postBack = async (html, changes, extra = []) => {
    const keep = readI2Form(html).filter(([k]) => !(k in changes) && k !== "__EVENTTARGET" && k !== "__EVENTARGUMENT");
    const fields = [...keep];
    for (const [k, v] of Object.entries(changes)) for (const one of Array.isArray(v) ? v : [v]) fields.push([k, one]);
    if (!("__EVENTTARGET" in changes)) fields.push(["__EVENTTARGET", ""]);
    if (!("__EVENTARGUMENT" in changes)) fields.push(["__EVENTARGUMENT", ""]);
    const next = await call([...fields, ...extra]);
    state = readI2Form(next);
    return next;
  };
  /** A partial ("async") postback inside the results panel, as the browser sends it. Returns the new panel HTML. */
  const asyncPost = async (target) => {
    const fields = state.filter(([k]) => !["__EVENTTARGET", "__EVENTARGUMENT", "__ASYNCPOST", "ScriptManager1"].includes(k));
    const text = await call([
      ["ScriptManager1", `DocList1$UpdatePanel|${target}`],
      ...fields,
      ["__EVENTTARGET", target],
      ["__EVENTARGUMENT", ""],
      ["__ASYNCPOST", "true"],
    ]);
    const pieces = parseDelta(text);
    if (!pieces.length) throw new Error("I2: partial postback returned no update");
    const err = pieces.find((p) => p.type === "error");
    if (err) throw new Error(`I2: ${err.content.slice(0, 200)}`);
    for (const p of pieces.filter((x) => x.type === "hiddenField")) {
      const at = state.findIndex(([k]) => k === p.id);
      if (at >= 0) state[at] = [p.id, p.content];
      else state.push([p.id, p.content]);
    }
    return pieces.filter((x) => x.type === "updatePanel").map((x) => x.content).join("\n");
  };
  const us = (d) => `${Number(d.slice(4, 6))}/${Number(d.slice(6, 8))}/${d.slice(0, 4)}`;
  return async (from, to) => {
    let page = await call();
    const searchType = /<option[^>]*value="([^"]*Date Search)"/i.exec(page)?.[1];
    if (!searchType) throw new Error("I2: this office has no Date Search");
    page = await postBack(page, { __EVENTTARGET: "SearchCriteriaName1$DDL_SearchName", "SearchCriteriaName1$DDL_SearchName": searchType });
    page = await postBack(page, {}, [["SearchFormEx1$BtnAdvanced", "Advanced"]]);
    if (!/SearchFormEx1\$ACSDropDownList_DocumentType/.test(page)) throw new Error("I2: the Advanced document-type list did not open");
    page = await postBack(
      page,
      {
        "SearchFormEx1$ACSDropDownList_DocumentType": [...options.docTypes],
        "SearchFormEx1$DRACSTextBox_DateFrom": us(from),
        "SearchFormEx1$DRACSTextBox_DateTo": us(to),
      },
      [["SearchFormEx1$btnSearch", "Search"]],
    );
    const parsed = parseI2Results(page);
    if (parsed.total === null) return { records: [], complete: false, expected: null };
    // Offices show how far their index is certified ("Certified Date Range: … thru MM/DD/YYYY").
    // A day after that may not be fully indexed yet, so it is never called complete.
    const certified = i2CertifiedThrough(page);
    if (certified && `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}` > certified) {
      return { records: [], complete: false, expected: null };
    }
    /** @type {Map<string, object>} */
    const byDoc = new Map();
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const capturedAt = now().toISOString();
    for (let turn = 0; turn <= Math.ceil(parsed.total / 20) + 1; turn += 1) {
      const rows = parseI2Results(page).rows;
      if (!rows.length) break;
      for (const row of rows) {
        if (byDoc.has(row.docNumber)) continue;
        if (!row.recordDate || row.recordDate < lo || row.recordDate > hi) return { records: [], complete: false, expected: null };
        const view = await asyncPost(row.target);
        const d = parseI2Detail(view);
        if (!d || d.docNumber !== row.docNumber) return { records: [], complete: false, expected: null };
        const [book, pg] = d.bookPage.split("/").slice(-2);
        byDoc.set(row.docNumber, {
          schemaVersion: "elephant.mortgage-index.v1",
          county: options.profile.county,
          state: options.profile.state,
          requestIdentifier: `${options.profile.requestIdentifierPrefix}:${row.docNumber}`,
          instrumentNumber: row.docNumber,
          recordDate: row.recordDate,
          book: book ?? null,
          page: pg ?? null,
          bookType: d.bookPage.split("/").length > 2 ? d.bookPage.split("/")[0] : null,
          pageCount: d.pageCount,
          docType: row.docType || null,
          grantors: d.grantors,
          grantees: d.grantees,
          consideration: null,
          legalDescriptions: d.properties ? [d.properties] : [],
          source: { vendor: "i2", instrumentDate: d.instrumentDate, status: d.status, office: url, capturedAt },
        });
      }
      if (byDoc.size >= parsed.total) break;
      if (!/DocList1\$LinkButtonNext/.test(page)) break;
      page = await asyncPost("DocList1$LinkButtonNext");
    }
    if (byDoc.size !== parsed.total) return { records: [], complete: false, expected: null };
    return { records: [...byDoc.values()], complete: true, expected: parsed.total };
  };
}

/**
 * Several I2 offices that together make up one county (Vermont keeps land records by town, and only
 * some towns put their index on I2). Each office is searched for all document types ("-2") and the
 * mortgage types are kept by name, because every town keeps its own type list. A window is complete
 * only when every office's search is complete (its own "N rows" total read in full and inside its
 * certified range).
 *
 * @param {{offices: readonly {name: string, baseUrl: string}[], include: RegExp, exclude: RegExp,
 *   profile: {county: string, state: string, requestIdentifierPrefix: string}, makeFetcher?: typeof i2Fetcher,
 *   userAgent?: string, fetchImpl?: typeof fetch, pageDelayMs?: number}} options
 * @returns {(from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number|null}>}
 */
export function i2OfficesFetcher(options) {
  const make = options.makeFetcher ?? i2Fetcher;
  const keep = (name) => options.include.test(name ?? "") && !options.exclude.test(name ?? "");
  const offices = options.offices.map((o) => ({
    name: o.name,
    fetch: make({
      baseUrl: o.baseUrl,
      docTypes: ["-2"],
      // Instrument numbers repeat across towns, so each town gets its own identifier prefix.
      profile: { ...options.profile, requestIdentifierPrefix: `${options.profile.county}-${o.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-rec` },
      userAgent: options.userAgent,
      fetchImpl: options.fetchImpl,
      pageDelayMs: options.pageDelayMs,
    }),
  }));
  return async (from, to) => {
    const records = [];
    for (const office of offices) {
      const out = await office.fetch(from, to);
      if (!out.complete) return { records: [], complete: false, expected: null };
      records.push(...out.records.filter((r) => keep(r.docType)).map((r) => ({ ...r, source: { ...r.source, town: office.name } })));
    }
    return { records, complete: true, expected: records.length };
  };
}
