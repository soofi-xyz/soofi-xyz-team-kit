#!/usr/bin/env node
/**
 * `permit-bulk`: enumerate a bulk permit source, build the linked snapshot
 * `PermitHarvest` reads (`PERMIT_BULK_DIR_<COUNTY>`), and write a Property
 * Improvement group directory from it. County-neutral: every source value
 * comes from flags or the plan file.
 *
 *   permit-bulk collectors
 *   permit-bulk collect --collector document-list --list <file> --out <dir>
 *                       [--require-pdf]
 *   permit-bulk collect --collector accela-case-prefix --base-url <https url>
 *                       --agency <code> --series <prefix> --years YYYY[,YYYY...]
 *                       --out <dir> [--module Building] [--detail]
 *                       [--detail-status Issued,Final]
 *   permit-bulk collect --collector energov-search --base-url <https url>
 *                       --tenant-name <name> --out <dir> [--tenant-id 1]
 *   permit-bulk collect --collector arcgis-layer --layer-url <https url>
 *                       --out <dir> [--out-fields a,b] [--where <sql>]
 *                       [--order-by OBJECTID] [--geometry] [--out-sr 4326]
 *   permit-bulk snapshot --plan <plan.json> --out <bulk dir>
 *                        [--include <optional sourceKey,...>]
 *   permit-bulk improvement-group --bulk-dir <dir> --identity-dir <dir> --out <dir>
 *                        --seed-group-cid <cid> --improvement-group-cid <cid>
 *                        [--exclude-source <sourceKey,...>]
 *
 * `collect` is the only subcommand that sends requests: one at a time, the
 * runtime's own user agent, `--delay-ms` can only lengthen the collector's
 * default gap. It exits 3 when the source answers with a login, CAPTCHA,
 * challenge or refusal; the run is resumable but a stop is never retried
 * around. `snapshot` and `improvement-group` read files only.
 */
import { readFile } from "node:fs/promises";

import { createAccelaCasePrefixCollector } from "../src/permits/bulk/accela-case-prefix.mjs";
import { fetchArcgisLayer } from "../src/permits/bulk/arcgis-layer.mjs";
import { fetchDocumentList } from "../src/permits/bulk/document-list.mjs";
import { fetchEnergovPermits } from "../src/permits/bulk/energov-search.mjs";
import { BulkSourceStop } from "../src/permits/bulk/polite-fetch.mjs";
import { buildSnapshotFromPlanFile } from "../src/permits/bulk/snapshot.mjs";
import { writeImprovementGroup } from "../src/permits/improvement-group.mjs";

const USAGE =
  "Usage: permit-bulk <collectors|collect|snapshot|improvement-group> [...flags] (see the header of bin/permit-bulk.mjs)";

export function parseFlags(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument "${token}"`);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) flags[token.slice(2)] = true;
    else {
      flags[token.slice(2)] = next;
      index += 1;
    }
  }
  return flags;
}

function required(flags, name) {
  if (typeof flags[name] !== "string" || !flags[name]) throw new Error(`--${name} is required`);
  return flags[name];
}

function httpsUrl(flags, name) {
  const value = required(flags, name);
  if (new URL(value).protocol !== "https:") throw new Error(`--${name} must be an https URL`);
  return value;
}

const list = (value) =>
  typeof value === "string" ? value.split(",").map((item) => item.trim()).filter(Boolean) : [];

/** `url` lines, or `originalUrl<TAB>waybackTimestamp[<TAB>cdxDigest]` lines for archive captures. */
export function parseDocumentList(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const [first, timestamp, digest] = line.split("\t");
      return timestamp
        ? { originalUrl: first, waybackTimestamp: timestamp, cdxDigest: digest ?? null }
        : { url: first };
    });
}

/** Collector defaults: the gap between requests to one source, in milliseconds. */
export const COLLECTOR_DEFAULT_DELAY_MS = Object.freeze({
  "document-list": 2500,
  "accela-case-prefix": 2000,
  "energov-search": 1500,
  "arcgis-layer": 2000,
});

/** The collector's default gap, or a longer one from `--delay-ms`; never shorter. */
export function delayFor(collector, flags) {
  const base = COLLECTOR_DEFAULT_DELAY_MS[collector];
  if (flags["delay-ms"] === undefined) return base;
  const asked = Number(flags["delay-ms"]);
  if (!Number.isInteger(asked) || asked < base) {
    throw new Error(`--delay-ms must be a whole number of at least ${base} for ${collector}`);
  }
  return asked;
}

const collectors = {
  "document-list": async ({ flags, minimumDelayMs, deps }) =>
    fetchDocumentList({
      entries: parseDocumentList(await readFile(required(flags, "list"), "utf8")),
      outDir: required(flags, "out"),
      requirePdf: flags["require-pdf"] === true,
      minimumDelayMs,
      ...deps,
    }),

  "accela-case-prefix": async ({ flags, minimumDelayMs, deps, log }) => {
    if (typeof flags.years !== "string" || !/^\d{4}(,\d{4})*$/.test(flags.years)) {
      throw new Error("--years YYYY[,YYYY...] is required");
    }
    const collector = createAccelaCasePrefixCollector({
      baseUrl: httpsUrl(flags, "base-url"),
      agencyCode: required(flags, "agency"),
      module: typeof flags.module === "string" ? flags.module : "Building",
      series: required(flags, "series"),
      outDir: required(flags, "out"),
      minimumDelayMs,
      log,
      ...deps,
    });
    const statuses = new Set(list(flags["detail-status"]).map((status) => status.toLowerCase()));
    const results = [];
    for (const year of flags.years.split(",").map(Number)) {
      results.push(await collector.gridYear(year));
      if (flags.detail === true || statuses.size > 0) {
        results.push(
          await collector.detailYear(year, {
            select: (row) =>
              statuses.size === 0 || statuses.has(String(row.status ?? "").toLowerCase()),
          }),
        );
      }
    }
    return { results, requests: collector.requestCount() };
  },

  "energov-search": ({ flags, minimumDelayMs, deps }) =>
    fetchEnergovPermits({
      baseUrl: httpsUrl(flags, "base-url"),
      tenantName: required(flags, "tenant-name"),
      ...(typeof flags["tenant-id"] === "string" ? { tenantId: flags["tenant-id"] } : {}),
      outDir: required(flags, "out"),
      minimumDelayMs,
      ...deps,
    }),

  "arcgis-layer": ({ flags, minimumDelayMs, deps }) =>
    fetchArcgisLayer({
      layerUrl: httpsUrl(flags, "layer-url"),
      outDir: required(flags, "out"),
      ...(typeof flags["out-fields"] === "string" ? { outFields: flags["out-fields"] } : {}),
      ...(typeof flags.where === "string" ? { where: flags.where } : {}),
      ...(typeof flags["order-by"] === "string" ? { orderBy: flags["order-by"] } : {}),
      returnGeometry: flags.geometry === true,
      ...(typeof flags["out-sr"] === "string" ? { outSR: flags["out-sr"] } : {}),
      minimumDelayMs,
      ...deps,
    }),
};

export const permitBulkCollectorKeys = Object.freeze(Object.keys(collectors).sort());

/** `deps` (tests only): `{client, sleep, clock}` passed to the collector. */
export async function main(argv, { deps = {} } = {}) {
  const [command, ...rest] = argv;
  const flags = parseFlags(rest);
  if (command === "collectors") {
    return permitBulkCollectorKeys.map((key) => ({
      collector: key,
      defaultDelayMs: COLLECTOR_DEFAULT_DELAY_MS[key],
    }));
  }
  if (command === "collect") {
    const key = required(flags, "collector");
    const collector = collectors[key];
    if (!collector) {
      throw new Error(`Unknown --collector "${key}". Known: ${permitBulkCollectorKeys.join(", ")}`);
    }
    return collector({
      flags,
      minimumDelayMs: delayFor(key, flags),
      deps,
      log: (event) => process.stderr.write(`${JSON.stringify(event)}\n`),
    });
  }
  if (command === "snapshot") {
    return buildSnapshotFromPlanFile({
      planPath: required(flags, "plan"),
      outDir: required(flags, "out"),
      include: list(flags.include),
    });
  }
  if (command === "improvement-group") {
    return writeImprovementGroup({
      bulkDir: required(flags, "bulk-dir"),
      identityDir: required(flags, "identity-dir"),
      outDir: required(flags, "out"),
      groups: {
        seed: required(flags, "seed-group-cid"),
        propertyImprovement: required(flags, "improvement-group-cid"),
      },
      excludeSources: list(flags["exclude-source"]),
    });
  }
  throw new Error(USAGE);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (result) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`),
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = error instanceof BulkSourceStop ? 3 : 1;
    },
  );
}
