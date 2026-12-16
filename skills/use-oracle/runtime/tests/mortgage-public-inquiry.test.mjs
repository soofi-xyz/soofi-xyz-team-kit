import { describe, expect, it } from "vitest";
import { parsePublicInquiryResults, publicInquiryFetcher, publicInquiryFormFields } from "../src/mortgage/public-inquiry.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "gadsden-fl", state: "FL", requestIdentifierPrefix: "gadsden-fl-clerk" };
const BASE = "https://www.gadsdenclerk.com/PublicInquiry";
const NAME_PAGE = `<form><input type="hidden" name="__VIEWSTATE" value="v1" /><input name="ctl00$x$txtLastName" type="text" value="" /></form>`;
const DOC_PAGE = `<form><input type="hidden" name="__VIEWSTATE" value="v2" /><input name="ctl00$ContentPlaceHolder_DefaultContent$ctlSearchByDocType$txtStartDate" type="text" value="" /></form>`;
const row = (inst, date = "11/10/2026") =>
  `<tr><td><div class="SearchResultsGridItemParty"><img src="m.png">&nbsp;DAVILA, JOSE</div></td><td>MERS| UNIVERSITY BANK, </td><td>#991</td><td>375</td><td>16</td><td>${inst}</td><td>${date}</td><td>MORTGAGE</td><td>SEC 12 2 4</td></tr>`;
const answer = (count, rows) =>
  `|1|hiddenField|__VIEWSTATE|v3|<span id="ctl00_ContentPlaceHolder_DefaultContent_lblSearchResultsCount">${count}</span>&nbsp;Results` +
  `<script>$('.SearchResultsGridItemParty').each()</script><table id="ctl00_ContentPlaceHolder_DefaultContent_grdSearchResults"><tr><th>From Party</th></tr>${rows.join("")}</table>`;

const fetcherFor = (answers) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, body: new URLSearchParams(init.body ?? ""), headers: init.headers });
    const body = calls.length === 1 ? NAME_PAGE : calls.length === 2 ? DOC_PAGE : answers[calls.length - 3];
    return { ok: true, status: 200, text: async () => body, headers: new Headers() };
  };
  return { calls, fetcher: publicInquiryFetcher({ baseUrl: BASE, docTypes: ["68"], profile, fetchImpl, callDelayMs: 0 }) };
};

describe("Public Inquiry", () => {
  it("reads the site count and one row per document", () => {
    const { total, rows } = parsePublicInquiryResults(answer(1, [row("260007584")]));
    expect(total).toBe(1);
    expect(rows[0]).toEqual({
      grantors: ["DAVILA, JOSE"], grantees: ["MERS", "UNIVERSITY BANK,"], book: "991", page: "375", pageCount: 16,
      instrument: "260007584", date: "2026-11-10", docType: "MORTGAGE", legal: "SEC 12 2 4",
    });
  });

  it("collects hidden and text inputs", () => {
    expect(publicInquiryFormFields(DOC_PAGE)).toMatchObject({ __VIEWSTATE: "v2" });
  });

  it("opens the Document search, sends the day after as end date, and maps records", async () => {
    const { fetcher, calls } = fetcherFor([answer(2, [row("1"), row("2")])]);
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 2 });
    expect(calls[1].body.get("__EVENTTARGET")).toBe("ctl00$btnSearchDocument");
    const search = calls[2].body;
    expect(search.get("__VIEWSTATE")).toBe("v2");
    expect(search.get("ctl00$ContentPlaceHolder_DefaultContent$ctlSearchByDocType$txtStartDate")).toBe("11/10/2026");
    expect(search.get("ctl00$ContentPlaceHolder_DefaultContent$ctlSearchByDocType$txtEndDate")).toBe("11/11/2026");
    expect(calls[2].headers["x-microsoftajax"]).toBe("Delta=true");
    expect(result.records[0]).toMatchObject({ instrumentNumber: "1", recordDate: "2026-11-10", book: "991", bookType: "OR" });
  });

  it("treats a short grid or an out-of-window row as incomplete", async () => {
    let { fetcher } = fetcherFor([answer(3, [row("1"), row("2")])]);
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = fetcherFor([answer(1, [row("1", "11/11/2026")])]));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("accepts an empty day and throws without a count", async () => {
    let { fetcher } = fetcherFor([answer(0, [])]);
    expect(await fetcher("20261108", "20261108")).toMatchObject({ complete: true, expected: 0 });
    ({ fetcher } = fetcherFor(["<html>error</html>"]));
    await expect(fetcher("20261108", "20261108")).rejects.toThrow(/result count/);
  });

  it("has a Gadsden profile with the five mortgage types", () => {
    expect(MORTGAGE_PROFILES["gadsden-fl"]).toMatchObject({ vendor: "public-inquiry", mortgageDocTypeCodes: ["68", "217", "216", "222", "69"] });
  });
});
