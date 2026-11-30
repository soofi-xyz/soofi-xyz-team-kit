import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { createBulkClient, politeFetch, sha256 } from "./polite-fetch.mjs";

/**
 * Fetch a list of published report documents byte for byte, with a receipt
 * per document (`manifest.json`). Two kinds of entry:
 *
 *   {url}                                   the issuer's own live document
 *   {originalUrl, waybackTimestamp, ...}    an Internet Archive capture of
 *                                           the issuer's own document, for a
 *                                           report the issuer has taken down
 *
 * An archive capture is requested in raw mode (`id_`: the archived bytes, no
 * replay rewriting) and in the scheme-less form, because that URL becomes the
 * record's `source_http_request.url` and the lexicon URL pattern refuses a
 * second `https:` inside the path. It is always a copy of the issuer's own
 * report, never a third party's data; the manifest keeps `originalUrl` and
 * marks the role `archived_copy`. Only the archive is contacted for such an
 * entry — never a site that blocks automated clients.
 *
 * Resumable: a document already present in the manifest is skipped.
 */
export function waybackRawUrl(originalUrl, timestamp) {
  if (!/^\d{14}$/.test(String(timestamp))) {
    throw new Error(`Invalid Internet Archive timestamp "${timestamp}"`);
  }
  const schemeless = String(originalUrl)
    .replace(/^https?:\/\//i, "")
    .replace(/^([^/]+):(?:80|443)\//, "$1/");
  return `https://web.archive.org/web/${timestamp}id_/${schemeless}`;
}

export function documentFileName(url) {
  const tail = decodeURIComponent(
    String(url).replace(/^https?:\/\/[^/]+\//i, ""),
  );
  return tail.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-150);
}

async function readManifest(manifestPath) {
  try {
    return JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

export async function fetchDocumentList({
  entries,
  outDir,
  minimumDelayMs = 1500,
  fetchImpl,
  client,
  sleep,
  clock = Date.now,
  requirePdf = false,
}) {
  await mkdir(outDir, { recursive: true });
  const manifestPath = path.join(outDir, "manifest.json");
  const manifest = await readManifest(manifestPath);
  const done = new Set(
    manifest.filter((entry) => entry.present).map((entry) => entry.originalUrl),
  );
  const http = createBulkClient({ minimumDelayMs, fetchImpl, client });
  const summary = { requested: 0, fetched: 0, skipped: 0, missing: 0 };

  for (const entry of entries) {
    const originalUrl = entry.originalUrl ?? entry.url;
    if (done.has(originalUrl)) {
      summary.skipped += 1;
      continue;
    }
    const archived = Boolean(entry.waybackTimestamp);
    const url = archived
      ? waybackRawUrl(originalUrl, entry.waybackTimestamp)
      : entry.url;
    const file = documentFileName(originalUrl);
    const receipt = {
      url,
      originalUrl,
      sourceRole: archived ? "archived_copy" : "primary",
      waybackTimestamp: entry.waybackTimestamp ?? null,
      cdxDigest: entry.cdxDigest ?? null,
      file,
      present: false,
      httpStatus: null,
      fetchedAt: new Date(clock()).toISOString(),
    };
    summary.requested += 1;
    const { response, buffer } = await politeFetch(
      http,
      url,
      {},
      { expect: "binary", ...(sleep ? { sleep } : {}) },
    );
    receipt.httpStatus = response.status;
    const isPdf = buffer.subarray(0, 5).toString("latin1") === "%PDF-";
    if (response.ok && (!requirePdf || isPdf)) {
      await writeFile(path.join(outDir, file), buffer);
      Object.assign(receipt, {
        present: true,
        bytes: buffer.length,
        sha256: sha256(buffer),
        isPdf,
        contentType: response.headers.get("content-type"),
        lastModified: response.headers.get("last-modified"),
      });
      summary.fetched += 1;
    } else {
      summary.missing += 1;
    }
    const index = manifest.findIndex((item) => item.originalUrl === originalUrl);
    if (index >= 0) manifest[index] = receipt;
    else manifest.push(receipt);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 1)}\n`);
  }
  return { manifestPath, ...summary };
}
