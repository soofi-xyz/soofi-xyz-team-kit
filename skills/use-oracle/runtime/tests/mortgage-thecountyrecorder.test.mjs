import { describe, expect, it } from "vitest";
import { parseTcrResults, readDocumentGroups, selectedCounty, theCountyRecorderFetcher } from "../src/mortgage/thecountyrecorder.mjs";

const countyPicker = (selected) =>
  `<select name="ctl00$ctl00$MainContent$SelectCounty$ctl00$cboCounties"><option value="-1|"></option>` +
  ["18|COCHISE", "1|GRAHAM"].map((v) => `<option ${v === selected ? 'selected="selected" ' : ""}value="${v}">${v.split("|")[1]}</option>`).join("") +
  `</select>`;

const row = (id, date, type, names) =>
  `<tr class="results-data-row listitem-background-color2" valign="top"><td class="results-data-cell">1</td>` +
  `<td class="results-data-cell"><a class="sceAnchor" href="Document.aspx?DK=${id.replace("-", "")}">${id}</a></td>` +
  `<td class="results-data-cell">${date} 08:04:14 AM</td><td class="results-data-cell">${type}</td>` +
  `<td class="results-data-cell">${names.map((n) => `${n[0]}<br>`).join("")}</td><td class="results-data-cell">${names.map((n) => `${n[1]}<br>`).join("")}</td></tr>`;

const results = (total, rows, page = "1|1", pages = ["1|1"]) =>
  `<form><input type="hidden" name="__VIEWSTATE" value="vs" />${countyPicker("18|COCHISE")}Document Count: ${total}` +
  `<a id="MainContent_searchMainContent_ctl00_lnkNextPage" class="aspNetDisabled sceAnchor">Next Page</a>` +
  `<select name="ctl00$ctl00$MainContent$searchMainContent$ctl00$cboPage">${pages
    .map((p) => `<option ${p === page ? 'selected="selected" ' : ""}value="${p}">${p.split("|")[0]}</option>`)
    .join("")}</select>` +
  `<table class="Results"><tr class="results-header-row"><td>Item#</td></tr>${rows.join("")}</table></form>`;

const searchPage =
  `<form><input type="hidden" name="__VIEWSTATE" value="s" />${countyPicker("18|COCHISE")}` +
  `<input name="ctl00$ctl00$MainContent$searchMainContent$ctl00$tbDateStart" type="text" value="" />` +
  `<input name="ctl00$ctl00$MainContent$searchMainContent$ctl00$tbDateEnd" type="text" value="" />` +
  `<select name="ctl00$ctl00$MainContent$searchMainContent$ctl00$cboDocumentGroup"><option value="-1|"></option><option value="2|Deed">Deed</option><option value="6|Mortgage">Mortgage</option></select>` +
  `<input type="submit" name="ctl00$ctl00$MainContent$searchMainContent$ctl00$btnSearchDocuments" value="Execute Search" /></form>`;

const profile = { county: "cochise-az", state: "AZ", requestIdentifierPrefix: "cochise-az-rec" };

describe("theCountyRecorder", () => {
  it("reads the county picker and document groups", () => {
    expect(selectedCounty(searchPage)).toBe("18|COCHISE");
    expect(readDocumentGroups(searchPage)).toEqual([
      ["2|Deed", "Deed"],
      ["6|Mortgage", "Mortgage"],
    ]);
  });

  it("parses rows, roles, the count and the page picker", () => {
    const p = parseTcrResults(
      results(2, [row("2026-23339", "12-01-2026", "DEED OF TRUST", [["DOE, JANE", "Grantor"], ["FIRST BANK", "Grantee"], ["MERS", "Other"]])], "1|1", ["1|1", "2|2"]),
    );
    expect(p.total).toBe(2);
    expect(p.county).toBe("18|COCHISE");
    expect(p.pageValues).toEqual(["1|1", "2|2"]);
    expect(p.currentPage).toBe("1|1");
    expect(p.rows[0]).toEqual({
      documentId: "2026-23339",
      detailPath: "Document.aspx?DK=202623339",
      recordDate: "2026-12-01",
      type: "DEED OF TRUST",
      grantors: ["DOE, JANE"],
      grantees: ["FIRST BANK"],
      others: ["MERS (Other)"],
    });
  });

  it("accepts the disclaimer, pages through, checks the count and keeps only loan types", async () => {
    const calls = [];
    const page1 = results(3, [row("2026-1", "12-01-2026", "DEED OF TRUST", [["A", "Grantor"], ["B", "Grantee"]]), row("2026-2", "12-01-2026", "SUBORDINATION", [["C", "Grantor"]])], "1|1", ["1|1", "2|2"]);
    const page2 = results(3, [row("2026-3", "12-01-2026", "MORTGAGE", [["D", "Grantor"], ["E", "Grantee"]])], "2|2", ["1|1", "2|2"]);
    const fetchImpl = async (url, init) => {
      calls.push([init.method, url, init.body ?? ""]);
      const html = (body) => new Response(body, { status: 200 });
      const redirect = (to) => new Response("", { status: 302, headers: { location: to } });
      if (url.includes("Introduction.aspx?CK=18") && calls.length === 1) return redirect("/Disclaimer.aspx?RU=%2FIntroduction.aspx");
      if (url.includes("Disclaimer.aspx") && init.method === "GET")
        return html('<form><input type="hidden" name="__VIEWSTATE" value="d" /><input type="submit" name="x$btnAccept" value="Yes, I Accept" /></form>');
      if (url.includes("Disclaimer.aspx")) return redirect("/Introduction.aspx");
      if (url.endsWith("/Introduction.aspx")) return html(countyPicker("18|COCHISE"));
      if (url.includes("Introduction.aspx?CK=18")) return html(countyPicker("18|COCHISE"));
      if (url.endsWith("/Search.aspx") && init.method === "GET") return html(searchPage);
      if (url.endsWith("/Search.aspx")) return redirect("/Results.aspx");
      if (url.endsWith("/Results.aspx") && init.method === "GET") return html(page1);
      if (url.endsWith("/Results.aspx")) return html(page2);
      throw new Error(`unexpected ${url}`);
    };
    const fetchWindow = theCountyRecorderFetcher({ countyKey: 18, countyName: "COCHISE", typeNames: ["DEED OF TRUST", "MORTGAGE"], profile, fetchImpl, requestDelayMs: 0 });
    const out = await fetchWindow("20261201", "20261201");
    expect(out.complete).toBe(true);
    expect(out.siteCount).toBe(3);
    expect(out.expected).toBe(2);
    expect(out.records.map((r) => r.instrumentNumber)).toEqual(["2026-1", "2026-3"]);
    expect(out.records[0].requestIdentifier).toBe("cochise-az-rec:2026-1");
    const search = calls.find(([m, u]) => m === "POST" && u.endsWith("/Search.aspx"));
    expect(search[2]).toContain("tbDateStart=12%2F01%2F2026");
    expect(search[2]).toContain("cboDocumentGroup=6%7CMortgage");
    const pageCall = calls.find(([m, u]) => m === "POST" && u.endsWith("/Results.aspx"));
    expect(pageCall[2]).toContain("cboPage=2%7C2");
  });

  it("marks the window not ready when fewer documents were read than the site counts", async () => {
    const fetchImpl = async (url, init) => {
      if (url.includes("Introduction.aspx")) return new Response(countyPicker("18|COCHISE"));
      if (url.endsWith("/Search.aspx") && init.method === "GET") return new Response(searchPage);
      if (url.endsWith("/Search.aspx")) return new Response("", { status: 302, headers: { location: "/Results.aspx" } });
      return new Response(results(5, [row("2026-1", "12-01-2026", "DEED OF TRUST", [["A", "Grantor"]])]));
    };
    const fetchWindow = theCountyRecorderFetcher({ countyKey: 18, countyName: "COCHISE", typeNames: ["DEED OF TRUST"], profile, fetchImpl, requestDelayMs: 0 });
    expect(await fetchWindow("20261201", "20261201")).toMatchObject({ complete: false, expected: null, siteCount: 5 });
  });

  it("refuses the wrong county", async () => {
    const fetchImpl = async () => new Response(countyPicker("1|GRAHAM"));
    const fetchWindow = theCountyRecorderFetcher({ countyKey: 18, countyName: "COCHISE", typeNames: ["DEED OF TRUST"], profile, fetchImpl, requestDelayMs: 0 });
    await expect(fetchWindow("20261201", "20261201")).rejects.toThrow(/expected 18\|COCHISE/);
  });
});
