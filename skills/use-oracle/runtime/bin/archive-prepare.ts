#!/usr/bin/env node
/**
 * Put Oracle downloads into the prepare archive, s3://elephant-oracle-prepare
 * (layout, receipt and backfill rules: skills/use-oracle/reference/prepare-archive.md).
 *
 *   npm run archive -- upload --state fl --county duval --source <slug> --kind bulk \
 *     --dir <folder> --tool <text> [--captured-at <ISO>] [--request-url <url>] [--notes <text>]
 *   npm run archive -- upload --state fl --county duval --source <slug> --kind properties \
 *     --dir <folder> --parcel <official id> --tool <text> [...]
 *   npm run archive -- upload --state fl --county duval --source <slug> --kind properties \
 *     --dir <folder> --each --tool <text> [...]
 *       --each: every direct subfolder of --dir is one property; its name is the parcel id.
 *   npm run archive -- backfill --county duval [--state fl] [--job <jobId>] [--parallel 16] [--dry-run]
 *       Archives the runtime's local captures under DATA_DIR: every appraisal
 *       capture.zip and every done permit raw.json (bulk-linked reads skipped).
 *
 * Every file under a capture folder (recursively, receipt.json excluded) goes
 * into the capture. --captured-at defaults to the newest file's mtime. Re-running
 * is safe: captures are content-addressed and never overwritten.
 */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { countyState } from "../services/lib/county-config.ts";
import { parseFlags } from "../services/lib/flow-control.ts";
import { archivePrepare, type ArchiveFile, type PrepareTarget } from "../services/lib/prepare-archive.ts";
import { dataPath, exists, readJsonIfExists } from "../services/lib/storage.ts";
import { captureSourceRequest, readZipJson } from "../services/lib/zip.ts";

const USAGE = `archive-prepare upload --state <st> --county <slug> --source <slug> --kind properties|bulk --dir <folder> --tool <text> [--parcel <id> | --each] [--captured-at <ISO>] [--request-url <url>] [--notes <text>]
archive-prepare backfill --county <slug> [--state <st>] [--job <jobId>] [--parallel <n>] [--dry-run]`;

async function filesUnder(root: string, current = root): Promise<ArchiveFile[]> {
  const entries = await readdir(current, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) return filesUnder(root, full);
      if (!entry.isFile() || (current === root && entry.name === "receipt.json")) return [];
      return [{ name: path.relative(root, full).split(path.sep).join("/"), path: full }];
    }),
  );
  return nested.flat();
}

async function newestMtime(files: ArchiveFile[]): Promise<string> {
  const times = await Promise.all(files.map(async (file) => (await stat(file.path)).mtimeMs));
  return new Date(Math.max(...times)).toISOString();
}

async function pool<T>(items: T[], parallel: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(parallel, items.length)) }, async () => {
      while (next < items.length) await work(items[next++]!);
    }),
  );
}

async function upload(flags: Record<string, string>) {
  const { state, county, source, kind, dir, tool } = flags;
  if (!state || !county || !source || !kind || !dir || !tool) throw new Error(USAGE);
  if (kind !== "properties" && kind !== "bulk") throw new Error("--kind must be properties or bulk");
  const each = flags.each === "true";
  if (kind === "properties" && !each && !flags.parcel) throw new Error("--kind properties needs --parcel or --each");
  const folders = each
    ? (await readdir(dir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => ({ parcelId: entry.name, folder: path.join(dir, entry.name) }))
    : [{ parcelId: flags.parcel, folder: dir }];
  const results = [];
  for (const { parcelId, folder } of folders) {
    const files = await filesUnder(folder);
    if (files.length === 0) {
      results.push({ parcelId, skipped: "no files" });
      continue;
    }
    const target: PrepareTarget = {
      state: state.toLowerCase(),
      county,
      source,
      kind,
      ...(kind === "properties" ? { parcelId } : {}),
    };
    const archived = await archivePrepare(target, files, {
      capturedAt: flags["captured-at"] ?? (await newestMtime(files)),
      tool,
      request: flags["request-url"] ? { method: "GET", url: flags["request-url"] } : null,
      notes: flags.notes ?? null,
    });
    results.push({ parcelId: parcelId ?? null, uri: `s3://${archived.bucket}/${archived.prefix}/`, uploaded: archived.uploaded, existing: archived.existing });
  }
  return results;
}

async function subdirs(dir: string): Promise<string[]> {
  if (!(await exists(dir))) return [];
  return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

async function backfill(flags: Record<string, string>) {
  const county = flags.county;
  if (!county) throw new Error(USAGE);
  const state = (flags.state ?? countyState(county)).toLowerCase();
  const dryRun = flags["dry-run"] === "true";
  const parallel = Number(flags.parallel ?? 16);
  const jobFilter = (jobs: string[]) => (flags.job ? jobs.filter((job) => job === flags.job) : jobs);
  const counts = { appraisal: 0, permits: 0, existing: 0, skipped: 0 };
  const skipped: Array<{ path: string; reason: string }> = [];
  const tasks: Array<() => Promise<void>> = [];
  const skip = (where: string, reason: string) => {
    counts.skipped += 1;
    if (skipped.length < 50) skipped.push({ path: where, reason });
  };

  const appraisalRoot = dataPath("artifacts", "appraisal", county);
  for (const job of jobFilter(await subdirs(appraisalRoot))) {
    for (const parcelKey of await subdirs(path.join(appraisalRoot, job))) {
      const dir = path.join(appraisalRoot, job, parcelKey);
      const capture = path.join(dir, "capture.zip");
      tasks.push(async () => {
        if (!(await exists(capture))) return;
        let parcelId = readZipJson(capture, "property_seed.json")?.parcel_id;
        for (const marker of ["ready.json", "eligibility.json", "dead.json", "failed.json", "invalid.json"]) {
          if (typeof parcelId === "string" && parcelId) break;
          parcelId = (await readJsonIfExists<{ parcel_id?: string }>(path.join(dir, marker)))?.parcel_id;
        }
        if (typeof parcelId !== "string" || !parcelId) return skip(capture, "no parcel_id in capture or markers");
        if (dryRun) return void (counts.appraisal += 1);
        const archived = await archivePrepare(
          { state, county, source: "appraisal", kind: "properties", parcelId },
          [{ name: "capture.zip", path: capture }],
          {
            capturedAt: (await stat(capture)).mtime.toISOString(),
            tool: "oracle runtime capture (backfill)",
            request: captureSourceRequest(capture) as Record<string, unknown> | null,
          },
        );
        counts.appraisal += 1;
        counts.existing += archived.existing;
      });
    }
  }

  const permitRoot = dataPath("artifacts", "permits", county);
  for (const job of jobFilter(await subdirs(permitRoot))) {
    const statusDir = path.join(permitRoot, job, "status");
    if (!(await exists(statusDir))) continue;
    for (const entry of await readdir(statusDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const statusPath = path.join(statusDir, entry.name);
      tasks.push(async () => {
        const status = await readJsonIfExists<{
          parcel_id?: string;
          harvestStatus?: string;
          jurisdictionKey?: string | null;
          adapterKey?: string | null;
          requestedParcelIdentifier?: string | null;
          artifacts?: { raw?: string | null };
        }>(statusPath);
        if (status?.harvestStatus !== "done") return;
        if (!status.parcel_id || !status.jurisdictionKey || !status.artifacts?.raw) {
          return skip(statusPath, "status lacks parcel_id, jurisdictionKey or artifacts.raw");
        }
        const rawPath = dataPath(status.artifacts.raw);
        const raw = await readJsonIfExists<{ mode?: string }>(rawPath);
        if (!raw) return skip(statusPath, "raw.json missing");
        if (raw.mode === "bulk-linked") return; // its source is archived as a bulk capture
        if (dryRun) return void (counts.permits += 1);
        const archived = await archivePrepare(
          { state, county, source: `permits-${status.jurisdictionKey}`, kind: "properties", parcelId: status.parcel_id },
          [{ name: "raw.json", path: rawPath }],
          {
            capturedAt: (await stat(rawPath)).mtime.toISOString(),
            tool: `permit adapter ${status.adapterKey ?? status.jurisdictionKey} (backfill)`,
            notes: `permit parcel identifier ${status.requestedParcelIdentifier ?? status.parcel_id}`,
          },
        );
        counts.permits += 1;
        counts.existing += archived.existing;
      });
    }
  }

  let done = 0;
  await pool(tasks, parallel, async (task) => {
    await task();
    done += 1;
    if (done % 1000 === 0) console.error(`backfill ${county}: ${done}/${tasks.length}`);
  });
  return { county, state, dryRun, scanned: tasks.length, ...counts, skippedExamples: skipped };
}

try {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest, ["each", "dry-run"]);
  const result =
    command === "upload" ? await upload(flags) : command === "backfill" ? await backfill(flags) : null;
  if (!result) throw new Error(USAGE);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
