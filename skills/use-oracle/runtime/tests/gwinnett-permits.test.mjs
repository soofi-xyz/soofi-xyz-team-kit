import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { main as permitBulk } from "../bin/permit-bulk.mjs";
import { gwinnettPermitProfile } from "../src/counties/gwinnett/permit-profile.mjs";
import {
  jurisdictionForTaxDistrict,
  resolveJurisdiction,
} from "../src/counties/gwinnett/permit-routing.mjs";
import { gwinnettPermitBulkPlan, parseDocumentList } from "../src/counties/gwinnett/permits/bulk-plan.mjs";
import {
  classifyAccelaStatus,
  classifyCountyPermit,
  classifyLilburn,
  classifyPeachtreeCorners,
  classifySnellville,
  peachtreeCornersRow,
} from "../src/counties/gwinnett/permits/classify.mjs";
import {
  GWINNETT_LINK_RULE_EVIDENCE,
  linkRuleAccuracy,
} from "../src/counties/gwinnett/permits/link-evidence.mjs";
import { buildGwinnettPermitSnapshot } from "../src/counties/gwinnett/permits/snapshot.mjs";
import {
  isSnellvilleBuildingPermitReport,
  parseSnellvilleOcrBoxes,
  snellvilleReportRows,
} from "../src/counties/gwinnett/permits/snellville-report.mjs";
import { parseWeeklyReportText, weeklyReportRows } from "../src/counties/gwinnett/permits/weekly-report.mjs";
import { permitProfileDigest } from "../src/counties/permit-profile.mjs";
import { requirePermitProfile } from "../src/counties/permit-profiles.mjs";
import { PERMIT_LINK_RULES } from "../src/permits/address-link.mjs";
import { createPermitAdapter, implementedPermitAdapterKeys } from "../src/permits/adapters/index.mjs";
import { createAccelaCasePrefixCollector } from "../src/permits/bulk/accela-case-prefix.mjs";
import { fetchArcgisLayer } from "../src/permits/bulk/arcgis-layer.mjs";
import { fetchEnergovPermits } from "../src/permits/bulk/energov-search.mjs";
import { harvestFromBulkLinked } from "../src/permits/bulk-linked.mjs";
import { PermitHttpClient } from "../src/permits/http.mjs";
import { toPropertyImprovement } from "../src/permits/improvement-group.mjs";
import { normalizePermitParcelIdentifier } from "../src/permits/normalization.mjs";
import { evaluatePermitProfileReadiness } from "../src/permits/readiness.mjs";

const FIXTURES = new URL("../fixtures/permits/gwinnett/", import.meta.url);
const fixture = (name) => readFile(new URL(name, FIXTURES), "utf8");

function fakeClient(handler) {
  const fetchImpl = async (url, init) => {
    const answer = await handler(String(url), init);
    const response = new Response(answer.body ?? "", { status: answer.status ?? 200 });
    Object.defineProperty(response, "url", { value: String(url) });
    return response;
  };
  return new PermitHttpClient({ minimumDelayMs: 0, maxAttempts: 1, fetchImpl });
}

describe("Gwinnett permit profile", () => {
  const profile = requirePermitProfile("gwinnett");
  const byStatus = (status) =>
    profile.jurisdictions.filter((item) => item.status === status).map((item) => item.key).sort();

  it("lists every permit jurisdiction with its true status", () => {
    expect(profile).toStrictEqual(gwinnettPermitProfile);
    expect(profile.countyFips).toBe("13135");
    expect(profile.jurisdictions).toHaveLength(18);
    expect(byStatus("supported")).toEqual(["lilburn", "peachtree-corners", "snellville", "unincorporated"]);
    expect(byStatus("blocked")).toEqual(["duluth", "grayson", "lawrenceville", "mulberry", "suwanee"]);
    expect(byStatus("unavailable")).toEqual(["rest-haven"]);
    expect(byStatus("custodian-only")).toHaveLength(8);
    for (const jurisdiction of profile.jurisdictions) {
      for (const source of jurisdiction.sources.filter((item) => item.classification === "blocked")) {
        expect(source.blockerType, `${jurisdiction.key}/${source.key}`).toBeTruthy();
      }
    }
  });

  it("is ready, and every harvestable source runs through the bulk snapshot route", () => {
    const readiness = evaluatePermitProfileReadiness(profile);
    expect(readiness.ready).toBe(true);
    expect(implementedPermitAdapterKeys).toContain("bulk-snapshot");
    for (const key of byStatus("supported")) {
      expect(profile.jurisdictions.find((item) => item.key === key).adapterKey).toBe("bulk-snapshot");
    }
  });

  it("keeps Closed and septic as optional routes with their caveats", () => {
    const routes = profile.jurisdictions.find((item) => item.key === "unincorporated").adapterRoutes;
    const optional = routes.filter((route) => route.adapterConfig.optionalSource === true);
    expect(optional.map((route) => route.key).sort()).toEqual(["county-accela-closed", "county-septic"]);
    for (const route of optional) expect(route.adapterConfig.sourceCaveat.length).toBeGreaterThan(40);
    expect(routes.find((route) => route.key === "county-accela").adapterConfig.optionalSource).not.toBe(true);
  });

  it("never sends a request from the live route and reports the missing snapshot", async () => {
    const adapter = createPermitAdapter(profile.jurisdictions.find((item) => item.key === "lilburn"));
    expect(await adapter.probe()).toMatchObject({ live: false, bulkCollector: "energov-search" });
    await expect(adapter.searchParcel({})).rejects.toMatchObject({
      classification: "blocked",
      code: "bulk_snapshot_missing",
    });
  });

  it("normalizes the parcel identifier and routes by tax district", () => {
    expect(normalizePermitParcelIdentifier(profile, "r6113  123")).toBe("R6113 123");
    expect(normalizePermitParcelIdentifier(profile, "7008A051")).toBe("R7008A051");
    expect(() => normalizePermitParcelIdentifier(profile, "12-34-56")).toThrow(/Invalid Gwinnett PIN/);
    expect(jurisdictionForTaxDistrict("1")).toBe("unincorporated");
    expect(jurisdictionForTaxDistrict("01S")).toBe("unincorporated");
    expect(jurisdictionForTaxDistrict("07FT")).toBe("lilburn");
    expect(jurisdictionForTaxDistrict("20CT")).toBe("peachtree-corners");
    expect(jurisdictionForTaxDistrict("99")).toBeNull();
    expect(resolveJurisdiction({ seedRow: { tax_district: "10E" } })).toBe("snellville");
    expect(resolveJurisdiction({ seedRow: { DISTNUM: "12DT" } })).toBe("suwanee");
  });

  it("carries measured accuracy for every address rule it uses", () => {
    expect(GWINNETT_LINK_RULE_EVIDENCE.measuredOn).toBe("2026-11-30");
    for (const rule of ["address", "address_loose", "address_zip", "address_fuzzy"]) {
      expect(PERMIT_LINK_RULES[rule]).toBeTruthy();
      expect(linkRuleAccuracy(rule)).toBeGreaterThan(0.98);
    }
    expect(GWINNETT_LINK_RULE_EVIDENCE.rules.address).toMatchObject({ n: 47369, agree: 46955 });
    expect(linkRuleAccuracy("parcel")).toBeNull();
    expect(GWINNETT_LINK_RULE_EVIDENCE.notUsed.address_point_layer.agree).toBe(793);
  });
});

describe("Gwinnett classifiers", () => {
  it("maps county report terms only from explicit text", () => {
    expect(classifyCountyPermit({ typeOfWork: "Complete Building Permit", censusCode: "101 Single Family Detached" })).toEqual(["ResidentialConstruction", "New"]);
    expect(classifyCountyPermit({ typeOfWork: "Interior Finish", commRes: "Commercial" })).toEqual(["GeneralBuilding", "Alteration"]);
    expect(classifyCountyPermit({ typeOfWork: "Mechanical Only" })).toEqual(["MechanicalHVAC", null]);
    expect(classifyCountyPermit({ typeOfWork: "Something New" })).toEqual([null, null]);
  });

  it("separates issued, later, expired and closed Accela statuses", () => {
    expect(classifyAccelaStatus("CO Issued", "Residential")).toEqual({ statusClass: "issued", lexiconStatus: "Permitted" });
    expect(classifyAccelaStatus("Renewed", "Residential")).toEqual({ statusClass: "later", lexiconStatus: "Permitted" });
    expect(classifyAccelaStatus("Completed", "Residential")).toEqual({ statusClass: "later", lexiconStatus: "Completed" });
    expect(classifyAccelaStatus("Expired", "Residential")).toEqual({ statusClass: "expired", lexiconStatus: null });
    expect(classifyAccelaStatus("Closed", "Residential")).toEqual({ statusClass: "closed", lexiconStatus: null });
    expect(classifyAccelaStatus("Void", "Residential").statusClass).toBe("skip");
    expect(classifyAccelaStatus("In Review", "Residential").statusClass).toBe("skip");
    expect(classifyAccelaStatus("Closed", "Trade Registration").statusClass).toBe("skip");
  });

  it("drops rows that are not property work", () => {
    expect(classifyLilburn("Sign - Permanent")).toBeNull();
    expect(classifyLilburn("Building (Residential) - Addition")).toEqual(["BuildingAddition", "Addition"]);
    expect(classifyPeachtreeCorners("SIGN")).toBeNull();
    expect(classifyPeachtreeCorners("RES REROOF")).toEqual(["Roofing", "Replacement"]);
    expect(classifySnellville("SIGN", "SIGN PERMIT", "")).toBeNull();
    expect(classifySnellville("RES ADD", "RESIDENTIAL ADDITION", "REROOF HOUSE")).toEqual(["Roofing", "Replacement"]);
    expect(peachtreeCornersRow({ USER_Permi: " P-1 ", USER_Addre: "12 PEACH CT", USER_Categ: "RES NEW", USER_Date_: "1/5/2025" })).toMatchObject({
      permitNumber: "P-1",
      issued: "2025-01-05",
      finaled: null,
    });
  });
});

describe("Gwinnett report parsers", () => {
  it("reads the weekly report and reconciles with its printed total", async () => {
    const parsed = parseWeeklyReportText(await fixture("weekly-report.txt"));
    expect(parsed).toMatchObject({ printedTotal: 4, reconciled: true, period: ["3/2/2026", "3/6/2026"] });
    expect(parsed.rows[0]).toMatchObject({
      caseNumber: "BLD2026-00101",
      parcel: "6113 123",
      issuedOn: "3/2/2026",
      censusCode: "101 Single Family Detached",
      commRes: "Residential",
      use: "Single Family Detached Dwelling",
      typeOfWork: "Complete Building Permit",
      address: "100 EXAMPLE OAK DR, LAWRENCEVILLE",
      sewerSeptic: "Sewer",
    });
    // a long case number wraps onto the next line
    expect(parsed.rows[1].caseNumber).toBe("COMBLD2026-01450");
    expect(parsed.rows[3].parcel).toBeNull();
    // contractor, tenant, cost and description are never read
    expect(JSON.stringify(parsed.rows)).not.toMatch(/NOT KEPT|FIXTURE BUILDER|1\.00/);
  });

  it("reads a Snellville master report from OCR boxes and drops an out-of-period issue date", () => {
    const boxes = snellvilleBoxes();
    const parsed = parseSnellvilleOcrBoxes(boxes);
    expect(parsed.period).toEqual(["2025-01-01", "2025-01-31"]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      project: "2500012",
      format: "master",
      typeCode: "RES ADD",
      description: "REROOF HOUSE",
      address: "1912 MAIN ST E",
      applied: "2025-01-02",
      issued: "2025-01-05",
      completed: null,
      status: "OPEN",
    });
    expect(parsed.rows[1]).toMatchObject({ project: "2500013", issued: null });
    expect(isSnellvilleBuildingPermitReport("https://www.example.gov/files/issued-building-permits-january-2025.pdf")).toBe(true);
  });

  it("parses document lists for live and archived reports", () => {
    expect(parseDocumentList("# list\nhttps://a.example/x.pdf\nhttp://a.example/y.pdf\t20190917142232\tDIG\n")).toEqual([
      { url: "https://a.example/x.pdf" },
      { originalUrl: "http://a.example/y.pdf", waybackTimestamp: "20190917142232", cdxDigest: "DIG" },
    ]);
  });
});

function snellvilleBoxes() {
  const box = (y, x, text) => ({ page: 1, x, y, w: 0.1, h: 0.01, text });
  return [
    box(0.05, 0.1, "ISSUED DATES: 01/01/2025 THRU 01/31/2025"),
    box(0.1, 0.05, "PROJECT: 2500012"),
    box(0.1, 0.25, "- REROOF HOUSE"),
    box(0.1, 0.6, "TYPE: RES ADD"),
    box(0.1, 0.8, "RESIDENTIAL ADDITION"),
    box(0.12, 0.05, "PROPERTY: 1912 MAIN ST E"),
    box(0.12, 0.45, "APPLIED DATE: 01/02/2025"),
    box(0.12, 0.7, "ISSUED DATE: 01/05/2025"),
    box(0.14, 0.05, "COMPLETION DATE: 00/00/0000"),
    box(0.14, 0.45, "STATUS: OPEN"),
    box(0.16, 0.05, "SQUARE FEET: 0"),
    box(0.2, 0.05, "PROJECT: 2500013"),
    box(0.2, 0.25, "- NEW DECK"),
    box(0.2, 0.6, "TYPE: RES ADD"),
    box(0.2, 0.8, "RESIDENTIAL ADDITION"),
    box(0.22, 0.05, "PROPERTY: 5 NOWHERE RD"),
    box(0.22, 0.45, "APPLIED DATE: 01/03/2025"),
    box(0.22, 0.7, "ISSUED DATE: 07/09/2019"),
    box(0.24, 0.05, "COMPLETION DATE: 00/00/0000"),
    box(0.24, 0.45, "STATUS: OPEN"),
  ];
}

const ACCELA_ROWS = [
  ["BLD2012-00008", "01/03/2012", "Residential", "CO Issued", "2500 SAMPLE RIDGE RD, BUFORD GA 30519"],
  ["BLD2012-00009", "01/04/2012", "Electrical", "Issued", "77 MAIN ST, LILBURN GA 30047"],
  ["BLD2012-00010", "01/05/2012", "Residential", "Completed", "102 EXAMPLE OAK DR, LAWRENCEVILLE GA 30043"],
  ["BLD2012-00011", "01/06/2012", "Residential", "Expired", "410 WILLOWBROK LN, LAWRENCEVILLE GA 30044"],
  ["BLD2012-00012", "01/07/2012", "Residential", "Closed", "100 EXAMPLE OAK DR, LAWRENCEVILLE GA 30043"],
  ["BLD2012-00013", "01/08/2012", "Residential", "Void", "100 EXAMPLE OAK DR, LAWRENCEVILLE GA 30043"],
  ["BLD2012-00014", "01/09/2012", "Residential", "Issued", "5 NOWHERE RD, DACULA GA 30019"],
  ["BLD2012-00015", "01/10/2012", "Residential", "Issued", "100 EXAMPLE OAK DR, LAWRENCEVILLE GA 30043"],
];

function accelaGridHtml(prefix) {
  const id = (n, name) => `ctl00_PlaceHolderMain_dgvPermitList_gdvPermitList_ctl${String(n).padStart(2, "0")}_${name}`;
  const rows = ACCELA_ROWS.filter(([caseNumber]) => caseNumber.startsWith(prefix)).map(([caseNumber, date, type, status, address], index) => {
    const n = index + 2;
    return `<tr class="ACA_TabRow_Odd"><td><span id="${id(n, "lblUpdatedTime")}">${date}</span></td>
<td><a href="/GWINNETT/Cap/CapDetail.aspx?Module=Building&amp;TabName=Building&amp;capID1=12BLD&amp;capID2=00000&amp;capID3=${caseNumber.slice(-5)}&amp;agencyCode=GWINNETT"><span id="${id(n, "lblPermitNumber1")}">${caseNumber}</span></a></td>
<td><span id="${id(n, "lblType")}">${type}</span></td>
<td><span id="${id(n, "lblStatus")}">${status}</span></td>
<td><span id="${id(n, "lblPermitAddress")}">${address}</span></td></tr>`;
  });
  return `<html><body><form><input type="hidden" name="__VIEWSTATE" value="v" /><input type="text" name="ctl00$PlaceHolderMain$generalSearchForm$txtGSPermitNumber" value="" /><span>Showing 1-${rows.length} of ${rows.length}</span><table>${rows.join("\n")}</table></form></body></html>`;
}

describe("Gwinnett linked snapshot", () => {
  let root;
  let sourceDir;
  let parcels;
  const read = async (dir, key) =>
    (await readFile(path.join(dir, key, "linked-permits.jsonl"), "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "gwinnett-permits-"));
    sourceDir = path.join(root, "source");
    parcels = await gwinnettPermitBulkPlan.readParcelIndex(new URL("parcel-index.csv", FIXTURES).pathname);

    await mkdir(path.join(sourceDir, "weekly-reports"), { recursive: true });
    const weekly = weeklyReportRows(await fixture("weekly-report.txt"), {
      url: "https://www.example.gov/reports/week-2026-03-02.pdf",
      file: "week-2026-03-02.pdf",
      sha256: "0".repeat(64),
      sourceRole: "primary",
    });
    await writeFile(path.join(sourceDir, "weekly-reports", "documents.ndjson"), weekly.rows.map((row) => JSON.stringify(row)).join("\n"));
    // an archived 2012 report row whose case number Accela also lists
    await writeFile(
      path.join(sourceDir, "weekly-reports", "archive.ndjson"),
      `${JSON.stringify({
        block: 1,
        caseNumber: "BLD2012-00015",
        parcel: "6113 123",
        issuedOn: "1/10/2012",
        typeOfWork: "Repair",
        address: "100 EXAMPLE OAK DR, LAWRENCEVILLE",
        documentUrl: "https://web.archive.org/web/20190917142232id_/www.example.gov/static/pdf/2012_activity/bld20120109-13.pdf",
        documentFile: "bld20120109-13.pdf",
        sourceRole: "archived_copy",
      })}\n`,
    );

    const detail = await fixture("accela-detail.html");
    const none = '<form><input type="hidden" name="__VIEWSTATE" value="v" /></form>Your search returned no results.';
    const accela = createAccelaCasePrefixCollector({
      baseUrl: "https://aca.example.test",
      agencyCode: "GWINNETT",
      module: "Building",
      outDir: path.join(sourceDir, "county-accela"),
      sleep: async () => {},
      missStop: 2,
      batchPrefixes: 2,
      client: fakeClient((url, init) => {
        if (/CapDetail/.test(url)) {
          return { body: /capID3=00010/.test(url) ? detail : "<span>Record Status:</span><span>Issued</span><a>Print/View Summary</a>" };
        }
        if (!init?.body) return { body: '<form><input type="hidden" name="__VIEWSTATE" value="v" /></form>' };
        const prefix = new URLSearchParams(init.body).get("ctl00$PlaceHolderMain$generalSearchForm$txtGSPermitNumber");
        return { body: /^BLD2012-000[01]$/.test(prefix) ? accelaGridHtml(prefix) : none };
      }),
    });
    await accela.gridYear(2012);
    await accela.detailYear(2012);

    await fetchEnergovPermits({
      baseUrl: "https://energov.example.gov/tenant/selfservice",
      tenantName: "tenant",
      outDir: path.join(sourceDir, "lilburn"),
      client: fakeClient(() => ({
        body: JSON.stringify({
          Success: true,
          Result: {
            TotalFound: 2,
            EntityResults: [
              {
                CaseNumber: "LB-1",
                CaseType: "Building (Residential) - Addition",
                CaseStatus: "Complete",
                IssueDate: "2025-05-01T00:00:00",
                ApplyDate: "2025-04-20T00:00:00",
                FinalDate: "2025-08-01T00:00:00",
                MainParcel: "R5001 012",
                AddressDisplay: "77 MAIN ST LILBURN GA 30047",
                Address: { AddressLine1: "77", AddressLine2: "MAIN", StreetTypeName: "ST", PostalCode: "30047" },
              },
              { CaseNumber: "LB-2", CaseType: "Sign - Permanent", CaseStatus: "Active" },
            ],
          },
        }),
      })),
    });

    await fetchArcgisLayer({
      layerUrl: "https://services.example.com/abc/arcgis/rest/services/Permits_2025_01/FeatureServer/0",
      outDir: path.join(sourceDir, "peachtree-corners", "Permits_2025_01"),
      client: fakeClient(() => ({
        body: JSON.stringify({
          features: [
            { attributes: { OBJECTID: 1, USER_PermitNumber: "PTC-1", USER_AddressDisplayString: "12 PEACH CT", USER_Category: "RES REROOF", USER_DateIssued: Date.UTC(2025, 0, 10), USER_DateFinaled: Date.UTC(2025, 1, 1) } },
            { attributes: { OBJECTID: 2, USER_PermitNumber: "PTC-2", USER_AddressDisplayString: "12 PEACH CT", USER_Category: "SIGN" } },
          ],
        }),
      })),
    });

    await mkdir(path.join(sourceDir, "snellville"), { recursive: true });
    const snellville = snellvilleReportRows(snellvilleBoxes(), {
      url: "https://web.archive.org/web/20250301000000id_/www.example.gov/files/issued-building-permits-january-2025.pdf",
      originalUrl: "https://www.example.gov/files/issued-building-permits-january-2025.pdf",
      file: "issued-building-permits-january-2025.pdf",
      sourceRole: "archived_copy",
    });
    await writeFile(path.join(sourceDir, "snellville", "documents.ndjson"), snellville.rows.map((row) => JSON.stringify(row)).join("\n"));

    await fetchArcgisLayer({
      layerUrl: "https://gis.example.gov/rest/services/Utilities/MapServer/1",
      outDir: path.join(sourceDir, "county-septic"),
      outFields: "OBJECTID,PIN,DOC_NAME",
      client: fakeClient(() => ({
        body: JSON.stringify({
          features: [
            { attributes: { OBJECTID: 1, PIN: "6400 005", DOC_NAME: "S-000123" } },
            { attributes: { OBJECTID: 2, PIN: "9999 999", DOC_NAME: "S-000124" } },
          ],
        }),
      })),
    });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("links each source by its rules and leaves the rest unlinked with a reason", async () => {
    const outDir = path.join(root, "bulk");
    const summary = await buildGwinnettPermitSnapshot({ sourceDir, outDir, parcels, today: "2026-11-30", clock: () => 0 });
    expect(summary.missingSources).toEqual([]);
    expect(summary.optionalSourcesIncluded).toEqual([]);
    expect(summary.accelaYears).toEqual(["2012"]);

    const weekly = summary.sources["weekly-permits-issued-reports"];
    expect(weekly).toMatchObject({ rows: 5, linked: 4, linkedByRule: { parcel: 3, address: 1 }, unlinked: { no_parcel: 1 }, firstIssueDate: "2012-01-10", lastIssueDate: "2026-03-04" });

    const accela = summary.sources["accela-citizen-access"];
    // Closed and Void are not read; the archived weekly report already carries BLD2012-00015
    expect(accela).toMatchObject({ rows: 8, skippedNotPropertyWork: 2, duplicate: 1, linked: 4 });
    expect(accela.linkedByRule).toEqual({ address_loose: 1, address_zip: 1, parcel: 1, address_fuzzy: 1 });
    expect(accela.linkedByStatusAndRule).toMatchObject({ "later|parcel": 1, "expired|address_fuzzy": 1 });
    expect(Object.values(accela.unlinked)).toEqual([1]);
    expect(summary.sources["accela-citizen-access-closed-status"]).toBeUndefined();
    expect(summary.sources["septic-tank-records-layer"]).toBeUndefined();

    expect(summary.sources["energov-self-service-search"]).toMatchObject({ rows: 2, skippedNotPropertyWork: 1, linked: 1, linkedByRule: { parcel: 1 } });
    expect(summary.sources["city-arcgis-monthly-permit-layers"]).toMatchObject({ rows: 2, skippedNotPropertyWork: 1, linked: 1, linkedByRule: { address: 1 } });
    expect(summary.sources["monthly-permits-issued-reports"]).toMatchObject({ rows: 2, linked: 1, linkedByRule: { address_loose: 1 } });

    // records are filed under the parcel's own jurisdiction, labelled with their source
    const lilburn = await read(outDir, "lilburn");
    expect(lilburn.map((record) => [record.sourceRecordId, record.source_system, record.sourcePayload.link.rule])).toEqual([
      ["BLD2012-00009", "gwinnett_county_accela_permits", "address_zip"],
      ["LB-1", "gwinnett_lilburn_energov_permits", "parcel"],
    ]);
    const unincorporated = await read(outDir, "unincorporated");
    const record = (id) => unincorporated.find((item) => item.sourceRecordId === id);
    expect(record("BLD2026-00101")).toMatchObject({
      parcel_identifier: "R6113 123",
      permit_issue_date: "2026-03-02",
      improvement_type: "Complete Building Permit",
      improvement_status: "Issued",
      sourceUrl: "https://www.example.gov/reports/week-2026-03-02.pdf",
      contractors: [],
      description: null,
      estimated_job_value: null,
      sourcePayload: { lexicon: { improvement_type: "ResidentialConstruction", improvement_action: "New", improvement_status: "Permitted" } },
    });
    // retired printed parcel: linked by the printed address
    expect(record("BLD2026-00102")).toMatchObject({
      parcel_identifier: "R6113 200",
      sourcePayload: { link: { rule: "address", printedParcel: "6113 999", printedParcelOnRoll: false } },
    });
    expect(record("BLD2012-00010")).toMatchObject({
      parcel_identifier: "R6113 124",
      improvement_status: "Completed",
      permit_issue_date: null,
      application_received_date: "2012-01-05",
      sourcePayload: { lexicon: { improvement_type: "GeneralBuilding", improvement_action: "Alteration", improvement_status: "Completed" } },
    });
    expect(record("BLD2012-00011")).toMatchObject({
      parcel_identifier: "R6200 001",
      improvement_status: "Expired",
      sourcePayload: { lexicon: { improvement_status: null }, link: { rule: "address_fuzzy" } },
    });
    expect(record("BLD2012-00012")).toBeUndefined();
    expect((await read(outDir, "snellville"))[0]).toMatchObject({
      sourceRecordId: "SNV-2500012",
      parcel_identifier: "R5100 020",
      sourcePayload: { sourceRole: "archived_copy", lexicon: { improvement_type: "Roofing" } },
    });
    expect((await read(outDir, "peachtree-corners"))[0]).toMatchObject({
      permit_issue_date: "2025-01-10",
      final_inspection_date: "2025-02-01",
      isRoofPermit: true,
    });
    const unlinked = (await readFile(path.join(outDir, "unlinked.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    expect(unlinked).toHaveLength(summary.unlinkedPermits);
    expect(unlinked.every((row) => row.reason)).toBe(true);
    expect(JSON.stringify(unincorporated)).not.toMatch(/NOT KEPT|APPLICANT|OWNER/);

    const lilburnSummary = JSON.parse(await readFile(path.join(outDir, "lilburn", "summary.json"), "utf8"));
    expect(lilburnSummary).toMatchObject({ jurisdictionKey: "lilburn", adapterKey: "bulk-snapshot", records: 2 });
    expect(lilburnSummary.snapshotSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("adds Closed and septic only when asked, labelled as optional with their caveats", async () => {
    const outDir = path.join(root, "bulk-optional");
    const summary = await buildGwinnettPermitSnapshot({
      sourceDir,
      outDir,
      parcels,
      include: ["accela-closed", "septic"],
      today: "2026-11-30",
      clock: () => 0,
    });
    expect(summary.sources["accela-citizen-access-closed-status"]).toMatchObject({ optional: true, linked: 1 });
    expect(summary.sources["septic-tank-records-layer"]).toMatchObject({ optional: true, rows: 2, linked: 1, unlinked: { parcel_not_on_roll: 1 } });
    const closed = (await read(outDir, "unincorporated")).find((item) => item.sourceRecordId === "BLD2012-00012");
    expect(closed).toMatchObject({
      source_system: "gwinnett_county_accela_closed_permits",
      improvement_status: "Closed",
      sourcePayload: { optionalSource: true, lexicon: { improvement_status: null } },
    });
    expect(closed.sourcePayload.sourceCaveat).toMatch(/does not say the permit was issued/);
    // the septic parcel is in Grayson's tax district
    const septic = (await read(outDir, "grayson"))[0];
    expect(septic).toMatchObject({
      sourceRecordId: "SEPTIC-S-000123",
      permit_number: null,
      permit_issue_date: null,
      improvement_status: null,
      source_system: "gwinnett_county_septic_record_permits",
      sourcePayload: { optionalSource: true, lexicon: { improvement_type: "Plumbing", improvement_status: null } },
    });
    expect(septic.sourcePayload.sourceCaveat).toMatch(/No date, no permit number/);
    expect(toPropertyImprovement(septic)).toMatchObject({ permit_number: null, improvement_status: null, improvement_type: "Plumbing" });
  });

  it("is read by PermitHarvest's bulk path and by the lexicon transform", async () => {
    const outDir = path.join(root, "bulk-cli");
    const built = await permitBulk([
      "snapshot",
      "--county", "gwinnett",
      "--source-dir", sourceDir,
      "--parcel-index", new URL("parcel-index.csv", FIXTURES).pathname,
      "--out", outDir,
    ]);
    expect(built.parcelsWithPermits).toBe(8);
    const profile = gwinnettPermitProfile;
    const harvested = await harvestFromBulkLinked({
      bulkDir: outDir,
      profile,
      profileSha256: permitProfileDigest(profile),
      jurisdiction: profile.jurisdictions.find((item) => item.key === "lilburn"),
      parcelIdentifier: "R5001 012",
      propertyId: null,
      outputDir: path.join(root, "harvest"),
      jobId: "job-1",
      resume: false,
      clock: () => 0,
    });
    expect(harvested.status).toMatchObject({ status: "done", permitCount: 2, detailComplete: true });

    const identityDir = path.join(root, "county-group");
    const groups = { seed: "bafkreiseedfixture", propertyImprovement: "bafkreiimprovementfixture" };
    const data = path.join(identityDir, "R6113_124", "data");
    await mkdir(data, { recursive: true });
    for (const name of ["parcel.json", "address.json", "relationship_address_parcel.json", "property.json", `${groups.seed}.json`]) {
      await writeFile(path.join(data, name), JSON.stringify({ fixture: name }));
    }
    const groupDir = path.join(root, "improvement-group");
    const result = await permitBulk([
      "improvement-group",
      "--bulk-dir", outDir,
      "--identity-dir", identityDir,
      "--out", groupDir,
      "--seed-group-cid", groups.seed,
      "--improvement-group-cid", groups.propertyImprovement,
    ]);
    expect(result).toMatchObject({ properties: 1, permits: 2, withoutIdentity: 7 });
    const file = async (name) => JSON.parse(await readFile(path.join(groupDir, "R6113_124", "data", name), "utf8"));
    // oldest first: the 2012 Accela record, then the 2026 weekly report record
    expect(await file("property_improvement_1.json")).toEqual({
      source_http_request: {
        method: "GET",
        url: "https://aca.example.test/GWINNETT/Cap/CapDetail.aspx",
        multiValueQueryString: { Module: ["Building"], TabName: ["Building"], capID1: ["12BLD"], capID2: ["00000"], capID3: ["00010"], agencyCode: ["GWINNETT"] },
      },
      request_identifier: "BLD2012-00010",
      permit_number: "BLD2012-00010",
      improvement_type: "GeneralBuilding",
      improvement_status: "Completed",
      improvement_action: "Alteration",
      completion_date: null,
      contractor_type: null,
      permit_required: true,
      application_received_date: "2012-01-05",
    });
    expect(await file("property_improvement_2.json")).toMatchObject({ permit_number: "COMBLD2026-01450", permit_issue_date: "2026-03-03", improvement_status: "Permitted" });
    expect(await file("relationship_property_property_improvement_2.json")).toEqual({
      from: { "/": "./property.json" },
      to: { "/": "./property_improvement_2.json" },
    });
    expect(await file(`${groups.propertyImprovement}.json`)).toEqual({
      label: "Property Improvement",
      relationships: {
        property_has_property_improvement: [
          { "/": "./relationship_property_property_improvement_1.json" },
          { "/": "./relationship_property_property_improvement_2.json" },
        ],
      },
    });
    expect(await file("property.json")).toEqual({ fixture: "property.json" });
  });

  it("names its steps and refuses unknown optional sources", async () => {
    expect(await permitBulk(["steps", "--county", "gwinnett"])).toEqual({
      collect: ["weekly-reports", "county-accela", "lilburn", "peachtree-corners", "snellville", "county-septic"],
      parse: ["weekly-reports", "snellville"],
    });
    await expect(permitBulk(["snapshot", "--county", "gwinnett", "--source-dir", sourceDir, "--parcel-index", "x", "--out", root, "--include", "everything"])).rejects.toThrow(/Unknown optional source/);
    await expect(permitBulk(["steps", "--county", "nowhere"])).rejects.toThrow(/No bulk permit plan/);
  });
});
