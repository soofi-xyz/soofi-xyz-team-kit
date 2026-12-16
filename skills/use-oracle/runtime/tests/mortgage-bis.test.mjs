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

import { bisCarolinaFetcher, bisPartyRows } from "../src/mortgage/bis.mjs";

const nc = MORTGAGE_PROFILES["columbus-nc"];
const prow = (id, type, side, names, reverse, date = "20261201") => `<tr><td> <font class="invisibleText">${date}</font><br/>
<a href="#"> 12/01/2026&nbsp; </a> </td><td class="summary" id="${id}">RB 1426 301 &nbsp; </td><td class="summary" id="${id}">${type}&nbsp;</td>
<td class="summary" id="${id}"> LOT 11 &nbsp; </td><td class="summary" id="${id}"> ${side} &nbsp;</td>
<td class="summary" id="${id}">${names}&nbsp; </td><td class="summary" id="${id}">${reverse}&nbsp; </td><td></td></tr>`;
const ncResult = (n, rows) => `<table>${rows.join("")}</table><span>Record Count: ${n}</span>`;
const ncSite = (html) => {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push([url, init]);
      const isSearch = url.includes("content.php");
      return {
        status: 200,
        headers: { getSetCookie: () => ["PHPSESSID=x; path=/"], get: () => null },
        text: async () => (isSearch ? html : "<html>ok</html>"),
      };
    },
  };
};

describe("BIS Carolina layout", () => {
  it("reads party rows with dashed or plain hidden dates", () => {
    const rows = bisPartyRows(ncResult(2, [prow("1", "D/T", "GRANTOR", "SMITH JOHN", "BANK"), prow("2", "SAT", "Party 1", "A", "B", "2026-12-01")]));
    expect(rows.map((r) => [r.id, r.recordDate, r.docType, r.side])).toEqual([
      ["1", "2026-12-01", "D/T", "GRANTOR"],
      ["2", "2026-12-01", "SAT", "Party 1"],
    ]);
  });

  it("accepts the disclaimer once, checks the Record Count and keeps only the wanted types, one record per document", async () => {
    const s = ncSite(ncResult(3, [prow("1", "D/T", "GRANTOR", "SMITH JOHN", "BANK"), prow("1", "D/T", "GRANTEE", "BANK", "SMITH JOHN"), prow("2", "SAT", "GRANTOR", "A", "B")]));
    const out = await bisCarolinaFetcher({ baseUrl: nc.baseUrl, mode: "name", docTypeNames: ["D/T"], profile: nc, fetchImpl: s.fetchImpl, pageDelayMs: 0 })("20261201", "20261201");
    expect(out.complete).toBe(true);
    expect(out.records).toHaveLength(1);
    expect(out.records[0]).toMatchObject({ grantors: ["SMITH JOHN"], grantees: ["BANK"], book: "1426", page: "301", bookType: "RB" });
    expect(new URLSearchParams(s.calls[1][1].body).get("Accept")).toBe("Accept");
    expect(new URLSearchParams(s.calls[2][1].body).get("searchType")).toBe("name");
  });

  it("is incomplete when the rows read differ from the Record Count", async () => {
    const s = ncSite(ncResult(4, [prow("1", "D/T", "GRANTOR", "A", "B")]));
    const out = await bisCarolinaFetcher({ baseUrl: nc.baseUrl, mode: "name", docTypeNames: ["D/T"], profile: nc, fetchImpl: s.fetchImpl, pageDelayMs: 0 })("20261201", "20261201");
    expect(out.complete).toBe(false);
  });
});
