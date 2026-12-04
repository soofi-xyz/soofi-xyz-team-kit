#!/usr/bin/env node
/**
 * Put Oracle data into the prepare archive, s3://elephant-oracle-prepare:
 * every download and everything derived from it, never secrets or temp files.
 * Layout, receipt and backfill rules: skills/use-oracle/reference/prepare-archive.md.
 *
 * Prints one JSON summary (counts per kind and source) on stdout; progress on
 * stderr. Exit 1 when any capture failed: re-run the same command, archived
 * content is skipped.
 */
import { countyState } from "../services/lib/county-config.ts";
import { parseFlags } from "../services/lib/flow-control.ts";
import { PREPARE_KINDS, type PrepareKind } from "../services/lib/prepare-archive.ts";
import {
  archiveContext,
  BACKFILL_AREAS,
  type BackfillArea,
  backfillCounty,
  uploadFolder,
} from "../services/lib/prepare-backfill.ts";

const USAGE = `npm run archive -- upload --state <st> --county <slug> --source <slug> --dir <folder> --tool <text>
    --kind properties  --parcel <official id> | --each          (--each: one subfolder per parcel, named by its id)
    --kind bulk                                                  (one download covering many properties)
    --kind derived     [--parcel <id> | --each] [--derived-from <a,b>]
    --kind documents   --instrument <no> | --each [--instrument-field <field>] [--meta-file index.json]
                       [--doc-type <t>] [--recorded-date <YYYY-MM-DD>] [--pages <n>]
                                                                 (--each: one subfolder per document; instrument
                                                                  from --instrument-field of the meta file, else
                                                                  instrument/instrumentNumber, else the folder name)
    [--run <job or run id>] [--captured-at <ISO>] [--request-url <url>] [--notes <text>]
    [--parallel <n>] [--concurrency <n>] [--max-files <n>] [--dry-run]

npm run archive -- backfill --county <slug> [--state <st>] [--job <jobId>]
    [--areas <area>,...]       ${BACKFILL_AREAS.join(",")}
    [--kinds <kind>,...]       ${PREPARE_KINDS.join(",")}
    [--only <area|kind>,...]   shorthand for both; "bulk" there means the area
    [--recorder-vendor <slug>] [--logs-dir <dir>]
    [--parallel <n>] [--concurrency <n>] [--max-files <n>] [--dry-run]
  Default: every area and kind under DATA_DIR for the county.

--dry-run lists and stats files only: no hashing, no S3 call, nothing written.`;

function positive(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`--${name} must be a positive integer`);
  return parsed;
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== "upload" && command !== "backfill") throw new Error(USAGE);
  const flags = parseFlags(rest, ["each", "dry-run"]);
  if (!flags.county) throw new Error(USAGE);
  const common = {
    county: flags.county,
    dryRun: flags["dry-run"] === "true",
    parallel: positive(flags.parallel, "parallel"),
    concurrency: positive(flags.concurrency, "concurrency"),
    maxFiles: positive(flags["max-files"], "max-files"),
  };

  if (command === "upload") {
    const { state, source, kind, dir, tool } = flags;
    if (!state || !source || !kind || !dir || !tool) throw new Error(USAGE);
    if (!PREPARE_KINDS.includes(kind as PrepareKind)) throw new Error(`--kind must be one of ${PREPARE_KINDS.join("|")}`);
    const ctx = archiveContext({ ...common, state });
    await uploadFolder(ctx, {
      state: ctx.state,
      county: flags.county,
      source,
      kind: kind as PrepareKind,
      dir,
      tool,
      parcel: flags.parcel,
      instrument: flags.instrument,
      each: flags.each === "true",
      instrumentField: flags["instrument-field"],
      metaFile: flags["meta-file"],
      capturedAt: flags["captured-at"],
      requestUrl: flags["request-url"],
      notes: flags.notes,
      run: flags.run,
      derivedFrom: flags["derived-from"] ? list(flags["derived-from"]) : undefined,
      docType: flags["doc-type"],
      recordedDate: flags["recorded-date"],
      pages: positive(flags.pages, "pages"),
    });
    console.log(JSON.stringify(ctx.summary, null, 2));
    return ctx.summary.failed.length > 0 ? 1 : 0;
  }

  const isArea = (item: string): item is BackfillArea => BACKFILL_AREAS.includes(item as BackfillArea);
  const isKind = (item: string): item is PrepareKind => PREPARE_KINDS.includes(item as PrepareKind);
  const only = list(flags.only);
  const areaFlag = list(flags.areas);
  const kindFlag = list(flags.kinds);
  const unknown = [
    ...only.filter((item) => !isArea(item) && !isKind(item)).map((item) => `--only ${item}`),
    ...areaFlag.filter((item) => !isArea(item)).map((item) => `--areas ${item}`),
    ...kindFlag.filter((item) => !isKind(item)).map((item) => `--kinds ${item}`),
  ];
  if (unknown.length > 0) throw new Error(`unknown ${unknown.join(", ")}\n${USAGE}`);
  // "bulk" is both an area (DATA_DIR/bulk/<county>/) and a kind. In --only it means the
  // area, so `--only bulk` does not also drop every non-bulk capture; use --kinds bulk for the kind.
  const areas: BackfillArea[] = [...areaFlag.filter(isArea), ...only.filter(isArea)];
  const kinds: PrepareKind[] = [
    ...kindFlag.filter(isKind),
    ...only.filter((item): item is PrepareKind => isKind(item) && !isArea(item)),
  ];
  const ctx = archiveContext({
    ...common,
    state: flags.state ?? countyState(flags.county),
    kinds: kinds.length > 0 ? kinds : PREPARE_KINDS,
  });
  await backfillCounty(ctx, {
    job: flags.job,
    areas: new Set(areas.length > 0 ? areas : BACKFILL_AREAS),
    recorderVendor: flags["recorder-vendor"],
    logsDir: flags["logs-dir"],
  });
  console.log(JSON.stringify(ctx.summary, null, 2));
  return ctx.summary.failed.length > 0 ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
