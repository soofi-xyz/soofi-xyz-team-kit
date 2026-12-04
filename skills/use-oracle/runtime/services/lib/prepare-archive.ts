/**
 * Prepare archive: the ONE place all Oracle data for a county lands, the raw
 * downloads and everything derived from them. Only secrets and incomplete
 * temp files stay out (`excludedReason`).
 *
 *   s3://elephant-oracle-prepare/prepare/<state>/<county>/<source>/
 *     properties/<parcelKey>/<captureId>/          one property's downloads
 *     bulk/<captureId>/                            one download covering many properties
 *     derived/<captureId>/                         a folder produced from downloads
 *     derived/properties/<parcelKey>/<captureId>/  one property's derived files
 *     documents/<instrumentKey>/<captureId>/       one recorded document
 *   (every capture ends with receipt.json)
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
 *   it again. A capture whose receipt already exists is skipped without
 *   uploading anything.
 * - One capture holds at most `MAX_CAPTURE_FILES` files. Larger folders are
 *   split by subfolder first (`planParts`).
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";

import { safeKeyPart } from "./storage.ts";

export const PREPARE_ARCHIVE_BUCKET = "elephant-oracle-prepare";
export const PREPARE_ARCHIVE_REGION = "us-east-1";
export const PREPARE_RECEIPT_SCHEMA = "oracle.prepare-receipt.v1";
/** Files per capture (and per receipt). Larger folders are split. */
export const MAX_CAPTURE_FILES = 50_000;

export const PREPARE_KINDS = ["properties", "bulk", "derived", "documents"] as const;
export type PrepareKind = (typeof PREPARE_KINDS)[number];

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STATE = /^[a-z]{2}$/;
const SECRET_HEADER = /^(cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth-token)$/i;
/** Files above this go up as a multipart upload (a single PutObject caps at 5 GB). */
let multipartThreshold = 5 * 1024 ** 3;
/** Multipart part size floor; parts grow so one file stays under 10,000 parts. */
let multipartPartBytes = 64 * 1024 ** 2;

/** Tests: lower the multipart threshold and part size (null restores the defaults). */
export function setMultipartLimits(limits: { threshold: number; partBytes: number } | null): void {
  multipartThreshold = limits?.threshold ?? 5 * 1024 ** 3;
  multipartPartBytes = limits?.partBytes ?? 64 * 1024 ** 2;
}
const CONTENT_TYPES: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  json: "application/json",
  jsonl: "application/x-ndjson",
  ndjson: "application/x-ndjson",
  geojson: "application/geo+json",
  csv: "text/csv",
  txt: "text/plain",
  log: "text/plain",
  xml: "application/xml",
  zip: "application/zip",
  gz: "application/gzip",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  tif: "image/tiff",
  tiff: "image/tiff",
  parquet: "application/vnd.apache.parquet",
  car: "application/vnd.ipld.car",
};

/**
 * Path segments that never leave the machine. Secrets: cookies, tokens,
 * session/auth files, `.env` files, keys, browser profiles. Temp: incomplete
 * capture dirs (`.capture-*`) and in-flight `*.tmp` / partial downloads.
 */
const SECRET_SEGMENTS: RegExp[] = [
  /^\.env(\..*)?$/i,
  /cookie/i,
  /(^|[-_.])(access|refresh|id|auth|api|bearer)?[-_]?tokens?([-_.]|$)/i,
  /(^|[-_.])sessions?([-_.]|$)/i,
  /^(auth|credentials?|secrets?)([-_.].*)?$/i,
  /storage[-_]?state/i,
  /(browser|chrome|chromium|firefox|playwright|puppeteer)[-_]?(profile|user[-_]?data)/i,
  /^user[-_]?data([-_]?dir)?$/i,
  /^(Local State|Login Data|Web Data)$/,
  /\.(pem|key|p12|pfx)$/i,
];
const TEMP_SEGMENTS: RegExp[] = [/^\.capture-/, /\.tmp$/i, /\.(part|partial|crdownload)$/i];

/** `"secret"`, `"temp"` or null for a relative path (any segment). */
export function excludedReason(relativePath: string): "secret" | "temp" | null {
  const segments = relativePath.split(/[\\/]/).filter(Boolean);
  if (segments.some((segment) => SECRET_SEGMENTS.some((pattern) => pattern.test(segment)))) return "secret";
  if (segments.some((segment) => TEMP_SEGMENTS.some((pattern) => pattern.test(segment)))) return "temp";
  return null;
}

export type PrepareTarget = {
  /** Two-letter state, lowercase (`fl`). */
  state: string;
  /** County slug (`duval`, `palm-beach`). */
  county: string;
  /** Source slug: `appraisal`, `permits-<jurisdiction>`, `recorder-<vendor>`, `publish`, … */
  source: string;
  kind: PrepareKind;
  /**
   * Official parcel id. Required for `properties` (or `parcelKey`), optional
   * for `derived` (per-parcel derived files), not allowed otherwise.
   */
  parcelId?: string | null;
  /** The local parcel folder name, when the official id is unknown. */
  parcelKey?: string | null;
  /** Recorded instrument number; required for `documents`, only there. */
  instrument?: string | null;
};

/** `name` is the object name under the capture folder (may hold `/`). */
export type ArchiveFile = { name: string; path: string };

export type ReceiptFile = { name: string; bytes: number; sha256: string; contentType: string };

export type PrepareDetails = {
  /** ISO-8601 UTC time the source was fetched (derived: when produced). */
  capturedAt: string;
  /** What produced the files: `oracle runtime capture (fetch)`, `permit adapter accela`, … */
  tool: string;
  /** The source request; secret headers are dropped before it is stored. */
  request?: Record<string, unknown> | null;
  notes?: string | null;
  /** Local job or run id (`full-20261126`). */
  run?: string | null;
  /** The uploaded folder relative to DATA_DIR; file names are relative to it. */
  localPath?: string | null;
  /** Archive prefixes or source slugs the files were produced from. */
  derivedFrom?: string[] | null;
  /** Permit responses: the harvest status (`done`, `blocked`, `failed`, …). */
  harvestStatus?: string | null;
  /** Permit responses: the raw response mode (`live`, `bulk-linked`, …). */
  harvestMode?: string | null;
  /** Documents. */
  docType?: string | null;
  recordedDate?: string | null;
  pages?: number | null;
  /** A capture that is one part of a split folder. */
  part?: { path: string; index: number; count: number } | null;
};

export type ArchiveResult = {
  bucket: string;
  prefix: string;
  captureId: string;
  uploaded: number;
  existing: number;
  bytes: number;
};

/** Off only when `PREPARE_ARCHIVE=off` (tests, offline local runs). */
export function prepareArchiveEnabled(): boolean {
  return (process.env.PREPARE_ARCHIVE ?? "").toLowerCase() !== "off";
}

function keyOfParcel(target: PrepareTarget): string | null {
  if (target.parcelId) return safeKeyPart(target.parcelId);
  if (target.parcelKey) {
    if (safeKeyPart(target.parcelKey) !== target.parcelKey) {
      throw new Error(`parcelKey must already be a safe key: ${target.parcelKey}`);
    }
    return target.parcelKey;
  }
  return null;
}

/** The folder above `<captureId>/` for a target. */
export function archivePrefix(target: PrepareTarget): string {
  const { state, county, source, kind } = target;
  if (!STATE.test(state)) throw new Error(`state must be two lowercase letters: ${state}`);
  if (!SLUG.test(county)) throw new Error(`county must be a slug: ${county}`);
  if (!SLUG.test(source)) throw new Error(`source must be a slug: ${source}`);
  if (!PREPARE_KINDS.includes(kind)) throw new Error(`kind must be one of ${PREPARE_KINDS.join(", ")}: ${String(kind)}`);
  const base = `prepare/${state}/${county}/${source}/${kind}`;
  const parcelKey = keyOfParcel(target);
  if (kind !== "documents" && target.instrument) throw new Error("only documents captures take an instrument");
  switch (kind) {
    case "properties":
      if (!parcelKey) throw new Error("properties captures need the official parcel id");
      return `${base}/${parcelKey}`;
    case "derived":
      return parcelKey ? `${base}/properties/${parcelKey}` : base;
    case "documents":
      if (parcelKey) throw new Error("documents captures are keyed by instrument: drop the parcel id");
      if (!target.instrument) throw new Error("documents captures need the instrument number");
      return `${base}/${safeKeyPart(target.instrument)}`;
    default:
      if (parcelKey) throw new Error("bulk captures cover many properties: drop the parcel id");
      return base;
  }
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

export function contentTypeOf(name: string): string {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

/** Run `work` over `items` with at most `limit` in flight. */
export async function forEachLimit<T>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next++;
      await work(items[index]!, index);
    }
  });
  await Promise.all(workers);
}

async function describe(file: ArchiveFile): Promise<ReceiptFile> {
  const name = file.name.replaceAll("\\", "/");
  if (!name || name.startsWith("/") || name.split("/").some((part) => part === ".." || part === "")) {
    throw new Error(`file name must be a relative path: ${file.name}`);
  }
  if (name === "receipt.json") throw new Error("receipt.json is reserved for the receipt");
  const excluded = excludedReason(name);
  if (excluded) throw new Error(`${name} is a ${excluded} file and never goes to the archive`);
  const { size } = await stat(file.path);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file.path)) hash.update(chunk as Buffer);
  return { name, bytes: size, sha256: hash.digest("hex"), contentType: contentTypeOf(name) };
}

function statusOf(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
}

function isAlreadyThere(error: unknown): boolean {
  return statusOf(error) === 412 || (error as Error)?.name === "PreconditionFailed";
}

/** True when the key exists; false when missing or HEAD is not allowed. */
async function headExists(client: S3Client, bucket: string, key: string): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch {
    // 404, or 403 for a writer without s3:GetObject: fall back to conditional PUTs.
    return false;
  }
}

/**
 * Multipart upload for files above the PutObject limit. The completion carries
 * If-None-Match: *, so an existing key is never overwritten; the upload is aborted on any error.
 */
async function putMultipartOnce(
  client: S3Client,
  bucket: string,
  key: string,
  source: string,
  meta: { bytes: number; sha256: string; contentType: string },
): Promise<boolean> {
  if (await headExists(client, bucket, key)) return false;
  const partBytes = Math.max(multipartPartBytes, Math.ceil(meta.bytes / 9_000));
  const created = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      ContentType: meta.contentType,
      Metadata: { sha256: meta.sha256 },
    }),
  );
  const uploadId = created.UploadId!;
  try {
    const parts: Array<{ PartNumber: number; ETag?: string }> = [];
    for (let start = 0, number = 1; start < meta.bytes; start += partBytes, number += 1) {
      const end = Math.min(start + partBytes, meta.bytes) - 1;
      const part = await client.send(
        new UploadPartCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: number,
          Body: createReadStream(source, { start, end }) as never,
          ContentLength: end - start + 1,
        }),
      );
      parts.push({ PartNumber: number, ETag: part.ETag });
    }
    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts },
        IfNoneMatch: "*",
      }),
    );
    return true;
  } catch (error) {
    await client.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId })).catch(() => {});
    if (isAlreadyThere(error)) return false;
    throw error;
  }
}

/** Upload once; `false` when the key already exists. */
async function putOnce(
  client: S3Client,
  bucket: string,
  key: string,
  body: Buffer | (() => NodeJS.ReadableStream),
  meta: { bytes: number; sha256: string; contentType: string },
  source?: string,
): Promise<boolean> {
  if (source && meta.bytes > multipartThreshold) return putMultipartOnce(client, bucket, key, source, meta);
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

export function prepareArchiveClient(): S3Client {
  return (defaultClient ??= new S3Client({ region: PREPARE_ARCHIVE_REGION }));
}

/** Tests: route runtime archiving to another client (null restores the default). */
export function setPrepareArchiveClient(client: S3Client | null): void {
  defaultClient = client;
}

export async function archivePrepare(
  target: PrepareTarget,
  files: ArchiveFile[],
  details: PrepareDetails,
  options: { client?: S3Client; bucket?: string; concurrency?: number } = {},
): Promise<ArchiveResult> {
  if (files.length === 0) throw new Error("nothing to archive");
  if (files.length > MAX_CAPTURE_FILES) {
    throw new Error(`${files.length} files in one capture (max ${MAX_CAPTURE_FILES}): split it with planParts`);
  }
  if (Number.isNaN(Date.parse(details.capturedAt))) {
    throw new Error(`capturedAt must be an ISO-8601 time: ${details.capturedAt}`);
  }
  const bucket = options.bucket ?? process.env.PREPARE_ARCHIVE_BUCKET ?? PREPARE_ARCHIVE_BUCKET;
  const client = options.client ?? prepareArchiveClient();
  const concurrency = Math.max(1, options.concurrency ?? 8);
  const base = archivePrefix(target);
  const described: ReceiptFile[] = new Array(files.length);
  await forEachLimit(files, concurrency, async (file, index) => {
    described[index] = await describe(file);
  });
  if (new Set(described.map((file) => file.name)).size !== described.length) {
    throw new Error("file names must be unique within one capture");
  }
  const captureId = captureIdOf(described);
  const prefix = `${base}/${captureId}`;
  const bytes = described.reduce((sum, file) => sum + file.bytes, 0);
  if (await headExists(client, bucket, `${prefix}/receipt.json`)) {
    return { bucket, prefix, captureId, uploaded: 0, existing: described.length, bytes };
  }
  let uploaded = 0;
  let existing = 0;
  await forEachLimit(described, concurrency, async (file, index) => {
    const source = files[index]!.path;
    const fresh = await putOnce(client, bucket, `${prefix}/${file.name}`, () => createReadStream(source), file, source);
    if (fresh) uploaded += 1;
    else existing += 1;
  });
  const parcelKey = target.kind === "properties" || target.kind === "derived" ? keyOfParcel(target) : null;
  const receipt = {
    schema: PREPARE_RECEIPT_SCHEMA,
    state: target.state,
    county: target.county,
    source: target.source,
    kind: target.kind,
    parcelId: target.parcelId ?? null,
    parcelKey,
    instrument: target.kind === "documents" ? target.instrument : null,
    instrumentKey: target.kind === "documents" && target.instrument ? safeKeyPart(target.instrument) : null,
    captureId,
    capturedAt: new Date(details.capturedAt).toISOString(),
    archivedAt: new Date().toISOString(),
    tool: details.tool,
    request: redactRequest(details.request),
    notes: details.notes ?? null,
    run: details.run ?? null,
    localPath: details.localPath ?? null,
    derivedFrom: details.derivedFrom?.length ? details.derivedFrom : null,
    harvestStatus: details.harvestStatus ?? null,
    harvestMode: details.harvestMode ?? null,
    docType: details.docType ?? null,
    recordedDate: details.recordedDate ?? null,
    pages: details.pages ?? null,
    part: details.part ?? null,
    files: described,
  };
  // Compact past a few thousand files so a 50k-file receipt stays near 10 MB.
  const text = described.length > 2000 ? JSON.stringify(receipt) : JSON.stringify(receipt, null, 2);
  const body = Buffer.from(`${text}\n`);
  const sha256 = createHash("sha256").update(body).digest("hex");
  await putOnce(client, bucket, `${prefix}/receipt.json`, body, {
    bytes: body.length,
    sha256,
    contentType: "application/json",
  });
  return { bucket, prefix, captureId, uploaded, existing, bytes };
}

// ---------------------------------------------------------------------------
// Folder walking and splitting (CLI, backfill and runtime share these).

export type LocalFile = ArchiveFile & { bytes: number; mtimeMs: number };
export type Exclusion = { path: string; reason: "secret" | "temp" | "link" | "reserved" };

/**
 * Every regular file under `root`, names relative to it (`/`-separated),
 * byte-sorted. Secrets, temp files, links and a top-level `receipt.json`
 * are skipped and reported in `excluded`. Directories are read one at a time (bounded memory and handles).
 */
export async function walkFiles(
  root: string,
  options: { skip?: (relative: string, isDirectory: boolean) => boolean } = {},
): Promise<{ files: LocalFile[]; excluded: Exclusion[] }> {
  const files: LocalFile[] = [];
  const excluded: Exclusion[] = [];
  const pending = [""];
  while (pending.length > 0) {
    const relativeDir = pending.pop()!;
    let entries;
    try {
      entries = await readdir(path.join(root, relativeDir), { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (relativeDir === "" && entry.name === "receipt.json") {
        // The capture's own receipt name; usually a receipt read back from the archive.
        excluded.push({ path: relative, reason: "reserved" });
        continue;
      }
      if (options.skip?.(relative, entry.isDirectory())) continue;
      const reason = excludedReason(entry.name);
      if (reason) {
        excluded.push({ path: relative, reason });
        continue;
      }
      if (entry.isDirectory()) {
        pending.push(relative);
      } else if (entry.isFile()) {
        const full = path.join(root, relative);
        const info = await lstat(full);
        files.push({ name: relative, path: full, bytes: info.size, mtimeMs: info.mtimeMs });
      } else {
        excluded.push({ path: relative, reason: "link" });
      }
    }
  }
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { files, excluded };
}

export type Part = { path: string; files: LocalFile[] };

/**
 * Split a folder's files into captures of at most `max` files. A folder that
 * fits is one part (`path` "."). Otherwise each subfolder is planned on its
 * own (recursively) and the loose files at that level form one more part;
 * a flat level that is still too big is cut into byte-ordered chunks
 * (`path` "<dir>#<n>"). Names stay relative to the uploaded folder.
 */
export function planParts(files: LocalFile[], max = MAX_CAPTURE_FILES, depth = 0, base = ""): Part[] {
  if (files.length <= max && depth === 0) return [{ path: base || ".", files }];
  const loose: LocalFile[] = [];
  const children = new Map<string, LocalFile[]>();
  const offset = base ? base.length + 1 : 0;
  for (const file of files) {
    const rest = file.name.slice(offset);
    const slash = rest.indexOf("/");
    if (slash < 0) loose.push(file);
    else {
      const child = base ? `${base}/${rest.slice(0, slash)}` : rest.slice(0, slash);
      const list = children.get(child);
      if (list) list.push(file);
      else children.set(child, [file]);
    }
  }
  const parts: Part[] = [];
  if (loose.length > 0) {
    if (loose.length <= max) parts.push({ path: base || ".", files: loose });
    else {
      for (let start = 0, n = 1; start < loose.length; start += max, n += 1) {
        parts.push({ path: `${base || "."}#${n}`, files: loose.slice(start, start + max) });
      }
    }
  }
  for (const [child, list] of [...children.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (list.length <= max) parts.push({ path: child, files: list });
    else parts.push(...planParts(list, max, 1, child));
  }
  return parts;
}

export function newestTime(files: ReadonlyArray<{ mtimeMs: number }>): string {
  return new Date(Math.max(...files.map((file) => file.mtimeMs))).toISOString();
}
