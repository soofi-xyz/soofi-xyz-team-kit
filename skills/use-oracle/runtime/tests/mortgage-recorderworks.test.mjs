import { describe, expect, it } from "vitest";
import { parseRecorderWorksResults, readRecorderWorksTypes, recorderWorksFetcher } from "../src/mortgage/recorderworks.mjs";

const typeBox = (i, id, name) =>
  `<input name="ctl00$MainContent$MainMenu1$SearchByDocType1$DocumentTypes1$chType${i}" type="checkbox" id="MainContent_MainMenu1_SearchByDocType1_DocumentTypes1_chType${i}" class="grType" value="${id}" doctypename="${name}">`;
const home = typeBox(0, "391", "&amp; AGREEMENT") + typeBox(1, "1", "TRUST DEED") + typeBox(2, "30", "MORTGAGE");

const part = (type, grantors, grantees) =>
  `<div class='docTypeGrtGrteeContainer' style='border-bottom:1px dashed #ccc'><div class='GrtContainer' style='padding-left: 25px;'>${grantors
    .map((g) => `<p class='enableHighlight' >${g}</p>`)
    .join("")}</div><div class='GrteeContainer' style='padding-left: 25px;'>${grantees
    .map((g) => `<p class='enableHighlight'>${g}</p>`)
    .join("")}</div><div class='GrGrteeContainer' style='padding-left: 25px;'></div><div class='DocTypeContainer'><p class='enableHighlight'>${type}      </p></div></div>`;
const row = (n, number, date, parts) =>
  `<tr id="row${n}" class="searchResultRow"><td><span id="EntityTitleDocNum_docNumber" style="font-size:12px" class="enableHighlight">${number}</span>` +
  `<input name="EntityTitleDocNum$docId" type="hidden" id="EntityTitleDocNum_docId" class="EntityTitleDocId" value="9${n}" /></td>` +
  `<td id="docTypeGrtGrtee" colspan="4">${parts.join("")}</td><td id="recDate" class="enableHighlight">${date}</td><td id="numOfPages">12</td></tr>`;
const results = (total, rows, pages = []) =>
  `<span id="SearchResultsTitle1_resultCount" style="font-weight: bold;">${total}</span>  Result(s)` +
  pages.map((p) => `<td class="pagingCell" onclick="search.OnPage(&#39;${p}&#39;,&#39;.booking&#39;);">${p}</td>`).join("") +
  `<table>${rows.join("")}</table>`;

const profile = { county: "orange-ca", state: "CA", requestIdentifierPrefix: "orange-ca-rec" };

describe("RecorderWorks", () => {
  it("reads the type checkboxes", () => {
    expect(readRecorderWorksTypes(home)).toEqual([
      ["391", "& AGREEMENT"],
      ["1", "TRUST DEED"],
      ["30", "MORTGAGE"],
    ]);
  });

  it("parses the count, pager and one block per document type", () => {
    const p = parseRecorderWorksResults(
      results(21, [row(1, "2026000328491", "12/1/2026", [part("ASSIGNMENT RNT", ["ZYTRO LLC"], ["F2 FINANCE LLC"]), part("TRUST DEED", ["ZYTRO LLC"], ["F2 FINANCE LLC", "FIRST AMERICAN TITLE COMPANY TR"])])], [2]),
    );
    expect(p.total).toBe(21);
    expect(p.pages).toEqual([2]);
    expect(p.rows[0]).toEqual({
      documentNumber: "2026000328491",
      docId: "91",
      recordDate: "2026-12-01",
      pageCount: 12,
      parts: [
        { type: "ASSIGNMENT RNT", grantors: ["ZYTRO LLC"], grantees: ["F2 FINANCE LLC"] },
        { type: "TRUST DEED", grantors: ["ZYTRO LLC"], grantees: ["F2 FINANCE LLC", "FIRST AMERICAN TITLE COMPANY TR"] },
      ],
    });
  });

  it("posts the type ids, pages to the site's count and keeps the loan parties", async () => {
    const calls = [];
    const page1 = Array.from({ length: 20 }, (_, i) => row(i, `2026-${i}`, "12/1/2026", [part("TRUST DEED", [`B${i}`], [`L${i}`])]));
    const page2 = [row(20, "2026-20", "12/1/2026", [part("UCC - F S", ["X"], ["Y"]), part("MORTGAGE", ["B20"], ["L20"])])];
    const fetchImpl = async (url, init) => {
      calls.push([url, init.body ?? ""]);
      if (init.method === "GET") return new Response(home);
      if (url.endsWith("SearchHelpPresentor.aspx")) return new Response("");
      return new Response(String(init.body).startsWith("PageNum=2") ? results(21, page2, [1]) : results(21, page1, [2]));
    };
    const fetchWindow = recorderWorksFetcher({ baseUrl: "https://rw.example/RW", typeNames: ["TRUST DEED", "MORTGAGE"], profile, fetchImpl, requestDelayMs: 0 });
    const out = await fetchWindow("20261201", "20261201");
    expect(out).toMatchObject({ complete: true, expected: 21 });
    expect(out.records).toHaveLength(21);
    const last = out.records.find((r) => r.instrumentNumber === "2026-20");
    expect(last).toMatchObject({ docType: "MORTGAGE", grantors: ["B20"], grantees: ["L20"], otherDocTypes: ["UCC - F S"], requestIdentifier: "orange-ca-rec:2026-20" });
    expect(calls[2][1]).toContain("DocumentTypes=1%2C30%2C");
    expect(calls[2][1]).toContain("FromDate=12/01/2026");
    expect(calls[3][1]).toMatch(/^PageNum=2&/);
  });

  it("marks the window not ready when a document is missing", async () => {
    const fetchImpl = async (url, init) =>
      new Response(init.method === "GET" ? home : url.endsWith("SearchHelpPresentor.aspx") ? "" : results(2, [row(1, "2026-1", "12/1/2026", [part("TRUST DEED", ["A"], ["B"])])]));
    const fetchWindow = recorderWorksFetcher({ baseUrl: "https://rw.example/RW/", typeNames: ["TRUST DEED"], profile, fetchImpl, requestDelayMs: 0 });
    expect(await fetchWindow("20261201", "20261201")).toEqual({ records: [], complete: false, expected: null });
  });

  it("stops when a type is not offered", async () => {
    const fetchImpl = async () => new Response(home);
    const fetchWindow = recorderWorksFetcher({ baseUrl: "https://rw.example/RW/", typeNames: ["DEED OF TRUST"], profile, fetchImpl, requestDelayMs: 0 });
    await expect(fetchWindow("20261201", "20261201")).rejects.toThrow(/not offered/);
  });
});
