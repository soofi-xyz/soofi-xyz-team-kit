import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  COLLECTOR_DEFAULT_DELAY_MS,
  delayFor,
  main,
  parseDocumentList,
  permitBulkCollectorKeys,
} from "../bin/permit-bulk.mjs";
import { PERMIT_ADAPTER_KEYS } from "../src/counties/permit-profile.mjs";
import { createPermitAdapter } from "../src/permits/adapters/index.mjs";
import { PERMIT_LINK_RULES } from "../src/permits/address-link.mjs";
import { bulkSourcesFor } from "../src/permits/bulk-linked.mjs";
import { buildLinkedPermitSnapshot } from "../src/permits/bulk/snapshot.mjs";
import {
  PERMIT_LINK_RULE_KEYS,
  bulkSnapshotSourcePayloadSchema,
  normalizedPermitRecordSchema,
} from "../src/permits/contracts.mjs";
import { PermitHttpClient } from "../src/permits/http.mjs";
import { POINT_IN_PARCEL_RULE } from "../src/permits/point-in-parcel.mjs";

const square = (x, y, size = 10) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];

// Synthetic roll: two jurisdictions, made-up identifiers and addresses.
const PARCELS = [
  { parcelIdentifier: "P-001", address: "100 EXAMPLE OAK DR", zip: "30001", scope: "county-area" },
  { parcelIdentifier: "P-002", address: "2500 SAMPLE RIDGE RD NE", zip: "30002", scope: "county-area" },
  { parcelIdentifier: "P-003", address: "77 MAIN ST", zip: "30003", scope: "sample-city" },
  { parcelIdentifier: "P-004", address: "77 MAIN ST", zip: "30004", scope: "county-area" },
  { parcelIdentifier: "P-005", address: "410 WILLOWBROOK LN", zip: "30005", scope: "county-area" },
];
const POLYGONS = [
  { parcelIdentifier: "P-001", geometry: { type: "Polygon", coordinates: [square(0, 0)] } },
  { parcelIdentifier: "P-002", geometry: { type: "Polygon", coordinates: [square(10, 0)] } },
  { parcelIdentifier: "NOT-ON-ROLL", geometry: { type: "Polygon", coordinates: [square(50, 50)] } },
];
const url = (id) => `https://permits.example.test/record/${id}`;
const lexicon = { improvement_type: "GeneralBuilding", improvement_action: "Alteration", improvement_status: "Permitted" };

const ISSUER_ROWS = [
  { id: "B-1", permitNumber: "B-1", permitType: "Building", status: "Issued", issued: "2020-01-05", parcel: "P-001", sourceUrl: url("B-1"), lexicon },
  { id: "B-2", permitNumber: "B-2", permitType: "Electrical", status: "Issued", issued: "2020-02-01", point: [15, 5], sourceUrl: url("B-2"), lexicon },
  { id: "B-3", permitNumber: "B-3", permitType: "Plumbing", address: "77 Main Street", sourceUrl: url("B-3") },
  { id: "B-4", permitNumber: "B-4", permitType: "Mechanical", address: "2500 SAMPLE RIDGE RD, SAMPLETON ZZ 30002", sourceUrl: url("B-4") },
  { id: "B-5", permitNumber: "B-5", permitType: "Garage Sale", parcel: "P-001", sourceUrl: url("B-5") },
  { id: "B-6", permitNumber: "B-6", permitType: "Roofing", issued: "2999-01-01", parcel: "P-999", point: [500, 500], sourceUrl: url("B-6") },
  { id: "B-7", permitNumber: "B-7", permitType: "Roofing", point: [10, 5], sourceUrl: url("B-7") },
];
const COPY_ROWS = [
  { id: "copy-1", permitNumber: "b-1", permitType: "BUILDING", parcel: "P-001", sourceUrl: url("copy-1") },
  { id: "copy-2", permitNumber: "C-2", permitType: "Building", parcel: "P-005", sourceUrl: url("copy-2") },
];
const WEAK_ROWS = [{ id: "S-1", permitType: "Septic record", parcel: "P-005", sourceUrl: url("S-1") }];

const sources = () => [
  { sourceKey: "issuer-portal", sourceSystem: "Example portal", jurisdictionKey: "county-area", rows: ISSUER_ROWS },
  { sourceKey: "assessor-copy", sourceSystem: "Example assessor copy", jurisdictionKey: "county-area", rows: COPY_ROWS },
  { sourceKey: "septic-layer", sourceSystem: "Example septic layer", jurisdictionKey: "county-area", optional: true, caveat: "No date, number or status", rows: WEAK_ROWS },
];

let dir;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "permit-snapshot-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const build = (overrides = {}) =>
  buildLinkedPermitSnapshot({
    countyKey: "sample",
    countyName: "Sample County",
    outDir: path.join(dir, "bulk"),
    parcels: PARCELS,
    parcelPolygons: POLYGONS,
    sources: sources(),
    today: "2026-01-01",
    clock: () => Date.parse("2026-01-01T00:00:00Z"),
    ...overrides,
  });

async function linked(jurisdiction) {
  const text = await readFile(path.join(dir, "bulk", jurisdiction, "linked-permits.jsonl"), "utf8");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

describe("link-rule contract", () => {
  it("lists the address rules plus the point rule", () => {
    expect([...PERMIT_LINK_RULE_KEYS].sort()).toEqual([...Object.keys(PERMIT_LINK_RULES), POINT_IN_PARCEL_RULE].sort());
  });

  it("requires the rule label, and the caveat on an optional source", () => {
    const base = { sourceKey: "a-source", optionalSource: false, sourceCaveat: null, link: { rule: "parcel", printedParcel: "P-001" } };
    expect(bulkSnapshotSourcePayloadSchema.safeParse(base).success).toBe(true);
    expect(bulkSnapshotSourcePayloadSchema.safeParse({ ...base, link: { rule: "nearest", printedParcel: null } }).success).toBe(false);
    expect(bulkSnapshotSourcePayloadSchema.safeParse({ ...base, optionalSource: true }).success).toBe(false);
    expect(bulkSnapshotSourcePayloadSchema.safeParse({ ...base, optionalSource: true, sourceCaveat: "No dates" }).success).toBe(true);
  });
});

describe("linked permit snapshot", () => {
  it("links by printed parcel only unless more rules are enabled", async () => {
    const summary = await build();
    expect(summary.linkRulesEnabled).toEqual(["parcel"]);
    expect(summary.linkedByRule).toEqual({ parcel: 2 });
    expect(summary.sources["issuer-portal"]).toMatchObject({
      rows: 7,
      notImprovement: { "garage sale": 1 },
      linked: 1,
      unlinked: { no_parcel: 2, "link_rule_not_enabled:address_loose": 1, "link_rule_not_enabled:address": 1, parcel_not_on_roll: 1 },
    });
    // the copy's duplicate of B-1 is dropped, its own record kept
    expect(summary.sources["assessor-copy"]).toMatchObject({ rows: 2, duplicate: 1, linked: 1 });
    // optional source: off by default, reported with its caveat
    expect(summary.sources["septic-layer"]).toMatchObject({ included: false, rows: 0 });
    expect(summary.optionalSourcesLeftOut).toEqual([{ sourceKey: "septic-layer", caveat: "No date, number or status" }]);
    expect(summary.optionalSourcesIncluded).toEqual([]);
  });

  it("applies enabled rules strongest first and labels every record", async () => {
    const summary = await build({
      linkRules: ["parcel", "point_in_parcel", "address", "address_loose"],
      include: ["septic-layer"],
    });
    expect(summary.linkedByRule).toEqual({ parcel: 3, point_in_parcel: 1, address: 1, address_loose: 1 });
    expect(summary.sources["issuer-portal"].unlinked).toEqual({
      point_in_no_parcel: 1,
      point_on_parcel_boundary: 1,
    });
    const county = await linked("county-area");
    const byId = Object.fromEntries(county.map((record) => [record.sourceRecordId, record]));
    expect(Object.keys(byId).sort()).toEqual(["B-1", "B-2", "B-3", "B-4", "S-1", "copy-2"]);
    expect(byId["B-1"].sourcePayload.link).toEqual({ rule: "parcel", printedParcel: "P-001", printedParcelOnRoll: true });
    expect(byId["B-2"]).toMatchObject({ parcel_identifier: "P-002", sourcePayload: { link: { rule: "point_in_parcel" }, sourceKey: "issuer-portal", optionalSource: false, sourceCaveat: null } });
    expect(byId["B-3"]).toMatchObject({ parcel_identifier: "P-004", sourcePayload: { link: { rule: "address" } } });
    expect(byId["B-4"]).toMatchObject({ parcel_identifier: "P-002", sourcePayload: { link: { rule: "address_loose" } } });
    expect(byId["S-1"].sourcePayload).toMatchObject({ optionalSource: true, sourceCaveat: "No date, number or status", link: { rule: "parcel" } });
    expect(byId["B-2"].sourcePayload.sourceHttpRequest).toEqual({ method: "GET", url: url("B-2") });
    for (const record of county) {
      expect(normalizedPermitRecordSchema.safeParse(record).success).toBe(true);
      expect(record.contractors).toEqual([]);
      expect(record.description).toBeNull();
    }
    const unlinked = (await readFile(path.join(dir, "bulk", "unlinked.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    expect(unlinked.map((row) => [row.id, row.reason])).toEqual([
      ["B-6", "point_in_no_parcel"],
      ["B-7", "point_on_parcel_boundary"],
    ]);
    expect(summary.optionalSourcesIncluded).toEqual(["septic-layer"]);
  });

  it("measures every other rule against rows that print a parcel on the roll", async () => {
    const rows = [
      { id: "T-1", permitNumber: "T-1", parcel: "P-001", point: [5, 5], address: "100 Example Oak Drive", sourceUrl: url("T-1") },
      { id: "T-2", permitNumber: "T-2", parcel: "P-001", point: [15, 5], address: "2500 SAMPLE RIDGE RD", sourceUrl: url("T-2") },
      { id: "T-3", permitNumber: "T-3", parcel: "P-005", sourceUrl: url("T-3") },
    ];
    const summary = await build({
      sources: [{ sourceKey: "issuer-portal", sourceSystem: "Example portal", jurisdictionKey: "county-area", rows }],
    });
    expect(summary.linkRulesEnabled).toEqual(["parcel"]);
    expect(summary.sources["issuer-portal"].truthSample).toEqual({
      point_in_parcel: { sample: 2, agree: 1 },
      address: { sample: 1, agree: 1 },
      address_countywide: { sample: 1, agree: 1 },
      address_loose: { sample: 1, agree: 0 },
    });
  });

  it("writes the layout PermitHarvest reads", async () => {
    await build({ linkRules: ["parcel", "point_in_parcel"] });
    const found = await bulkSourcesFor(path.join(dir, "bulk"), { key: "county-area", adapterRoutes: [] });
    expect(found).toHaveLength(1);
    expect(found[0].summary).toMatchObject({ jurisdictionKey: "county-area", adapterKey: "bulk-snapshot" });
    expect(found[0].byParcel.get("P-002")[0].sourcePayload.link.rule).toBe("point_in_parcel");
  });

  it("refuses an optional source without a caveat, an unknown rule, and a point rule without polygons", async () => {
    const noCaveat = sources();
    delete noCaveat[2].caveat;
    await expect(build({ sources: noCaveat })).rejects.toThrow(/caveat/);
    await expect(build({ linkRules: ["nearest"] })).rejects.toThrow(/Unknown link rule/);
    await expect(build({ linkRules: ["point_in_parcel"], parcelPolygons: null })).rejects.toThrow(/parcel polygons/);
    await expect(build({ include: ["issuer-portal"] })).rejects.toThrow(/not optional/);
    await expect(build({ include: ["missing"] })).rejects.toThrow(/Unknown source/);
    await expect(
      build({ sources: [{ ...sources()[0], rows: [{ id: "X", sourceUrl: url("X"), contractor: "not allowed" }] }] }),
    ).rejects.toThrow();
  });
});

describe("permit-bulk CLI", () => {
  it("lists the collectors and only lets the delay be lengthened", async () => {
    expect(await main(["collectors"])).toEqual(
      permitBulkCollectorKeys.map((collector) => ({ collector, defaultDelayMs: COLLECTOR_DEFAULT_DELAY_MS[collector] })),
    );
    expect(permitBulkCollectorKeys).toEqual(["accela-case-prefix", "arcgis-layer", "document-list", "energov-search", "mygov-locations"]);
    expect(delayFor("arcgis-layer", {})).toBe(2000);
    expect(delayFor("arcgis-layer", { "delay-ms": "5000" })).toBe(5000);
    expect(() => delayFor("arcgis-layer", { "delay-ms": "100" })).toThrow(/at least 2000/);
    await expect(main(["collect", "--collector", "browser"])).rejects.toThrow(/Unknown --collector/);
    await expect(main(["collect", "--collector", "arcgis-layer", "--layer-url", "http://gis.example.test/0", "--out", dir])).rejects.toThrow(/https/);
    await expect(main(["nothing"])).rejects.toThrow(/Usage/);
  });

  it("reads live and archive-capture lines of a document list", () => {
    expect(parseDocumentList("# reports\nhttps://city.example.test/a.pdf\n\nhttps://city.example.test/b.pdf\t20200101000000\tDIGEST\n")).toEqual([
      { url: "https://city.example.test/a.pdf" },
      { originalUrl: "https://city.example.test/b.pdf", waybackTimestamp: "20200101000000", cdxDigest: "DIGEST" },
    ]);
  });

  it("collects a layer with geometry through the CLI and stops with BulkSourceStop on a refusal", async () => {
    const calls = [];
    const client = (answer) =>
      new PermitHttpClient({
        minimumDelayMs: 0,
        maxAttempts: 1,
        fetchImpl: async (requestUrl, init) => {
          calls.push({ url: String(requestUrl), headers: init?.headers });
          const response = new Response(answer.body, { status: answer.status ?? 200 });
          Object.defineProperty(response, "url", { value: String(requestUrl) });
          return response;
        },
      });
    const out = path.join(dir, "layer");
    const result = await main(
      ["collect", "--collector", "arcgis-layer", "--layer-url", "https://gis.example.test/rest/services/Parcels/FeatureServer/0", "--out", out, "--geometry", "--out-sr", "4326"],
      { deps: { client: client({ body: JSON.stringify({ features: [{ attributes: { OBJECTID: 1 }, geometry: { rings: [square(0, 0)] } }] }) }) } },
    );
    expect(result).toMatchObject({ pages: 1, rows: 1 });
    const asked = new URL(calls[0].url).searchParams;
    expect(asked.get("returnGeometry")).toBe("true");
    expect(asked.get("outSR")).toBe("4326");
    await expect(
      main(
        ["collect", "--collector", "arcgis-layer", "--layer-url", "https://gis.example.test/rest/services/Other/FeatureServer/0", "--out", path.join(dir, "refused")],
        { deps: { client: client({ status: 403, body: "" }) } },
      ),
    ).rejects.toMatchObject({ name: "BulkSourceStop", code: "source_access_denied" });
  });

  it("builds a snapshot from a plan file and writes the improvement group from it", async () => {
    const plan = path.join(dir, "plan");
    await mkdir(plan, { recursive: true });
    await writeFile(
      path.join(plan, "parcels.csv"),
      ["parcel_id,address,zip,scope", ...PARCELS.map((p) => `${p.parcelIdentifier},${p.address},${p.zip},${p.scope}`)].join("\n"),
    );
    await writeFile(
      path.join(plan, "parcels.geojson"),
      JSON.stringify({ type: "FeatureCollection", features: POLYGONS.map((p) => ({ type: "Feature", properties: { parcel_id: p.parcelIdentifier }, geometry: p.geometry })) }),
    );
    const ndjson = (rows) => rows.map((row) => JSON.stringify(row)).join("\n");
    await writeFile(path.join(plan, "issuer.ndjson"), ndjson(ISSUER_ROWS));
    await writeFile(path.join(plan, "weak.ndjson"), ndjson(WEAK_ROWS));
    await writeFile(
      path.join(plan, "plan.json"),
      JSON.stringify({
        countyKey: "sample",
        countyName: "Sample County",
        parcelIndex: "parcels.csv",
        parcelPolygons: "parcels.geojson",
        linkRules: ["parcel", "point_in_parcel"],
        sources: [
          { sourceKey: "issuer-portal", sourceSystem: "Example portal", jurisdictionKey: "county-area", rows: "issuer.ndjson" },
          { sourceKey: "septic-layer", sourceSystem: "Example septic layer", jurisdictionKey: "county-area", rows: "weak.ndjson", optional: true, caveat: "No date, number or status" },
        ],
      }),
    );
    const bulkDir = path.join(dir, "bulk");
    const summary = await main(["snapshot", "--plan", path.join(plan, "plan.json"), "--out", bulkDir]);
    expect(summary).toMatchObject({ linkedPermits: 2, linkedByRule: { parcel: 1, point_in_parcel: 1 }, optionalSourcesIncluded: [] });
    const withWeak = await main(["snapshot", "--plan", path.join(plan, "plan.json"), "--out", bulkDir, "--include", "septic-layer"]);
    expect(withWeak).toMatchObject({ linkedPermits: 3, optionalSourcesIncluded: ["septic-layer"] });

    const groups = { seed: "bafkreiseedfixture", propertyImprovement: "bafkreiimprovementfixture" };
    for (const parcel of ["P-001", "P-002"]) {
      const identity = path.join(dir, "identity", parcel, "data");
      await mkdir(identity, { recursive: true });
      for (const file of ["parcel.json", "address.json", "address_has_parcel.json", "property.json", `${groups.seed}.json`]) {
        await writeFile(path.join(identity, file), JSON.stringify({ fixture: file }));
      }
    }
    const result = await main([
      "improvement-group",
      "--bulk-dir", bulkDir,
      "--identity-dir", path.join(dir, "identity"),
      "--out", path.join(dir, "group"),
      "--seed-group-cid", groups.seed,
      "--improvement-group-cid", groups.propertyImprovement,
      "--exclude-source", "septic-layer",
    ]);
    expect(result).toEqual({ properties: 2, permits: 2, withoutIdentity: 0, permitsWithoutIdentity: 0 });
    const improvement = JSON.parse(await readFile(path.join(dir, "group", "P-002", "data", "property_improvement_1.json"), "utf8"));
    expect(improvement).toMatchObject({ permit_number: "B-2", improvement_type: "GeneralBuilding", permit_issue_date: "2020-02-01", contractor_type: null });
    // The Seed root links ./address_has_parcel.json; the group carries it under that name.
    expect(JSON.parse(await readFile(path.join(dir, "group", "P-002", "data", "address_has_parcel.json"), "utf8"))).toEqual({ fixture: "address_has_parcel.json" });
  });
});

describe("bulk-snapshot adapter", () => {
  it("is registered, sends nothing, and reports a missing snapshot as blocked", async () => {
    expect(PERMIT_ADAPTER_KEYS).toContain("bulk-snapshot");
    const adapter = createPermitAdapter({
      name: "Sample City",
      adapterKey: "bulk-snapshot",
      adapterConfig: { sourceSystem: "Example reports", bulkCollector: "document-list", detailFingerprintVersion: "v1" },
    });
    expect(await adapter.probe()).toEqual({ adapterKey: "bulk-snapshot", bulkCollector: "document-list", live: false });
    await expect(adapter.searchParcel()).rejects.toMatchObject({ code: "bulk_snapshot_missing", classification: "blocked" });
  });
});
