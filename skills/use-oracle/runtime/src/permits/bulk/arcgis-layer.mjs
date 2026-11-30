import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  BulkSourceStop,
  createBulkClient,
  politeFetch,
  sha256,
} from "./polite-fetch.mjs";

/**
 * Page a public ArcGIS layer end to end, ordered by its object id, one
 * request at a time. Attributes only by default; `returnGeometry: true` also
 * keeps each feature's geometry (permit points, parcel polygons) for the
 * point-in-parcel link rule, in the spatial reference `outSR` when given. Writes the exact body of every page as
 * `page-<offset>.json` and one line per request to `receipts.ndjson`
 * (`url`, `fetchedAt`, `status`, `bytes`, `sha256`, `file`, `rows`), which is
 * what the snapshot builder reads to stamp each record with the request that
 * returned it. Resumable: pages already receipted are not requested again.
 *
 * Stops (BulkSourceStop) when the service wants a token or returns HTML.
 */
export function arcgisPageUrl(
  layerUrl,
  {
    offset,
    pageSize,
    outFields = "*",
    where = "1=1",
    orderBy = "OBJECTID",
    returnGeometry = false,
    outSR = null,
  },
) {
  const url = new URL(`${String(layerUrl).replace(/\/+$/, "")}/query`);
  url.searchParams.set("where", where);
  url.searchParams.set("outFields", outFields);
  url.searchParams.set("returnGeometry", returnGeometry ? "true" : "false");
  if (returnGeometry && outSR) url.searchParams.set("outSR", String(outSR));
  url.searchParams.set("orderByFields", orderBy);
  url.searchParams.set("resultOffset", String(offset));
  url.searchParams.set("resultRecordCount", String(pageSize));
  url.searchParams.set("f", "json");
  return url.toString();
}

async function readReceipts(receiptsPath) {
  try {
    return (await readFile(receiptsPath, "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

export async function fetchArcgisLayer({
  layerUrl,
  outDir,
  outFields = "*",
  where = "1=1",
  orderBy = "OBJECTID",
  returnGeometry = false,
  outSR = null,
  pageSize = 2000,
  maximumPages = 2000,
  minimumDelayMs = 2000,
  fetchImpl,
  client,
  sleep,
  clock = Date.now,
}) {
  await mkdir(outDir, { recursive: true });
  const receiptsPath = path.join(outDir, "receipts.ndjson");
  const done = new Map(
    (await readReceipts(receiptsPath))
      .filter((receipt) => receipt.status === 200)
      .map((receipt) => [receipt.file, receipt]),
  );
  const http = createBulkClient({ minimumDelayMs, fetchImpl, client });
  let rows = 0;
  let pages = 0;
  for (let page = 0; page < maximumPages; page += 1) {
    const offset = page * pageSize;
    const file = `page-${String(offset).padStart(7, "0")}.json`;
    const existing = done.get(file);
    if (existing) {
      rows += existing.rows;
      pages += 1;
      if (existing.rows < pageSize && !existing.exceededTransferLimit) break;
      continue;
    }
    const url = arcgisPageUrl(layerUrl, {
      offset,
      pageSize,
      outFields,
      where,
      orderBy,
      returnGeometry,
      outSR,
    });
    const { response, buffer } = await politeFetch(
      http,
      url,
      { headers: { accept: "application/json" } },
      sleep ? { sleep } : {},
    );
    let body;
    try {
      body = JSON.parse(buffer.toString("utf8"));
    } catch {
      throw new BulkSourceStop(`ArcGIS layer returned a non-JSON body: ${url}`, {
        code: "non_json_body",
        status: response.status,
      });
    }
    if (body.error) {
      const code = Number(body.error.code);
      if ([401, 403, 498, 499].includes(code)) {
        throw new BulkSourceStop(
          `ArcGIS layer refuses anonymous access (${code}): ${layerUrl}`,
          { code: "api_authorization", status: code },
        );
      }
      throw new Error(`ArcGIS query failed: ${JSON.stringify(body.error)}`);
    }
    if (!Array.isArray(body.features)) {
      throw new Error(`ArcGIS page has no features array: ${url}`);
    }
    await writeFile(path.join(outDir, file), buffer);
    const receipt = {
      url,
      fetchedAt: new Date(clock()).toISOString(),
      status: response.status,
      bytes: buffer.length,
      sha256: sha256(buffer),
      file,
      rows: body.features.length,
      exceededTransferLimit: body.exceededTransferLimit === true,
    };
    await appendFile(receiptsPath, `${JSON.stringify(receipt)}\n`);
    rows += receipt.rows;
    pages += 1;
    if (receipt.rows < pageSize && !receipt.exceededTransferLimit) break;
  }
  return { receiptsPath, pages, rows };
}

/** Read back `{attributes, geometry, requestUrl}` for every row of a fetched layer. */
export async function* readArcgisLayerRows(dir) {
  const receipts = (await readReceipts(path.join(dir, "receipts.ndjson")))
    .filter((receipt) => receipt.status === 200)
    .sort((left, right) => left.file.localeCompare(right.file));
  const seen = new Set();
  for (const receipt of receipts) {
    if (seen.has(receipt.file)) continue;
    seen.add(receipt.file);
    const body = JSON.parse(await readFile(path.join(dir, receipt.file), "utf8"));
    for (const feature of body.features ?? []) {
      yield {
        attributes: feature.attributes ?? {},
        geometry: feature.geometry ?? null,
        requestUrl: receipt.url,
      };
    }
  }
}
