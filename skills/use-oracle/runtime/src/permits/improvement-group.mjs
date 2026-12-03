import { createReadStream } from "node:fs";
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import path from "node:path";

import { normalizedPermitRecordSchema } from "./contracts.mjs";

/**
 * Normalized permit records → lexicon `property_improvement` records and the
 * per-property files of a Property Improvement group directory.
 *
 * A record is transformed only when its source profile supplied the lexicon
 * mapping (`sourcePayload.lexicon`: type, action, status from the county's
 * tested classifiers) and the request that returned it
 * (`sourcePayload.sourceHttpRequest`). Nothing is inferred here: no status
 * from dates, no date from status.
 *
 * Written: request, identifier, permit number, type, status, action and the
 * dates the source printed. Not written: contractor, company, person,
 * licence, owner, cost or description. Contractor identity comes only from
 * the official licence lookup (`reference/permit-evidence-preflight.md`).
 *
 * The property identity files (parcel, address, property and the Seed root)
 * are not rebuilt: they are taken from the County group's output for the same
 * parcel, so the property ID is the County group's own.
 *
 * This is a file-level transform. No Restate stage runs it yet and
 * `PublishGroup` does not assemble this group; validate and publish the
 * directory with the documented CLI sequence.
 */
const FORBIDDEN_KEY = /contractor|licen[sc]e|company|owner|applicant|phone|email/i;

export function toPropertyImprovement(input) {
  const record = normalizedPermitRecordSchema.parse(input);
  const lexicon = record.sourcePayload.lexicon;
  const request = record.sourcePayload.sourceHttpRequest;
  if (!lexicon || typeof lexicon !== "object" || !request?.url) {
    throw new Error(
      `Permit ${record.sourceRecordId} has no source-profile lexicon mapping or source request`,
    );
  }
  const improvement = {
    source_http_request: request,
    request_identifier: String(
      record.sourcePayload.requestIdentifier ?? record.sourceRecordId,
    ),
    permit_number: record.permit_number,
    improvement_type: lexicon.improvement_type ?? null,
    improvement_status: lexicon.improvement_status ?? null,
    ...(lexicon.improvement_action
      ? { improvement_action: lexicon.improvement_action }
      : {}),
    completion_date: record.completion_date,
    contractor_type: null,
    permit_required: true,
    ...(record.application_received_date
      ? { application_received_date: record.application_received_date }
      : {}),
    ...(record.permit_issue_date
      ? { permit_issue_date: record.permit_issue_date }
      : {}),
    ...(record.final_inspection_date
      ? { final_inspection_date: record.final_inspection_date }
      : {}),
    ...(record.permit_close_date
      ? { permit_close_date: record.permit_close_date }
      : {}),
  };
  for (const key of Object.keys(improvement)) {
    if (key !== "contractor_type" && FORBIDDEN_KEY.test(key)) {
      throw new Error(`Permit ${record.sourceRecordId} carries ${key}`);
    }
  }
  return improvement;
}

const link = (file) => ({ "/": `./${file}` });

/** Directory name of a parcel, as the County group names its property directories. */
export function parcelDirectoryName(parcelIdentifier) {
  return String(parcelIdentifier).replace(/[^A-Za-z0-9._-]/g, "_");
}

/**
 * The County group's identity files, under the names its transform writes them
 * (`build-county-transform/reference/output-contract.md`). The Seed root links
 * `./address_has_parcel.json`, so that file keeps its name here.
 */
export const SEED_IDENTITY_FILES = Object.freeze([
  "parcel.json",
  "address.json",
  "address_has_parcel.json",
  "property.json",
]);

/**
 * The files of one property directory: the identity files as given, one
 * `property_improvement_<n>.json` per permit (oldest first), its relationship
 * file, and the group root.
 */
export function buildImprovementGroupFiles({ identityFiles, records, groups }) {
  if (!groups?.seed || !groups?.propertyImprovement) {
    throw new Error("Seed and Property_Improvement data-group CIDs are required");
  }
  const files = {};
  for (const name of [...SEED_IDENTITY_FILES, `${groups.seed}.json`]) {
    if (!identityFiles[name]) throw new Error(`Identity file ${name} is missing`);
    files[name] = identityFiles[name];
  }
  const sorted = records
    .map((record) => ({
      record,
      order: `${record.permit_issue_date ?? record.application_received_date ?? "9999"}|${record.sourceRecordId}`,
    }))
    .sort((left, right) => left.order.localeCompare(right.order));
  const relationships = [];
  sorted.forEach(({ record }, position) => {
    const n = position + 1;
    files[`property_improvement_${n}.json`] = toPropertyImprovement(record);
    files[`relationship_property_property_improvement_${n}.json`] = {
      from: link("property.json"),
      to: link(`property_improvement_${n}.json`),
    };
    relationships.push(link(`relationship_property_property_improvement_${n}.json`));
  });
  files[`${groups.propertyImprovement}.json`] = {
    label: "Property Improvement",
    relationships: { property_has_property_improvement: relationships },
  };
  return files;
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/** Every record of a linked bulk snapshot, grouped by parcel. */
export async function readSnapshotByParcel(bulkDir, { excludeSources = [] } = {}) {
  const byParcel = new Map();
  const excluded = new Set(excludeSources);
  for (const entry of await readdir(bulkDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // read line by line instead of one readFile string (V8 string limit).
    const file = path.join(bulkDir, entry.name, "linked-permits.jsonl");
    try {
      await access(file);
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    for await (const line of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const record = JSON.parse(line);
      if (excluded.has(record.sourcePayload?.sourceKey)) continue;
      if (!byParcel.has(record.parcel_identifier)) byParcel.set(record.parcel_identifier, []);
      byParcel.get(record.parcel_identifier).push(record);
    }
  }
  return byParcel;
}

/**
 * Write `<outDir>/<parcel dir>/data/*.json` for every snapshot parcel whose
 * identity files exist under `<identityDir>/<parcel dir>/data/` (the County
 * group's transformed output). Parcels without identity files are counted and
 * left out, never invented.
 */
export async function writeImprovementGroup({
  bulkDir,
  identityDir,
  outDir,
  groups,
  excludeSources = [],
}) {
  const byParcel = await readSnapshotByParcel(bulkDir, { excludeSources });
  const result = { properties: 0, permits: 0, withoutIdentity: 0, permitsWithoutIdentity: 0 };
  for (const parcel of [...byParcel.keys()].sort()) {
    const records = byParcel.get(parcel);
    const name = parcelDirectoryName(parcel);
    const identityFiles = {};
    let complete = true;
    for (const file of [...SEED_IDENTITY_FILES, `${groups.seed}.json`]) {
      const value = await readJsonIfExists(path.join(identityDir, name, "data", file));
      if (!value) {
        complete = false;
        break;
      }
      identityFiles[file] = value;
    }
    if (!complete) {
      result.withoutIdentity += 1;
      result.permitsWithoutIdentity += records.length;
      continue;
    }
    const files = buildImprovementGroupFiles({ identityFiles, records, groups });
    const dir = path.join(outDir, name, "data");
    await mkdir(dir, { recursive: true });
    for (const [file, value] of Object.entries(files)) {
      await writeFile(path.join(dir, file), `${JSON.stringify(value)}\n`);
    }
    result.properties += 1;
    result.permits += records.length;
  }
  return result;
}
