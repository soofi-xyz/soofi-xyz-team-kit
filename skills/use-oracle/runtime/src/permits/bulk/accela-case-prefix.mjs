import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import path from "node:path";

import {
  BulkSourceStop,
  createBulkClient,
  politeFetch,
  sha256,
} from "./polite-fetch.mjs";

/**
 * Enumerate an Accela Citizen Access agency's records by case-number prefix.
 *
 * For an agency whose public General Search has no date range and no export
 * but whose "Permit Number" field matches by prefix: search
 * `<series><year>-NNNN` (ten case numbers per search) from 0000 upward and
 * stop the year after `missStop` consecutive empty prefixes past the last
 * hit. `detail` then fetches the record page of the grid rows the caller
 * selects (parcel number, type of work, census code, use).
 *
 * Anonymous public search only. One request at a time; the gap widens after
 * any 429/5xx (`Retry-After` honoured) and eases back after clean responses.
 * A login redirect, CAPTCHA or challenge page stops the run (BulkSourceStop).
 *
 * Layout under `outDir`, resumable from the receipts:
 *   grid/<year>/<batch>.ndjson.gz + .receipt.json   one batch = 10 prefixes
 *   grid/<year>/DONE.json
 *   detail/<year>/<batch>.ndjson.gz + .receipt.json
 *   detail/<year>/DONE.json
 * A year is safe to link only when its DONE.json exists.
 */
const PERMIT_NUMBER_FIELD =
  "ctl00$PlaceHolderMain$generalSearchForm$txtGSPermitNumber";
const SEARCH_BUTTON = "ctl00$PlaceHolderMain$btnNewSearch";

function decodeEntities(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

export function accelaSearchUrl({ baseUrl, agencyCode, module = "Building" }) {
  return `${String(baseUrl).replace(/\/+$/, "")}/${agencyCode}/Cap/CapHome.aspx?module=${module}&TabName=${module}`;
}

export function accelaDetailUrl({ baseUrl, agencyCode, module = "Building" }, row) {
  return `${String(baseUrl).replace(/\/+$/, "")}/${agencyCode}/Cap/CapDetail.aspx?Module=${module}&TabName=${module}&capID1=${row.capID1}&capID2=${row.capID2}&capID3=${row.capID3}&agencyCode=${agencyCode}`;
}

/** Every hidden/text input and selected option of an ASP.NET form page. */
export function parseAccelaForm(html) {
  const fields = {};
  for (const match of html.matchAll(
    /<select[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g,
  )) {
    const selected =
      match[2].match(/<option[^>]*selected[^>]*value="([^"]*)"/) ||
      match[2].match(/<option[^>]*value="([^"]*)"/);
    fields[decodeEntities(match[1])] = selected ? decodeEntities(selected[1]) : "";
  }
  for (const match of html.matchAll(/<input[^>]*type="(?:hidden|text)"[^>]*>/g)) {
    const name = match[0].match(/name="([^"]+)"/)?.[1];
    const value = match[0].match(/value="([^"]*)"/)?.[1] ?? "";
    if (name) fields[decodeEntities(name)] = decodeEntities(value);
  }
  return fields;
}

function capIds(href, origin) {
  const url = new URL(decodeEntities(href), origin);
  return {
    capID1: url.searchParams.get("capID1"),
    capID2: url.searchParams.get("capID2"),
    capID3: url.searchParams.get("capID3"),
  };
}

/** Rows of the General Search result grid. */
export function parseAccelaGridRows(html, { origin }) {
  const rows = [];
  for (const row of html.matchAll(/<tr[^>]*ACA_TabRow_(?:Odd|Even)[\s\S]*?<\/tr>/g)) {
    const cells = {};
    for (const match of row[0].matchAll(
      /id="ctl00_PlaceHolderMain_dgvPermitList_gdvPermitList_ctl\d+_(lbl\w+)"[^>]*>([\s\S]*?)<\/span>/g,
    )) {
      const value = decodeEntities(match[2].replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      if (value && !(match[1] in cells)) cells[match[1]] = value;
    }
    const href = row[0].match(/href="([^"]*CapDetail\.aspx[^"]*)"/)?.[1];
    const ids = href ? capIds(href, origin) : {};
    const caseNumber = cells.lblPermitNumber1 ?? cells.lblPermitNumber;
    if (!caseNumber) continue;
    rows.push({
      caseNumber,
      date: cells.lblUpdatedTime ?? null,
      recordType: cells.lblType ?? null,
      project: cells.lblProjectName ?? null,
      status: cells.lblStatus ?? null,
      shortNote: cells.lblShortNote ?? null,
      address: cells.lblPermitAddress ?? null,
      capID1: ids.capID1 ?? null,
      capID2: ids.capID2 ?? null,
      capID3: ids.capID3 ?? null,
    });
  }
  return rows;
}

/**
 * The record section of a CapDetail page as `label: | value |` text, from
 * "Record Status:" to the summary link. The owner block is cut by
 * `redact` before anything is written.
 */
export function parseAccelaDetailText(html, { redact = redactAccelaDetailText } = {}) {
  const caseNumber = html.match(/lblPermitNumber"[^>]*>([^<]+)</)?.[1]?.trim() ?? null;
  const text = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "")
      .replace(/<br\s*\/?>/gi, " | ")
      .replace(/<\/(?:div|tr|td|h\d|p|li|span)>/gi, " | ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .replace(/(\s*\|\s*)+/g, " | ");
  const start = text.indexOf("Record Status:");
  const end = text.indexOf("Print/View Summary", start);
  const section = text
    .slice(Math.max(0, start), end > start ? end : start + 8000)
    .slice(0, 12000);
  return { caseNumber, text: redact(section) };
}

/**
 * Keep only the labelled record fields the permit pipeline reads. Applicant,
 * owner, licensed-professional and contact blocks are dropped: no personal or
 * contractor data is stored by the bulk collectors.
 */
const KEPT_DETAIL_LABELS = [
  /Record Status:\s*\|?\s*[^|]*/i,
  /Parcel Number:\s*\|?\s*[^|]*/i,
  /Type of Work[^:|]*:\s*\|?\s*[^|]*/i,
  /Census Code[^:|]*::?\s*\|?\s*[^|]*/i,
  /\bUse:\s*\|?\s*[^|]*/i,
];
export function redactAccelaDetailText(section) {
  return KEPT_DETAIL_LABELS.map((pattern) => section.match(pattern)?.[0]?.trim())
    .filter(Boolean)
    .join(" | ");
}

function readGz(buffer) {
  return gunzipSync(buffer)
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function exists(filePath) {
  try {
    await readFile(filePath);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export function createAccelaCasePrefixCollector({
  baseUrl,
  agencyCode,
  module = "Building",
  series = "BLD",
  outDir,
  minimumDelayMs = 2000,
  missStop = 30,
  batchPrefixes = 10,
  detailBatch = 50,
  maximumBatchesPerYear = 2000,
  fetchImpl,
  client,
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  clock = Date.now,
  log = () => {},
}) {
  if (minimumDelayMs < 1000) {
    throw new Error("Accela case-prefix enumeration needs at least 1 s between requests");
  }
  const agency = { baseUrl, agencyCode, module };
  const searchUrl = accelaSearchUrl(agency);
  const origin = new URL(searchUrl).origin;
  const http = createBulkClient({ minimumDelayMs, fetchImpl, client });
  const now = () => new Date(clock()).toISOString();
  let extraDelay = 0;
  let cleanRun = 0;
  let requests = 0;
  let formPage = null;

  async function request(url, body) {
    if (extraDelay > 0) await sleep(extraDelay);
    requests += 1;
    const result = await politeFetch(
      http,
      url,
      body
        ? {
            method: "POST",
            body,
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              origin,
              referer: searchUrl,
            },
          }
        : { headers: { referer: searchUrl } },
      {
        maxAttempts: 6,
        sleep,
        onRetry: () => {
          // back off for the rest of the run, not only for this request
          cleanRun = 0;
          extraDelay = Math.min(30_000, Math.max(2000, Math.round((extraDelay || 1000) * 1.5)));
        },
      },
    );
    const text = result.text();
    if (!result.response.ok) throw new Error(`HTTP ${result.response.status} from ${url}`);
    if (/Error\.aspx|An error has occurred/i.test(text.slice(0, 3000))) {
      throw new Error(`Accela error page at ${url}`);
    }
    cleanRun += 1;
    if (cleanRun >= 40 && extraDelay > 0) {
      extraDelay = Math.round(extraDelay * 0.8);
      if (extraDelay < 250) extraDelay = 0;
      cleanRun = 0;
    }
    return { text, finalUrl: result.finalUrl };
  }

  async function freshForm() {
    formPage = (await request(searchUrl)).text;
  }

  /** All grid rows for one case-number prefix. */
  async function search(prefix) {
    if (!formPage) await freshForm();
    for (let attempt = 0; ; attempt += 1) {
      const fields = parseAccelaForm(formPage);
      fields[PERMIT_NUMBER_FIELD] = prefix;
      const result = await request(
        searchUrl,
        new URLSearchParams({
          ...fields,
          __EVENTTARGET: SEARCH_BUTTON,
          __EVENTARGUMENT: "",
        }).toString(),
      );
      if (/CapDetail\.aspx/i.test(new URL(result.finalUrl).pathname)) {
        // a single hit: the portal answers with the record page itself
        const { caseNumber } = parseAccelaDetailText(result.text);
        const status =
          result.text
            .match(/id="ctl00_PlaceHolderMain_lblRecordStatus"[^>]*>([^<]*)</)?.[1]
            ?.trim() ?? null;
        const location = result.text.match(/Project Location:[\s\S]{0,400}?<\/?\w/)?.[0];
        await freshForm();
        return [
          {
            caseNumber,
            date: null,
            recordType: null,
            project: null,
            status,
            shortNote: null,
            address: location
              ? decodeEntities(location.replace(/<[^>]*>?/g, " "))
                  .replace(/Project Location:|\s+/g, " ")
                  .trim()
              : null,
            ...capIds(result.finalUrl, origin),
            via: "single-hit-redirect",
          },
        ];
      }
      const text = result.text;
      if (/returned no results/i.test(text)) {
        formPage = text;
        return [];
      }
      const shown = text.match(/Showing\s+\d+-(\d+)\s+of\s+([\d,]+)(\+?)/);
      if (!shown) {
        if (attempt >= 1) throw new Error(`No result grid for ${prefix}`);
        await freshForm();
        continue;
      }
      formPage = text;
      const rows = parseAccelaGridRows(text, { origin });
      const reported = Number(shown[2].replace(/,/g, ""));
      let current = text;
      for (let page = 1; (rows.length < reported || shown[3]) && page <= 200; page += 1) {
        const next = current.match(
          /__doPostBack\(&#39;([^&]*gdvPermitList[^&]*)&#39;,&#39;&#39;\)"[^>]*>\s*Next\s*&gt;/i,
        );
        if (!next) break;
        const more = await request(
          searchUrl,
          new URLSearchParams({
            ...parseAccelaForm(current),
            __EVENTTARGET: decodeEntities(next[1]),
            __EVENTARGUMENT: "",
          }).toString(),
        );
        current = more.text;
        const got = parseAccelaGridRows(current, { origin });
        if (!got.length || rows.some((row) => row.caseNumber === got[0].caseNumber)) break;
        rows.push(...got);
        formPage = current;
      }
      return rows;
    }
  }

  async function gridYear(year) {
    const dir = path.join(outDir, "grid", String(year));
    await mkdir(dir, { recursive: true });
    if (await exists(path.join(dir, "DONE.json"))) return { year, resumed: true };
    let lastHit = -1;
    let batch = 0;
    let total = 0;
    for (const file of (await readdir(dir)).filter((name) => name.endsWith(".receipt.json")).sort()) {
      const receipt = JSON.parse(await readFile(path.join(dir, file), "utf8"));
      if (receipt.lastHitBlock != null) lastHit = Math.max(lastHit, receipt.lastHitBlock);
      batch = Math.max(batch, receipt.batch + 1);
      total += receipt.rows;
    }
    for (; batch < maximumBatchesPerYear; batch += 1) {
      if (batch * batchPrefixes - lastHit - 1 >= missStop) break;
      const out = [];
      let batchLast = null;
      const fetchedAt = now();
      const before = requests;
      for (let block = batch * batchPrefixes; block < (batch + 1) * batchPrefixes; block += 1) {
        const prefix = `${series}${year}-${String(block).padStart(4, "0")}`;
        const rows = (await search(prefix)).filter((row) => row.caseNumber?.startsWith(prefix));
        if (rows.length) {
          batchLast = block;
          lastHit = block;
        }
        for (const row of rows) {
          out.push({
            search: { method: "POST", url: searchUrl, form: { [PERMIT_NUMBER_FIELD]: prefix } },
            fetchedAt: now(),
            detailUrl: row.capID1 ? accelaDetailUrl(agency, row) : null,
            ...row,
          });
        }
      }
      const body = Buffer.from(out.map((row) => JSON.stringify(row)).join("\n") + (out.length ? "\n" : ""));
      const tag = String(batch).padStart(4, "0");
      await writeFile(path.join(dir, `${tag}.ndjson.gz`), gzipSync(body));
      await writeFile(
        path.join(dir, `${tag}.receipt.json`),
        `${JSON.stringify({ year, batch, fetchedAt, requests: requests - before, rows: out.length, lastHitBlock: batchLast, bytes: body.length, sha256: sha256(body) }, null, 1)}\n`,
      );
      total += out.length;
      log({ step: "grid", year, batch, rows: out.length, total, requests });
    }
    await writeFile(
      path.join(dir, "DONE.json"),
      `${JSON.stringify({ year, rows: total, lastHitBlock: lastHit, stopRule: `${missStop} empty ${batchPrefixes === 10 ? "10-number " : ""}prefixes past the last hit`, finishedAt: now() }, null, 1)}\n`,
    );
    return { year, rows: total, resumed: false };
  }

  /** Detail pages for the grid rows of a finished year that `select(row)` keeps. */
  async function detailYear(year, { select = () => true } = {}) {
    const gridDir = path.join(outDir, "grid", String(year));
    const dir = path.join(outDir, "detail", String(year));
    if (!(await exists(path.join(gridDir, "DONE.json")))) {
      throw new Error(`Grid year ${year} is not finished`);
    }
    await mkdir(dir, { recursive: true });
    if (await exists(path.join(dir, "DONE.json"))) return { year, resumed: true };
    const seen = new Set();
    const todo = [];
    for (const row of await readAccelaGridYear(outDir, year)) {
      if (seen.has(row.caseNumber)) continue;
      seen.add(row.caseNumber);
      if (row.detailUrl && select(row)) todo.push(row);
    }
    todo.sort((left, right) => left.caseNumber.localeCompare(right.caseNumber));
    for (let batch = 0; batch * detailBatch < todo.length; batch += 1) {
      const tag = String(batch).padStart(4, "0");
      if (await exists(path.join(dir, `${tag}.receipt.json`))) continue;
      const out = [];
      const fetchedAt = now();
      for (const row of todo.slice(batch * detailBatch, (batch + 1) * detailBatch)) {
        const page = await request(row.detailUrl);
        const { caseNumber, text } = parseAccelaDetailText(page.text);
        out.push({
          caseNumber: row.caseNumber,
          detailCaseNumber: caseNumber,
          request: { method: "GET", url: row.detailUrl },
          fetchedAt: now(),
          pageSha256: sha256(page.text),
          text,
        });
      }
      const body = Buffer.from(out.map((row) => JSON.stringify(row)).join("\n") + "\n");
      await writeFile(path.join(dir, `${tag}.ndjson.gz`), gzipSync(body));
      await writeFile(
        path.join(dir, `${tag}.receipt.json`),
        `${JSON.stringify({ year, batch, fetchedAt, records: out.length, bytes: body.length, sha256: sha256(body) }, null, 1)}\n`,
      );
      log({ step: "detail", year, batch, done: Math.min((batch + 1) * detailBatch, todo.length), of: todo.length });
    }
    await writeFile(
      path.join(dir, "DONE.json"),
      `${JSON.stringify({ year, records: todo.length, finishedAt: now() }, null, 1)}\n`,
    );
    return { year, records: todo.length, resumed: false };
  }

  return { search, gridYear, detailYear, requestCount: () => requests };
}

async function readYearDir(dir) {
  let names;
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".ndjson.gz")).sort();
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const rows = [];
  for (const name of names) rows.push(...readGz(await readFile(path.join(dir, name))));
  return rows;
}

export function readAccelaGridYear(outDir, year) {
  return readYearDir(path.join(outDir, "grid", String(year)));
}

export function readAccelaDetailYear(outDir, year) {
  return readYearDir(path.join(outDir, "detail", String(year)));
}

/** Years whose grid enumeration finished (DONE.json present). */
export async function finishedAccelaGridYears(outDir) {
  let years;
  try {
    years = (await readdir(path.join(outDir, "grid"))).filter((name) => /^\d{4}$/.test(name));
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const done = [];
  for (const year of years.sort()) {
    if (await exists(path.join(outDir, "grid", year, "DONE.json"))) done.push(year);
  }
  return done;
}

export { BulkSourceStop };
