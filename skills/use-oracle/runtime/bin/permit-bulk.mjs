#!/usr/bin/env node
/**
 * `permit-bulk`: enumerate bulk permit sources, build the linked snapshot
 * `PermitHarvest` reads (`PERMIT_BULK_DIR_<COUNTY>`), and write a Property
 * Improvement group directory from it.
 *
 *   permit-bulk steps   --county <key>
 *   permit-bulk collect --county <key> --step <name> --source-dir <dir> [step flags]
 *   permit-bulk parse   --county <key> --step <name> --source-dir <dir>
 *   permit-bulk snapshot --county <key> --source-dir <dir> --parcel-index <csv>
 *                        --out <bulk dir> [--include accela-closed,septic]
 *   permit-bulk improvement-group --bulk-dir <dir> --identity-dir <dir> --out <dir>
 *                        --seed-group-cid <cid> --improvement-group-cid <cid>
 *                        [--exclude-source <sourceKey,...>]
 *
 * `collect` is the only subcommand that sends requests. It exits 3 when the
 * source answers with a login, CAPTCHA, challenge or refusal: record the
 * source as blocked; do not retry around it.
 */
import { requirePermitBulkPlan } from "../src/counties/permit-bulk-plans.mjs";
import { BulkSourceStop } from "../src/permits/bulk/polite-fetch.mjs";
import { writeImprovementGroup } from "../src/permits/improvement-group.mjs";

const USAGE =
  "Usage: permit-bulk <steps|collect|parse|snapshot|improvement-group> --county <key> [...flags]";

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

const list = (value) =>
  typeof value === "string" ? value.split(",").map((item) => item.trim()).filter(Boolean) : [];

export async function main(argv) {
  const [command, ...rest] = argv;
  const flags = parseFlags(rest);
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
  if (!["steps", "collect", "parse", "snapshot"].includes(command)) throw new Error(USAGE);
  const plan = requirePermitBulkPlan(required(flags, "county"));
  if (command === "steps") {
    return { collect: Object.keys(plan.collect), parse: Object.keys(plan.parse) };
  }
  const sourceDir = required(flags, "source-dir");
  if (command === "snapshot") {
    const include = list(flags.include);
    for (const name of include) {
      if (!["accela-closed", "septic"].includes(name)) throw new Error(`Unknown optional source "${name}"`);
    }
    return plan.buildSnapshot({
      sourceDir,
      outDir: required(flags, "out"),
      parcelIndexPath: required(flags, "parcel-index"),
      include,
    });
  }
  const step = plan[command][required(flags, "step")];
  if (!step) throw new Error(`Unknown ${command} step "${flags.step}". Known: ${Object.keys(plan[command]).join(", ")}`);
  return step({
    sourceDir,
    flags,
    log: (event) => process.stderr.write(`${JSON.stringify(event)}\n`),
  });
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
