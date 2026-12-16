import { describe, expect, it } from "vitest";
import { edocPublicRecordsFetcher, isEdocMortgageType, parseEdocResults } from "../src/mortgage/edoc-public-records.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "coryell-tx", state: "TX", requestIdentifierPrefix: "coryell-tx-clerk" };
const BASE = "http://24.173.220.132/CoryellPublicRecords";
const FORM = `<form><input name="__RequestVerificationToken" type="hidden" value="tok1" /></form>`;
const row = (inst, party, name, type, date = "11/10/2026") => `<tr>
  <td>${inst}</td><td>${date}</td><td>0</td><td>0</td><td>${party}</td><td>${name}</td><td>${type}</td>
  <td>
LT 1 BL 3 WESTERN HILLS ESTATES REV 1 CC    </td><td>14</td>
  <td><a href="/CoryellPublicRecords/Home/ViewDetails?documentIndexingId=${inst}0" title="View Details"></a></td></tr>`;
const page = (docs, rows, p, pages, trs) =>
  `<h5>Search Results</h5><span>${docs} Documents</span> <span>${rows} Total Records</span>${pages ? ` <span>Page ${p} of ${pages}</span>` : ""}<table><tbody>${trs.join("")}</tbody></table>`;

const fetcherFor = (pages) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: new URLSearchParams(init.body ?? "") });
    const body = calls.length === 1 ? FORM : pages[calls.length - 2];
    return { ok: true, status: 200, text: async () => body, headers: new Headers() };
  };
  return { calls, fetcher: edocPublicRecordsFetcher({ baseUrl: BASE, profile, fetchImpl, callDelayMs: 0 }) };
};

describe("eDoc Public Records", () => {
  it("keeps new security instruments and drops follow-on papers", () => {
    for (const t of ["DEED OF TRUST", "PURCHASE MONEY D/T", "SUBORDINATE DEED OF TRUST", "HOME EQUITY SECURITY INSTRUMENT", "HOME EQUITY DEED/TRUST", "MECHANICS LIEN CONTRACT W/POWER OF SALE", "MORTGAGE"]) {
      expect(isEdocMortgageType(t)).toBe(true);
    }
    for (const t of ["RELEASE", "ASSIGNMENT", "MOD D/T", "RE-RECORD D/T", "COR D/T", "SUBORD D/T", "D/T SEC ASSUMP", "W/DEED & VENDOR/LIEN", "HOME EQUITY AFFIDAVIT & AGRMT", "SUBSTITUTE TRUSTEE DEED", "UCC 1 STANDARD"]) {
      expect(isEdocMortgageType(t)).toBe(false);
    }
  });

  it("parses the counts and one row per party", () => {
    const parsed = parseEdocResults(page(1, 2, 1, 1, [row("398668", "Grantor", "SMITH JOHN", "DEED OF TRUST"), row("398668", "Grantee", "SENTE MORTGAGE INC", "DEED OF TRUST")]));
    expect(parsed).toMatchObject({ documents: 1, rows: 2, page: 1, pages: 1 });
    expect(parsed.items[0]).toMatchObject({ instrument: "398668", date: "2026-11-10", docType: "DEED OF TRUST", pageCount: 14, detailId: "3986680" });
    expect(parseEdocResults("<html>error</html>")).toBeNull();
  });

  it("posts the window with an exclusive end, pages, groups parties and keeps mortgages", async () => {
    const { fetcher, calls } = fetcherFor([
      page(2, 3, 1, 2, [row("1", "Grantor", "SMITH JOHN", "DEED OF TRUST"), row("1", "Grantee", "BANK", "DEED OF TRUST")]),
      page(2, 3, 2, 2, [row("2", "Grantee", "SMITH JOHN", "WARRANTY DEED")]),
    ]);
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 1 });
    expect([calls[1].body.get("DateFrom"), calls[1].body.get("DateTo"), calls[1].body.get("__RequestVerificationToken")]).toEqual(["2026-11-10", "2026-11-11", "tok1"]);
    expect(calls[2].url).toBe(`${BASE}/Search/AdvancePagedSearch?page=2`);
    expect(result.records[0]).toMatchObject({ instrumentNumber: "1", grantors: ["SMITH JOHN"], grantees: ["BANK"], recordDate: "2026-11-10" });
  });

  it("is incomplete when rows or documents fall short of the site's counts, or a date is outside", async () => {
    let { fetcher } = fetcherFor([page(2, 2, 1, 1, [row("1", "Grantor", "A", "DEED OF TRUST"), row("1", "Grantee", "B", "DEED OF TRUST")])]);
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = fetcherFor([page(1, 1, 1, 1, [row("1", "Grantor", "A", "DEED OF TRUST", "11/11/2026")])]));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("accepts an empty day", async () => {
    const { fetcher } = fetcherFor([page(0, 0, 0, 0, [])]);
    expect(await fetcher("20261108", "20261108")).toMatchObject({ complete: true, expected: 0 });
  });

  it("has a Coryell profile", () => {
    expect(MORTGAGE_PROFILES["coryell-tx"]).toMatchObject({ vendor: "edoc-public-records", baseUrl: BASE });
  });
});
