import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BulkSourceIncomplete, main, prepareRows } from "../bin/permit-bulk.mjs";
import classify, {
  TARRANT_NOT_IMPROVEMENT_TERMS,
  tarrantImprovementStatus,
} from "../counties/tarrant/permits/classify.mjs";
import {
  ENERGOV_RESULT_WINDOW,
  fetchEnergovPermits,
  fetchEnergovPermitsByKeyword,
  readEnergovKeywordRows,
} from "../src/permits/bulk/energov-search.mjs";
import {
  fetchMygovLocations,
  matchMygovLocations,
  mygovStreetCore,
  parseSitusAddress,
  readMygovRows,
} from "../src/permits/bulk/mygov-locations.mjs";
import { BulkSourceStop } from "../src/permits/bulk/polite-fetch.mjs";
import { buildLinkedPermitSnapshot, preparedPermitRowSchema } from "../src/permits/bulk/snapshot.mjs";
import { energovPreparedRow, mygovPreparedRow, vendorIsoDate } from "../src/permits/bulk/vendor-rows.mjs";
import { createNotImprovementFilter } from "../src/permits/hygiene.mjs";
import { PermitHttpClient } from "../src/permits/http.mjs";

const noSleep = async () => {};

/** A fetch stand-in: `handler(url, init, n)` returns `{status, body, headers, url}`. */
function fakeClient(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ?? null, headers: init?.headers });
    const answer = await handler(String(url), init, calls.length);
    const response = new Response(answer.body ?? "", { status: answer.status ?? 200, headers: answer.headers ?? {} });
    Object.defineProperty(response, "url", { value: answer.url ?? String(url) });
    return response;
  };
  return { calls, client: new PermitHttpClient({ minimumDelayMs: 0, maxAttempts: 1, fetchImpl }) };
}

let dir;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "permit-vendors-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// Synthetic tenant: made-up streets, addresses, location ids and permit numbers.
const MYGOV_LOCATIONS = {
  "SAMPLE OAK": [
    { location_id: 501, address: "100 SAMPLE OAK DR, EXAMPLEVILLE, TX 70000" },
    { location_id: 502, address: "1000 SAMPLE OAK DR, EXAMPLEVILLE, TX 70000" },
    { location_id: 503, address: "200 SAMPLE OAK DR, EXAMPLEVILLE, TX 70000" },
  ],
};
const MYGOV_PROJECTS = {
  501: {
    projects: [
      { project_id: 9001, title: "Re-Roof Permit", status: "complete", code_id: "19-000001", date_created: "0000-00-00 00:00:00", date_completed: "2020-07-31 18:59:05", description: "" },
      { project_id: 9002, title: "Garage Sale Permit", status: "complete", code_id: "19-000002", date_created: "2019-05-01 08:00:00", date_completed: "2019-05-02 08:00:00" },
    ],
  },
  503: { projects: [{ project_id: 9003, title: "Fence Permit", status: "expired", code_id: "21-000003", date_created: "2021-03-04 10:00:00", date_completed: "2021-09-01 10:00:00" }] },
};

function mygovHandler({ cap = 100, streetRows } = {}) {
  return (url, init) => {
    const target = new URL(url);
    if (init?.method === "GET" || !init?.method) return { body: "<html>lookup</html>", headers: { "set-cookie": "ci_session=abc; path=/" } };
    const form = new URLSearchParams(init.body);
    if (target.pathname.endsWith("/getLookupResults")) {
      const query = form.get("address_search");
      if (streetRows && !/^\d/.test(query)) return { body: JSON.stringify(Array.from({ length: cap }, (_, i) => ({ location_id: 9000 + i, address: `${i} OTHER` }))) };
      const rows = (MYGOV_LOCATIONS[query.replace(/^\d+ /, "")] ?? []).filter((row) => !/^\d/.test(query) || row.address.startsWith(`${query.split(" ")[0]} `));
      return { body: JSON.stringify(rows) };
    }
    if (target.pathname === "/oac/home/getLocationModuleProjects") {
      return { body: JSON.stringify(MYGOV_PROJECTS[form.get("location_id")] ?? { projects: [] }) };
    }
    return { status: 404, body: "" };
  };
}

describe("MyGov location collector", () => {
  it("normalizes street names and matches a location to its house number", () => {
    expect(mygovStreetCore("N SAMPLE OAK DR")).toBe("SAMPLE OAK");
    expect(mygovStreetCore("COUNTY ROAD 1000 W")).toBe("COUNTY ROAD 1000");
    expect(parseSitusAddress("100A SAMPLE OAK DR")).toEqual({ number: "100", core: "SAMPLE OAK" });
    expect(parseSitusAddress("SAMPLE OAK DR")).toBeNull();
    const matched = matchMygovLocations(MYGOV_LOCATIONS["SAMPLE OAK"], { number: "100", core: "SAMPLE OAK" });
    expect(matched.map((row) => row.location_id)).toEqual([501]);
  });

  it("looks a street up once, fetches each matched location once, and resumes", async () => {
    const { calls, client } = fakeClient(mygovHandler());
    const addresses = ["100 SAMPLE OAK DR", "200 SAMPLE OAK DR", "300 SAMPLE OAK DR", "NO NUMBER RD"];
    const summary = await fetchMygovLocations({ tenant: "example_tx", addresses, outDir: dir, client, clock: () => 0 });
    expect(summary).toMatchObject({ addresses: 3, lookups: 3, locations: 2, projects: 3 });
    expect(calls[0]).toMatchObject({ method: "GET", url: "https://public.mygov.us/example_tx/lookup" });
    expect(calls.filter((call) => call.url.endsWith("/getLookupResults"))).toHaveLength(1);
    const projectCalls = calls.filter((call) => call.url.endsWith("/getLocationModuleProjects"));
    expect(projectCalls.map((call) => new URLSearchParams(call.body).get("location_id"))).toEqual(["501", "503"]);
    expect(new Headers(projectCalls[0].headers).get("cookie")).toContain("ci_session=abc");
    expect(new Headers(projectCalls[0].headers).get("user-agent")).not.toMatch(/Mozilla|Chrome/);
    const lookups = (await readFile(path.join(dir, "lookups.ndjson"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    expect(lookups.map((line) => [line.address, line.matchedLocationIds])).toEqual([
      ["100 SAMPLE OAK DR", ["501"]],
      ["200 SAMPLE OAK DR", ["503"]],
      ["300 SAMPLE OAK DR", []],
    ]);

    const again = await fetchMygovLocations({ tenant: "example_tx", addresses, outDir: dir, client });
    expect(again).toMatchObject({ skipped: 3, lookups: 0, locations: 0 });

    const rows = [];
    for await (const row of readMygovRows(dir)) rows.push(row);
    expect(rows.map((row) => row.project.code_id)).toEqual(["19-000001", "19-000002", "21-000003"]);
    expect(rows[0].request).toEqual({
      method: "POST",
      url: "https://public.mygov.us/oac/home/getLocationModuleProjects",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "module=pi&location_id=501",
    });
  });

  it("looks addresses up one by one on a street at the lookup cap", async () => {
    const { calls, client } = fakeClient(mygovHandler({ cap: 3, streetRows: true }));
    await fetchMygovLocations({ tenant: "example_tx", addresses: ["100 SAMPLE OAK DR"], outDir: dir, client, lookupCap: 3 });
    const queries = calls.filter((call) => call.url.endsWith("/getLookupResults")).map((call) => new URLSearchParams(call.body).get("address_search"));
    expect(queries).toEqual(["SAMPLE OAK", "100 SAMPLE OAK"]);
  });

  it("stops on a tenant that refuses an anonymous client", async () => {
    const { calls, client } = fakeClient(() => ({ status: 403, body: "Forbidden" }));
    await expect(
      fetchMygovLocations({ tenant: "example_tx", addresses: ["100 SAMPLE OAK DR"], outDir: dir, client, sleep: noSleep }),
    ).rejects.toBeInstanceOf(BulkSourceStop);
    expect(calls).toHaveLength(1);
    await expect(fetchMygovLocations({ tenant: "../x", addresses: [], outDir: dir, client })).rejects.toThrow(/Invalid MyGov tenant/);
  });
});

/** An EnerGov index of `total` hits per keyword, `pageSize` rows a page. */
function energovHandler(totals) {
  return (_url, init) => {
    const body = JSON.parse(init.body);
    const total = totals[body.Keyword] ?? 0;
    const start = (body.PageNumber - 1) * body.PageSize;
    const count = Math.max(0, Math.min(body.PageSize, total - start));
    const rows = Array.from({ length: count }, (_, i) => ({
      CaseId: `${body.Keyword || "all"}-${start + i}`,
      CaseNumber: `C-${start + i}`,
    }));
    if (body.Keyword === "SHARED") rows.forEach((row) => (row.CaseId = "dup-1"));
    return { body: JSON.stringify({ Success: true, Result: { TotalFound: total, EntityResults: rows } }) };
  };
}

describe("EnerGov result window", () => {
  const tenant = { baseUrl: "https://energov.example.gov/t/selfservice", tenantName: "t" };

  it("refuses to page a query past the result window instead of truncating it", async () => {
    const { calls, client } = fakeClient(energovHandler({ "": ENERGOV_RESULT_WINDOW + 1 }));
    const result = await fetchEnergovPermits({ ...tenant, outDir: dir, client });
    expect(result).toMatchObject({ complete: false, overWindow: true, rows: 0, total: 10_001 });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(await readFile(path.join(dir, "over-window.json"), "utf8"))).toMatchObject({ total: 10_001, resultWindow: 10_000 });
    // resumed: the stored refusal answers without a request
    expect(await fetchEnergovPermits({ ...tenant, outDir: dir, client })).toMatchObject({ overWindow: true });
    expect(calls).toHaveLength(1);
  });

  it("marks a query paged to its total complete", async () => {
    const { client } = fakeClient(energovHandler({ "": 3 }));
    expect(await fetchEnergovPermits({ ...tenant, outDir: dir, client, pageSize: 2 })).toMatchObject({ complete: true, rows: 3 });
    expect(JSON.parse(await readFile(path.join(dir, "DONE.json"), "utf8"))).toMatchObject({ total: 3, rows: 3 });
  });

  it("splits by keyword, falls back to addresses, and reports what is still over the window", async () => {
    const { calls, client } = fakeClient(
      energovHandler({ "OAK": 2, "MAPLE": 5, "1 MAPLE": 1, "2 MAPLE": 6, "ELM": 7, SHARED: 2 }),
    );
    const result = await fetchEnergovPermitsByKeyword({
      ...tenant,
      outDir: dir,
      client,
      pageSize: 10,
      resultWindow: 4,
      keywords: ["OAK", "MAPLE", "ELM", "SHARED"],
      fallback: (keyword) => (keyword === "MAPLE" ? ["1 MAPLE", "2 MAPLE"] : []),
    });
    expect(result.complete).toBe(false);
    expect(result.incomplete).toEqual([
      { keyword: "2 MAPLE", parent: "MAPLE", total: 6 },
      { keyword: "ELM", total: 7 },
    ]);
    expect(JSON.parse(calls[0].body)).toMatchObject({ Keyword: "OAK", ExactMatch: true });
    const rows = [];
    for await (const row of readEnergovKeywordRows(dir)) rows.push(row.entity.CaseId);
    // each case once, in keyword order; over-window keywords contribute nothing
    expect(rows).toEqual(["OAK-0", "OAK-1", "1 MAPLE-0", "dup-1"]);
  });

  it("makes the CLI exit with BulkSourceIncomplete when keywords remain over the window", async () => {
    const { client } = fakeClient(energovHandler({ "": ENERGOV_RESULT_WINDOW + 5 }));
    await expect(
      main(["collect", "--collector", "energov-search", "--base-url", tenant.baseUrl, "--tenant-name", "t", "--out", dir], { deps: { client } }),
    ).rejects.toBeInstanceOf(BulkSourceIncomplete);
  });
});

describe("vendor rows", () => {
  it("reads vendor dates and drops zero, impossible and pre-1900 dates", () => {
    expect(vendorIsoDate("2020-07-31 18:59:05")).toBe("2020-07-31");
    expect(vendorIsoDate("7/4/2021")).toBe("2021-07-04");
    expect(vendorIsoDate("0000-00-00 00:00:00")).toBeNull();
    expect(vendorIsoDate("2021-02-30")).toBeNull();
    expect(vendorIsoDate("1899-01-01")).toBeNull();
    expect(vendorIsoDate(null)).toBeNull();
  });

  it("maps an EnerGov entity, classifying its type and workclass together", () => {
    const request = { method: "POST", url: "https://energov.example.gov/t/selfservice/api/energov/search/search", json: { PageNumber: 1 } };
    const row = energovPreparedRow(
      {
        entity: {
          CaseId: "abc-1",
          CaseNumber: "BLD-21-0001",
          CaseType: "Residential Re-Roof",
          CaseWorkclass: "Replacement",
          CaseStatus: "Finaled",
          ApplyDate: "2021-01-02T00:00:00",
          IssueDate: "2021-01-05T00:00:00",
          FinalDate: "2021-02-01T00:00:00",
          CompleteDate: "2021-02-02T00:00:00",
          AddressDisplay: "100 SAMPLE OAK DR EXAMPLEVILLE TX 70000",
          Address: { PostalCode: "70000" },
          MainParcel: "00000001",
          ContactName: "never copied",
        },
        request,
      },
      { classify },
    );
    expect(preparedPermitRowSchema.parse(row)).toMatchObject({
      id: "abc-1",
      permitNumber: "BLD-21-0001",
      permitType: "Residential Re-Roof | Replacement",
      issued: "2021-01-05",
      applied: "2021-01-02",
      finaled: "2021-02-01",
      completed: "2021-02-02",
      parcel: "00000001",
      zip: "70000",
      sourceUrl: request.url,
      lexicon: { improvement_type: "Roofing", improvement_action: "Replacement", improvement_status: "Completed" },
    });
    expect(JSON.stringify(row)).not.toContain("never copied");
  });

  it("maps a MyGov project: completion date when complete, close date otherwise", () => {
    const request = { method: "POST", url: "https://public.mygov.us/oac/home/getLocationModuleProjects", body: "module=pi&location_id=501" };
    const location = { id: "501", address: "100 SAMPLE OAK DR, EXAMPLEVILLE, TX 70000" };
    const done = mygovPreparedRow({ project: MYGOV_PROJECTS[501].projects[0], location, request }, { classify });
    expect(preparedPermitRowSchema.parse(done)).toMatchObject({
      id: "9001",
      permitNumber: "19-000001",
      applied: null,
      completed: "2020-07-31",
      closed: null,
      address: location.address,
      lexicon: { improvement_type: "Roofing", improvement_action: "Replacement", improvement_status: "Completed" },
    });
    const expired = mygovPreparedRow({ project: MYGOV_PROJECTS[503].projects[0], location, request }, { classify });
    expect(expired).toMatchObject({ completed: null, closed: "2021-09-01", lexicon: { improvement_type: "Fencing", improvement_status: null } });
    expect(mygovPreparedRow({ project: MYGOV_PROJECTS[503].projects[0], location, request }).lexicon).toBeUndefined();
  });

  it("carries completion and close dates into the snapshot record", async () => {
    const request = { method: "POST", url: "https://public.mygov.us/oac/home/getLocationModuleProjects", body: "module=pi&location_id=501" };
    const location = { id: "501", address: "100 SAMPLE OAK DR" };
    const rows = [MYGOV_PROJECTS[501].projects[0], MYGOV_PROJECTS[503].projects[0]].map((project) =>
      mygovPreparedRow({ project, location, request }, { classify }),
    );
    await buildLinkedPermitSnapshot({
      countyKey: "sample",
      outDir: path.join(dir, "bulk"),
      parcels: [{ parcelIdentifier: "P-1", address: "100 SAMPLE OAK DR", zip: null, scope: "example-city" }],
      linkRules: ["parcel", "address"],
      sources: [{ sourceKey: "example-mygov", sourceSystem: "mygov", jurisdictionKey: "example-city", rows }],
      today: "2026-01-01",
      clock: () => 0,
    });
    const records = (await readFile(path.join(dir, "bulk", "example-city", "linked-permits.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records.map((record) => [record.completion_date, record.permit_close_date])).toEqual([
      ["2020-07-31", null],
      [null, "2021-09-01"],
    ]);
  });
});

describe("Tarrant classifier", () => {
  it("maps the published examples", () => {
    // As published: no type rule names "home", so Mansfield's "New Home Permit" has no type.
    expect(classify({ typeText: "New Home Permit", status: "complete", completed: true })).toEqual({
      improvement_type: null,
      improvement_action: "New",
      improvement_status: "Completed",
    });
    expect(classify({ typeText: "Building Residential: New Construction | Single Family", status: "Issued" })).toEqual({
      improvement_type: "ResidentialConstruction",
      improvement_action: "New",
      improvement_status: "Permitted",
    });
    expect(classify({ typeText: "Water Heater Replacement", status: "In Review" })).toMatchObject({
      improvement_type: "Plumbing",
      improvement_action: "Replacement",
      improvement_status: "Planned",
    });
    expect(classify({ typeText: "Irrigation Permit", status: "Void" })).toMatchObject({
      improvement_type: "LandscapeIrrigation",
      improvement_status: "Cancelled",
    });
    expect(classify({ typeText: "VALB", status: "Expired" })).toEqual({
      improvement_type: null,
      improvement_action: null,
      improvement_status: null,
    });
    expect(tarrantImprovementStatus(" Stop Work Order ")).toBe("OnHold");
  });

  it("filters the permit types the run excluded and keeps improvements", () => {
    const excluded = createNotImprovementFilter({ terms: TARRANT_NOT_IMPROVEMENT_TERMS });
    for (const permitType of [
      "Garage Sale Permit",
      "Rental Management | Rental Management",
      "Contractor Registration",
      "Temporary Sign Permit",
      "Sign - Temporary | Temporary",
      "Tent/Temp Structure | Tent/Temp Structure",
      "Fire Code Permit Receipts",
      "Misc Insp w/o a permit",
      "Certificate of Occupancy: Clean and Show | Clean and Show",
      "Mobile Vendor with Suppression Hoods",
      "Short Term Rental",
      "Annual Quadplex License Renewal | Quadplex Renewal",
    ]) {
      expect(excluded({ permitType }), permitType).not.toBeNull();
    }
    for (const permitType of ["Re-Roof Permit", "Fence Permit", "Building Residential: New Construction", "Patent Tile Repair"]) {
      expect(excluded({ permitType }), permitType).toBeNull();
    }
  });

  it("ships a plan template that names the classifier's terms and a source per harvested issuer", async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const tarrant = path.join(here, "..", "counties", "tarrant", "permits");
    const plan = JSON.parse(await readFile(path.join(tarrant, "plan.template.json"), "utf8"));
    const catalog = JSON.parse(await readFile(path.join(tarrant, "sources.json"), "utf8"));
    expect(plan.notImprovementTerms).toEqual([...TARRANT_NOT_IMPROVEMENT_TERMS]);
    const harvested = catalog.issuers.filter((issuer) => issuer.status === "harvested" && issuer.vendor !== "arcgis");
    expect(plan.sources.map((source) => source.jurisdictionKey).sort()).toEqual(harvested.map((issuer) => issuer.jurisdictionKey).sort());
    for (const issuer of catalog.issuers) {
      if (issuer.status === "blocked") expect(issuer.unblock?.length, issuer.jurisdictionKey).toBeGreaterThan(0);
    }
  });
});

describe("permit-bulk prepare", () => {
  it("writes schema-checked rows once per id with the county classifier", async () => {
    const { client } = fakeClient(mygovHandler());
    const raw = path.join(dir, "raw");
    await fetchMygovLocations({ tenant: "example_tx", addresses: ["100 SAMPLE OAK DR", "200 SAMPLE OAK DR"], outDir: raw, client });
    const out = path.join(dir, "rows", "example.ndjson");
    const here = path.dirname(fileURLToPath(import.meta.url));
    const result = await main([
      "prepare",
      "--vendor",
      "mygov",
      "--in",
      raw,
      "--out",
      out,
      "--classifier",
      path.join(here, "..", "counties", "tarrant", "permits", "classify.mjs"),
    ]);
    expect(result).toMatchObject({ rows: 3, duplicates: 0, classified: true });
    const rows = (await readFile(out, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    expect(rows.map((row) => row.lexicon.improvement_type)).toEqual(["Roofing", null, "Fencing"]);
    await writeFile(path.join(dir, "no-classifier.mjs"), "export const other = 1;\n");
    await expect(
      main(["prepare", "--vendor", "mygov", "--in", raw, "--out", out, "--classifier", path.join(dir, "no-classifier.mjs")]),
    ).rejects.toThrow(/no classify function/);
    await expect(prepareRows({ vendor: "nope", inDir: raw, outFile: out })).rejects.toThrow(/Unknown --vendor/);
  });
});
