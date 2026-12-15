/**
 * Compiled Technologies "IDX Search" (ASP.NET WebForms + DevExpress) official-records index,
 * used by most West Virginia county clerks and some Ohio recorders.
 *
 * How the site answers: the search form needs DevExpress client state (selected document
 * types live in the types grid's client state), so the search runs in headless Chrome
 * through the page's own controls. With the "Date Range" search key and the mortgage types
 * ticked, the site lists every party row of those types for the last 365 days (it sets the
 * From/Thru boxes itself). The site's own "Export Excel" button then returns all rows in
 * one .xlsx. For each window the page's own grid filter gives the site's count of party
 * rows on those days; a window is ready only when the export has exactly that many rows.
 * Older IDX builds have no Excel export: there each window's filtered grid is read page by
 * page from the site's own table instead.
 *
 * One party row per name: an instrument with two borrowers and a lender is three rows.
 * Records here are one per instrument, with every grantor and grantee name kept whole.
 *
 * Limit: windows older than the site's 365-day Date Range are refused (the site needs a
 * name to search further back).
 */

import AdmZip from "adm-zip";

export const IDX_USER_AGENT = "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)";

const PREFIX = "CallFormPanel_contentSplitter_";

const xmlText = (s) =>
  String(s)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");

/** @param {string} ref - Cell reference such as "AB12". @returns {number} Zero-based column. */
function columnIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Read the first worksheet of an .xlsx as rows of header-keyed objects.
 *
 * @param {Buffer} buffer - The .xlsx bytes.
 * @returns {Record<string, string>[]} Rows; the first sheet row is the header.
 */
export function readXlsxRows(buffer) {
  const zip = new AdmZip(buffer);
  const entry = (name) => zip.getEntry(name)?.getData().toString("utf8") ?? "";
  const shared = [...entry("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    xmlText([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")),
  );
  const sheetName =
    zip.getEntries().map((e) => e.entryName).find((n) => /^xl\/worksheets\/sheet1\.xml$/.test(n)) ??
    zip.getEntries().map((e) => e.entryName).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  if (!sheetName) throw new Error("xlsx has no worksheet");
  const sheet = entry(sheetName);
  /** @type {string[][]} */
  const grid = [];
  for (const row of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const body = c[2] ?? "";
      let value = "";
      if (type === "s") value = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1])] ?? "";
      else if (type === "inlineStr") value = xmlText([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
      else value = xmlText(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "");
      cells[ref ? columnIndex(ref) : cells.length] = value;
    }
    grid.push(Array.from(cells, (v) => v ?? ""));
  }
  const [header, ...rest] = grid;
  if (!header) return [];
  return rest
    .filter((r) => r.some((v) => String(v).trim() !== ""))
    .map((r) => Object.fromEntries(header.map((h, i) => [String(h).trim(), String(r[i] ?? "").trim()])));
}

/**
 * Turn a cell date into YYYY-MM-DD. Exports carry either "MM/DD/YYYY" text or an Excel serial.
 *
 * @param {string} value - Cell value.
 * @returns {string|null} ISO day.
 */
export function idxDate(value) {
  const v = String(value ?? "").trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  if (/^\d+(\.\d+)?$/.test(v)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86_400_000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * Group party rows of the export into one record per instrument.
 *
 * @param {Record<string, string>[]} rows - Export rows already limited to the window.
 * @param {{county: string, state: string, requestIdentifierPrefix: string}} profile - County profile.
 * @param {{baseUrl: string, capturedAt: string}} context - Source URL and capture time.
 * @returns {object[]} Mortgage index records.
 */
export function groupIdxRows(rows, profile, context) {
  /** @type {Map<string, {first: Record<string, string>, grantors: string[], grantees: string[], descriptions: string[]}>} */
  const byKey = new Map();
  for (const row of rows) {
    const instrument = row.Instrument || "";
    const bookPage = row.BookPage || row["Book Page"] || "";
    const key = instrument || `${idxDate(row.Date)}|${bookPage}|${row.Document}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = { first: row, grantors: [], grantees: [], descriptions: [] };
      byKey.set(key, entry);
    }
    const side = String(row.Sub || "").toUpperCase();
    const name = row.Name || "";
    // Sites label the sides GRANTOR/GRANTEE or, on deed-of-trust books, DEBTOR/CREDITOR.
    const list = /^(GRANTOR|DEBTOR|MORTGAGOR|TRUSTOR)/.test(side)
      ? entry.grantors
      : /^(GRANTEE|CREDITOR|MORTGAGEE|BENEFICIARY|SECURED)/.test(side)
        ? entry.grantees
        : null;
    if (list && name && !list.includes(name)) list.push(name);
    if (row.Description && !entry.descriptions.includes(row.Description)) entry.descriptions.push(row.Description);
  }
  const records = [];
  for (const [key, e] of byKey) {
    const bookPage = e.first.BookPage || e.first["Book Page"] || "";
    const bp = /^\s*(\S+)\s*@\s*(\S+)\s*$/.exec(bookPage);
    const consideration = /(?:Consideration|Amount)\s+\$?([\d,]+(?:\.\d+)?)/i.exec(e.descriptions.join(" "))?.[1];
    const instrument = e.first.Instrument || null;
    records.push({
      schemaVersion: "elephant.mortgage-index.v1",
      county: profile.county,
      state: profile.state,
      requestIdentifier: `${profile.requestIdentifierPrefix}:${instrument ?? (bp ? `${bp[1]}-${bp[2]}` : key)}`,
      instrumentNumber: instrument,
      recordDate: idxDate(e.first.Date),
      book: bp?.[1] ?? null,
      page: bp?.[2] ?? null,
      bookType: null,
      pageCount: Number.isFinite(Number(e.first.Pages)) && e.first.Pages !== "" ? Number(e.first.Pages) : null,
      docType: e.first.Document || null,
      grantors: e.grantors,
      grantees: e.grantees,
      consideration: consideration ? Number(consideration.replace(/,/g, "")) : null,
      legalDescriptions: e.descriptions,
      source: { vendor: "compiled-idx", partyKey: key, baseUrl: context.baseUrl, capturedAt: context.capturedAt },
    });
  }
  return records;
}

/**
 * Run the site's own search for the mortgage types over its 365-day Date Range, inside the page.
 * Exposed for tests; runs in the browser.
 *
 * @param {{prefix: string, typeNames: string[]}} input - Control prefix and type names to tick.
 * @returns {Promise<{ticked: string[], missing: string[]}>} Which names were ticked.
 */
function pageStartSearch(input) {
  const C = window.ASPx.GetControlCollection();
  const grid = C.Get(`${input.prefix}tabSelection_grdTypes`);
  if (!grid) throw new Error("IDX: document-type grid not found");
  grid.UnselectAllRowsOnPage();
  const ticked = [];
  for (const tr of document.querySelectorAll(`#${input.prefix}tabSelection_grdTypes tr[id*=DXDataRow]`)) {
    const name = tr.innerText.trim();
    if (input.typeNames.includes(name)) {
      grid.SelectRowOnPage(Number(/DXDataRow(\d+)/.exec(tr.id)[1]));
      ticked.push(name);
    }
  }
  const missing = input.typeNames.filter((n) => !ticked.includes(n));
  const key = C.Get(`${input.prefix}CallToolPanel_cboKey`);
  key.SetValue("Date Range");
  return { ticked, missing };
}

/**
 * Open a headless Chrome session on one IDX site and return a window fetcher.
 *
 * @param {{baseUrl: string, typeNames: readonly string[], chromePath: string, profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   userAgent?: string, timeoutMs?: number, now?: () => Date}} options
 * @returns {Promise<{fetchWindow: (from: string, to: string) => Promise<{records: object[], complete: boolean, expected: number}>, close: () => Promise<void>, coverage: () => {from: string|null, to: string|null}}>}
 */
export async function openIdxSession(options) {
  if (!options.typeNames?.length) throw new Error(`${options.profile.county}: IDX type names not set`);
  const { default: puppeteer } = await import("puppeteer-core");
  const timeoutMs = options.timeoutMs ?? 180_000;
  const now = options.now ?? (() => new Date());
  let browser = null;
  let page = null;
  /** @type {{rows: Record<string, string>[] | null, from: string|null, to: string|null} | null} */
  let search = null;

  const waitIdle = async () => {
    await page.waitForFunction(
      () => {
        const C = window.ASPx?.GetControlCollection();
        const panel = C?.Get("CallFormPanel");
        const grid = C?.Get("CallFormPanel_contentSplitter_grd");
        return Boolean(panel && grid && !panel.InCallback() && !grid.InCallback());
      },
      { timeout: timeoutMs, polling: 500 },
    );
  };

  async function start() {
    if (browser) await browser.close().catch(() => {});
    browser = await puppeteer.launch({ executablePath: options.chromePath, headless: true });
    page = await browser.newPage();
    page.setDefaultTimeout(timeoutMs);
    await page.setUserAgent(options.userAgent ?? IDX_USER_AGENT);
    const response = await page.goto(options.baseUrl, { waitUntil: "networkidle2" });
    if (!response || response.status() >= 400) throw new Error(`IDX ${options.baseUrl} returned HTTP ${response?.status()}`);
    const html = await page.content();
    if (/captcha|cf-challenge|Human Verification/i.test(html)) throw new Error(`IDX ${options.baseUrl}: human check on the page; stop`);
    await page.waitForFunction(() => Boolean(window.ASPx?.GetControlCollection()?.Get("CallFormPanel")), { timeout: timeoutMs });
    const picked = await page.evaluate(pageStartSearch, { prefix: PREFIX, typeNames: [...options.typeNames] });
    if (picked.missing.length) throw new Error(`IDX: types not on the site: ${picked.missing.join(", ")}`);
    await new Promise((r) => setTimeout(r, 1500));
    await page.evaluate(() => window.CallFormPanel.PerformCallback("Search"));
    await new Promise((r) => setTimeout(r, 1000));
    await waitIdle();
    const range = await page.evaluate(() => {
      const C = window.ASPx.GetControlCollection();
      const day = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null);
      return {
        from: day(C.Get("CallFormPanel_contentSplitter_CallToolPanel_rc_T0G0I0_ITC_DateLayout_FromDate").GetDate()),
        to: day(C.Get("CallFormPanel_contentSplitter_CallToolPanel_rc_T0G0I0_ITC_DateLayout_ThruDate").GetDate()),
      };
    });
    const hasExcel = await page.evaluate(() => {
      const rc = window.ASPx.GetControlCollection().Get("CallFormPanel_contentSplitter_CallToolPanel_rc");
      return (rc?.CommandExecuted?.handlerInfoList ?? []).some((h) => String(h.handler).includes('"ExportExcel"'));
    });
    if (!hasExcel) {
      // Older IDX builds export only PDF: each window is read from the site's own grid pages.
      search = { rows: null, from: range.from, to: range.to };
      return;
    }
    const base64 = await page.evaluate(async () => {
      const form = document.forms[0];
      const body = new URLSearchParams(new FormData(form));
      body.set("__EVENTTARGET", "ExportExcel");
      body.set("__EVENTARGUMENT", "ExportExcel");
      const res = await fetch(form.action || location.href, {
        method: "POST",
        body,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      if (!res.ok) throw new Error(`export HTTP ${res.status}`);
      if (!/spreadsheetml/.test(res.headers.get("content-type") ?? "")) throw new Error(`export returned ${res.headers.get("content-type")}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    });
    search = { rows: readXlsxRows(Buffer.from(base64, "base64")), from: range.from, to: range.to };
  }

  /** The site's own count of party rows between two days, from the page's grid filter. */
  async function siteCount(lo, hi) {
    await page.evaluate(
      (a, b) => {
        const grid = window.ASPx.GetControlCollection().Get("CallFormPanel_contentSplitter_grd");
        grid.ApplyFilter(a === b ? `[Date] = #${a}#` : `[Date] >= #${a}# And [Date] <= #${b}#`);
      },
      lo,
      hi,
    );
    await new Promise((r) => setTimeout(r, 800));
    await waitIdle();
    return page.evaluate(() => {
      const pager = document.querySelector("#CallFormPanel_contentSplitter_grd_DXPagerBottom")?.textContent ?? "";
      const items = /\((\d+) items?\)/.exec(pager);
      if (items) return Number(items[1]);
      if (/No data to paginate/i.test(pager) || /0 Instruments/i.test(document.querySelector("#CallFormPanel_contentSplitter_grd")?.textContent ?? "")) return 0;
      return document.querySelectorAll("#CallFormPanel_contentSplitter_grd tr[id*=DXDataRow]").length;
    });
  }

  /** Every row of the filtered grid, read page by page from the site's own table, keyed by column caption. */
  async function gridRows() {
    const rows = [];
    for (let pageIndex = 0; pageIndex < 10_000; pageIndex += 1) {
      const read = await page.evaluate((index) => {
        const grid = window.ASPx.GetControlCollection().Get("CallFormPanel_contentSplitter_grd");
        const root = document.getElementById("CallFormPanel_contentSplitter_grd");
        const columns = [];
        for (let i = 0; i < grid.GetColumnCount(); i += 1) {
          const column = grid.GetColumn(i);
          if (column.visible) columns.push(column);
        }
        const captions = columns.sort((a, b) => a.visibleIndex - b.visibleIndex).map((c) => c.fieldName || c.name);
        const out = [...root.querySelectorAll("tr[id*=DXDataRow]")].map((tr) => {
          const cells = [...tr.children].filter((td) => td.tagName === "TD");
          return Object.fromEntries(captions.map((c, i) => [c, (cells[i]?.innerText ?? "").replace(/\s+/g, " ").trim()]));
        });
        return { out, pageCount: grid.GetPageCount(), pageIndex: grid.GetPageIndex(), expected: index };
      }, pageIndex);
      if (read.pageIndex !== pageIndex) throw new Error(`IDX grid is on page ${read.pageIndex}, expected ${pageIndex}`);
      rows.push(...read.out);
      if (pageIndex + 1 >= read.pageCount) break;
      await page.evaluate((next) => window.ASPx.GetControlCollection().Get("CallFormPanel_contentSplitter_grd").GotoPage(next), pageIndex + 1);
      await new Promise((r) => setTimeout(r, 800));
      await waitIdle();
    }
    return rows;
  }

  async function fetchWindow(from, to) {
    try {
      if (!search || !page || page.isClosed()) await start();
      const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
      const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
      if (search.from && lo < search.from) {
        throw new Error(`IDX Date Range covers ${search.from}..${search.to}; ${lo} is older (the site needs a name to search further back)`);
      }
      const count = await siteCount(lo, hi);
      const rows = (search.rows ?? (count ? await gridRows() : [])).filter((r) => {
        const d = idxDate(r.Date);
        return d && d >= lo && d <= hi;
      });
      if (count !== rows.length) {
        throw new Error(`IDX ${lo}..${hi}: export has ${rows.length} party rows but the site's grid shows ${count}`);
      }
      const records = groupIdxRows(rows, options.profile, { baseUrl: options.baseUrl, capturedAt: now().toISOString() });
      return { records, complete: true, expected: records.length, partyRows: count };
    } catch (error) {
      search = null;
      throw error;
    }
  }

  return {
    fetchWindow,
    coverage: () => ({ from: search?.from ?? null, to: search?.to ?? null }),
    close: async () => browser?.close().catch(() => {}),
  };
}
