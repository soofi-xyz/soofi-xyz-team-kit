import { readFileSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { createBulkClient, politeFetch, sha256 } from "./polite-fetch.mjs";

/**
 * Enumerate every permit of a Tyler EnerGov Citizen Self Service tenant
 * through the public search API its own "Search" page calls
 * (`POST <base>/api/energov/search/search`, no login), sorted by issue date,
 * one page at a time. The tenant headers are the ones the public page sends
 * for the anonymous tenant; nothing is presented as a browser.
 *
 * Use only where the tenant answers an honestly identified client. A tenant
 * whose front end refuses scripted clients (403) is a blocked source: the
 * first request stops with BulkSourceStop and the jurisdiction goes to a
 * records request.
 *
 * Writes each page body as `page-<n>.json`, a receipt line per request to
 * `receipts.ndjson`, and `request-body.json` (the body without the page
 * number), which the snapshot builder replays into `source_http_request`.
 *
 * The search runs on an Elasticsearch index that serves at most
 * `ENERGOV_RESULT_WINDOW` hits of one query, however it is paged. A query
 * whose total is larger is never paged into a silently truncated set: the
 * collector writes `over-window.json` and returns `complete: false`. Split
 * such a tenant with `fetchEnergovPermitsByKeyword` (one ExactMatch query per
 * street name, then per address for a street still over the window). A query
 * paged to the end writes `DONE.json`.
 */
const SEARCH_BODY_TEMPLATE = JSON.parse(
  readFileSync(new URL("./energov-search-body.json", import.meta.url), "utf8"),
);

/** Hits one EnerGov search query can return (Elasticsearch `max_result_window`). */
export const ENERGOV_RESULT_WINDOW = 10_000;

/** The CSS search page's own request body: all modules' criteria empty, permits only. */
export function energovPermitSearchBody({ pageSize, pageNumber = 1, keyword = "", exactMatch = false }) {
  return {
    ...structuredClone(SEARCH_BODY_TEMPLATE),
    Keyword: keyword,
    ExactMatch: Boolean(exactMatch && keyword),
    PageNumber: pageNumber,
    PageSize: pageSize,
    SortBy: "IssueDate",
    SortAscending: true,
  };
}

export function energovSearchUrl(baseUrl) {
  return `${String(baseUrl).replace(/\/+$/, "")}/api/energov/search/search`;
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function fetchEnergovPermits({
  baseUrl,
  tenantName,
  tenantId = "1",
  outDir,
  pageSize = 100,
  maximumPages = 5000,
  minimumDelayMs = 1500,
  keyword = "",
  exactMatch = false,
  resultWindow = ENERGOV_RESULT_WINDOW,
  searchBody = energovPermitSearchBody,
  fetchImpl,
  client,
  sleep,
  clock = Date.now,
}) {
  await mkdir(outDir, { recursive: true });
  const url = energovSearchUrl(baseUrl);
  const http = createBulkClient({ minimumDelayMs, fetchImpl, client });
  const bodyFor = (pageNumber) => searchBody({ pageSize, pageNumber, keyword, exactMatch });
  const overWindow = await readJsonIfExists(path.join(outDir, "over-window.json"));
  if (overWindow) {
    return { url, pages: 0, rows: 0, total: overWindow.total, complete: false, overWindow: true };
  }
  let total = Infinity;
  let rows = 0;
  let pages = 0;
  for (let page = 1; (page - 1) * pageSize < total && page <= maximumPages; page += 1) {
    const file = `page-${String(page).padStart(5, "0")}.json`;
    const existing = await readJsonIfExists(path.join(outDir, file));
    let body = existing;
    if (!body) {
      const requestBody = JSON.stringify(bodyFor(page));
      const { response, buffer } = await politeFetch(
        http,
        url,
        {
          method: "POST",
          body: requestBody,
          headers: {
            "content-type": "application/json;charset=UTF-8",
            accept: "application/json",
            tenantId: String(tenantId),
            tenantName,
            "Tyler-TenantUrl": tenantName,
            "Tyler-Tenant-Culture": "en-US",
          },
        },
        sleep ? { sleep } : {},
      );
      body = JSON.parse(buffer.toString("utf8"));
      if (!response.ok || !body.Success || !Array.isArray(body.Result?.EntityResults)) {
        throw new Error(`EnerGov search page ${page} failed (HTTP ${response.status})`);
      }
      const found = energovTotal(body);
      if (page === 1 && found > resultWindow) {
        await writeFile(
          path.join(outDir, "over-window.json"),
          `${JSON.stringify({ url, keyword, exactMatch, total: found, resultWindow, fetchedAt: new Date(clock()).toISOString() }, null, 1)}\n`,
        );
        return { url, pages: 0, rows: 0, total: found, complete: false, overWindow: true };
      }
      await writeFile(path.join(outDir, file), buffer);
      await appendFile(
        path.join(outDir, "receipts.ndjson"),
        `${JSON.stringify({
          method: "POST",
          url,
          bodySha256: sha256(requestBody),
          page,
          pageSize,
          fetchedAt: new Date(clock()).toISOString(),
          status: response.status,
          bytes: buffer.length,
          sha256: sha256(buffer),
          rows: body.Result.EntityResults.length,
          file,
        })}\n`,
      );
    }
    total = energovTotal(body);
    rows += body.Result.EntityResults.length;
    pages += 1;
    if (body.Result.EntityResults.length === 0) break;
  }
  const template = bodyFor(1);
  delete template.PageNumber;
  await writeFile(
    path.join(outDir, "request-body.json"),
    `${JSON.stringify({ url, body: template }, null, 1)}\n`,
  );
  const finalTotal = Number.isFinite(total) ? total : null;
  const complete = finalTotal !== null && rows >= finalTotal;
  if (complete) {
    await writeFile(
      path.join(outDir, "DONE.json"),
      `${JSON.stringify({ url, keyword, exactMatch, total: finalTotal, rows, pages }, null, 1)}\n`,
    );
  }
  return { url, pages, rows, total: finalTotal, complete, overWindow: false };
}

function energovTotal(body) {
  return body.Result?.TotalFound ?? body.Result?.PermitsFound ?? 0;
}

const keywordDir = (outDir, keyword) =>
  path.join(outDir, "keywords", sha256(keyword).slice(0, 16));

/**
 * Collect a tenant too large for one query: one ExactMatch keyword query per
 * entry of `keywords` (street names), each into `keywords/<sha256 prefix>/`.
 * A keyword still over the result window is retried as its `fallback`
 * keywords (that street's addresses), when given. `keywords-summary.json`
 * lists every keyword with its outcome; a keyword still over the window after
 * its fallback is reported in `incomplete`, never dropped silently.
 */
export async function fetchEnergovPermitsByKeyword({
  keywords,
  fallback = () => [],
  outDir,
  log = () => {},
  ...options
}) {
  await mkdir(outDir, { recursive: true });
  const outcomes = [];
  const incomplete = [];
  let rows = 0;
  const run = async (keyword, parent = null) => {
    const dir = keywordDir(outDir, keyword);
    const result = await fetchEnergovPermits({ ...options, outDir: dir, keyword, exactMatch: true });
    outcomes.push({
      keyword,
      parent,
      dir: path.relative(outDir, dir),
      total: result.total,
      rows: result.rows,
      complete: result.complete,
      overWindow: result.overWindow,
    });
    rows += result.rows;
    log({ event: "energov_keyword", keyword, total: result.total, complete: result.complete });
    return result;
  };
  for (const keyword of keywords) {
    const result = await run(keyword);
    if (!result.overWindow) continue;
    const finer = fallback(keyword) ?? [];
    if (finer.length === 0) {
      incomplete.push({ keyword, total: result.total });
      continue;
    }
    for (const address of finer) {
      const sub = await run(address, keyword);
      if (sub.overWindow) incomplete.push({ keyword: address, parent: keyword, total: sub.total });
    }
  }
  const summary = { keywords: outcomes.length, rows, incomplete, complete: incomplete.length === 0, outcomes };
  await writeFile(path.join(outDir, "keywords-summary.json"), `${JSON.stringify(summary, null, 1)}\n`);
  return { keywords: outcomes.length, rows, incomplete, complete: summary.complete };
}

/**
 * Read back `{entity, request}` for every row of a keyword-split tenant, each
 * case once (the first keyword that returned it), in keyword order.
 */
export async function* readEnergovKeywordRows(dir) {
  const summary = await readJsonIfExists(path.join(dir, "keywords-summary.json"));
  if (!summary) return;
  const seen = new Set();
  for (const outcome of summary.outcomes) {
    if (outcome.overWindow) continue;
    for await (const row of readEnergovRows(path.join(dir, outcome.dir))) {
      const key = row.entity.CaseId ?? row.entity.CaseNumber;
      if (key != null && seen.has(key)) continue;
      if (key != null) seen.add(key);
      yield row;
    }
  }
}

/** Read back `{entity, request}` for every row of a fetched tenant. */
export async function* readEnergovRows(dir) {
  const template = await readJsonIfExists(path.join(dir, "request-body.json"));
  if (!template) return;
  for (let page = 1; ; page += 1) {
    const body = await readJsonIfExists(
      path.join(dir, `page-${String(page).padStart(5, "0")}.json`),
    );
    if (!body) return;
    const request = {
      method: "POST",
      url: template.url,
      headers: { "content-type": "application/json" },
      json: { ...template.body, PageNumber: page },
    };
    for (const entity of body.Result?.EntityResults ?? []) yield { entity, request };
  }
}
