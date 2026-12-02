import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  accelaDetailUrl,
  accelaSearchUrl,
  createAccelaCasePrefixCollector,
  finishedAccelaGridYears,
  parseAccelaDetailText,
  parseAccelaForm,
  parseAccelaGridRows,
  readAccelaDetailYear,
  readAccelaGridYear,
} from "../src/permits/bulk/accela-case-prefix.mjs";
import { fetchArcgisLayer, readArcgisLayerRows } from "../src/permits/bulk/arcgis-layer.mjs";
import { fetchDocumentList, waybackRawUrl } from "../src/permits/bulk/document-list.mjs";
import {
  energovPermitSearchBody,
  fetchEnergovPermits,
  readEnergovRows,
} from "../src/permits/bulk/energov-search.mjs";
import { BulkSourceStop, politeFetch } from "../src/permits/bulk/polite-fetch.mjs";
import { PermitHttpClient } from "../src/permits/http.mjs";

const FIXTURES = new URL("../fixtures/permits/bulk/", import.meta.url);
const noSleep = async () => {};

/** A fetch stand-in: `handler(url, init)` returns `{status, body, headers, url}`. */
function fakeClient(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ?? null, headers: init?.headers });
    const answer = await handler(String(url), init, calls.length);
    const response = new Response(answer.body ?? "", {
      status: answer.status ?? 200,
      headers: answer.headers ?? {},
    });
    Object.defineProperty(response, "url", { value: answer.url ?? String(url) });
    return response;
  };
  return { calls, client: new PermitHttpClient({ minimumDelayMs: 0, maxAttempts: 1, fetchImpl }) };
}

let dir;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "permit-bulk-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("polite fetch", () => {
  it("identifies itself as the runtime harvester, never as a browser", async () => {
    const { calls, client } = fakeClient(() => ({ body: "ok" }));
    await politeFetch(client, "https://example.test/a");
    const agent = new Headers(calls[0].headers).get("user-agent");
    expect(agent).toMatch(/^ElephantOraclePermitHarvester\//);
    expect(agent).not.toMatch(/Mozilla|Chrome|Safari/);
  });

  it("stops, without retrying, on a refusal, a login redirect or a challenge page", async () => {
    for (const answer of [
      { status: 403, body: "Forbidden" },
      { status: 200, body: "<html>login</html>", url: "https://example.test/Login.aspx?ReturnUrl=x" },
      { status: 200, body: '<div class="g-recaptcha"></div>' },
      { status: 503, body: "<title>Just a moment...</title>" },
    ]) {
      const { calls, client } = fakeClient(() => answer);
      await expect(politeFetch(client, "https://example.test/a", {}, { sleep: noSleep })).rejects.toBeInstanceOf(BulkSourceStop);
      expect(calls).toHaveLength(1);
    }
  });

  it("waits for Retry-After before the next attempt", async () => {
    const waits = [];
    const { calls, client } = fakeClient((_url, _init, n) =>
      n === 1 ? { status: 429, body: "slow down", headers: { "retry-after": "300" } } : { body: "ok" },
    );
    const result = await politeFetch(client, "https://example.test/a", {}, { sleep: async (ms) => waits.push(ms) });
    expect(result.text()).toBe("ok");
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([300_000]);
  });
});

describe("document list collector", () => {
  it("builds the scheme-less raw Internet Archive URL", () => {
    expect(waybackRawUrl("https://www.example.gov/static/pdf/2010_activity/bld20100104-08.pdf", "20190917142232")).toBe(
      "https://web.archive.org/web/20190917142232id_/www.example.gov/static/pdf/2010_activity/bld20100104-08.pdf",
    );
    expect(() => waybackRawUrl("https://www.example.gov/a.pdf", "2019")).toThrow(/timestamp/);
  });

  it("writes documents with receipts, marks archive copies, and resumes", async () => {
    const pdf = Buffer.from("%PDF-1.4 fixture");
    const { calls, client } = fakeClient((url) =>
      url.endsWith("missing.pdf") ? { status: 404, body: "gone" } : { body: pdf, headers: { "content-type": "application/pdf" } },
    );
    const entries = [
      { url: "https://www.example.gov/reports/week-1.pdf" },
      { originalUrl: "http://www.example.gov/old/week-0.pdf", waybackTimestamp: "20190917142232", cdxDigest: "ABC" },
      { url: "https://www.example.gov/reports/missing.pdf" },
    ];
    const first = await fetchDocumentList({ entries, outDir: dir, client, requirePdf: true, clock: () => 0 });
    expect(first).toMatchObject({ requested: 3, fetched: 2, missing: 1 });
    expect(calls.map((call) => call.url)).toEqual([
      "https://www.example.gov/reports/week-1.pdf",
      "https://web.archive.org/web/20190917142232id_/www.example.gov/old/week-0.pdf",
      "https://www.example.gov/reports/missing.pdf",
    ]);
    const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
    expect(manifest[0]).toMatchObject({ sourceRole: "primary", present: true, bytes: pdf.length, isPdf: true });
    expect(manifest[0].sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(manifest[1]).toMatchObject({
      sourceRole: "archived_copy",
      originalUrl: "http://www.example.gov/old/week-0.pdf",
      url: "https://web.archive.org/web/20190917142232id_/www.example.gov/old/week-0.pdf",
    });
    expect(manifest[2]).toMatchObject({ present: false, httpStatus: 404 });
    const second = await fetchDocumentList({ entries, outDir: dir, client, requirePdf: true });
    expect(second).toMatchObject({ skipped: 2, requested: 1 });
  });
});

describe("ArcGIS layer collector", () => {
  const layerUrl = "https://gis.example.gov/rest/services/Permits/MapServer/1";

  it("pages by offset, keeps the request with every row, and resumes", async () => {
    const pages = [
      { features: [{ attributes: { OBJECTID: 1, PIN: "6400 005" } }, { attributes: { OBJECTID: 2, PIN: "9999 999" } }], exceededTransferLimit: true },
      { features: [{ attributes: { OBJECTID: 3, PIN: "6113 123" } }] },
    ];
    const { calls, client } = fakeClient((url) => ({
      body: JSON.stringify(pages[Number(new URL(url).searchParams.get("resultOffset")) / 2]),
    }));
    const result = await fetchArcgisLayer({ layerUrl, outDir: dir, pageSize: 2, outFields: "OBJECTID,PIN", client });
    expect(result).toMatchObject({ pages: 2, rows: 3 });
    expect(new URL(calls[0].url).searchParams.get("orderByFields")).toBe("OBJECTID");
    const rows = [];
    for await (const row of readArcgisLayerRows(dir)) rows.push(row);
    expect(rows.map((row) => row.attributes.OBJECTID)).toEqual([1, 2, 3]);
    expect(rows[2].requestUrl).toBe(calls[1].url);
    await fetchArcgisLayer({ layerUrl, outDir: dir, pageSize: 2, outFields: "OBJECTID,PIN", client });
    expect(calls).toHaveLength(2);
  });

  it("stops when the service wants a token", async () => {
    const { client } = fakeClient(() => ({ body: JSON.stringify({ error: { code: 499, message: "Token Required" } }) }));
    await expect(fetchArcgisLayer({ layerUrl, outDir: dir, client })).rejects.toMatchObject({ code: "api_authorization" });
  });
});

describe("EnerGov search collector", () => {
  it("posts the public search body page by page and replays the request per row", async () => {
    const { calls, client } = fakeClient((_url, init) => {
      const page = JSON.parse(init.body).PageNumber;
      return {
        body: JSON.stringify({
          Success: true,
          Result: { TotalFound: 3, EntityResults: page === 1 ? [{ CaseNumber: "A" }, { CaseNumber: "B" }] : [{ CaseNumber: "C" }] },
        }),
      };
    });
    const result = await fetchEnergovPermits({
      baseUrl: "https://energov.example.gov/tenant/selfservice",
      tenantName: "tenant",
      outDir: dir,
      pageSize: 2,
      client,
    });
    expect(result).toMatchObject({ pages: 2, rows: 3, total: 3 });
    expect(calls[0].url).toBe("https://energov.example.gov/tenant/selfservice/api/energov/search/search");
    expect(JSON.parse(calls[0].body)).toMatchObject({ SearchModule: 1, FilterModule: 2, PageSize: 2, SortBy: "IssueDate" });
    expect(new Headers(calls[0].headers).get("tenantname")).toBe("tenant");
    const rows = [];
    for await (const row of readEnergovRows(dir)) rows.push(row);
    expect(rows.map((row) => row.entity.CaseNumber)).toEqual(["A", "B", "C"]);
    expect(rows[2].request).toMatchObject({ method: "POST", json: { PageNumber: 2, PageSize: 2 } });
    expect(energovPermitSearchBody({ pageSize: 5 }).PermitCriteria).toBeTypeOf("object");
  });

  it("treats a tenant that refuses scripted clients as blocked", async () => {
    const { calls, client } = fakeClient(() => ({ status: 403, body: "Forbidden" }));
    await expect(
      fetchEnergovPermits({ baseUrl: "https://energov.example.gov/t/selfservice", tenantName: "t", outDir: dir, client, sleep: noSleep }),
    ).rejects.toBeInstanceOf(BulkSourceStop);
    expect(calls).toHaveLength(1);
  });
});

describe("Accela case-prefix collector", () => {
  const agency = { baseUrl: "https://aca.example.test", agencyCode: "SAMPLEAGENCY", module: "Building" };
  const searchUrl = accelaSearchUrl(agency);

  it("parses the search form, the result grid and the record page", async () => {
    const grid = await readFile(new URL("accela-grid.html", FIXTURES), "utf8");
    expect(parseAccelaForm(grid)).toMatchObject({ __VIEWSTATE: "fixture-viewstate" });
    const rows = parseAccelaGridRows(grid, { origin: "https://aca.example.test" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      caseNumber: "BLD2012-00008",
      date: "01/03/2012",
      recordType: "Residential",
      status: "CO Issued",
      address: "2500 SAMPLE RIDGE RD, SAMPLETON ZZ 30519",
      capID1: "12BLD",
      capID3: "00207",
    });
    expect(accelaDetailUrl(agency, rows[0])).toBe(
      "https://aca.example.test/SAMPLEAGENCY/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=12BLD&capID2=00000&capID3=00207&agencyCode=SAMPLEAGENCY",
    );
    const detail = parseAccelaDetailText(await readFile(new URL("accela-detail.html", FIXTURES), "utf8"));
    expect(detail.caseNumber).toBe("BLD2012-00013");
    expect(detail.text).toContain("Parcel Number: | 6113 124");
    expect(detail.text).toContain("Type of Work: | Remodel");
    // applicant and owner blocks are never stored
    expect(detail.text).not.toMatch(/APPLICANT|OWNER|NOT KEPT/);
  });

  it("enumerates a year by prefix, stops after the miss limit, fetches selected details and resumes", async () => {
    const grid = await readFile(new URL("accela-grid.html", FIXTURES), "utf8");
    const detail = await readFile(new URL("accela-detail.html", FIXTURES), "utf8");
    const none = '<form><input type="hidden" name="__VIEWSTATE" value="v" /></form>Your search returned no results.';
    const { calls, client } = fakeClient((url, init) => {
      if (/CapDetail/.test(url)) return { body: detail };
      if (!init?.body) return { body: none.replace("Your search returned no results.", "") };
      const prefix = new URLSearchParams(init.body).get("ctl00$PlaceHolderMain$generalSearchForm$txtGSPermitNumber");
      return { body: prefix === "BLD2012-0000" ? grid : none };
    });
    const collector = createAccelaCasePrefixCollector({ ...agency, outDir: dir, client, sleep: noSleep, missStop: 3, batchPrefixes: 2, clock: () => 0 });
    const first = await collector.gridYear(2012);
    expect(first).toMatchObject({ year: 2012, rows: 2 });
    const searches = calls.filter((call) => call.method === "POST");
    // 0000 hits, then 0001-0003 empty: two batches of two prefixes
    expect(searches).toHaveLength(4);
    expect(new URLSearchParams(searches[0].body).get("__VIEWSTATE")).toBeTruthy();
    expect(searches.every((call) => call.url === searchUrl)).toBe(true);
    expect(await finishedAccelaGridYears(dir)).toEqual(["2012"]);
    const rows = await readAccelaGridYear(dir, 2012);
    expect(rows.map((row) => row.caseNumber)).toEqual(["BLD2012-00008", "BLD2012-00009"]);
    expect(rows[0].detailUrl).toContain("capID3=00207");

    await collector.detailYear(2012, { select: (row) => row.status === "CO Issued" });
    const details = await readAccelaDetailYear(dir, 2012);
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({ caseNumber: "BLD2012-00008", request: { method: "GET" } });
    expect(details[0].text).not.toMatch(/OWNER/);

    const before = calls.length;
    expect(await collector.gridYear(2012)).toMatchObject({ resumed: true });
    expect(await collector.detailYear(2012)).toMatchObject({ resumed: true });
    expect(calls).toHaveLength(before);
  });

  it("stops on a login redirect and leaves the year unfinished", async () => {
    const { client } = fakeClient(() => ({ body: "<html></html>", url: "https://aca.example.test/SAMPLEAGENCY/Login.aspx" }));
    const collector = createAccelaCasePrefixCollector({ ...agency, outDir: dir, client, sleep: noSleep });
    await expect(collector.gridYear(2012)).rejects.toBeInstanceOf(BulkSourceStop);
    expect(await finishedAccelaGridYears(dir)).toEqual([]);
  });

  it("refuses a delay under one second", () => {
    expect(() => createAccelaCasePrefixCollector({ ...agency, outDir: dir, minimumDelayMs: 500 })).toThrow(/at least 1 s/);
  });
});
