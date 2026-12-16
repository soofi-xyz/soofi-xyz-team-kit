#!/usr/bin/env node
/**
 * `elephant-county` CLI: county-agnostic ingest, reconciliation, and replay
 * commands over the county adapters in `src/counties/*`.
 *
 * All script-relative paths (transforms, fixtures, flow definitions) resolve
 * from this file's own location via `import.meta.url`, never from
 * `process.cwd()`, so the CLI behaves the same regardless of the caller's
 * working directory (Global Constraint).
 *
 * @module bin/elephant-county
 */

import { execFile } from "node:child_process";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
import { parseCsvRecords } from "../src/core/csv.mjs";
import { runReplay } from "../src/core/replay.mjs";
import { pinellasAdapter } from "../src/counties/pinellas/adapter.mjs";
import { duvalAdapter } from "../src/counties/duval/adapter.mjs";
import { requireEnrichmentProfile } from "../src/counties/enrichment-profiles.mjs";
import {
  filterSunbizDirectory,
  transformSunbizExtract,
} from "../src/enrichment/sunbiz.mjs";
import { prepareSunbizArchive } from "../src/enrichment/sunbiz-archive.mjs";
import { enrichQueryTableWithSunbiz } from "../src/enrichment/query-table-sunbiz.mjs";
import { enrichQueryTableWithHoa } from "../src/enrichment/query-table-hoa.mjs";
import { enrichQueryTableWithHoaPm } from "../src/enrichment/query-table-hoa-pm.mjs";
import { buildHoaPmSunbizIndex } from "../src/enrichment/hoa-pm-sunbiz-index.mjs";
import { syncHoaPmOverlay } from "../src/enrichment/hoa-pm-overlay-sync.mjs";
import { enrichQueryTableWithAvm } from "../src/enrichment/query-table-avm.mjs";
import { harvestBbbCategory } from "../src/enrichment/bbb.mjs";
import { reconcileBbbHarvests } from "../src/enrichment/bbb-reconcile.mjs";
import {
  duvalBbbPermitSourceAdapter,
  linkBbbContractorsToProperties,
} from "../src/enrichment/query-table-bbb.mjs";
import { finalizeEnrichmentArtifacts } from "../src/enrichment/enrichment-finalize.mjs";
import { requirePermitProfile } from "../src/counties/permit-profiles.mjs";
import { requireMortgageProfile } from "../src/counties/mortgage-profiles.mjs";
import {
  harvestMortgageDocuments,
  parseInstrumentList,
} from "../src/mortgage/harvest.mjs";
import { pinConfigFromEnv } from "../src/mortgage/ipfs-pin.mjs";
import { acclaimDocTypeFetcher, attachOperatorChrome, pageFetchImpl } from "../src/mortgage/acclaim.mjs";
import { browserViewFetcher, browserViewPageFetch } from "../src/mortgage/browserview.mjs";
import { tylerSelfServiceFetcher, tylerHttpSession } from "../src/mortgage/tyler-selfservice.mjs";
import { pascoFetcher } from "../src/mortgage/pasco.mjs";
import { clearviewFetcher, clearviewPageGet } from "../src/mortgage/clearview.mjs";
import { eagleWebFetcher } from "../src/mortgage/eagleweb.mjs";
import { duProcessFetcher } from "../src/mortgage/duprocess.mjs";
import { helionFetcher } from "../src/mortgage/helion.mjs";
import { bisLookupFetcher } from "../src/mortgage/bis-lookup.mjs";
import { computerArtsFetcher } from "../src/mortgage/computer-arts.mjs";
import { recorderWorksFetcher } from "../src/mortgage/recorderworks.mjs";
import { monmouthOprsFetcher } from "../src/mortgage/monmouth-oprs.mjs";
import { dsmProntoFetcher } from "../src/mortgage/dsm-pronto.mjs";
import { dutchessClerkFetcher } from "../src/mortgage/dutchess-clerk.mjs";
import { cogovFetcher } from "../src/mortgage/dci-cogov.mjs";
import { publicInquiryFetcher } from "../src/mortgage/public-inquiry.mjs";
import { blackMountainFetcher } from "../src/mortgage/black-mountain.mjs";
import { edocPublicRecordsFetcher } from "../src/mortgage/edoc-public-records.mjs";
import { greenwoodDocSearchFetcher } from "../src/mortgage/greenwood-docsearch.mjs";
import { i2Fetcher } from "../src/mortgage/i2.mjs";
import { browserDocumentFetcher, documentFetcher, readIndexRecords, storeDocuments } from "../src/mortgage/documents.mjs";
import { calendarWindows, harvestWindows } from "../src/mortgage/windowed-harvest.mjs";
import { hillsboroughFetcher } from "../src/mortgage/hillsborough.mjs";
import { maricopaFetcher } from "../src/mortgage/maricopa.mjs";
import { harrisFetcher } from "../src/mortgage/harris.mjs";
import { openMecklenburgSession } from "../src/mortgage/mecklenburg.mjs";
import {
  harvestPublicsearchMortgages,
  openPublicsearchSession,
} from "../src/mortgage/publicsearch.mjs";
import { permitProfileDigest } from "../src/counties/permit-profile.mjs";
import {
  harvestPermitProperties,
  probePermitSources,
} from "../src/permits/harvest.mjs";
import { readPermitPropertyInputs } from "../src/permits/inputs.mjs";
import {
  exportPermitArtifacts,
  reconcilePermitHarvest,
} from "../src/permits/artifacts.mjs";
import { exportJaxPermitBulkArtifacts } from "../src/permits/bulk-export.mjs";
import { writePermitRunRevision } from "../src/permits/orchestration.mjs";
import {
  atomicWriteJson,
  fileIntegrity,
  readJson,
} from "../src/permits/storage.mjs";

const execFileAsync = promisify(execFile);
const RUNTIME_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

/** @type {Record<string, import("../src/core/replay.mjs").CountyAdapter>} */
const ADAPTERS = {
  pinellas: pinellasAdapter,
  duval: duvalAdapter,
};

/**
 * @param {string} key - County key from `--county`.
 * @returns {import("../src/core/replay.mjs").CountyAdapter} Registered adapter.
 */
function requireAdapter(key) {
  const adapter = ADAPTERS[key];
  if (!adapter) {
    throw new Error(`Unknown --county "${key}". Known counties: ${Object.keys(ADAPTERS).join(", ")}`);
  }
  return adapter;
}

/**
 * Parse `--flag value` / boolean `--flag` CLI arguments.
 *
 * @param {readonly string[]} argv - Arguments after the subcommand.
 * @param {readonly string[]} booleanFlags - Flag names that take no value.
 * @returns {Record<string, string | boolean>} Parsed flag map (leading `--` stripped).
 */
export function parseFlags(argv, booleanFlags = []) {
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const name = token.slice(2);
    if (booleanFlags.includes(name)) {
      flags[name] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for --${name}`);
    }
    flags[name] = value;
    index += 1;
  }
  return flags;
}

/**
 * @param {string} seedPath - CSV file path.
 * @returns {Promise<Record<string, string>[]>} Parsed seed rows.
 */
async function readSeedRows(seedPath) {
  const text = await readFile(seedPath, "utf8");
  const rows = parseCsvRecords(text);
  if (rows.length === 0) {
    throw new Error(`Seed CSV has no data rows: ${seedPath}`);
  }
  return rows;
}

/**
 * `elephant-county capture-raw --county <key> --seed <one-row.csv> --output <scratch-dir> [--stdout]`
 *
 * Captures exactly one official source response as bytes. It does not run a
 * transform, create reconciliation artifacts, record run state, or publish.
 *
 * @param {readonly string[]} argv - Arguments after `capture-raw`.
 * @returns {Promise<void>} Resolves once the raw body and receipt are written.
 */
async function runCaptureRaw(argv) {
  const flags = parseFlags(argv, ["stdout"]);
  const county = requireStringFlag(flags, "county");
  const adapter = requireAdapter(county);
  if (typeof adapter.captureRawProperty !== "function") {
    throw new Error(
      `County adapter "${county}" does not support raw single-property capture`,
    );
  }
  const seedRows = await readSeedRows(requireStringFlag(flags, "seed"));
  if (seedRows.length !== 1) {
    throw new Error(
      `Raw capture requires exactly one seed row; received ${seedRows.length}`,
    );
  }

  const result = await adapter.captureRawProperty({
    seedRow: seedRows[0],
    outputDir: requireStringFlag(flags, "output"),
  });
  const event = {
    event: "raw_capture_complete",
    county,
    bodyPath: result.bodyPath,
    receiptPath: result.receiptPath,
    receipt: result.receipt,
  };
  if (flags.stdout === true) {
    console.error(JSON.stringify(event));
    process.stdout.write(await readFile(result.bodyPath));
    return;
  }
  console.log(JSON.stringify(event, null, 2));
}

/**
 * `elephant-county ingest --county <key> --seed <csv> --html-dir <dir> [--as-of-date YYYY-MM-DD] [--skip-validate] [--live-fetch] [--allow-empty] --output <run-dir>`
 *
 * Fails closed on live fetch: a missing local HTML file is an error unless
 * `--live-fetch` is explicitly supplied (Global Constraint). Also fails
 * closed on an all-failure run: if every seed row failed, `validateRun`
 * reports the run invalid unless `--allow-empty` is explicitly supplied
 * (adapters that don't recognize `allowEmpty`, e.g. Pinellas, ignore it).
 *
 * @param {readonly string[]} argv - Arguments after `ingest`.
 * @returns {Promise<void>} Resolves once the run manifest is written and printed.
 */
async function runIngest(argv) {
  const flags = parseFlags(argv, ["skip-validate", "live-fetch", "allow-empty"]);
  const adapter = requireAdapter(String(flags.county));
  const seedRows = await readSeedRows(String(flags.seed));
  const manifest = await adapter.captureAndTransform({
    seedRows,
    htmlDir: String(flags["html-dir"]),
    outputDir: String(flags.output),
    liveFetch: flags["live-fetch"] === true,
    asOfDate:
      typeof flags["as-of-date"] === "string"
        ? flags["as-of-date"]
        : new Date().toISOString().slice(0, 10),
  });
  if (flags["skip-validate"] !== true) {
    const validation = await adapter.validateRun(manifest, { allowEmpty: flags["allow-empty"] === true });
    if (!validation.valid) {
      console.error(JSON.stringify({ event: "ingest_validation_failed", validation }));
      process.exitCode = 1;
      return;
    }
  }
  console.log(JSON.stringify({ event: "ingest_complete", manifest }, null, 2));
}

/**
 * `elephant-county reconcile-export --county <key> --seed <csv> --run <run-dir> --output <working-dir> [--allow-empty]`
 *
 * Fails closed on an empty export: if every seed row failed to produce a
 * complete parcel, this refuses to write a zero-row working table unless
 * `--allow-empty` is explicitly supplied (Global Constraint).
 *
 * @param {readonly string[]} argv - Arguments after `reconcile-export`.
 * @returns {Promise<void>} Resolves once reconciliation artifacts are written and printed.
 */
async function runReconciliationExport(argv) {
  const flags = parseFlags(argv, ["allow-empty"]);
  const adapter = requireAdapter(String(flags.county));
  const seedRows = await readSeedRows(String(flags.seed));
  const artifacts = await adapter.buildReconciliationArtifacts({
    outputDir: String(flags.run),
    seedRows,
    workingDir: String(flags.output),
    allowEmpty: flags["allow-empty"] === true,
  });
  console.log(
    JSON.stringify({ event: "reconciliation_export_complete", artifacts }, null, 2),
  );
}

/**
 * `elephant-county replay --county <key> --fixture <dir> --output <dir>`
 *
 * @param {readonly string[]} argv - Arguments after `replay`.
 * @returns {Promise<void>} Resolves once the replay summary is written and printed.
 */
async function runReplayCommand(argv) {
  const flags = parseFlags(argv);
  const adapter = requireAdapter(String(flags.county));
  const outputDir = String(flags.output);
  await mkdir(outputDir, { recursive: true });
  const replay = await runReplay({ adapter, fixtureDir: String(flags.fixture), outputDir });
  const summaryPath = path.join(outputDir, "replay-summary.json");
  const summary = {
    county: adapter.key,
    manifest: replay.manifest,
    artifacts: replay.artifacts,
  };
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ event: "replay_complete", ...summary }, null, 2));
}

function optionalPositiveInteger(value, name, fallback = null) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`--${name} must be a positive integer`);
  }
  return parsed;
}

function requireStringFlag(flags, name) {
  const value = flags[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`--${name} is required`);
  }
  return value;
}

function optionalNonNegativeInteger(value, name, fallback) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`--${name} must be a non-negative integer`);
  }
  return parsed;
}

async function runSunbizFilterCommand(argv) {
  const flags = parseFlags(argv);
  const county = requireStringFlag(flags, "county");
  const profile = requireEnrichmentProfile(county);
  const quarter = requireStringFlag(flags, "quarter");
  if (!/^\d{4}Q[1-4]$/.test(quarter)) {
    throw new Error("--quarter must use YYYYQ1..YYYYQ4");
  }
  const manifest = await filterSunbizDirectory({
    countyKey: profile.countyKey,
    sourceDir: requireStringFlag(flags, "source-dir"),
    outputDir: requireStringFlag(flags, "output"),
    zipPrefixes: profile.sunbiz.zipPrefixes,
    chunkRecordLimit: optionalPositiveInteger(
      flags["chunk-record-limit"],
      "chunk-record-limit",
      5_000,
    ),
    maxRecords: optionalPositiveInteger(flags["max-records"], "max-records"),
    maxSourceRecords: optionalPositiveInteger(
      flags["max-source-records"],
      "max-source-records",
    ),
    jobId:
      typeof flags["job-id"] === "string"
        ? flags["job-id"]
        : `sunbiz-${county}-${quarter.toLowerCase()}`,
    quarter,
  });
  console.log(JSON.stringify({ event: "sunbiz_filter_complete", manifest }, null, 2));
}

async function runSunbizPrepareCommand(argv) {
  const flags = parseFlags(argv);
  const receipt = await prepareSunbizArchive({
    archivePath: requireStringFlag(flags, "archive"),
    outputDir: requireStringFlag(flags, "output"),
    expectedSha256: requireStringFlag(flags, "sha256"),
  });
  console.log(JSON.stringify({ event: "sunbiz_prepare_complete", receipt }, null, 2));
}

async function runSunbizTransformCommand(argv) {
  const flags = parseFlags(argv, ["allow-incomplete"]);
  const summary = await transformSunbizExtract({
    inputDir: requireStringFlag(flags, "input"),
    outputDir: requireStringFlag(flags, "output"),
    partRecordLimit: optionalPositiveInteger(
      flags["part-record-limit"],
      "part-record-limit",
      5_000,
    ),
    allowIncomplete: flags["allow-incomplete"] === true,
  });
  console.log(JSON.stringify({ event: "sunbiz_transform_complete", summary }, null, 2));
}

async function runSunbizEnrichCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requireEnrichmentProfile(
    requireStringFlag(flags, "county"),
  );
  const outputDir = requireStringFlag(flags, "output-dir");
  const summary = await enrichQueryTableWithSunbiz({
    countyKey: profile.countyKey,
    schemaFields: profile.queryTable.schemaFields,
    inputParquet: requireStringFlag(flags, "input-parquet"),
    inputCoverage: requireStringFlag(flags, "input-coverage"),
    sunbizExtractDir: requireStringFlag(flags, "sunbiz-extract"),
    outputParquet: path.join(outputDir, "query-table.parquet"),
    outputCoverage: path.join(outputDir, "dataset-coverage.json"),
    linksPath: path.join(outputDir, "sunbiz-property-links.jsonl"),
    manifestPath: path.join(outputDir, "sunbiz-enrichment-manifest.json"),
  });
  console.log(JSON.stringify({ event: "sunbiz_enrich_complete", summary }, null, 2));
}

async function runHoaEnrichCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requireEnrichmentProfile(
    requireStringFlag(flags, "county"),
  );
  const outputDir = requireStringFlag(flags, "output-dir");
  const summary = await enrichQueryTableWithHoa({
    countyKey: profile.countyKey,
    schemaFields: profile.queryTable.schemaFields,
    inputParquet: requireStringFlag(flags, "input-parquet"),
    inputCoverage: requireStringFlag(flags, "input-coverage"),
    recordsPath: requireStringFlag(flags, "records"),
    sourceManifestPath: requireStringFlag(flags, "source-manifest"),
    outputParquet: path.join(outputDir, "query-table.parquet"),
    outputCoverage: path.join(outputDir, "dataset-coverage.json"),
    manifestPath: path.join(outputDir, "hoa-enrichment-manifest.json"),
  });
  console.log(JSON.stringify({ event: "hoa_enrich_complete", summary }, null, 2));
}

async function runHoaPmEnrichCommand(argv) {
  const flags = parseFlags(argv);
  const countyKey = requireStringFlag(flags, "county");
  const outputDir = requireStringFlag(flags, "output-dir");
  const ctmhExtract = flags["ctmh-extract"] ?? flags["ctmh-condo"];
  const summary = await enrichQueryTableWithHoaPm({
    countyKey,
    inputParquet: requireStringFlag(flags, "input-parquet"),
    inputCoverage: requireStringFlag(flags, "input-coverage"),
    sunbizExtractDir: requireStringFlag(flags, "sunbiz-extract"),
    sunbizPmExtractDir:
      typeof flags["sunbiz-pm-extract"] === "string" ? flags["sunbiz-pm-extract"] : null,
    ctmhExtractDir: typeof ctmhExtract === "string" ? ctmhExtract : null,
    sunbizEventsExtractDir:
      typeof flags["sunbiz-events-extract"] === "string"
        ? flags["sunbiz-events-extract"]
        : null,
    sunbizFictitiousExtractDir:
      typeof flags["sunbiz-fictitious-extract"] === "string"
        ? flags["sunbiz-fictitious-extract"]
        : null,
    clerkRecordsPath:
      typeof flags["clerk-records"] === "string"
        ? flags["clerk-records"]
        : null,
    clerkSourceManifestPath:
      typeof flags["clerk-source-manifest"] === "string"
        ? flags["clerk-source-manifest"]
        : null,
    outputParquet: path.join(outputDir, "query-table.parquet"),
    outputCoverage: path.join(outputDir, "dataset-coverage.json"),
    objectsDir: path.join(outputDir, "objects"),
    manifestPath: path.join(outputDir, "hoa-pm-enrichment-manifest.json"),
  });
  console.log(JSON.stringify({ event: "hoa_pm_enrich_complete", summary }, null, 2));
}

async function runHoaPmIndexCommand(argv) {
  const flags = parseFlags(argv);
  const summary = await buildHoaPmSunbizIndex({
    sourceDir: requireStringFlag(flags, "source-dir"),
    subdivisionsPath: requireStringFlag(flags, "subdivisions"),
    outputDir: requireStringFlag(flags, "output"),
    quarter: requireStringFlag(flags, "quarter"),
  });
  console.log(JSON.stringify({ event: "hoa_pm_index_complete", summary }, null, 2));
}

async function runHoaPmOverlaySyncCommand(argv) {
  const flags = parseFlags(argv);
  const county = requireStringFlag(flags, "county");
  const summary = await syncHoaPmOverlay({
    county,
    overlayParquet: requireStringFlag(flags, "overlay-parquet"),
    officialParquet:
      typeof flags["official-parquet"] === "string"
        ? flags["official-parquet"]
        : null,
    outputDir: requireStringFlag(flags, "output-dir"),
    parcelCsv:
      typeof flags["parcel-csv"] === "string" ? flags["parcel-csv"] : null,
  });
  console.log(JSON.stringify({ event: "hoa_pm_overlay_sync_complete", summary }, null, 2));
}

async function runAvmEnrichCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requireEnrichmentProfile(
    requireStringFlag(flags, "county"),
  );
  const outputDir = requireStringFlag(flags, "output-dir");
  const summary = await enrichQueryTableWithAvm({
    countyKey: profile.countyKey,
    schemaFields: profile.queryTable.schemaFields,
    inputParquet: requireStringFlag(flags, "input-parquet"),
    inputCoverage: requireStringFlag(flags, "input-coverage"),
    recordsPath: requireStringFlag(flags, "records"),
    sourceManifestPath: requireStringFlag(flags, "source-manifest"),
    outputParquet: path.join(outputDir, "query-table.parquet"),
    outputCoverage: path.join(outputDir, "dataset-coverage.json"),
    manifestPath: path.join(outputDir, "avm-enrichment-manifest.json"),
  });
  console.log(JSON.stringify({ event: "avm_enrich_complete", summary }, null, 2));
}

async function runBbbHarvestCommand(argv) {
  const flags = parseFlags(argv, ["headful", "no-html", "resume"]);
  const profile = requireEnrichmentProfile(
    requireStringFlag(flags, "county"),
  );
  const categoryKey = requireStringFlag(flags, "category");
  const category = profile.bbb.categories.find(
    (candidate) => candidate.key === categoryKey,
  );
  if (!category) {
    throw new Error(
      `Unknown --category "${categoryKey}" for ${profile.countyKey}. Expected one of: ${profile.bbb.categories.map((candidate) => candidate.key).join(", ")}`,
    );
  }
  const maxPages = optionalPositiveInteger(flags["max-pages"], "max-pages");
  const maxProfiles = optionalPositiveInteger(
    flags["max-profiles"],
    "max-profiles",
  );
  if (maxPages === null || maxProfiles === null) {
    throw new Error("BBB harvest requires explicit --max-pages and --max-profiles bounds");
  }
  const subpages =
    typeof flags["profile-subpages"] !== "string"
      ? ["customer-reviews", "complaints", "more-info"]
      : flags["profile-subpages"] === "none"
        ? []
        : flags["profile-subpages"]
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
  const allowedSubpages = new Set([
    "customer-reviews",
    "complaints",
    "more-info",
  ]);
  for (const subpage of subpages) {
    if (!allowedSubpages.has(subpage)) {
      throw new Error(`Unsupported BBB profile subpage: ${subpage}`);
    }
  }
  const executablePath =
    typeof flags["chromium-executable-path"] === "string"
      ? flags["chromium-executable-path"]
      : process.env.CHROME_EXECUTABLE_PATH ??
        (process.platform === "darwin"
          ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
          : "/usr/bin/chromium");
  const summary = await harvestBbbCategory({
    countyKey: profile.countyKey,
    reviewedCategory: category,
    reviewedCategories: profile.bbb.categories,
    jobId: requireStringFlag(flags, "job-id"),
    categoryKey,
    categoryUrl: category.url,
    outputDir: requireStringFlag(flags, "output"),
    chromiumExecutablePath: executablePath,
    headless: flags.headful !== true,
    maxPages,
    maxProfiles,
    partRecordLimit: optionalPositiveInteger(
      flags["part-record-limit"],
      "part-record-limit",
      25,
    ),
    pageDelayMs: optionalNonNegativeInteger(
      flags["page-delay-ms"],
      "page-delay-ms",
      2_000,
    ),
    profileDelayMs: optionalNonNegativeInteger(
      flags["profile-delay-ms"],
      "profile-delay-ms",
      1_500,
    ),
    navigationTimeoutMs: optionalPositiveInteger(
      flags["navigation-timeout-ms"],
      "navigation-timeout-ms",
      90_000,
    ),
    challengeAttempts: optionalPositiveInteger(
      flags["challenge-attempts"],
      "challenge-attempts",
      5,
    ),
    challengeCheckIntervalMs: optionalNonNegativeInteger(
      flags["challenge-check-interval-ms"],
      "challenge-check-interval-ms",
      3_000,
    ),
    challengeChecksPerAttempt: optionalPositiveInteger(
      flags["challenge-checks-per-attempt"],
      "challenge-checks-per-attempt",
      12,
    ),
    maxRequests: optionalPositiveInteger(
      flags["max-requests"],
      "max-requests",
      250,
    ),
    maxDurationMs:
      optionalPositiveInteger(
        flags["max-duration-minutes"],
        "max-duration-minutes",
        30,
      ) *
      60 *
      1_000,
    includeHtml: flags["no-html"] !== true,
    profileSubpages: subpages,
    resume: flags.resume === true,
  });
  console.log(JSON.stringify({ event: "bbb_harvest_complete", summary }, null, 2));
}

async function runBbbReconcileCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requireEnrichmentProfile(
    requireStringFlag(flags, "county"),
  );
  const harvestRoot = requireStringFlag(flags, "harvest-root");
  const outputDir = requireStringFlag(flags, "output-dir");
  const summary = await reconcileBbbHarvests({
    countyKey: profile.countyKey,
    categories: profile.bbb.categories,
    harvestDirs: profile.bbb.categories.map((category) =>
      path.join(harvestRoot, category.key),
    ),
    inputCoverage: requireStringFlag(flags, "input-coverage"),
    outputCoverage: path.join(outputDir, "dataset-coverage.json"),
    outputProfiles: path.join(outputDir, "bbb-profiles.jsonl"),
    outputFailures: path.join(outputDir, "bbb-failures.jsonl"),
    outputManifest: path.join(outputDir, "bbb-reconciliation-manifest.json"),
  });
  console.log(JSON.stringify({ event: "bbb_reconcile_complete", summary }, null, 2));
}

async function runBbbLinkCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requireEnrichmentProfile(
    requireStringFlag(flags, "county"),
  );
  const permitSourceAdapter =
    profile.countyKey === "duval" ? duvalBbbPermitSourceAdapter : null;
  if (!permitSourceAdapter) {
    throw new Error(
      `No BBB permit-source adapter is registered for ${profile.countyKey}`,
    );
  }
  const outputDir = requireStringFlag(flags, "output-dir");
  const result = await linkBbbContractorsToProperties({
    countyKey: profile.countyKey,
    permitSourceAdapter,
    expectedCategoryKeys: profile.bbb.categories.map(
      (category) => category.key,
    ),
    schemaFields: profile.queryTable.schemaFields,
    inputParquet: requireStringFlag(flags, "input-parquet"),
    outputParquet: path.join(outputDir, "query-table.parquet"),
    inputCoverage: requireStringFlag(flags, "input-coverage"),
    outputCoverage: path.join(outputDir, "dataset-coverage.json"),
    bbbProfilesPath: requireStringFlag(flags, "bbb-profiles"),
    bbbReconciliationManifestPath: requireStringFlag(
      flags,
      "bbb-reconciliation-manifest",
    ),
    permitSourcePath: requireStringFlag(flags, "permit-source"),
    permitArtifactManifestPath: requireStringFlag(
      flags,
      "permit-artifact-manifest",
    ),
    linksPath: path.join(
      outputDir,
      "private",
      "bbb-property-links.jsonl",
    ),
    candidatesPath: path.join(
      outputDir,
      "private",
      "bbb-contractor-link-candidates.jsonl",
    ),
    manifestPath: path.join(
      outputDir,
      "bbb-property-linkage-manifest.json",
    ),
    progress: (progress) =>
      console.error(
        JSON.stringify({ event: "bbb_property_linkage_progress", ...progress }),
      ),
  });
  console.log(
    JSON.stringify({ event: "bbb_property_linkage_complete", ...result }, null, 2),
  );
}

async function runEnrichmentFinalizeCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requireEnrichmentProfile(
    requireStringFlag(flags, "county"),
  );
  const artifacts = await finalizeEnrichmentArtifacts({
    inputDir: requireStringFlag(flags, "input"),
    profile,
  });
  console.log(
    JSON.stringify({ event: "enrichment_finalize_complete", artifacts }, null, 2),
  );
}

async function gitValue(args, fallback) {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd: RUNTIME_DIR,
    });
    return stdout.trim() || fallback;
  } catch {
    return fallback;
  }
}

async function permitRunContext({ profile, jobId }) {
  const sourceCatalogPath = path.join(
    RUNTIME_DIR,
    "docs",
    `${profile.countyKey}-sources.yaml`,
  );
  return {
    runId: jobId,
    countyKey: profile.countyKey,
    branch: await gitValue(
      ["branch", "--show-current"],
      "unknown-branch",
    ),
    commitSha: await gitValue(
      ["rev-parse", "HEAD"],
      "0000000",
    ),
    profileSha256: permitProfileDigest(profile),
    sourceCatalogPath,
    sourceCatalogSha256: (await fileIntegrity(sourceCatalogPath)).sha256,
  };
}

async function latestPermitRunManifest(runDir) {
  const files = (await readdir(runDir))
    .filter((name) => /^run-manifest-r\d{6}\.json$/.test(name))
    .sort();
  return files.length
    ? readJson(path.join(runDir, files.at(-1)))
    : null;
}

async function runPermitProbeCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requirePermitProfile(
    requireStringFlag(flags, "county"),
  );
  const results = await probePermitSources({ profile });
  console.log(
    JSON.stringify(
      { event: "permit_probe_complete", county: profile.countyKey, results },
      null,
      2,
    ),
  );
}

async function runPermitHarvestCommand(argv, resume) {
  const flags = parseFlags(argv);
  const profile = requirePermitProfile(
    requireStringFlag(flags, "county"),
  );
  const jobId = requireStringFlag(flags, "job-id");
  const outputDir = requireStringFlag(flags, "output");
  const limit = optionalPositiveInteger(flags.limit, "limit");
  if (limit === null) {
    throw new Error(
      "Permit bounded harvest requires an explicit positive --limit",
    );
  }
  const properties = await readPermitPropertyInputs(
    requireStringFlag(flags, "input-parquet"),
    {
      offset: optionalNonNegativeInteger(flags.offset, "offset", 0),
      limit,
    },
  );
  await mkdir(outputDir, { recursive: true });
  const previous = resume
    ? await latestPermitRunManifest(outputDir)
    : null;
  const context = await permitRunContext({ profile, jobId });
  const running = await writePermitRunRevision({
    runDir: outputDir,
    previous,
    state: "RUNNING",
    nextAction: "Process bounded permit parcel set",
    context,
  });
  const harvest = await harvestPermitProperties({
    properties,
    profile,
    outputDir,
    jobId,
    concurrency: optionalPositiveInteger(
      flags.concurrency,
      "concurrency",
      1,
    ),
    resume,
  });
  const readinessBlocked =
    harvest.summary.doneCount === 0 &&
    harvest.summary.blockedCount > 0;
  const terminal = await writePermitRunRevision({
    runDir: outputDir,
    previous: running,
    state: readinessBlocked ? "READINESS_BLOCKED" : "WAITING_HUMAN",
    nextAction: readinessBlocked
      ? "Resolve documented source access and parcel-enumeration gaps"
      : "Review bounded harvest evidence before scaling",
  });
  console.log(
    JSON.stringify(
      {
        event: resume
          ? "permit_resume_complete"
          : "permit_bounded_harvest_complete",
        summary: harvest.summary,
        runManifest: terminal,
      },
      null,
      2,
    ),
  );
}

async function runPermitReconcileCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requirePermitProfile(
    requireStringFlag(flags, "county"),
  );
  const harvestDir = requireStringFlag(flags, "harvest");
  const reconciled = await reconcilePermitHarvest({
    harvestDir,
    profile,
  });
  const summary = {
    schemaVersion: "elephant.permit-reconciliation.v1",
    countyKey: profile.countyKey,
    reconciledAt: new Date().toISOString(),
    permitCount: reconciled.records.length,
    statusCount: reconciled.statuses.length,
    linkedPropertyCount: new Set(
      reconciled.records
        .map((record) => record.property_id)
        .filter(Boolean),
    ).size,
  };
  await atomicWriteJson(
    path.join(harvestDir, "permit-reconciliation.json"),
    summary,
  );
  console.log(
    JSON.stringify(
      { event: "permit_reconcile_complete", summary },
      null,
      2,
    ),
  );
}

async function runPermitExportCommand(argv) {
  const flags = parseFlags(argv, ["allow-empty"]);
  const county = requireStringFlag(flags, "county");
  const profile = requirePermitProfile(county);
  const enrichmentProfile = requireEnrichmentProfile(county);
  const artifacts = await exportPermitArtifacts({
    harvestDir: requireStringFlag(flags, "harvest"),
    inputPropertyParquet: requireStringFlag(flags, "input-parquet"),
    inputCoveragePath: requireStringFlag(flags, "input-coverage"),
    outputDir: requireStringFlag(flags, "output"),
    profile,
    propertySchemaFields: enrichmentProfile.queryTable.schemaFields,
    jobId: requireStringFlag(flags, "job-id"),
    allowEmpty: flags["allow-empty"] === true,
  });
  console.log(
    JSON.stringify(
      {
        event: "permit_export_complete",
        manifest: artifacts.manifest,
        approval: artifacts.approval,
      },
      null,
      2,
    ),
  );
}

async function runPermitBulkExportCommand(argv) {
  const flags = parseFlags(argv);
  const county = requireStringFlag(flags, "county");
  const profile = requirePermitProfile(county);
  const enrichmentProfile = requireEnrichmentProfile(county);
  const artifacts = await exportJaxPermitBulkArtifacts({
    inputPropertyParquet: requireStringFlag(flags, "input-parquet"),
    inputCoveragePath: requireStringFlag(flags, "input-coverage"),
    outputDir: requireStringFlag(flags, "output"),
    profile,
    propertySchemaFields: enrichmentProfile.queryTable.schemaFields,
    jobId: requireStringFlag(flags, "job-id"),
    maxPages: optionalPositiveInteger(flags["max-pages"], "max-pages"),
    progress: (progress) =>
      console.log(
        JSON.stringify({ event: "permit_bulk_progress", ...progress }),
      ),
  });
  console.log(
    JSON.stringify(
      {
        event: "permit_bulk_export_complete",
        counters: artifacts.counters,
        manifest: artifacts.manifest,
        approval: artifacts.approval,
      },
      null,
      2,
    ),
  );
}

/**
 * `mortgage-harvest`: capture clerk index facts and mortgage documents for a
 * list of instruments, optionally pinning each document to IPFS.
 *
 * @param {readonly string[]} argv - Flags after the subcommand.
 * @returns {Promise<void>} Resolves when the run manifest is written.
 */
async function runMortgageHarvestCommand(argv) {
  const flags = parseFlags(argv, ["pin"]);
  const profile = requireMortgageProfile(requireStringFlag(flags, "county"));
  const jobId = requireStringFlag(flags, "job-id");
  const instrumentsPath = requireStringFlag(flags, "instruments");
  const outputDir = requireStringFlag(flags, "output");
  const limit = optionalPositiveInteger(flags.limit, "limit");
  if (limit === null) {
    throw new Error("Mortgage harvest requires an explicit --limit bound");
  }
  const delayMs =
    typeof flags["delay-ms"] === "string" ? Number(flags["delay-ms"]) : 2000;
  if (!Number.isInteger(delayMs) || delayMs < 0) {
    throw new Error("--delay-ms must be a non-negative integer");
  }
  const instruments = parseInstrumentList(
    await readFile(instrumentsPath, "utf8"),
    profile.requestIdentifierPrefix,
  ).slice(0, limit);
  const result = await harvestMortgageDocuments({
    profile,
    jobId,
    instruments,
    outputDir,
    pin: flags.pin ? pinConfigFromEnv(process.env) : null,
    delayMs,
    onProgress: (event) => console.log(JSON.stringify(event)),
  });
  console.log(JSON.stringify({ event: "mortgage_harvest_complete", ...result }));
}

/**
 * `mortgage-index-harvest`: list every Deed of Trust recorded in a date window on a
 * publicsearch.us county portal, one resumable day file at a time.
 *
 * @param {readonly string[]} argv - Flags after the subcommand.
 * @returns {Promise<void>} Resolves when the manifest is written.
 */
async function runMortgageIndexHarvestCommand(argv) {
  const flags = parseFlags(argv, ["headless", "extra-doc-types"]);
  let profile = requireMortgageProfile(requireStringFlag(flags, "county"));
  // --doc-types A,B overrides the codes; --extra-doc-types harvests only the profile's extra codes.
  const docTypes =
    typeof flags["doc-types"] === "string"
      ? flags["doc-types"].split(",").map((code) => code.trim()).filter(Boolean)
      : flags["extra-doc-types"]
        ? [...(profile.extraMortgageDocTypeCodes ?? [])]
        : null;
  if (docTypes) {
    if (docTypes.length === 0) throw new Error(`${profile.county} has no extra mortgage doc types`);
    profile = { ...profile, mortgageDocTypeCodes: docTypes };
  }
  if (profile.vendor !== "publicsearch" || !profile.host) {
    throw new Error(`mortgage-index-harvest supports publicsearch counties; ${profile.county} is ${profile.vendor}`);
  }
  const chromePath =
    typeof flags.chrome === "string" ? flags.chrome : process.env.CHROME_EXECUTABLE_PATH?.trim();
  if (!chromePath) throw new Error("Pass --chrome <path> or set CHROME_EXECUTABLE_PATH");
  const pageSize = optionalPositiveInteger(flags["page-size"], "page-size", 250);
  const delayMs =
    typeof flags["delay-ms"] === "string" ? Number(flags["delay-ms"]) : 1500;
  if (!Number.isInteger(delayMs) || delayMs < 0) throw new Error("--delay-ms must be a non-negative integer");
  let session;
  try {
    session = await openPublicsearchSession({ host: profile.host, chromePath, headless: Boolean(flags.headless) });
  } catch (error) {
    if (error?.code !== "INTERACTIVE_CHALLENGE") throw error;
    console.log(JSON.stringify({ event: "publicsearch_interactive_challenge", county: profile.county, error: error.message }));
    process.exit(3);
  }
  try {
    const result = await harvestPublicsearchMortgages({
      profile,
      jobId: requireStringFlag(flags, "job-id"),
      from: requireStringFlag(flags, "from"),
      to: requireStringFlag(flags, "to"),
      outputDir: requireStringFlag(flags, "output"),
      pageSize,
      delayMs,
      session,
      onProgress: (event) => console.log(JSON.stringify(event)),
    });
    console.log(JSON.stringify({ event: "mortgage_index_harvest_complete", ...result }));
  } catch (error) {
    if (error?.code !== "INTERACTIVE_CHALLENGE") throw error;
    // Exit code 3 tells the supervisor not to restart: a person must decide what to do.
    console.log(JSON.stringify({ event: "publicsearch_interactive_challenge", county: profile.county, error: error.message }));
    await session.close();
    process.exit(3);
  } finally {
    await session.close();
  }
}

/**
 * `mortgage-window-harvest`: list every mortgage in a date range from an API/form-based
 * county source (hillsborough, maricopa, harris) in resumable date windows.
 *
 * @param {readonly string[]} argv - Flags after the subcommand.
 * @returns {Promise<void>} Resolves when the manifest is written.
 */
async function runMortgageWindowHarvestCommand(argv) {
  const flags = parseFlags(argv, ["with-names"]);
  const profile = requireMortgageProfile(requireStringFlag(flags, "county"));
  const fetchers = {
    "hillsclerk-ori": () => hillsboroughFetcher(),
    "maricopa-recorder-api": () => maricopaFetcher({ withNames: Boolean(flags["with-names"]) }),
    "harris-cclerk-rp": () => harrisFetcher(),
    acclaim: () =>
      acclaimDocTypeFetcher({
        baseUrl: profile.baseUrl,
        docTypeIds: profile.acclaimDocTypeIds ?? [],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    eagleweb: () =>
      eagleWebFetcher({
        baseUrl: profile.baseUrl,
        docTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    duprocess: () =>
      duProcessFetcher({
        baseUrl: profile.baseUrl,
        docTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    helion: () =>
      helionFetcher({
        baseUrl: profile.baseUrl,
        searches: (profile.helionSubtypes ?? []).map(([key]) => ["Criteria.Filter.SubtypeKey", key]),
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    "bis-lookup": () =>
      bisLookupFetcher({
        baseUrl: profile.baseUrl,
        docTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    "computer-arts": () =>
      computerArtsFetcher({
        baseUrl: profile.baseUrl,
        group: profile.computerArtsGroup ?? "MORTGAGES",
        keepDocTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    "greenwood-docsearch": () => greenwoodDocSearchFetcher({ baseUrl: profile.baseUrl, keepTypes: profile.mortgageDocTypeCodes, profile }),
    "edoc-public-records": () => edocPublicRecordsFetcher({ baseUrl: profile.baseUrl, profile }),
    "black-mountain": () =>
      blackMountainFetcher({ customerId: profile.blackMountainCustomerId, docTypes: profile.blackMountainDocTypes, profile }),
    "public-inquiry": () => publicInquiryFetcher({ baseUrl: profile.baseUrl, docTypes: profile.mortgageDocTypeCodes, profile }),
    "dci-cogov": () => cogovFetcher({ baseUrl: profile.baseUrl, docTypes: profile.mortgageDocTypeCodes, profile }),
    "dutchess-clerk": () => dutchessClerkFetcher({ baseUrl: profile.baseUrl, profile }),
    "dsm-pronto": () =>
      dsmProntoFetcher({ clientId: profile.dsmClientId, docTypes: profile.mortgageDocTypeCodes, profile }),
    "monmouth-oprs": () =>
      monmouthOprsFetcher({ baseUrl: profile.baseUrl, docTypes: profile.mortgageDocTypeCodes, profile }),
    recorderworks: () =>
      recorderWorksFetcher({
        baseUrl: profile.baseUrl,
        docTypes: profile.recorderWorksTypes ?? [],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    i2: () =>
      i2Fetcher({
        baseUrl: profile.baseUrl,
        docTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        // I2 needs the "Mozilla/5.0 (compatible; ...)" crawler form; a plain name is ignored here.
        userAgent:
          typeof flags["user-agent"] === "string" && flags["user-agent"].startsWith("Mozilla/5.0 (compatible;")
            ? flags["user-agent"]
            : undefined,
      }),
    "pasco-clerk": () =>
      pascoFetcher({
        baseUrl: profile.baseUrl,
        docTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
    browserview: () =>
      browserViewFetcher({
        baseUrl: profile.baseUrl,
        docTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        userAgent: typeof flags["user-agent"] === "string" ? flags["user-agent"] : undefined,
      }),
  };
  let closeSession = async () => {};
  if (profile.vendor === "acclaim" && typeof flags.cdp === "string") {
    // Sites that answer 403 to programs (Pinal AZ, San Diego CA): send every request from the
    // operator's own Chrome tab (real-browser-session). The operator opens the site first.
    const chrome = await attachOperatorChrome({ cdpUrl: flags.cdp, host: profile.host });
    const fetchImpl = pageFetchImpl(chrome.page);
    fetchers.acclaim = () =>
      acclaimDocTypeFetcher({ baseUrl: profile.baseUrl, docTypeIds: profile.acclaimDocTypeIds ?? [], profile, fetchImpl });
    closeSession = chrome.close;
  }
  if (profile.vendor === "browserview" && profile.encryptsInBrowser) {
    // Polk FL: the server resets non-browser connections and the page encrypts its search fields.
    // Run every request from the operator's own Chrome tab, encrypted by the page's own code.
    if (typeof flags.cdp !== "string") throw new Error(`${profile.county} runs only through the operator's Chrome: pass --cdp`);
    const chrome = await attachOperatorChrome({ cdpUrl: flags.cdp, host: profile.host });
    fetchers.browserview = () =>
      browserViewFetcher({
        baseUrl: profile.baseUrl,
        docTypes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        encryptsInBrowser: true,
        fetchImpl: browserViewPageFetch(chrome.page),
      });
    closeSession = chrome.close;
  }
  if (profile.vendor === "avenu-clearview") {
    // Sacramento CA: F5 bot script and per-session key headers; every request goes through the
    // page's own Angular $http in the operator's Chrome tab (real-browser-session).
    if (typeof flags.cdp !== "string") throw new Error(`${profile.county} runs only through the operator's Chrome: pass --cdp`);
    const chrome = await attachOperatorChrome({ cdpUrl: flags.cdp, host: profile.host });
    fetchers["avenu-clearview"] = () =>
      clearviewFetcher({
        baseUrl: profile.baseUrl,
        filingCodes: [...profile.mortgageDocTypeCodes, ...(profile.extraMortgageDocTypeCodes ?? [])],
        profile,
        getJson: clearviewPageGet(chrome.page),
      });
    closeSession = chrome.close;
  }
  if (profile.vendor === "tyler-selfservice") {
    // Pima AZ, San Bernardino CA: reCAPTCHA before the disclaimer. Every request goes from the
    // operator's own Chrome tab, after the operator ticked the box and accepted (real-browser-session).
    // Sites without a human check run over plain HTTP: accept the disclaimer, keep the cookie.
    let fetchImpl;
    if (profile.humanCheck) {
      if (typeof flags.cdp !== "string") throw new Error(`${profile.county} runs only through the operator's Chrome: pass --cdp`);
      const chrome = await attachOperatorChrome({ cdpUrl: flags.cdp, host: profile.host });
      fetchImpl = pageFetchImpl(chrome.page);
      closeSession = chrome.close;
    } else {
      fetchImpl = await tylerHttpSession({
        baseUrl: profile.baseUrl,
        userAgent:
          typeof flags["user-agent"] === "string"
            ? flags["user-agent"]
            : "Mozilla/5.0 (compatible; prism-oracle-mortgage-index/1.0; public records research)",
      });
    }
    fetchers["tyler-selfservice"] = () =>
      tylerSelfServiceFetcher({
        baseUrl: profile.baseUrl,
        searchId: profile.tylerSearchId,
        docTypes: profile.tylerDocTypes,
        dateField: profile.tylerDateField,
        profile,
        fetchImpl,
      });
  }
  if (profile.vendor === "aumentum-recorder") {
    const chromePath =
      typeof flags.chrome === "string" ? flags.chrome : process.env.CHROME_EXECUTABLE_PATH?.trim();
    if (!chromePath) throw new Error("Pass --chrome <path> or set CHROME_EXECUTABLE_PATH");
    const session = await openMecklenburgSession({ chromePath });
    fetchers["aumentum-recorder"] = () => session.fetchWindow;
    closeSession = session.close;
  }
  const makeFetcher = fetchers[profile.vendor];
  if (!makeFetcher) {
    throw new Error(`mortgage-window-harvest supports ${Object.keys(fetchers).join(", ")}; ${profile.county} is ${profile.vendor}`);
  }
  const from = typeof flags.from === "string" ? flags.from : profile.earliest;
  const to = requireStringFlag(flags, "to");
  const unit = typeof flags.window === "string" ? flags.window : profile.defaultWindow ?? "day";
  if (!["day", "month", "year"].includes(unit)) throw new Error("--window must be day, month or year");
  const delayMs = typeof flags["delay-ms"] === "string" ? Number(flags["delay-ms"]) : 1500;
  if (!Number.isInteger(delayMs) || delayMs < 0) throw new Error("--delay-ms must be a non-negative integer");
  const result = await harvestWindows({
    county: profile.county,
    jobId: requireStringFlag(flags, "job-id"),
    outputDir: requireStringFlag(flags, "output"),
    windows: calendarWindows(from, to, unit),
    fetchWindow: makeFetcher(),
    // Older records can share an instrument number; prefer the portal's own record id.
    keyOf: (record) =>
      String(record.source?.globalId ?? record.source?.uuid ?? record.source?.transactionItemId ?? record.instrumentNumber),
    delayMs,
    onProgress: (event) => console.log(JSON.stringify(event)),
  }).finally(closeSession);
  console.log(JSON.stringify({ event: "mortgage_window_harvest_complete", ...result }));
}


/**
 * `mortgage-documents`: fetch the source documents for harvested index records and
 * stream them to S3 (no local copies). Resumable: stored documents are skipped.
 *
 * @param {readonly string[]} argv - Flags after the subcommand.
 * @returns {Promise<void>} Resolves when the batch finishes.
 */
/**
 * @param {string} key - Instrument number.
 * @param {number} n - Shard count.
 * @returns {number} Stable shard index in [0, n).
 */
export function shardOf(key, n) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  return h % n;
}

async function runMortgageDocumentsCommand(argv) {
  const flags = parseFlags(argv);
  const profile = requireMortgageProfile(requireStringFlag(flags, "county"));
  const limit = optionalPositiveInteger(flags.limit, "limit");
  if (limit === null) throw new Error("mortgage-documents requires an explicit --limit bound");
  const delayMs = typeof flags["delay-ms"] === "string" ? Number(flags["delay-ms"]) : 2000;
  // --year YYYY targets one recording year (same as --from YYYY-01-01 --to YYYY-12-31).
  const year = typeof flags.year === "string" ? flags.year : null;
  if (year && !/^\d{4}$/.test(year)) throw new Error("--year must be YYYY");
  const allRecords = await readIndexRecords(requireStringFlag(flags, "index-dir"), {
    from: year ? `${year}-01-01` : typeof flags.from === "string" ? flags.from : undefined,
    to: year ? `${year}-12-31` : typeof flags.to === "string" ? flags.to : undefined,
  });
  // --shard i/N keeps the records whose instrument hashes to slice i of N, so N machines can
  // split one county-year without overlap.
  const shard = typeof flags.shard === "string" ? /^(\d+)\/(\d+)$/.exec(flags.shard) : null;
  if (flags.shard !== undefined && (!shard || Number(shard[1]) >= Number(shard[2]))) throw new Error("--shard must be i/N with 0 <= i < N");
  const records = shard ? allRecords.filter((r) => shardOf(String(r.instrumentNumber), Number(shard[2])) === Number(shard[1])) : allRecords;
  const { S3Client, PutObjectCommand, GetObjectCommand } = await import("@aws-sdk/client-s3");
  const s3 = new S3Client({ region: typeof flags.region === "string" ? flags.region : "us-east-2" });
  const result = await storeDocuments({
    records,
    makeFetcher: () =>
      ["publicsearch", "maricopa-recorder-api", "aumentum-recorder"].includes(profile.vendor)
        ? browserDocumentFetcher(profile.vendor, profile, {
            chromePath: typeof flags.chrome === "string" ? flags.chrome : process.env.CHROME_EXECUTABLE_PATH?.trim(),
            pageConcurrency: optionalPositiveInteger(flags["page-concurrency"], "page-concurrency", 6),
            pageDelayMs: optionalNonNegativeInteger(flags["page-delay-ms"], "page-delay-ms", 0),
          })
        : documentFetcher(profile.vendor, profile),
    concurrency: optionalPositiveInteger(flags.concurrency, "concurrency", 1),
    s3,
    commands: { PutObjectCommand, GetObjectCommand },
    bucket: requireStringFlag(flags, "bucket"),
    limit,
    delayMs,
    onProgress: (event) => console.log(JSON.stringify(event)),
  });
  if (result.challenge) {
    console.log(JSON.stringify({ event: "mortgage_documents_challenge", county: profile.county, ...result }));
    process.exit(3);
  }
  console.log(JSON.stringify({ event: "mortgage_documents_complete", county: profile.county, candidates: records.length, ...result }));
}

/**
 * @returns {Promise<void>} Resolves once the requested subcommand finishes.
 */
async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "capture-raw") return runCaptureRaw(rest);
  if (command === "ingest") return runIngest(rest);
  if (command === "reconcile-export") return runReconciliationExport(rest);
  if (command === "replay") return runReplayCommand(rest);
  if (command === "sunbiz-prepare") return runSunbizPrepareCommand(rest);
  if (command === "sunbiz-filter") return runSunbizFilterCommand(rest);
  if (command === "sunbiz-transform") return runSunbizTransformCommand(rest);
  if (command === "sunbiz-enrich") return runSunbizEnrichCommand(rest);
  if (command === "hoa-enrich") return runHoaEnrichCommand(rest);
  if (command === "hoa-pm-index") return runHoaPmIndexCommand(rest);
  if (command === "hoa-pm-overlay-sync") return runHoaPmOverlaySyncCommand(rest);
  if (command === "hoa-pm-enrich") return runHoaPmEnrichCommand(rest);
  if (command === "avm-enrich") return runAvmEnrichCommand(rest);
  if (command === "bbb-harvest") return runBbbHarvestCommand(rest);
  if (command === "bbb-reconcile") return runBbbReconcileCommand(rest);
  if (command === "bbb-link") return runBbbLinkCommand(rest);
  if (command === "enrichment-finalize") {
    return runEnrichmentFinalizeCommand(rest);
  }
  if (command === "permit-probe") return runPermitProbeCommand(rest);
  if (command === "permit-bounded-harvest") {
    return runPermitHarvestCommand(rest, false);
  }
  if (command === "permit-resume") {
    return runPermitHarvestCommand(rest, true);
  }
  if (command === "permit-reconcile") {
    return runPermitReconcileCommand(rest);
  }
  if (command === "permit-export") return runPermitExportCommand(rest);
  if (command === "permit-bulk-export") {
    return runPermitBulkExportCommand(rest);
  }
  if (command === "mortgage-harvest") return runMortgageHarvestCommand(rest);
  if (command === "mortgage-documents") return runMortgageDocumentsCommand(rest);
  if (command === "mortgage-window-harvest") {
    return runMortgageWindowHarvestCommand(rest);
  }
  if (command === "mortgage-index-harvest") {
    return runMortgageIndexHarvestCommand(rest);
  }
  console.error(
    "Usage: elephant-county <capture-raw|ingest|reconcile-export|replay|sunbiz-prepare|sunbiz-filter|sunbiz-transform|sunbiz-enrich|avm-enrich|hoa-enrich|hoa-pm-index|hoa-pm-overlay-sync|hoa-pm-enrich|bbb-harvest|bbb-reconcile|bbb-link|enrichment-finalize|permit-probe|permit-bounded-harvest|permit-resume|permit-reconcile|permit-export|permit-bulk-export|mortgage-harvest|mortgage-index-harvest|mortgage-window-harvest|mortgage-documents> [...flags]\n" +
      "  capture-raw --county <key> --seed <one-row.csv> --output <temp-or-runtime-scratch-dir> [--stdout]\n" +
      "  ingest  --county <key> --seed <csv> --html-dir <dir> [--skip-validate] [--live-fetch] [--allow-empty] --output <run-dir>\n" +
      "  reconcile-export --county <key> --seed <csv> --run <run-dir> --output <working-dir> [--allow-empty]\n" +
      "  replay  --county <key> --fixture <dir> --output <dir>\n" +
      "  sunbiz-prepare --archive <cordata.zip> --sha256 <digest> --output <expanded-dir>\n" +
      "  sunbiz-filter --county <profile-key> --quarter <YYYYQn> --source-dir <expanded-dir> --output <dir> [--max-source-records N]\n" +
      "  sunbiz-transform --input <extract-dir> --output <dir> [--part-record-limit N]\n" +
      "  sunbiz-enrich --county <profile-key> --input-parquet <parquet> --input-coverage <json> --sunbiz-extract <dir> --output-dir <dir>\n" +
      "  avm-enrich --county <profile-key> --input-parquet <parquet> --input-coverage <json> --records <avm-records.jsonl> --source-manifest <json> --output-dir <dir>\n" +
      "  hoa-enrich --county <profile-key> --input-parquet <parquet> --input-coverage <json> --records <hoa-memberships.jsonl> --source-manifest <json> --output-dir <dir>\n" +
      "  hoa-pm-index --source-dir <expanded-cordata-dir> --subdivisions <json-array> --quarter <YYYYQn> --output <dir>\n" +
      "  hoa-pm-overlay-sync --county <key> --overlay-parquet <overlay.parquet> --output-dir <dir> [--official-parquet <official.parquet>] [--parcel-csv <csv>]\n" +
      "  hoa-pm-enrich --county <profile-key> --input-parquet <parquet> --input-coverage <json> --sunbiz-extract <dir> [--sunbiz-pm-extract <dir>] [--ctmh-extract <dir>] [--sunbiz-events-extract <expanded-corevent-dir>] [--sunbiz-fictitious-extract <expanded-ficdata-and-ficevt-dir>] [--clerk-records <recorded-community-names.jsonl> --clerk-source-manifest <json>] --output-dir <dir>\n" +
      "  bbb-harvest --county <profile-key> --category <reviewed-key> --job-id <id> --max-pages N --max-profiles N --max-requests N --max-duration-minutes N --output <dir>\n" +
      "  bbb-reconcile --county <profile-key> --harvest-root <category-dirs-root> --input-coverage <json> --output-dir <dir>\n" +
      "  bbb-link --county duval --input-parquet <query-table.parquet> --input-coverage <dataset-coverage.json> --bbb-profiles <bbb-profiles.jsonl> --bbb-reconciliation-manifest <json> --permit-source <jaxepics-bid-map.jsonl.gz> --permit-artifact-manifest <json> --output-dir <dir>\n" +
      "  enrichment-finalize --county <profile-key> --input <enrichment-output-dir>\n" +
      "  permit-probe --county <profile-key>\n" +
      "  permit-bounded-harvest --county <profile-key> --job-id <id> --input-parquet <parquet> --limit N --output <dir>\n" +
      "  permit-resume --county <profile-key> --job-id <id> --input-parquet <parquet> --limit N --output <dir>\n" +
      "  permit-reconcile --county <profile-key> --harvest <dir>\n" +
      "  permit-export --county <profile-key> --job-id <id> --harvest <dir> --input-parquet <parquet> --input-coverage <json> --output <dir>\n" +
      "  permit-bulk-export --county <profile-key> --job-id <id> --input-parquet <parquet> --input-coverage <json> --output <dir> [--max-pages N]\n" +
      "  mortgage-harvest --county <mortgage-profile-key> --job-id <id> --instruments <csv> --limit N --output <dir> [--delay-ms N] [--pin]\n" +
      "  mortgage-index-harvest --county <bexar|collin|dallas|denton|tarrant> --job-id <id> --from <YYYYMMDD> --to <YYYYMMDD> --output <dir> [--chrome <path>] [--headless] [--page-size N] [--delay-ms N] [--doc-types A,B | --extra-doc-types]\n" +
      "  mortgage-window-harvest --county <duval|hillsborough|maricopa|harris|mecklenburg> --job-id <id> --to <YYYYMMDD> --output <dir> [--from <YYYYMMDD>] [--window day|month|year] [--delay-ms N] [--with-names] [--chrome <path>] [--user-agent <ua>] [--cdp <http://127.0.0.1:9222> (acclaim, operator Chrome)]\n" +
      "  mortgage-documents --county <key> --index-dir <harvest windows dir> --bucket <s3 bucket> --limit N [--year YYYY | --from YYYY-MM-DD --to YYYY-MM-DD] [--shard i/N] [--delay-ms N] [--concurrency N] [--page-concurrency N] [--chrome <path>] [--region us-east-2]",
  );
  process.exitCode = 1;
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

export {
  main,
  requireAdapter,
  runCaptureRaw,
  runIngest,
  runReconciliationExport,
  runReplayCommand,
  runSunbizPrepareCommand,
  runSunbizFilterCommand,
  runSunbizTransformCommand,
  runSunbizEnrichCommand,
  runHoaEnrichCommand,
  runHoaPmIndexCommand,
  runHoaPmOverlaySyncCommand,
  runHoaPmEnrichCommand,
  runAvmEnrichCommand,
  runBbbHarvestCommand,
  runBbbReconcileCommand,
  runEnrichmentFinalizeCommand,
  runPermitProbeCommand,
  runPermitHarvestCommand,
  runPermitReconcileCommand,
  runPermitExportCommand,
};
