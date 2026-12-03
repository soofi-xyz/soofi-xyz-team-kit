import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { once } from "node:events";
import path from "node:path";

import { z } from "zod";

import { parseCsvRecords } from "../../core/csv.mjs";
import { createParcelAddressIndex, printedZip } from "../address-link.mjs";
import {
  PERMIT_LINK_RULE_KEYS,
  PERMIT_RECORD_SCHEMA_VERSION,
  bulkSnapshotSourcePayloadSchema,
  createStablePermitId,
  normalizedPermitRecordSchema,
} from "../contracts.mjs";
import {
  DEFAULT_NOT_IMPROVEMENT_TERMS,
  createNotImprovementFilter,
  permitTypeNumberKey,
} from "../hygiene.mjs";
import { normalizeSourcePayload } from "../normalization.mjs";
import {
  createParcelPolygonIndex,
  parcelPolygonsFromFeatures,
} from "../point-in-parcel.mjs";

/**
 * Build the linked permit snapshot `PermitHarvest` reads through
 * `PERMIT_BULK_DIR_<COUNTY>` (`../bulk-linked.mjs`) from rows the bulk
 * collectors' output was mapped to. No source traffic. County-neutral: the
 * county supplies the prepared rows, the parcel index and which link rules
 * its truth sample supports.
 *
 * Per source, in order:
 *   1. rows that are not improvements are dropped (`../hygiene.mjs`);
 *   2. a row whose permit type + number (or record id) was already seen for
 *      the same issuer is dropped, the first row kept, so list the issuer's
 *      own source before any copy of it;
 *   3. the row is linked by the first ENABLED rule that lands on exactly one
 *      parcel: printed parcel, map point inside one parcel, then the address
 *      rules. `linkRules` defaults to `["parcel"]`; every other rule is
 *      enabled by name once it was measured on a truth sample.
 *
 * `snapshot-summary.json` carries a truth sample per source: for rows linked
 * by their printed parcel, how often each other rule names the same parcel
 * (`truthSample.<rule> = {sample, agree}`), whether or not the rule is enabled.
 *
 * An optional source (weaker meaning; must state its caveat) is left out
 * unless its key is in `include`.
 *
 * Output:
 *   <outDir>/<jurisdiction key>/linked-permits.jsonl + summary.json
 *       records filed under the jurisdiction of the linked parcel; each
 *       carries `sourcePayload.sourceKey`, `sourcePayload.link.rule` and,
 *       from an optional source, `optionalSource` + `sourceCaveat`
 *   <outDir>/unlinked.jsonl        valid rows left unlinked, with the reason
 *   <outDir>/snapshot-summary.json counts per source, link rule and reason
 */
const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = z.string().trim().min(1);

export const preparedPermitRowSchema = z
  .object({
    /** The source's own record id; stable across runs. */
    id: text,
    permitNumber: text.nullish(),
    permitType: text.nullish(),
    status: text.nullish(),
    /** Read by the not-an-improvement filter only when the plan names it; never stored. */
    description: z.string().nullish(),
    issued: ISO_DATE.nullish(),
    applied: ISO_DATE.nullish(),
    finaled: ISO_DATE.nullish(),
    opened: ISO_DATE.nullish(),
    /** The source's own completion date (work complete), when it prints one. */
    completed: ISO_DATE.nullish(),
    /** The source's own close date for a permit closed without completion. */
    closed: ISO_DATE.nullish(),
    address: z.string().nullish(),
    zip: z.string().nullish(),
    /** Parcel identifier as the source printed it. */
    parcel: z.string().nullish(),
    /** Map point `[x, y]` in the parcel polygons' coordinate reference system. */
    point: z.tuple([z.number().finite(), z.number().finite()]).nullish(),
    sourceUrl: z.string().url(),
    /** The request that returned the row; defaults to a GET of `sourceUrl`. */
    request: z.record(z.string(), z.unknown()).nullish(),
    requestIdentifier: text.nullish(),
    sourceRole: text.nullish(),
    /** Lexicon mapping from the county's tested classifiers, when it has one. */
    lexicon: z
      .object({
        improvement_type: z.string().nullish(),
        improvement_action: z.string().nullish(),
        improvement_status: z.string().nullish(),
      })
      .nullish(),
  })
  .strict();

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const sourceSchema = z
  .object({
    sourceKey: z.string().regex(KEY),
    sourceSystem: text,
    /** The issuing jurisdiction's key in the county permit profile. */
    jurisdictionKey: z.string().regex(KEY),
    optional: z.boolean().default(false),
    caveat: text.nullish(),
    detailFingerprintVersion: text.default("bulk-snapshot-v1"),
    rows: z.any(),
  })
  .strict()
  .superRefine((source, context) => {
    if (source.optional && !source.caveat) {
      context.addIssue({
        code: "custom",
        path: ["caveat"],
        message: `Optional source "${source.sourceKey}" must state its caveat`,
      });
    }
  });

const clean = (value) => {
  const trimmed = String(value ?? "").replace(/\s+/g, " ").trim();
  return trimmed === "" ? null : trimmed;
};

const tally = (object, key) => {
  object[key] = (object[key] ?? 0) + 1;
};

export async function buildLinkedPermitSnapshot({
  countyKey,
  countyName,
  outDir,
  parcels,
  parcelPolygons = null,
  sources,
  include = [],
  linkRules = ["parcel"],
  notImprovementTerms = DEFAULT_NOT_IMPROVEMENT_TERMS,
  notImprovementFields = ["permitType"],
  zipPrefix = "",
  normalizeParcel = clean,
  today = new Date().toISOString().slice(0, 10),
  clock = Date.now,
}) {
  if (!KEY.test(String(countyKey))) throw new Error(`Invalid county key "${countyKey}"`);
  const enabled = new Set(linkRules);
  for (const rule of enabled) {
    if (!PERMIT_LINK_RULE_KEYS.includes(rule)) throw new Error(`Unknown link rule "${rule}"`);
  }
  const planned = sources.map((source) => sourceSchema.parse(source));
  const sourceKeys = new Set(planned.map((source) => source.sourceKey));
  if (sourceKeys.size !== planned.length) throw new Error("Source keys must be unique");
  for (const key of include) {
    const source = planned.find((item) => item.sourceKey === key);
    if (!source) throw new Error(`Unknown source "${key}" in include`);
    if (!source.optional) throw new Error(`Source "${key}" is not optional; it is always included`);
  }
  const included = new Set(include);

  // --- roll ----------------------------------------------------------------
  const scopeOf = new Map();
  const rollRows = [];
  for (const parcel of parcels) {
    const id = normalizeParcel(parcel.parcelIdentifier);
    if (!id) continue;
    scopeOf.set(id, parcel.scope ?? null);
    rollRows.push({ parcelIdentifier: id, address: parcel.address, zip: parcel.zip, scope: parcel.scope });
  }
  if (rollRows.length === 0) throw new Error("Parcel index is empty");
  const addressIndex = createParcelAddressIndex(rollRows);
  let polygonIndex = null;
  if (enabled.has("point_in_parcel") && !parcelPolygons) {
    throw new Error('Link rule "point_in_parcel" needs parcel polygons');
  }
  if (parcelPolygons) {
    polygonIndex = createParcelPolygonIndex(
      (function* onRoll() {
        for (const parcel of parcelPolygons) {
          const id = normalizeParcel(parcel.parcelIdentifier);
          if (id && addressIndex.hasParcel(id)) yield { parcelIdentifier: id, geometry: parcel.geometry };
        }
      })(),
    );
  }

  /** First enabled rule that lands on exactly one parcel, strongest first. */
  function link(row, scope) {
    const printed = row.parcel ? normalizeParcel(row.parcel) : null;
    let reason = printed ? "parcel_not_on_roll" : "no_parcel";
    let notEnabled = null;
    if (printed && enabled.has("parcel") && addressIndex.hasParcel(printed)) {
      return { parcelIdentifier: printed, rule: "parcel", reason: null };
    }
    if (polygonIndex && row.point && enabled.has("point_in_parcel")) {
      const hit = polygonIndex.linkPoint(row.point);
      if (hit.parcelIdentifier) return hit;
      reason = hit.reason;
    }
    if (row.address) {
      const zip = clean(row.zip)?.slice(0, 5) ?? printedZip(row.address, { prefix: zipPrefix });
      for (const hit of [
        addressIndex.linkScoped({ address: row.address, scope }),
        addressIndex.linkCountywide(row.address, zip),
      ]) {
        if (hit.parcelIdentifier && enabled.has(hit.rule)) return hit;
        if (hit.parcelIdentifier) notEnabled ??= `link_rule_not_enabled:${hit.rule}`;
        else reason = hit.reason;
      }
    }
    // a rule that would have linked the row but is not enabled is the reason to report
    return { parcelIdentifier: null, rule: null, reason: notEnabled ?? reason };
  }

  /**
   * Truth sample: for a row whose printed parcel is on the roll, what every
   * other rule would have answered, enabled or not. `agree` counts the answers
   * that name the printed parcel. Read it before enabling a rule.
   */
  function measure(row, scope, printed, sample) {
    const answers = new Map();
    if (polygonIndex && row.point) {
      const hit = polygonIndex.linkPoint(row.point);
      if (hit.parcelIdentifier) answers.set(hit.rule, hit.parcelIdentifier);
    }
    if (row.address) {
      const zip = clean(row.zip)?.slice(0, 5) ?? printedZip(row.address, { prefix: zipPrefix });
      for (const hit of [
        addressIndex.linkScoped({ address: row.address, scope }),
        addressIndex.linkCountywide(row.address, zip),
      ]) {
        if (hit.parcelIdentifier && !answers.has(hit.rule)) answers.set(hit.rule, hit.parcelIdentifier);
      }
    }
    for (const [rule, parcel] of answers) {
      const entry = (sample[rule] ??= { sample: 0, agree: 0 });
      entry.sample += 1;
      if (parcel === printed) entry.agree += 1;
    }
  }

  // --- rows ----------------------------------------------------------------
  const notImprovement = createNotImprovementFilter({
    terms: notImprovementTerms,
    fields: notImprovementFields,
  });
  const notFuture = (date) => (date && date <= today ? date : null);
  const perSource = {};
  const byJurisdiction = new Map();
  const unlinked = [];
  const seenByIssuer = new Map();

  for (const source of planned) {
    const stats = (perSource[source.sourceKey] = {
      sourceSystem: source.sourceSystem,
      jurisdictionKey: source.jurisdictionKey,
      optional: source.optional,
      caveat: source.caveat ?? null,
      included: !source.optional || included.has(source.sourceKey),
      rows: 0,
      notImprovement: {},
      duplicate: 0,
      linked: 0,
      linkedByRule: {},
      unlinked: {},
      truthSample: {},
      firstIssueDate: null,
      lastIssueDate: null,
    });
    if (!stats.included) continue;
    let seen = seenByIssuer.get(source.jurisdictionKey);
    if (!seen) {
      seen = new Set();
      seenByIssuer.set(source.jurisdictionKey, seen);
    }
    for await (const input of source.rows) {
      const row = preparedPermitRowSchema.parse(input);
      stats.rows += 1;
      const term = notImprovement(row);
      if (term) {
        tally(stats.notImprovement, term);
        continue;
      }
      const keys = [`id|${row.id}`, permitTypeNumberKey(row)].filter(Boolean);
      if (keys.some((key) => seen.has(key))) {
        stats.duplicate += 1;
        continue;
      }
      for (const key of keys) seen.add(key);
      const hit = link(row, source.jurisdictionKey);
      if (!hit.parcelIdentifier) {
        tally(stats.unlinked, hit.reason);
        unlinked.push({
          sourceKey: source.sourceKey,
          sourceSystem: source.sourceSystem,
          reason: hit.reason,
          id: row.id,
          permitNumber: row.permitNumber ?? null,
          address: clean(row.address),
          printedParcel: clean(row.parcel),
          sourceUrl: row.sourceUrl,
        });
        continue;
      }
      const pin = hit.parcelIdentifier;
      if (hit.rule === "parcel") measure(row, source.jurisdictionKey, pin, stats.truthSample);
      const filedUnder = scopeOf.get(pin) ?? source.jurisdictionKey;
      const lexicon = row.lexicon ?? null;
      const record = normalizedPermitRecordSchema.parse({
        schemaVersion: PERMIT_RECORD_SCHEMA_VERSION,
        property_improvement_id: createStablePermitId({
          countyKey,
          jurisdictionKey: source.jurisdictionKey,
          sourceRecordId: row.id,
        }),
        property_id: null,
        parcel_identifier: pin,
        permit_number: row.permitNumber ?? null,
        improvement_type: row.permitType ?? null,
        improvement_status: row.status ?? null,
        improvement_action: null,
        permit_issue_date: notFuture(row.issued),
        application_received_date: notFuture(row.applied),
        final_inspection_date: notFuture(row.finaled),
        permit_close_date: notFuture(row.closed),
        completion_date: notFuture(row.completed),
        expiration_date: null,
        opened_date: notFuture(row.opened),
        source_system: source.sourceSystem,
        county_name: countyName ?? null,
        project_description: null,
        description: null,
        estimated_job_value: null,
        fee: null,
        countyKey,
        jurisdictionKey: source.jurisdictionKey,
        sourceRecordId: row.id,
        sourceUrl: row.sourceUrl,
        requestedParcelIdentifier: pin,
        requestedPropertyId: null,
        workAddress: clean(row.address),
        isRoofPermit:
          lexicon?.improvement_type === "Roofing" || /\broof/i.test(row.permitType ?? ""),
        contractors: [],
        inspections: [],
        relatedRecords: [],
        sourcePayload: bulkSnapshotSourcePayloadSchema.parse(
          normalizeSourcePayload({
            sourceKey: source.sourceKey,
            optionalSource: source.optional,
            sourceCaveat: source.caveat ?? null,
            filedUnderJurisdiction: filedUnder,
            requestIdentifier: row.requestIdentifier ?? row.id,
            link: {
              rule: hit.rule,
              printedParcel: clean(row.parcel),
              printedParcelOnRoll: row.parcel ? hit.rule === "parcel" : null,
            },
            ...(lexicon ? { lexicon } : {}),
            sourceHttpRequest: row.request ?? { method: "GET", url: row.sourceUrl },
            sourceRole: row.sourceRole ?? "primary",
            detailFingerprintVersion: source.detailFingerprintVersion,
          }),
        ),
      });
      if (!byJurisdiction.has(filedUnder)) byJurisdiction.set(filedUnder, []);
      byJurisdiction.get(filedUnder).push(record);
      stats.linked += 1;
      tally(stats.linkedByRule, hit.rule);
      const date = record.permit_issue_date;
      if (date) {
        if (!stats.firstIssueDate || date < stats.firstIssueDate) stats.firstIssueDate = date;
        if (!stats.lastIssueDate || date > stats.lastIssueDate) stats.lastIssueDate = date;
      }
    }
  }

  // --- write ---------------------------------------------------------------
  await mkdir(outDir, { recursive: true });
  const completedAt = new Date(clock()).toISOString();
  const optionalSourcesIncluded = [...included].sort();
  const jurisdictions = {};
  const allParcels = new Set();
  const linkedByRule = {};
  for (const [key, records] of [...byJurisdiction].sort(([a], [b]) => a.localeCompare(b))) {
    records.sort(
      (a, b) =>
        a.parcel_identifier.localeCompare(b.parcel_identifier) ||
        a.sourceRecordId.localeCompare(b.sourceRecordId),
    );
    // stream the file instead of one joined string (V8 string limit);
    // same bytes, same sha256.
    const dir = path.join(outDir, key);
    await mkdir(dir, { recursive: true });
    const hash = createHash("sha256");
    const out = createWriteStream(path.join(dir, "linked-permits.jsonl"));
    for (let i = 0; i < records.length; i += 1) {
      const line = `${JSON.stringify(records[i])}${i < records.length - 1 ? "\n" : ""}`;
      hash.update(line);
      if (!out.write(line)) await once(out, "drain");
    }
    hash.update("\n");
    out.end("\n");
    await once(out, "finish");
    const recordsBySource = {};
    const recordsByLinkRule = {};
    const parcelSet = new Set();
    for (const record of records) {
      tally(recordsBySource, record.sourcePayload.sourceKey);
      tally(recordsByLinkRule, record.sourcePayload.link.rule);
      tally(linkedByRule, record.sourcePayload.link.rule);
      parcelSet.add(record.parcel_identifier);
      allParcels.add(record.parcel_identifier);
    }
    const summary = {
      jurisdictionKey: key,
      routeKey: "primary",
      adapterKey: "bulk-snapshot",
      snapshotSha256: hash.digest("hex"),
      completedAt,
      detailFingerprintVersion: "bulk-snapshot-v1",
      records: records.length,
      parcels: parcelSet.size,
      recordsBySource,
      recordsByLinkRule,
      optionalSourcesIncluded,
    };
    await writeFile(path.join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    jurisdictions[key] = {
      records: summary.records,
      parcels: summary.parcels,
      recordsBySource,
      recordsByLinkRule,
    };
  }
  {
    // stream unlinked.jsonl; same bytes.
    const out = createWriteStream(path.join(outDir, "unlinked.jsonl"));
    for (const row of unlinked) {
      if (!out.write(`${JSON.stringify(row)}\n`)) await once(out, "drain");
    }
    out.end();
    await once(out, "finish");
  }
  const summary = {
    schemaVersion: "elephant.permit-bulk-snapshot-summary.v1",
    countyKey,
    completedAt,
    rollParcels: addressIndex.size,
    parcelsWithPermits: allParcels.size,
    linkedPermits: [...byJurisdiction.values()].reduce((sum, records) => sum + records.length, 0),
    unlinkedPermits: unlinked.length,
    linkRulesEnabled: PERMIT_LINK_RULE_KEYS.filter((rule) => enabled.has(rule)),
    linkedByRule,
    notImprovementTerms: [...notImprovementTerms],
    optionalSourcesIncluded,
    optionalSourcesLeftOut: planned
      .filter((source) => source.optional && !included.has(source.sourceKey))
      .map((source) => ({ sourceKey: source.sourceKey, caveat: source.caveat })),
    sources: perSource,
    jurisdictions,
  };
  await writeFile(
    path.join(outDir, "snapshot-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  return summary;
}

async function* ndjsonRows(filePath) {
  // read line by line instead of one readFile string (V8 string limit).
  const lines = createInterface({ input: createReadStream(filePath, "utf8"), crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.trim()) yield JSON.parse(line);
  }
}

const planSchema = z
  .object({
    countyKey: z.string().regex(KEY),
    countyName: text.optional(),
    /** CSV with columns `parcel_id`, `address`, `zip`, `scope` (jurisdiction key). */
    parcelIndex: text,
    /** GeoJSON FeatureCollection (or ArcGIS feature set) of parcel polygons. */
    parcelPolygons: text.optional(),
    parcelProperty: text.optional(),
    linkRules: z.array(z.enum(PERMIT_LINK_RULE_KEYS)).min(1).default(["parcel"]),
    notImprovementTerms: z.array(text).optional(),
    notImprovementFields: z.array(z.enum(["permitType", "description"])).min(1).optional(),
    zipPrefix: z.string().regex(/^\d{0,5}$/).optional(),
    sources: z
      .array(
        z
          .object({
            sourceKey: z.string().regex(KEY),
            sourceSystem: text,
            jurisdictionKey: z.string().regex(KEY),
            /** NDJSON of prepared rows (`preparedPermitRowSchema`). */
            rows: text,
            optional: z.boolean().optional(),
            caveat: text.optional(),
            detailFingerprintVersion: text.optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

/**
 * Run `buildLinkedPermitSnapshot` from a JSON plan file (`planSchema`); file
 * paths in the plan are relative to the plan file.
 */
export async function buildSnapshotFromPlanFile({ planPath, outDir, include = [], clock, today }) {
  const plan = planSchema.parse(JSON.parse(await readFile(planPath, "utf8")));
  const at = (file) => path.resolve(path.dirname(planPath), file);
  const parcels = parseCsvRecords(await readFile(at(plan.parcelIndex), "utf8")).map((row) => ({
    parcelIdentifier: row.parcel_id,
    address: row.address ?? null,
    zip: row.zip ?? null,
    scope: row.scope || null,
  }));
  let parcelPolygons = null;
  if (plan.parcelPolygons) {
    parcelPolygons = parcelPolygonsFromFeatures(
      JSON.parse(await readFile(at(plan.parcelPolygons), "utf8")),
      { parcelProperty: plan.parcelProperty ?? "parcel_id" },
    );
  }
  return buildLinkedPermitSnapshot({
    countyKey: plan.countyKey,
    countyName: plan.countyName,
    outDir,
    parcels,
    parcelPolygons,
    include,
    linkRules: plan.linkRules,
    ...(plan.notImprovementTerms ? { notImprovementTerms: plan.notImprovementTerms } : {}),
    ...(plan.notImprovementFields ? { notImprovementFields: plan.notImprovementFields } : {}),
    ...(plan.zipPrefix ? { zipPrefix: plan.zipPrefix } : {}),
    ...(clock ? { clock } : {}),
    ...(today ? { today } : {}),
    sources: plan.sources.map((source) => ({ ...source, rows: ndjsonRows(at(source.rows)) })),
  });
}
