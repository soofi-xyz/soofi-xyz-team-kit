/**
 * Prepare archive: the ONE place every Oracle download lands.
 *
 *   s3://elephant-oracle-prepare/prepare/<state>/<county>/<source>/
 *     properties/<parcelKey>/<captureId>/<files…> + receipt.json   one property
 *     bulk/<captureId>/<files…> + receipt.json                     many properties
 *
 * Layout, receipt fields and backfill rules:
 * `skills/use-oracle/reference/prepare-archive.md`.
 *
 * - `captureId` is the SHA-256 of the sorted `<sha256>  <name>` lines of the
 *   files (the `sha256sum` format), so archiving the same bytes twice is a
 *   no-op and every retry or backfill is safe.
 * - Every object is written with `If-None-Match: *`: nothing is overwritten.
 *   On a repeat, the first receipt (first capture time) wins.
 * - `receipt.json` is written last. A folder without it is incomplete; archive
 *   it again.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { safeKeyPart } from "./storage.ts";

export const PREPARE_ARCHIVE_BUCKET = "elephant-oracle-prepare";
export const PREPARE_ARCHIVE_REGION = "us-east-1";
export const PREPARE_RECEIPT_SCHEMA = "oracle.prepare-receipt.v1";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STATE = /^[a-z]{2}$/;
const SECRET_HEADER = /^(cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth-token)$/i;
const MAX_PUT_BYTES = 5 * 1024 ** 3;
const CONTENT_TYPES: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  json: "application/json",
  jsonl: "application/x-ndjson",
  geojson: "application/geo+json",
  csv: "text/csv",
  txt: "text/plain",
  xml: "application/xml",
  zip: "application/zip",
  pdf: "application/pdf",
};

export type PrepareTarget = {
  /** Two-letter state, lowercase (`fl`). */
  state: string;
  /** County slug (`duval`, `palm-beach`). */
  county: string;
  /** Source slug: `appraisal`, `permits-<jurisdiction>`, `gis-parcels`, … */
  source: string;
  kind: "properties" | "bulk";
  /** Official parcel id; required for `properties`, not allowed for `bulk`. */
  parcelId?: string;
};

/** `name` is the object name under the capture folder (may hold `/`). */
export type ArchiveFile = { name: string; path: string };

export type ReceiptFile = { name: string; bytes: number; sha256: string; contentType: string };

export type PrepareDetails = {
  /** ISO-8601 UTC time the source was fetched. */
  capturedAt: string;
  /** What produced the files: `elephant-cli prepare (fetch)`, `permit adapter accela`, … */
  tool: string;
  /** The source request; secret headers are dropped before it is stored. */
  request?: Record<string, unknown> | null;
  notes?: string | null;
};

export type ArchiveResult = {
  bucket: string;
  prefix: string;
  captureId: string;
  uploaded: number;
  existing: number;
};

/** Off only when `PREPARE_ARCHIVE=off` (tests, offline local runs). */
export function prepareArchiveEnabled(): boolean {
  return (process.env.PREPARE_ARCHIVE ?? "").toLowerCase() !== "off";
}

export function archivePrefix(target: PrepareTarget): string {
  const { state, county, source, kind, parcelId } = target;
  if (!STATE.test(state)) throw new Error(`state must be two lowercase letters: ${state}`);
  if (!SLUG.test(county)) throw new Error(`county must be a slug: ${county}`);
  if (!SLUG.test(source)) throw new Error(`source must be a slug: ${source}`);
  const base = `prepare/${state}/${county}/${source}/${kind}`;
  if (kind === "bulk") {
    if (parcelId) throw new Error("bulk captures cover many properties: drop the parcel id");
    return base;
  }
  if (kind !== "properties") throw new Error(`kind must be properties or bulk: ${String(kind)}`);
  if (!parcelId) throw new Error("properties captures need the official parcel id");
  return `${base}/${safeKeyPart(parcelId)}`;
}

export function captureIdOf(files: ReadonlyArray<Pick<ReceiptFile, "name" | "sha256">>): string {
  // Byte order by name (as `LC_ALL=C sort`), never locale order.
  const lines = [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((file) => `${file.sha256}  ${file.name}\n`);
  return createHash("sha256").update(lines.join("")).digest("hex");
}

export function redactRequest(request: Record<string, unknown> | null | undefined) {
  if (!request) return null;
  const headers = request.headers;
  if (!headers || typeof headers !== "object") return request;
  return {
    ...request,
    headers: Object.fromEntries(
      Object.entries(headers as Record<string, unknown>).filter(([name]) => !SECRET_HEADER.test(name)),
    ),
  };
}

async function describe(file: ArchiveFile): Promise<ReceiptFile> {
  const name = file.name.replaceAll("\\", "/");
  if (!name || name.startsWith("/") || name.split("/").some((part) => part === ".." || part === "")) {
    throw new Error(`file name must be a relative path: ${file.name}`);
  }
  if (name === "receipt.json") throw new Error("receipt.json is reserved for the receipt");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file.path)) hash.update(chunk as Buffer);
  const { size } = await stat(file.path);
  if (size > MAX_PUT_BYTES) {
    // ponytail: single PutObject caps at 5 GB; split the download or add multipart if one ever exceeds it.
    throw new Error(`${name} is over 5 GB; split it before archiving`);
  }
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  return {
    name,
    bytes: size,
    sha256: hash.digest("hex"),
    contentType: CONTENT_TYPES[extension] ?? "application/octet-stream",
  };
}

function isAlreadyThere(error: unknown): boolean {
  const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
  return status === 412 || (error as Error)?.name === "PreconditionFailed";
}

/** Upload once; `false` when the key already exists. */
async function putOnce(
  client: S3Client,
  bucket: string,
  key: string,
  body: Buffer | (() => NodeJS.ReadableStream),
  meta: { bytes: number; sha256: string; contentType: string },
): Promise<boolean> {
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: Buffer.isBuffer(body) ? body : (body() as never),
        ContentLength: meta.bytes,
        ContentType: meta.contentType,
        ChecksumSHA256: Buffer.from(meta.sha256, "hex").toString("base64"),
        Metadata: { sha256: meta.sha256 },
        IfNoneMatch: "*",
      }),
    );
    return true;
  } catch (error) {
    if (isAlreadyThere(error)) return false;
    throw error;
  }
}

let defaultClient: S3Client | null = null;

export async function archivePrepare(
  target: PrepareTarget,
  files: ArchiveFile[],
  details: PrepareDetails,
  options: { client?: S3Client; bucket?: string } = {},
): Promise<ArchiveResult> {
  if (files.length === 0) throw new Error("nothing to archive");
  if (Number.isNaN(Date.parse(details.capturedAt))) {
    throw new Error(`capturedAt must be an ISO-8601 time: ${details.capturedAt}`);
  }
  const bucket = options.bucket ?? process.env.PREPARE_ARCHIVE_BUCKET ?? PREPARE_ARCHIVE_BUCKET;
  const client =
    options.client ?? (defaultClient ??= new S3Client({ region: PREPARE_ARCHIVE_REGION }));
  const base = archivePrefix(target);
  const described = await Promise.all(files.map(describe));
  if (new Set(described.map((file) => file.name)).size !== described.length) {
    throw new Error("file names must be unique within one capture");
  }
  const captureId = captureIdOf(described);
  const prefix = `${base}/${captureId}`;
  let uploaded = 0;
  let existing = 0;
  for (const [index, file] of described.entries()) {
    const source = files[index]!.path;
    const fresh = await putOnce(client, bucket, `${prefix}/${file.name}`, () => createReadStream(source), file);
    if (fresh) uploaded += 1;
    else existing += 1;
  }
  const receipt = {
    schema: PREPARE_RECEIPT_SCHEMA,
    state: target.state,
    county: target.county,
    source: target.source,
    kind: target.kind,
    parcelId: target.parcelId ?? null,
    parcelKey: target.parcelId ? safeKeyPart(target.parcelId) : null,
    captureId,
    capturedAt: new Date(details.capturedAt).toISOString(),
    archivedAt: new Date().toISOString(),
    tool: details.tool,
    request: redactRequest(details.request),
    notes: details.notes ?? null,
    files: described,
  };
  const body = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`);
  const sha256 = createHash("sha256").update(body).digest("hex");
  await putOnce(client, bucket, `${prefix}/receipt.json`, body, {
    bytes: body.length,
    sha256,
    contentType: "application/json",
  });
  return { bucket, prefix, captureId, uploaded, existing };
}
