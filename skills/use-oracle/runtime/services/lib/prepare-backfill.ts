/**
 * `npm run archive` (bin/archive-prepare.ts): upload a folder, or back up a
 * county's whole DATA_DIR to the prepare archive. Rules and layout:
 * `skills/use-oracle/reference/prepare-archive.md`.
 *
 * Both are resumable and idempotent: captures are content-addressed, written
 * with `If-None-Match: *`, and a capture whose receipt exists is skipped.
 * `dryRun` only lists and stats files: it never hashes, uploads or creates
 * an S3 client.
 */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import type { S3Client } from "@aws-sdk/client-s3";

import { MORTGAGE_PROFILES } from "../../src/counties/mortgage-profiles.mjs";
import { countyState } from "./county-config.ts";
import { isAppraisalSourceFile } from "./parcel-steps.ts";
import {
  archivePrepare,
  type Exclusion,
  forEachLimit,
  type LocalFile,
  MAX_CAPTURE_FILES,
  newestTime,
  planParts,
  type PrepareDetails,
  type PrepareKind,
  PREPARE_KINDS,
  type PrepareTarget,
  walkFiles,
} from "./prepare-archive.ts";
import { dataPath, readJsonIfExists, safeKeyPart } from "./storage.ts";
import { captureSourceRequest, readZipJson } from "./zip.ts";

export const BACKFILL_AREAS = [
  "appraisal",
  "permits",
  "recorder",
  "bulk",
  "publish",
  "groups",
  "seeds",
  "runs",
  "logs",
  "other",
] as const;
export type BackfillArea = (typeof BACKFILL_AREAS)[number];

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PARCEL_MARKERS = ["ready.json", "eligibility.json", "dead.json", "failed.json", "invalid.json"];
const DOCUMENT_FILE = /\.(pdf|png|jpe?g|tiff?)$/i;

type Row = { captures: number; files: number; bytes: number; uploaded: number; existing: number };

export type ArchiveSummary = {
  county: string;
  state: string;
  dryRun: boolean;
  totals: Row;
  /** Per `<kind> <source>`. */
  captures: Record<string, Row>;
  excluded: { secret: number; temp: number; link: number; reserved: number; examples: Exclusion[] };
  skipped: Array<{ path: string; reason: string }>;
  failed: Array<{ what: string; error: string }>;
};

export type ArchiveContext = {
  state: string;
  county: string;
  dryRun: boolean;
  /** Captures in flight. */
  parallel: number;
  /** Files in flight inside one capture. */
  concurrency: number;
  maxFiles: number;
  kinds: ReadonlySet<PrepareKind>;
  client?: S3Client;
  bucket?: string;
  summary: ArchiveSummary;
  log: (line: string) => void;
};

type Details = Omit<PrepareDetails, "capturedAt"> & { capturedAt?: string };
type Task = { what: string; run: () => Promise<void> };

export function newSummary(county: string, state: string, dryRun: boolean): ArchiveSummary {
  return {
    county,
    state,
    dryRun,
    totals: { captures: 0, files: 0, bytes: 0, uploaded: 0, existing: 0 },
    captures: {},
    excluded: { secret: 0, temp: 0, link: 0, reserved: 0, examples: [] },
    skipped: [],
    failed: [],
  };
}

function noteExcluded(ctx: ArchiveContext, excluded: Exclusion[], base: string): void {
  for (const item of excluded) {
    ctx.summary.excluded[item.reason] += 1;
    if (ctx.summary.excluded.examples.length < 20) {
      ctx.summary.excluded.examples.push({ path: base ? `${base}/${item.path}` : item.path, reason: item.reason });
    }
  }
}

function skip(ctx: ArchiveContext, where: string, reason: string): void {
  if (ctx.summary.skipped.length < 100) ctx.summary.skipped.push({ path: where, reason });
}

/** DATA_DIR-relative, `/`-separated; null when outside DATA_DIR. */
function localPathOf(absolute: string): string | null {
  const relative = path.relative(dataPath(), absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/") || ".";
}

/** Rename files so their names are relative to `root` (they were walked from a subfolder). */
function rebase(files: LocalFile[], prefix: string): LocalFile[] {
  return prefix ? files.map((file) => ({ ...file, name: `${prefix}/${file.name}` })) : files;
}

/** Archive one capture (at most maxFiles files). Returns its key prefix; null in a dry run. */
async function put(
  ctx: ArchiveContext,
  target: PrepareTarget,
  files: LocalFile[],
  details: Details,
): Promise<string | null> {
  if (files.length === 0 || !ctx.kinds.has(target.kind)) return null;
  const key = `${target.kind} ${target.source}`;
  const row = (ctx.summary.captures[key] ??= { captures: 0, files: 0, bytes: 0, uploaded: 0, existing: 0 });
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  row.captures += 1;
  row.files += files.length;
  row.bytes += bytes;
  ctx.summary.totals.captures += 1;
  ctx.summary.totals.files += files.length;
  ctx.summary.totals.bytes += bytes;
  if (ctx.dryRun) return null;
  const result = await archivePrepare(
    target,
    files,
    { ...details, capturedAt: details.capturedAt ?? newestTime(files) },
    { client: ctx.client, bucket: ctx.bucket, concurrency: ctx.concurrency },
  );
  row.uploaded += result.uploaded;
  row.existing += result.existing;
  ctx.summary.totals.uploaded += result.uploaded;
  ctx.summary.totals.existing += result.existing;
  return result.prefix;
}

/** Tasks for one folder's files, split into parts of at most maxFiles. */
function folderTasks(ctx: ArchiveContext, target: PrepareTarget, files: LocalFile[], details: Details): Task[] {
  if (files.length === 0 || !ctx.kinds.has(target.kind)) return [];
  const parts = planParts(files, ctx.maxFiles);
  return parts.map((part, index) => ({
    what: `${target.kind} ${target.source} ${details.localPath ?? ""} ${part.path}`,
    run: async () => {
      await put(ctx, target, part.files, {
        ...details,
        part: parts.length > 1 ? { path: part.path, index: index + 1, count: parts.length } : null,
      });
    },
  }));
}

async function runTasks(ctx: ArchiveContext, label: string, tasks: Task[]): Promise<void> {
  let done = 0;
  await forEachLimit(tasks, ctx.parallel, async (task) => {
    try {
      await task.run();
    } catch (error) {
      if (ctx.summary.failed.length < 100) ctx.summary.failed.push({ what: task.what, error: (error as Error).message });
      else ctx.summary.failed.push({ what: "…", error: "more failures" });
    }
    done += 1;
    if (done % 1000 === 0) ctx.log(`${label}: ${done}/${tasks.length}`);
  });
}

async function subdirs(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function looseFiles(ctx: ArchiveContext, dir: string): Promise<LocalFile[]> {
  const { files, excluded } = await walkFiles(dir, { skip: (_relative, isDirectory) => isDirectory });
  noteExcluded(ctx, excluded, localPathOf(dir) ?? "");
  return files;
}

async function walk(ctx: ArchiveContext, dir: string, skipFn?: (relative: string, isDirectory: boolean) => boolean) {
  const { files, excluded } = await walkFiles(dir, skipFn ? { skip: skipFn } : {});
  noteExcluded(ctx, excluded, localPathOf(dir) ?? "");
  return files;
}

// ---------------------------------------------------------------------------
// upload

export type UploadOptions = {
  state: string;
  county: string;
  source: string;
  kind: PrepareKind;
  dir: string;
  tool: string;
  parcel?: string;
  instrument?: string;
  each?: boolean;
  /** documents --each: read the instrument from this field of `metaFile`. */
  instrumentField?: string;
  metaFile?: string;
  capturedAt?: string;
  requestUrl?: string;
  notes?: string;
  run?: string;
  derivedFrom?: string[];
  docType?: string;
  recordedDate?: string;
  pages?: number;
};

type DocumentMeta = { instrument?: string; docType?: string; recordedDate?: string; pages?: number };

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : undefined;
}

/** Instrument, document type, recorded date and page count from a document folder's meta JSON. */
async function documentMeta(folder: string, files: LocalFile[], metaFile: string, field?: string): Promise<DocumentMeta> {
  const meta = (await readJsonIfExists<Record<string, unknown>>(path.join(folder, metaFile)).catch(() => null)) ?? {};
  const pick = (...names: string[]) => names.map((name) => text(meta[name])).find(Boolean);
  const pageCount = Number(meta.pages ?? meta.pageCount);
  const images = files.filter((file) => /\.(png|jpe?g|tiff?)$/i.test(file.name)).length;
  return {
    instrument: field ? text(meta[field]) : pick("instrument", "instrumentNumber"),
    docType: pick("docType", "documentType", "docTypeCode"),
    recordedDate: pick("recordedDate", "recordDate", "recordingDate"),
    pages: Number.isInteger(pageCount) && pageCount > 0 ? pageCount : images > 0 ? images : undefined,
  };
}

export async function uploadFolder(ctx: ArchiveContext, options: UploadOptions): Promise<void> {
  const { kind } = options;
  if (!PREPARE_KINDS.includes(kind)) throw new Error(`--kind must be one of ${PREPARE_KINDS.join("|")}`);
  if (kind === "properties" && !options.each && !options.parcel) throw new Error("--kind properties needs --parcel or --each");
  if (kind === "documents" && !options.each && !options.instrument) throw new Error("--kind documents needs --instrument or --each");
  if ((kind === "bulk") && (options.each || options.parcel)) throw new Error("--kind bulk takes one folder: drop --each and --parcel");
  if (kind !== "documents" && (options.instrument || options.instrumentField)) throw new Error("--instrument is for --kind documents");
  if (kind === "documents" && options.parcel) throw new Error("documents are keyed by instrument: drop --parcel");
  const base: Details = {
    tool: options.tool,
    capturedAt: options.capturedAt,
    request: options.requestUrl ? { method: "GET", url: options.requestUrl } : null,
    notes: options.notes ?? null,
    run: options.run ?? null,
    derivedFrom: options.derivedFrom ?? null,
  };
  const folders = options.each
    ? (await subdirs(options.dir)).map((name) => ({ name, folder: path.join(options.dir, name) }))
    : [{ name: null as string | null, folder: options.dir }];
  const tasks: Task[] = [];
  for (const { name, folder } of folders) {
    const files = await walk(ctx, folder);
    if (files.length === 0) {
      skip(ctx, folder, "no files");
      continue;
    }
    const details: Details = { ...base, localPath: localPathOf(folder) };
    const target: PrepareTarget = { state: ctx.state, county: ctx.county, source: options.source, kind };
    if (kind === "properties" || (kind === "derived" && (options.each || options.parcel))) {
      target.parcelId = options.each ? name : options.parcel;
    }
    if (kind === "documents") {
      const meta = await documentMeta(folder, files, options.metaFile ?? "index.json", options.instrumentField);
      const instrument = options.each ? (meta.instrument ?? name) : options.instrument;
      if (!instrument) {
        skip(ctx, folder, `no instrument in ${options.metaFile ?? "index.json"}`);
        continue;
      }
      target.instrument = instrument;
      details.docType = options.docType ?? meta.docType ?? null;
      details.recordedDate = options.recordedDate ?? meta.recordedDate ?? null;
      details.pages = options.pages ?? meta.pages ?? null;
    }
    if (kind === "properties" || kind === "documents" || target.parcelId) {
      if (files.length > ctx.maxFiles) throw new Error(`${folder}: ${files.length} files is too many for one ${kind} capture`);
      tasks.push({ what: folder, run: async () => void (await put(ctx, target, files, details)) });
    } else {
      tasks.push(...folderTasks(ctx, target, files, details));
    }
  }
  await runTasks(ctx, `upload ${options.source}`, tasks);
}

// ---------------------------------------------------------------------------
// backfill

export type BackfillOptions = {
  /** Restrict to these jobs (folder names under each area). */
  job?: string;
  areas: ReadonlySet<BackfillArea>;
  /** Vendor slug for `recorder-<vendor>` when the county has no mortgage profile. */
  recorderVendor?: string;
  /** Extra log folder (anywhere) archived as source `logs`. */
  logsDir?: string;
};

/** A damaged ZIP must not stop its bytes from being archived. */
function quietly<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function jobsIn(names: string[], job?: string): string[] {
  return job ? names.filter((name) => name === job) : names;
}

/** Appraisal: each parcel folder's source files, then everything else in it as derived. */
async function backfillAppraisal(ctx: ArchiveContext, options: BackfillOptions): Promise<void> {
  const root = dataPath("artifacts", "appraisal", ctx.county);
  for (const job of jobsIn(await subdirs(root), options.job)) {
    const jobDir = path.join(root, job);
    const tasks: Task[] = folderTasks(
      ctx,
      { state: ctx.state, county: ctx.county, source: "appraisal", kind: "derived" },
      await looseFiles(ctx, jobDir),
      { tool: "oracle runtime (backfill)", run: job, localPath: localPathOf(jobDir), derivedFrom: ["appraisal"] },
    );
    for (const parcelKey of await subdirs(jobDir)) {
      const dir = path.join(jobDir, parcelKey);
      tasks.push({
        what: dir,
        run: async () => {
          const files = await walk(ctx, dir);
          if (files.length === 0) return;
          const source = files.filter((file) => isAppraisalSourceFile(file.name));
          const derived = files.filter((file) => !isAppraisalSourceFile(file.name));
          const capture = source.find((file) => file.name === "capture.zip");
          let parcelId: unknown = capture ? quietly(() => readZipJson(capture.path, "property_seed.json")?.parcel_id) : undefined;
          for (const marker of PARCEL_MARKERS) {
            if (typeof parcelId === "string" && parcelId) break;
            parcelId = (await readJsonIfExists<{ parcel_id?: string }>(path.join(dir, marker)).catch(() => null))?.parcel_id;
          }
          const known = typeof parcelId === "string" && parcelId && safeKeyPart(parcelId) === parcelKey;
          const parcel = known ? { parcelId: parcelId as string } : { parcelKey };
          const notes = known ? null : "parcel id not found in the capture or markers; key is the local folder name";
          const localPath = localPathOf(dir);
          const sourcePrefix = await put(ctx, { state: ctx.state, county: ctx.county, source: "appraisal", kind: "properties", ...parcel }, source, {
            capturedAt: capture ? new Date(capture.mtimeMs).toISOString() : undefined,
            tool: "oracle runtime capture (backfill)",
            request: capture ? (quietly(() => captureSourceRequest(capture.path)) as Record<string, unknown> | null) : null,
            notes,
            run: job,
            localPath,
          });
          await put(ctx, { state: ctx.state, county: ctx.county, source: "appraisal", kind: "derived", ...parcel }, derived, {
            tool: "oracle runtime parcel flow (backfill)",
            notes,
            run: job,
            localPath,
            derivedFrom: [sourcePrefix ?? "appraisal"],
          });
        },
      });
    }
    await runTasks(ctx, `appraisal ${job}`, tasks);
  }
}

type ParcelStatus = {
  parcel_id?: string;
  harvestStatus?: string;
  jurisdictionKey?: string | null;
  adapterKey?: string | null;
  requestedParcelIdentifier?: string | null;
  artifacts?: { raw?: string | null; extracted?: string | null; status?: string | null };
};

/**
 * Permits, per job: every `raw/<j>/<key>.json` with a parcel status as
 * `permits-<j>/properties/<parcelKey>/` (any status, any mode), its extracted
 * and status files as `permits-<j>/derived/properties/<parcelKey>/`; raw files
 * no parcel status points at as one `permits-<j>/bulk/` capture; everything
 * else under the jurisdiction (`permits-<j>/derived/`) or the job (`permits/derived/`).
 * Then the linked bulk snapshot (`PERMIT_BULK_DIR_<COUNTY>`) per jurisdiction.
 */
async function backfillPermits(ctx: ArchiveContext, options: BackfillOptions): Promise<void> {
  const root = dataPath("artifacts", "permits", ctx.county);
  for (const job of jobsIn(await subdirs(root), options.job)) {
    const jobDir = path.join(root, job);
    const localJob = localPathOf(jobDir);
    const covered = new Set<string>(); // job-relative paths archived per parcel
    const tasks: Task[] = [];
    const statusDir = path.join(jobDir, "status");
    let statusNames: string[] = [];
    try {
      statusNames = (await readdir(statusDir, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map((entry) => entry.name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    for (const name of statusNames) {
      const status = await readJsonIfExists<ParcelStatus>(path.join(statusDir, name)).catch(() => null);
      const j = status?.jurisdictionKey;
      const rawRelative = status?.artifacts?.raw;
      if (!status?.parcel_id || !j || !SLUG.test(j) || !rawRelative) continue;
      const rel = (value: string | null | undefined) =>
        value ? path.relative(jobDir, dataPath(value)).split(path.sep).join("/") : null;
      const rawName = rel(rawRelative)!;
      if (rawName.startsWith("..")) continue;
      const derivedNames = [rel(status.artifacts?.extracted), rel(status.artifacts?.status), `status/${name}`].filter(
        (value): value is string => Boolean(value) && !value!.startsWith(".."),
      );
      for (const value of [rawName, ...derivedNames]) covered.add(value);
      const parcelId = status.parcel_id;
      tasks.push({
        what: path.join(statusDir, name),
        run: async () => {
          const local = async (relative: string): Promise<LocalFile | null> => {
            const absolute = path.join(jobDir, ...relative.split("/"));
            const info = await stat(absolute).catch(() => null);
            return info?.isFile() ? { name: relative, path: absolute, bytes: info.size, mtimeMs: info.mtimeMs } : null;
          };
          const raw = await local(rawName);
          if (!raw) return skip(ctx, path.join(statusDir, name), "raw response missing");
          const mode = (await readJsonIfExists<{ mode?: string }>(raw.path).catch(() => null))?.mode ?? "live";
          const derived = (await Promise.all(derivedNames.map(local))).filter((file): file is LocalFile => file !== null);
          const target = { state: ctx.state, county: ctx.county, source: `permits-${j}`, parcelId };
          const common = {
            run: job,
            localPath: localJob,
            harvestStatus: status.harvestStatus ?? null,
            harvestMode: mode,
            notes: `permit parcel identifier ${status.requestedParcelIdentifier ?? parcelId}`,
          };
          const sourcePrefix = await put(ctx, { ...target, kind: "properties" }, [raw], {
            ...common,
            capturedAt: new Date(raw.mtimeMs).toISOString(),
            tool: `permit adapter ${status.adapterKey ?? j}${mode === "live" ? "" : ` (${mode})`} (backfill)`,
          });
          await put(ctx, { ...target, kind: "derived" }, derived, {
            ...common,
            tool: "oracle runtime permit harvest (backfill)",
            derivedFrom: [sourcePrefix ?? `permits-${j}`],
          });
        },
      });
    }
    // The rest of the job folder: orphan raw responses, other jurisdiction files, job-wide state.
    const rest = await walk(ctx, jobDir, (relative, isDirectory) => !isDirectory && covered.has(relative));
    covered.clear();
    const groups = new Map<string, { kind: PrepareKind; source: string; files: LocalFile[] }>();
    for (const file of rest) {
      const match = /^(raw|extracted|status)\/([^/]+)\//.exec(file.name);
      const j = match && SLUG.test(match[2]!) ? match[2]! : null;
      const kind: PrepareKind = match?.[1] === "raw" && j ? "bulk" : "derived";
      const source = j ? `permits-${j}` : "permits";
      const key = `${kind} ${source}`;
      const group = groups.get(key) ?? { kind, source, files: [] };
      group.files.push(file);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      tasks.push(
        ...folderTasks(ctx, { state: ctx.state, county: ctx.county, source: group.source, kind: group.kind }, group.files, {
          tool: group.kind === "bulk" ? "permit adapter responses without a parcel status (backfill)" : "oracle runtime permit harvest (backfill)",
          notes: group.kind === "bulk" ? "per-parcel responses no parcel status points at; the parcel is unknown" : null,
          run: job,
          localPath: localJob,
          derivedFrom: group.kind === "derived" ? [group.source] : null,
        }),
      );
    }
    await runTasks(ctx, `permits ${job}`, tasks);
  }

  const bulkDir = permitBulkDir(ctx.county);
  if (bulkDir) {
    const tasks: Task[] = [];
    const loose = await looseFiles(ctx, bulkDir);
    tasks.push(
      ...folderTasks(ctx, { state: ctx.state, county: ctx.county, source: "permits", kind: "derived" }, loose, {
        tool: "permit-bulk snapshot (backfill)",
        notes: "linked permit snapshot (PERMIT_BULK_DIR)",
        localPath: localPathOf(bulkDir),
        derivedFrom: ["permits"],
      }),
    );
    for (const j of await subdirs(bulkDir)) {
      const dir = path.join(bulkDir, j);
      const source = SLUG.test(j) ? `permits-${j}` : "permits";
      tasks.push(
        ...folderTasks(ctx, { state: ctx.state, county: ctx.county, source, kind: "derived" }, rebase(await walk(ctx, dir), SLUG.test(j) ? "" : j), {
          tool: "permit-bulk snapshot (backfill)",
          notes: "linked permit snapshot (PERMIT_BULK_DIR)",
          localPath: localPathOf(SLUG.test(j) ? dir : bulkDir),
          derivedFrom: [`${source}/bulk`],
        }),
      );
    }
    await runTasks(ctx, "permit bulk snapshot", tasks);
  }
}

/** `PERMIT_BULK_DIR_<COUNTY>` resolved (DATA_DIR-relative or absolute), or null. */
function permitBulkDir(county: string): string | null {
  const setting = process.env[`PERMIT_BULK_DIR_${county.toUpperCase().replaceAll("-", "_")}`]?.trim();
  if (!setting) return null;
  return path.isAbsolute(setting) ? path.resolve(setting) : dataPath(...setting.split("/").filter(Boolean));
}

/**
 * Recorder data mined by Oracle (`artifacts/mortgage-*\/<county>/<job>/`):
 * each index window (`windows/<from>-<to>.*`) as one `bulk` capture, each
 * document folder (a PDF or page images, with its index.json) as one
 * `documents` capture, the rest of the job (manifest, state) as `derived`.
 */
async function backfillRecorder(ctx: ArchiveContext, options: BackfillOptions): Promise<void> {
  const artifacts = dataPath("artifacts");
  const areas = (await subdirs(artifacts)).filter((area) => area.startsWith("mortgage-"));
  const profile = (MORTGAGE_PROFILES as Record<string, { vendor?: string } | undefined>)[ctx.county];
  const vendor = options.recorderVendor ?? profile?.vendor;
  for (const area of areas) {
    const countyDir = path.join(artifacts, area, ctx.county);
    if (!(await subdirs(path.dirname(countyDir))).includes(ctx.county)) continue;
    if (!vendor || !SLUG.test(vendor)) {
      skip(ctx, localPathOf(countyDir) ?? countyDir, "no recorder vendor: pass --recorder-vendor <slug>");
      continue;
    }
    const source = `recorder-${vendor}`;
    const tasks: Task[] = folderTasks(ctx, { state: ctx.state, county: ctx.county, source, kind: "derived" }, await looseFiles(ctx, countyDir), {
      tool: `${area} (backfill)`,
      localPath: localPathOf(countyDir),
      derivedFrom: [source],
    });
    for (const job of jobsIn(await subdirs(countyDir), options.job)) {
      const jobDir = path.join(countyDir, job);
      const files = await walk(ctx, jobDir);
      const windows = new Map<string, LocalFile[]>();
      const documents = new Map<string, LocalFile[]>();
      const rest: LocalFile[] = [];
      const documentDirs = new Set(
        files
          .filter((file) => {
            const parts = file.name.split("/");
            return parts.length === 2 && parts[0] !== "windows" && (DOCUMENT_FILE.test(parts[1]!) || parts[1] === "index.json");
          })
          .map((file) => file.name.split("/")[0]!),
      );
      for (const file of files) {
        const parts = file.name.split("/");
        if (parts[0] === "windows" && parts.length === 2) {
          const base = parts[1]!.split(".")[0]!;
          windows.set(base, [...(windows.get(base) ?? []), file]);
        } else if (parts.length >= 2 && documentDirs.has(parts[0]!)) {
          documents.set(parts[0]!, [...(documents.get(parts[0]!) ?? []), file]);
        } else rest.push(file);
      }
      for (const [base, list] of windows) {
        tasks.push({
          what: `${jobDir} window ${base}`,
          run: async () =>
            void (await put(ctx, { state: ctx.state, county: ctx.county, source, kind: "bulk" }, list, {
              tool: `recorder index ${area} (backfill)`,
              notes: `index window ${base}`,
              run: job,
              localPath: localPathOf(jobDir),
            })),
        });
      }
      for (const [folder, list] of documents) {
        tasks.push({
          what: `${jobDir}/${folder}`,
          run: async () => {
            const dir = path.join(jobDir, folder);
            const relative = list.map((file) => ({ ...file, name: file.name.slice(folder.length + 1) }));
            const meta = await documentMeta(dir, relative, "index.json");
            await put(ctx, { state: ctx.state, county: ctx.county, source, kind: "documents", instrument: meta.instrument ?? folder }, relative, {
              tool: `recorder document ${area} (backfill)`,
              run: job,
              localPath: localPathOf(dir),
              docType: meta.docType ?? null,
              recordedDate: meta.recordedDate ?? null,
              pages: meta.pages ?? null,
            });
          },
        });
      }
      tasks.push(
        ...folderTasks(ctx, { state: ctx.state, county: ctx.county, source, kind: "derived" }, rest, {
          tool: `${area} (backfill)`,
          run: job,
          localPath: localPathOf(jobDir),
          derivedFrom: [source],
        }),
      );
    }
    await runTasks(ctx, `recorder ${area}`, tasks);
  }
}

/**
 * Bulk downloads kept under `bulk/<county>/<source>/<download>/`: one `bulk`
 * capture per download folder (loose files at the source level form one more).
 */
async function backfillBulk(ctx: ArchiveContext): Promise<void> {
  const countyDir = dataPath("bulk", ctx.county);
  const tasks: Task[] = [];
  const loose = await looseFiles(ctx, countyDir);
  if (loose.length > 0) skip(ctx, localPathOf(countyDir) ?? countyDir, "loose files: put them in bulk/<county>/<source>/<download>/");
  for (const source of await subdirs(countyDir)) {
    if (!SLUG.test(source)) {
      skip(ctx, `bulk/${ctx.county}/${source}`, "source folder name must be a slug");
      continue;
    }
    const sourceDir = path.join(countyDir, source);
    const target = { state: ctx.state, county: ctx.county, source, kind: "bulk" as const };
    tasks.push(...folderTasks(ctx, target, await looseFiles(ctx, sourceDir), { tool: "bulk download (backfill)", localPath: localPathOf(sourceDir) }));
    for (const download of await subdirs(sourceDir)) {
      const dir = path.join(sourceDir, download);
      tasks.push(...folderTasks(ctx, target, await walk(ctx, dir), { tool: "bulk download (backfill)", localPath: localPathOf(dir) }));
    }
  }
  await runTasks(ctx, "bulk", tasks);
}

/** Sources a job's derived data came from: appraisal and each permit jurisdiction present locally. */
async function jobSources(county: string, job: string): Promise<string[]> {
  const sources: string[] = [];
  if ((await subdirs(dataPath("artifacts", "appraisal", county))).includes(job)) sources.push("appraisal");
  for (const j of await subdirs(dataPath("artifacts", "permits", county, job, "raw"))) {
    if (SLUG.test(j)) sources.push(`permits-${j}`);
  }
  return sources;
}

/** `<area>/<county>/<job>/<child>/`: one derived capture per child folder, one for loose files. */
async function backfillJobTree(ctx: ArchiveContext, options: BackfillOptions, area: "publish" | "groups" | "runs") {
  const countyDir = dataPath(area, ctx.county);
  const tasks: Task[] = folderTasks(ctx, { state: ctx.state, county: ctx.county, source: area, kind: "derived" }, await looseFiles(ctx, countyDir), {
    tool: `oracle ${area} (backfill)`,
    localPath: localPathOf(countyDir),
  });
  for (const job of jobsIn(await subdirs(countyDir), options.job)) {
    const jobDir = path.join(countyDir, job);
    const derivedFrom = area === "runs" ? null : await jobSources(ctx.county, job);
    const target = { state: ctx.state, county: ctx.county, source: area, kind: "derived" as const };
    const details = { tool: `oracle ${area} (backfill)`, run: job, derivedFrom };
    if (area === "runs") {
      tasks.push(...folderTasks(ctx, target, await walk(ctx, jobDir), { ...details, localPath: localPathOf(jobDir) }));
      continue;
    }
    tasks.push(...folderTasks(ctx, target, await looseFiles(ctx, jobDir), { ...details, localPath: localPathOf(jobDir) }));
    for (const group of await subdirs(jobDir)) {
      const dir = path.join(jobDir, group);
      tasks.push(...folderTasks(ctx, target, await walk(ctx, dir), { ...details, localPath: localPathOf(dir), notes: `group ${group}` }));
    }
  }
  await runTasks(ctx, area, tasks);
}

/** `seeds/<county>.*`, `seeds/<county>-*`, `seeds/<county>_*` and `seeds/<county>/`. */
async function backfillSeeds(ctx: ArchiveContext): Promise<void> {
  const seedsDir = dataPath("seeds");
  const mine = (name: string) =>
    name === ctx.county || [".", "-", "_"].some((separator) => name.startsWith(`${ctx.county}${separator}`));
  const files = await walk(ctx, seedsDir, (relative) => !mine(relative.split("/")[0]!));
  await runTasks(
    ctx,
    "seeds",
    folderTasks(ctx, { state: ctx.state, county: ctx.county, source: "seeds", kind: "derived" }, files, {
      tool: "oracle seeds (backfill)",
      localPath: "seeds",
    }),
  );
}

async function backfillLogs(ctx: ArchiveContext, options: BackfillOptions): Promise<void> {
  const tasks: Task[] = [];
  const target = { state: ctx.state, county: ctx.county, source: "logs", kind: "derived" as const };
  const dirs = [dataPath("logs", ctx.county), ...(options.logsDir ? [path.resolve(options.logsDir)] : [])];
  for (const dir of dirs) {
    tasks.push(...folderTasks(ctx, target, await walk(ctx, dir), { tool: "oracle logs (backfill)", localPath: localPathOf(dir) }));
  }
  await runTasks(ctx, "logs", tasks);
}

/**
 * Anything else for the county: `artifacts/<area>/<county>/` (not appraisal,
 * permits or mortgage-*), `<top>/<county>/` outside the known areas, and the
 * county's transform cache. Archived as derived with source `<area>`.
 */
async function backfillOther(ctx: ArchiveContext): Promise<void> {
  const known = new Set(["artifacts", "publish", "groups", "runs", "logs", "seeds", "bulk", "cache"]);
  const tasks: Task[] = [];
  // The linked permit snapshot is archived by the permits area.
  const snapshot = permitBulkDir(ctx.county);
  const add = async (dir: string, area: string) => {
    if (snapshot && (snapshot === dir || dir.startsWith(`${snapshot}${path.sep}`))) return;
    const source = area.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "other";
    const inside = (relative: string) => snapshot === path.join(dir, ...relative.split("/"));
    tasks.push(
      ...folderTasks(ctx, { state: ctx.state, county: ctx.county, source, kind: "derived" }, await walk(ctx, dir, inside), {
        tool: `oracle ${area} (backfill)`,
        localPath: localPathOf(dir),
      }),
    );
  };
  for (const area of await subdirs(dataPath("artifacts"))) {
    if (area === "appraisal" || area === "permits" || area.startsWith("mortgage-")) continue;
    if ((await subdirs(dataPath("artifacts", area))).includes(ctx.county)) await add(dataPath("artifacts", area, ctx.county), area);
  }
  for (const top of await subdirs(dataPath())) {
    if (known.has(top) || excludedTop(top)) continue;
    if ((await subdirs(dataPath(top))).includes(ctx.county)) await add(dataPath(top, ctx.county), top);
  }
  for (const entry of await subdirs(dataPath("cache", "transforms"))) {
    if (entry.startsWith(`${ctx.county}-`)) await add(dataPath("cache", "transforms", entry), "transforms");
  }
  await runTasks(ctx, "other", tasks);
}

function excludedTop(name: string): boolean {
  return name.startsWith(".");
}

export async function backfillCounty(ctx: ArchiveContext, options: BackfillOptions): Promise<void> {
  const steps: Record<BackfillArea, () => Promise<void>> = {
    appraisal: () => backfillAppraisal(ctx, options),
    permits: () => backfillPermits(ctx, options),
    recorder: () => backfillRecorder(ctx, options),
    bulk: () => backfillBulk(ctx),
    publish: () => backfillJobTree(ctx, options, "publish"),
    groups: () => backfillJobTree(ctx, options, "groups"),
    seeds: () => backfillSeeds(ctx),
    runs: () => backfillJobTree(ctx, options, "runs"),
    logs: () => backfillLogs(ctx, options),
    other: () => backfillOther(ctx),
  };
  for (const area of BACKFILL_AREAS) {
    if (!options.areas.has(area)) continue;
    ctx.log(`backfill ${ctx.county}: ${area}`);
    await steps[area]();
  }
}

/** Build a context; the S3 client is only created by archivePrepare outside a dry run. */
export function archiveContext(input: {
  county: string;
  state?: string;
  dryRun?: boolean;
  parallel?: number;
  concurrency?: number;
  maxFiles?: number;
  kinds?: Iterable<PrepareKind>;
  client?: S3Client;
  bucket?: string;
  log?: (line: string) => void;
}): ArchiveContext {
  const state = (input.state ?? countyState(input.county)).toLowerCase();
  const dryRun = input.dryRun ?? false;
  return {
    state,
    county: input.county,
    dryRun,
    parallel: Math.max(1, input.parallel ?? 16),
    concurrency: Math.max(1, input.concurrency ?? 8),
    maxFiles: Math.min(MAX_CAPTURE_FILES, Math.max(1, input.maxFiles ?? MAX_CAPTURE_FILES)),
    kinds: new Set(input.kinds ?? PREPARE_KINDS),
    client: input.client,
    bucket: input.bucket,
    summary: newSummary(input.county, state, dryRun),
    log: input.log ?? ((line) => console.error(line)),
  };
}
