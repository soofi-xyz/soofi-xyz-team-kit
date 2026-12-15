import { describe, expect, it } from "vitest";
import { landmarkColumns, landmarkTotal, landmarkWebFetcher, normalizeLandmarkRow } from "../src/mortgage/landmarkweb.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["sussex-de"];

const searchHtml = (total) => `
<table><thead><tr>
<th column="number" class="headerrow noicon numbercolumn">#</th>
<th column="eye" class="headerrow noicon eyecolumn"></th>
<th column="list" class="headerrow noicon listcolumn"></th>
<th column="status" class="headerrow statuscolumn printableColumn">Status</th>
<th class="headerrow hidden placeholdercolumn">&nbsp;</th>
<th column="directname" class="headerrow directnamecolumn printableColumn">Direct</th>
<th column="reversename" class="headerrow reversenamecolumn printableColumn">Indirect</th>
<th column="recorddate" class="headerrow recorddatecolumn printableColumn">Record Date</th>
<th column="documenttype" class="headerrow documenttypecolumn printableColumn">Doc Type</th>
<th column="booktype" class="headerrow booktypecolumn printableColumn">Book Type</th>
<th column="book" class="headerrow bookcolumn printableColumn">Book</th>
<th column="page" class="headerrow pagecolumn printableColumn">Page</th>
<th column="instrumentnumber" class="headerrow instrumentnumbercolumn printableColumn ">Doc #</th>
<th column="legal" class="headerrow legalcolumn printableColumn">Legal</th>
</tr></thead></table>
<script>"info": "<b " + (extra ? "class='extraRecords'" : "")  + ">Returned " + '_TOTAL_ records of ${total}</b>',</script>`;

const row = (n, date = "12/01/2026") => ({
  0: `nobreak_  ${n}`,
  5: "MCGEE RODNEY T<div class='nameSeperator'></div>MCGEE ANN",
  6: "CITIZENS BANK N A",
  7: `nobreak_${date}`,
  8: "nobreak_MTG-M",
  9: "M",
  10: "24503",
  11: "0152",
  12: `nobreak_202600004686${n}`,
  13: "133-6.00-36.01<div class='nameSeperator'></div>DH",
  DT_RowId: `doc_469092${n}_${n}`,
});

function fakeSite({ total = 2, rows = [row(1), row(2)] } = {}) {
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    let body = "<html>ok</html>";
    if (path.endsWith("/Search/DocumentTypeSearch")) body = searchHtml(total);
    if (path.endsWith("/Search/GetSearchResults")) {
      const p = new URLSearchParams(init.body);
      const start = Number(p.get("start"));
      body = JSON.stringify({ draw: p.get("draw"), recordsTotal: total, recordsFiltered: total, data: rows.slice(start, start + Number(p.get("length"))) });
    }
    return new Response(body, { status: 200 });
  };
  return fetchImpl;
}

describe("LandmarkWeb", () => {
  it("reads the columns in data order and the search's own total", () => {
    const cols = landmarkColumns(searchHtml(952));
    expect(cols.slice(4, 9)).toEqual(["", "directname", "reversename", "recorddate", "documenttype"]);
    expect(landmarkTotal(searchHtml(952))).toBe(952);
  });

  it("maps Direct to grantors and Indirect to grantees", () => {
    const r = normalizeLandmarkRow(row(1), landmarkColumns(searchHtml(1)), profile, "https://x/LandmarkWeb", "t");
    expect(r.requestIdentifier).toBe("sussex-de-rec:2026000046861");
    expect(r.grantors).toEqual(["MCGEE RODNEY T", "MCGEE ANN"]);
    expect(r.grantees).toEqual(["CITIZENS BANK N A"]);
    expect(r.recordDate).toBe("2026-12-01");
    expect(r.bookType).toBe("M");
    expect(r.legalDescriptions).toEqual(["133-6.00-36.01", "DH"]);
  });

  it("is complete when every row the site counted was read", async () => {
    const out = await landmarkWebFetcher({ baseUrl: "https://x/LandmarkWeb", docTypeIds: ["219"], profile, fetchImpl: fakeSite(), pageDelayMs: 0, pageSize: 1 })("20261201", "20261201");
    expect(out).toMatchObject({ complete: true, expected: 2 });
    expect(out.records).toHaveLength(2);
  });

  it("is not complete at the 2000-row cap or when rows are missing", async () => {
    const capped = await landmarkWebFetcher({ baseUrl: "https://x/LandmarkWeb", docTypeIds: ["219"], profile, fetchImpl: fakeSite({ total: 2000 }), pageDelayMs: 0 })("20261201", "20261201");
    expect(capped.complete).toBe(false);
    const short = await landmarkWebFetcher({ baseUrl: "https://x/LandmarkWeb", docTypeIds: ["219"], profile, fetchImpl: fakeSite({ total: 3 }), pageDelayMs: 0 })("20261201", "20261201");
    expect(short.complete).toBe(false);
  });

  it("is not complete when a row falls outside the window", async () => {
    const out = await landmarkWebFetcher({ baseUrl: "https://x/LandmarkWeb", docTypeIds: ["219"], profile, fetchImpl: fakeSite({ rows: [row(1), row(2, "11/30/2026")] }), pageDelayMs: 0 })("20261201", "20261201");
    expect(out.complete).toBe(false);
  });

  it("stops on a reCAPTCHA page", async () => {
    const fetchImpl = async () => new Response("<div class='g-recaptcha' data-sitekey='x'></div>", { status: 200 });
    await expect(landmarkWebFetcher({ baseUrl: "https://x/LandmarkWeb", docTypeIds: ["1"], profile, fetchImpl, pageDelayMs: 0 })("20261201", "20261201")).rejects.toThrow(/human check/);
  });
});
