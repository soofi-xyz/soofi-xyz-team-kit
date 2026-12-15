import { describe, expect, it } from "vitest";
import { helionFetcher, helionToken, parseHelionDetails, parseHelionResults } from "../src/mortgage/helion.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const newRow = (doc, date, type = "DEED OF TRUST") => `<div class="table search-result">
 <a aria-label="2026 dash ${doc}" class="recording-link" href="/DigitalResearchRoomPublic/Document/Details?year=2026&amp;document=${doc}" title="View Document Details">2026-00${doc}</a>
 <p><strong class="bold-light">Date Recorded:</strong>
 ${date} 10:19 AM</p>
 <p><strong class="bold-light">Doc Type:</strong> ${type}</p>
 <li class="result-subline"><strong class="bold-light">DIRECT:</strong> HUMPHREY, ALAN</li>
 <li class="result-subline"><strong class="bold-light">INDIRECT:</strong> LIBERTY 1 LENDING INC</li>
</div>`;
const oldRow = (doc, date) => `<div class="table search-result">
 <a class="recording-link" href="/DigitalResearchRoom/Document/Details?year=2026&amp;document=${doc}" title="View Document Details">2026-${doc}</a>
 <span class="inline margin-right"><span class="bold-light">Date Recorded:</span>
 ${date} 10:38 AM</span>
 <span class="inline margin-right"><span class="bold-light">Doc Type: </span>
 <span>DEED OF TRUST</span></span>
 <div class="result-subline"><span class="bold-light">DIRECT:</span>
 JEAKINS, SHANE</div>
 <div class="result-subline"><span class="bold-light">INDIRECT:</span>
 FAIRWAY INDEPENDENT MORTGAGE CORPORATION</div>
</div>`;
const page = (total, rows, searchId = "288031") =>
  `<h1>${total} Results Found</h1><input type="hidden" name="SearchId" value="${searchId}" id="searchId" />` +
  `<input name="__RequestVerificationToken" type="hidden" value="tok" />${rows.join("")}`;
const newDetails = `<span class="recording-link label-document-number" aria-label="2026 dash 1162)">2026-001162</span>
<p class="font-size-h5">Recording Date</p></div><div><p class="flex-container"><span>12/01/2026 10:19:02 AM</span>
<p class="font-size-h5">Document Type</p></div><div><p>DEED OF TRUST</p></div>
<h4 class="header-h5 bold-dark-text">DIRECT</h4><ul class="list-unstyled"><li>HUMPHREY, ALAN</li><li>HUMPHREY, LANETTE</li></ul></div>
<div><h4 class="header-h5 bold-dark-text">INDIRECT</h4><ul class="list-unstyled"><li>LIBERTY 1 LENDING INC</li></ul></div>`;
const oldDetails = `<label class="recording-link label-document-number" style="top:1px;">
    <span>2026-412815</span></label>
<label class="col-xs-12">Recording Date</label><p class="col-xs-12">
    12/01/2026 11:11:03 AM</p>
<label class="col-xs-12">Document Type</label><ul id="document-type-list"><li>DEED OF TRUST</li></ul></div>
<label>DIRECT</label><p>CHILSON, DALE C</p><p>CHILSON, LORI A</p></div>
<div class="column"><label>INDIRECT</label><p>CARRINGTON MORTGAGE SERVICES LLC</p></div>`;

describe("Helion pages", () => {
  it("reads the token", () => {
    expect(helionToken('<input name="__RequestVerificationToken" type="hidden" value="abc" />')).toBe("abc");
  });

  it("reads the newer results layout", () => {
    const r = parseHelionResults(page(2, [newRow("1162", "12/01/2026"), newRow("1161", "12/01/2026", "RECONVEYANCE")]));
    expect(r.total).toBe(2);
    expect(r.searchId).toBe("288031");
    expect(r.rows[0]).toMatchObject({ year: "2026", document: "1162", number: "2026-001162", recorded: "2026-12-01", docType: "DEED OF TRUST", direct: ["HUMPHREY, ALAN"], indirect: ["LIBERTY 1 LENDING INC"] });
    expect(r.rows[1].docType).toBe("RECONVEYANCE");
  });

  it("reads the older results layout", () => {
    const html = `<span>2 Results Found</span><input type="hidden" value="299376" name="SearchId"/>${oldRow("412632", "11/02/2026")}`;
    const r = parseHelionResults(html);
    expect(r).toMatchObject({ total: 2, searchId: "299376" });
    expect(r.rows[0]).toMatchObject({ number: "2026-412632", recorded: "2026-11-02", docType: "DEED OF TRUST", direct: ["JEAKINS, SHANE"], indirect: ["FAIRWAY INDEPENDENT MORTGAGE CORPORATION"] });
  });

  it("reads 'No matching results found' as zero", () => {
    expect(parseHelionResults("<div>Error</div><p>No matching results found</p>").total).toBe(0);
  });

  it("reads both details layouts (a one-result search redirects there)", () => {
    expect(parseHelionDetails("https://x/DigitalResearchRoomPublic/Document/Details?year=2026&document=1162", newDetails)).toEqual({
      year: "2026", document: "1162", number: "2026-001162", recorded: "2026-12-01", docType: "DEED OF TRUST",
      direct: ["HUMPHREY, ALAN", "HUMPHREY, LANETTE"], indirect: ["LIBERTY 1 LENDING INC"],
    });
    expect(parseHelionDetails("https://x/DigitalResearchRoom/Document/Details?year=2026&document=412815", oldDetails)).toMatchObject({
      number: "2026-412815", recorded: "2026-12-01", docType: "DEED OF TRUST", direct: ["CHILSON, DALE C", "CHILSON, LORI A"],
    });
    expect(parseHelionDetails("https://x/DigitalResearchRoom/?mode=Advanced", page(0, []))).toBeNull();
  });
});

/** A small fake Helion site: disclaimer, advanced form, search, next page. */
const fakeSite = (bySubtype) => {
  const headers = (loc) => ({ get: (n) => (n === "location" ? loc ?? null : null), getSetCookie: () => [] });
  return async (url, init) => {
    const u = new URL(String(url));
    const ok = (body) => ({ status: 200, headers: headers(), text: async () => body });
    if (u.pathname.endsWith("/Disclaimer")) return ok('<input name="__RequestVerificationToken" type="hidden" value="t" />');
    if (init.method === "GET") return ok('<input name="__RequestVerificationToken" type="hidden" value="t" /><form id="search-form">');
    const form = new URLSearchParams(init.body);
    if (u.pathname.endsWith("/NextResults")) {
      const rows = bySubtype[form.get("SearchId")] ?? [];
      const start = Number(form.get("Start")) - 1;
      return ok(page(rows.length, rows.slice(start, start + 50), form.get("SearchId")));
    }
    const rows = bySubtype[form.get("Criteria.Filter.SubtypeKey")] ?? [];
    if (rows.single) return { status: 302, headers: headers("/DigitalResearchRoomPublic/Document/Details?year=2026&document=1162") };
    return ok(rows.length ? page(rows.total ?? rows.length, rows.slice(0, 50), form.get("Criteria.Filter.SubtypeKey")) : "<p>No matching results found</p>");
  };
};
const withDetails = (site) => async (url, init) =>
  /Document\/Details/.test(String(url))
    ? { status: 200, headers: { get: () => null, getSetCookie: () => [] }, text: async () => newDetails }
    : site(url, init);

describe("Helion fetcher", () => {
  const profile = { county: "harney-or", state: "OR", requestIdentifierPrefix: "harney-or-rec" };
  const opts = (fetchImpl, searches) => ({
    baseUrl: "https://x.test/DigitalResearchRoomPublic",
    searches,
    profile,
    fetchImpl,
    pageDelayMs: 0,
    now: () => new Date("2026-12-15T00:00:00Z"),
  });

  it("reads every page of every subtype", async () => {
    const many = Array.from({ length: 60 }, (_, i) => newRow(String(2000 + i), "12/01/2026"));
    const site = fakeSite({ 18: many, 171: [newRow("3000", "12/01/2026", "MORTGAGE")] });
    const r = await helionFetcher(opts(site, [["Criteria.Filter.SubtypeKey", "18"], ["Criteria.Filter.SubtypeKey", "171"], ["Criteria.Filter.SubtypeKey", "31"]]))("20261201", "20261201");
    expect(r).toMatchObject({ complete: true, expected: 61 });
    expect(r.records[0]).toMatchObject({ requestIdentifier: "harney-or-rec:2026-002000", recordDate: "2026-12-01", source: { vendor: "helion", globalId: "2026-2000" } });
  });

  it("takes the one-result redirect to the details page", async () => {
    const one = [];
    one.single = true;
    const r = await helionFetcher(opts(withDetails(fakeSite({ 159: one })), [["Criteria.Filter.SubtypeKey", "159"]]))("20261201", "20261201");
    expect(r).toMatchObject({ complete: true, expected: 1 });
    expect(r.records[0]).toMatchObject({ instrumentNumber: "2026-001162", grantors: ["HUMPHREY, ALAN", "HUMPHREY, LANETTE"] });
  });

  it("is not complete when the site holds back rows", async () => {
    const rows = [newRow("1", "12/01/2026")];
    rows.total = 3;
    const r = await helionFetcher(opts(fakeSite({ 18: rows }), [["Criteria.Filter.SubtypeKey", "18"]]))("20261201", "20261201");
    expect(r.complete).toBe(false);
  });

  it("is not complete when a row is outside the window", async () => {
    const r = await helionFetcher(opts(fakeSite({ 18: [newRow("1", "11/30/2026")] }), [["Criteria.Filter.SubtypeKey", "18"]]))("20261201", "20261201");
    expect(r.complete).toBe(false);
  });

  it("keeps only named doc types on a whole-group search", async () => {
    const site = fakeSite({ "": [newRow("1", "12/01/2026"), newRow("2", "12/01/2026", "RECONVEYANCE")] });
    const r = await helionFetcher({ ...opts(site, [["Criteria.Filter.SubtypeKey", ""]]), keepDocTypes: ["deed of trust"] })("20261201", "20261201");
    expect(r.records.map((x) => x.instrumentNumber)).toEqual(["2026-001"]);
  });
});

describe("Helion profiles", () => {
  it("every Helion county searches its own subtype keys", () => {
    const list = Object.values(MORTGAGE_PROFILES).filter((p) => p.vendor === "helion");
    expect(list.length).toBe(12);
    for (const p of list) {
      expect(p.helionSubtypes.length).toBeGreaterThan(0);
      expect(p.mortgageDocTypeCodes).toEqual(p.helionSubtypes.map(([k]) => k));
      expect(["OR", "NV"]).toContain(p.state);
      expect(p.baseUrl).toMatch(/^https?:\/\//);
    }
  });
});
