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
 */
const SEARCH_BODY_TEMPLATE = JSON.parse(
  readFileSync(new URL("./energov-search-body.json", import.meta.url), "utf8"),
);

/** The CSS search page's own request body: all modules' criteria empty, permits only. */
export function energovPermitSearchBody({ pageSize, pageNumber = 1 }) {
  return {
    ...structuredClone(SEARCH_BODY_TEMPLATE),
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
  searchBody = energovPermitSearchBody,
  fetchImpl,
  client,
  sleep,
  clock = Date.now,
}) {
  await mkdir(outDir, { recursive: true });
  const url = energovSearchUrl(baseUrl);
  const http = createBulkClient({ minimumDelayMs, fetchImpl, client });
  let total = Infinity;
  let rows = 0;
  let pages = 0;
  for (let page = 1; (page - 1) * pageSize < total && page <= maximumPages; page += 1) {
    const file = `page-${String(page).padStart(5, "0")}.json`;
    const existing = await readJsonIfExists(path.join(outDir, file));
    let body = existing;
    if (!body) {
      const requestBody = JSON.stringify(searchBody({ pageSize, pageNumber: page }));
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
    total = body.Result.TotalFound ?? body.Result.PermitsFound ?? 0;
    rows += body.Result.EntityResults.length;
    pages += 1;
    if (body.Result.EntityResults.length === 0) break;
  }
  const template = searchBody({ pageSize, pageNumber: 1 });
  delete template.PageNumber;
  await writeFile(
    path.join(outDir, "request-body.json"),
    `${JSON.stringify({ url, body: template }, null, 1)}\n`,
  );
  return { url, pages, rows, total: Number.isFinite(total) ? total : null };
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
