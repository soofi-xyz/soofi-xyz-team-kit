import { describe, expect, it } from "vitest";
import { bisGroupBoxes, bisKentuckyFetcher, bisRecordCount, bisRows } from "../src/mortgage/bis.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["fayette-ky"];
const form = `<form id="davidson_form"><input type="checkbox" name="instType[ALL]" value="ALL"/>
<input type="checkbox" name="instType[MORTGAGE]" value="MORTGAGE" checked/><input type="checkbox" name="instType[$k][MTG]" value="MTG"/></form>`;
const row = (id, date = "2026/12/01") => `<tr id="${id}" class="" onclick="changeBG('${id}');">
<td class="middle"></td><td id="${id}"> 11333/346 </td><td id="${id}"> ${date} </td>
<td id="${id}"> RENICK ANGEL A <br/><br/> RENICK DANIEL B <br/><br/> </td><td id="${id}"> FNB BANK INC <br/><br/> </td>
<td id="${id}"> MORTGAGE </td><td id="${id}"> PATCHEN WILKES TOWNHOMES<br> Lot 23 Section 1 <br> <br> </td>
<td> <a class="xrefLink" href="#">4231/621-020</a><br> </td><td> $358000.00 </td><td id="${id}"> <a href="#">PDF</a> </td></tr>`;
const result = (n, rows) => `<table><thead><tr><th>Book/Page</th></tr></thead><tbody>${rows.join("")}</tbody></table>
<script>$('#rec_total_index').append('- Record Count: ${n}');</script>`;

const site = (answers) => {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push(init);
      return { status: 200, headers: { getSetCookie: () => ["PHPSESSID=x; path=/"] }, text: async () => (init.method === "GET" ? form : answers.shift()) };
    },
  };
};
const opts = (fetchImpl) => ({ baseUrl: profile.baseUrl, docTypes: ["020", "024"], profile, fetchImpl, pageDelayMs: 0 });

describe("BIS Kentucky land records", () => {
  it("parses groups, count and rows", () => {
    expect(bisGroupBoxes(form)).toEqual([["instType[ALL]", "ALL"], ["instType[MORTGAGE]", "MORTGAGE"], ["instType[$k][MTG]", "MTG"]]);
    expect(bisRecordCount(result(44, []))).toBe(44);
    expect(bisRows(result(1, [row("202612010003")]))[0]).toEqual({
      instrument: "202612010003",
      book: "11333",
      page: "346",
      recordDate: "2026-12-01",
      grantors: ["RENICK ANGEL A", "RENICK DANIEL B"],
      grantees: ["FNB BANK INC"],
      docType: "MORTGAGE",
      legal: ["PATCHEN WILKES TOWNHOMES", "Lot 23 Section 1"],
      consideration: 358000,
    });
  });

  it("sends the date range, every group box and the types, and checks the count", async () => {
    const s = site([result(2, [row("1"), row("2")])]);
    const out = await bisKentuckyFetcher(opts(s.fetchImpl))("20261201", "20261201");
    expect(out).toMatchObject({ complete: true, expected: 2 });
    const body = new URLSearchParams(s.calls[1].body);
    expect(body.get("start_date")).toBe("12/01/2026");
    expect(body.get("instType[$k][MTG]")).toBe("MTG");
    expect(body.getAll("instDocType[$k][020]")).toEqual(["020"]);
  });

  it("is incomplete on a count mismatch, a row outside the window or the 1,000 cap", async () => {
    for (const html of [result(3, [row("1"), row("2")]), result(1, [row("1", "2026/12/02")]), result(1000, [row("1")])]) {
      const s = site([html]);
      expect((await bisKentuckyFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
    }
  });
});
