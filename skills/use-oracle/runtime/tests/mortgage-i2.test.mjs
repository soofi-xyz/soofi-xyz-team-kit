import { describe, expect, it } from "vitest";
import { i2CertifiedThrough, parseDelta, parseI2Detail, parseI2Results, readI2Form } from "../src/mortgage/i2.mjs";

const resultsPage = `
<span>Real Property Date Search DateRange: From: 12/1/2026 Thru:12/1/2026 Document Type: MORTGAGE ( Total: 0.03 seconds, 29 rows)</span>
<table id="DocList1_GridView_Document">
<tr class="DataGridHeader"><th>File Date</th></tr>
<tr class="DataGridRow">
<td><a id="x" href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl02$ButtonRow_File Date_0&#39;,&#39;&#39;)">12/1/2026</a></td>
<td><a href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl02$ButtonRow_Book/Vol/Page_0&#39;,&#39;&#39;)">RE/14536/80</a></td>
<td><a href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl02$ButtonRow_Type Desc._0&#39;,&#39;&#39;)">MORTGAGE</a></td>
<td><a href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl02$ButtonRow_Doc #_0&#39;,&#39;&#39;)">548462</a></td>
</tr>
<tr class="DataGridAlternatingRow">
<td><a href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl03$ButtonRow_File Date_1&#39;,&#39;&#39;)">12/1/2026</a></td>
<td><a href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl03$ButtonRow_Book/Vol/Page_1&#39;,&#39;&#39;)">RE/14536/97</a></td>
<td><a href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl03$ButtonRow_Type Desc._1&#39;,&#39;&#39;)">MORTGAGE</a></td>
<td><a href="javascript:__doPostBack(&#39;DocList1$GridView_Document$ctl03$ButtonRow_Doc #_1&#39;,&#39;&#39;)">548477</a></td>
</tr>
</table>`;

const detailPanel = `
<table id="DocDetails1_GridView_Details"><tr class="DataGridHeader"><th scope="col">Doc #</th><th scope="col">Description</th><th scope="col">File Date</th><th scope="col">Rec Time</th><th scope="col">Type Desc.</th><th scope="col"># of Pgs.</th><th scope="col">Book/Page</th><th scope="col">Doc. Status</th><th scope="col">Instr. Date</th></tr>
<tr class="DataGridRow"><td>548462</td><td>54107432 Pdc-1</td><td>12/01/2026</td><td>8:50AM</td><td>MORTGAGE</td><td>10</td><td>RE/14536/80</td><td>Verified/Certified</td><td>09/11/2026</td></tr></table>
<table id="DocDetails1_GridView_GrantorGrantee">
<tr class="DataGridRow"><td><a href="#">NARCAVAGE TIMOTHY </a></td><td>Grantor</td></tr>
<tr class="DataGridAlternatingRow"><td><a href="#">NAVY FEDERAL CREDIT UNION </a></td><td>Grantee</td></tr>
</table>`;

describe("I2 (Avenu 20/20 Perfect Vision)", () => {
  it("reads the site's own row count and each row", () => {
    const r = parseI2Results(resultsPage);
    expect(r.total).toBe(29);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({
      docNumber: "548462",
      recordDate: "2026-12-01",
      bookPage: "RE/14536/80",
      docType: "MORTGAGE",
      target: "DocList1$GridView_Document$ctl02$ButtonRow_Doc #_0",
    });
  });

  it("reports an unknown total as null, so the window is never called complete", () => {
    expect(parseI2Results("<html>search form only</html>").total).toBeNull();
  });

  it("reads one document's detail: parties, pages, book/page, instrument date", () => {
    expect(parseI2Detail(detailPanel)).toEqual({
      docNumber: "548462",
      pageCount: 10,
      bookPage: "RE/14536/80",
      instrumentDate: "2026-09-11",
      status: "Verified/Certified",
      grantors: ["NARCAVAGE TIMOTHY"],
      grantees: ["NAVY FEDERAL CREDIT UNION"],
      properties: "",
    });
    expect(parseI2Detail("<div>no detail</div>")).toBeNull();
  });

  it("splits a partial-page response into its pieces", () => {
    const text = "5|hiddenField|__VIEWSTATE|abcde|3|updatePanel|DocList1_UpdatePanel|<b>|";
    expect(parseDelta(text)).toEqual([
      { type: "hiddenField", id: "__VIEWSTATE", content: "abcde" },
      { type: "updatePanel", id: "DocList1_UpdatePanel", content: "<b>" },
    ]);
  });

  it("posts what a browser posts: inputs, checked boxes, chosen options; no buttons", () => {
    const form = readI2Form(`
      <input type="hidden" name="__VIEWSTATE" value="v1" />
      <input type="checkbox" name="Opt$On" checked="checked" />
      <input type="checkbox" name="Opt$Off" />
      <input type="submit" name="Btn" value="Search" />
      <select name="Pick"><option value="a">A</option><option selected="selected" value="b">B</option></select>`);
    expect(form).toEqual([
      ["__VIEWSTATE", "v1"],
      ["Opt$On", "on"],
      ["Pick", "b"],
    ]);
  });

  it("reads an explicit zero-hit answer as 0, and the certified-through date", () => {
    expect(parseI2Results('<span id="MessageBoxCtrl1_ErrorLabel1">Search criteria resulted in 0 hits. Please verify</span>').total).toBe(0);
    expect(i2CertifiedThrough("<span>, Certified Date Range: 01/01/1984 thru 11/15/2026, Last Recorded</span>")).toBe("2026-11-15");
    expect(i2CertifiedThrough("<span>no range</span>")).toBeNull();
  });
});

describe("I2 offices that label the number column Instrument #", () => {
  it("reads rows and details keyed by Instrument #", () => {
    const page = resultsPage.replaceAll("ButtonRow_Doc #_", "ButtonRow_Instrument #_");
    expect(parseI2Results(page).rows.map((r) => r.docNumber)).toEqual(["548462", "548477"]);
    const detail = detailPanel.replace("<th scope=\"col\">Doc #</th>", "<th scope=\"col\">Instrument #</th>");
    expect(parseI2Detail(detail)?.docNumber).toBe("548462");
    expect(parseI2Detail(detail)?.instrumentDate).toBe("2026-09-11");
  });
});
