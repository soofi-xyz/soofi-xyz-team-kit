import { describe, expect, it } from "vitest";
import { blackMountainFetcher, parseBlackMountainResults } from "../src/mortgage/black-mountain.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "lincoln-mt", state: "MT", requestIdentifierPrefix: "lincoln-mt-recorder" };
const row = (num, { date = "11-10-2026", type = "MORTGAGE" } = {}) => `
                            <tr>
                            	<td class="docColumn"><a href="./bmsrdl.php?customer_id=188&doc_numb=${num}&func=webdoc2">${num}</td>
                                <td class="docColumn">11-09-2026</td>
                                <td class="docColumn">${date}</td>
                                <td class="docColumn">${type}</td>
                                <td class="docGrant">BEASLEY, JAMES M 
BEASLEY, KERRY L 
</td>
                                <td class="docGrant">FIRST MONTANA BANK, INC 
</td>
                                <td class="docGrant">427 NORTHWOOD MANOR 1 4 C
</td>
                            </tr>
                            <tr><td colspan="7"><hr /></td></tr>`;
const page = (rows) => `<div>Lincoln County | <span class="bold">Doc Search List</span></div><table><tr><th>Document #</th></tr>${rows.join("")}</table>`;

const fetcherFor = (listBody, listStatus = 500) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: new URL(url), headers: init.headers });
    const first = calls.length === 1;
    return {
      ok: first || listStatus < 400,
      status: first ? 200 : listStatus,
      text: async () => (first ? "<form>search</form>" : listBody),
      headers: new Headers(first ? { "set-cookie": "PHPSESSID=abc; path=/" } : {}),
    };
  };
  return { calls, fetcher: blackMountainFetcher({ customerId: 188, docTypes: [{ code: "30", label: "MORTGAGE" }], profile, fetchImpl, callDelayMs: 0 }) };
};

describe("Black Mountain", () => {
  it("parses one row per document", () => {
    expect(parseBlackMountainResults(page([row("323881")]))).toEqual([
      {
        docNumber: "323881", documentDate: "2026-11-09", receiptDate: "2026-11-10", docType: "MORTGAGE",
        grantors: ["BEASLEY, JAMES M", "BEASLEY, KERRY L"], grantees: ["FIRST MONTANA BANK, INC"], legal: "427 NORTHWOOD MANOR 1 4 C",
      },
    ]);
    expect(parseBlackMountainResults("<html>oops</html>")).toBeNull();
  });

  it("opens the form, keeps its cookie, and accepts the list's HTTP 500", async () => {
    const { fetcher, calls } = fetcherFor(page([row("1"), row("2")]));
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 2 });
    expect(calls[1].headers.cookie).toContain("PHPSESSID=abc");
    expect([calls[1].url.searchParams.get("DOC_TYPE"), calls[1].url.searchParams.get("LDSTARTDATE"), calls[1].url.searchParams.get("LDENDDATE")]).toEqual(["30", "11/10/2026", "11/10/2026"]);
    expect(result.records[0]).toMatchObject({ instrumentNumber: "1", recordDate: "2026-11-10", grantees: ["FIRST MONTANA BANK, INC"] });
  });

  it("throws on a 500 that is not a result list", async () => {
    const { fetcher } = fetcherFor("<html>Server Error</html>");
    await expect(fetcher("20261110", "20261110")).rejects.toThrow(/HTTP 500/);
  });

  it("splits on an out-of-window or other-type row, and on a very large answer", async () => {
    let { fetcher } = fetcherFor(page([row("1", { date: "11-11-2026" })]));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = fetcherFor(page([row("1", { type: "SAT/MORT" })])));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = fetcherFor(page(Array.from({ length: 900 }, (_, i) => row(String(1000 + i))))));
    expect((await fetcher("20261101", "20261130")).complete).toBe(false);
  });

  it("has a Lincoln MT profile with MORTGAGE only", () => {
    expect(MORTGAGE_PROFILES["lincoln-mt"]).toMatchObject({ vendor: "black-mountain", blackMountainCustomerId: 188, mortgageDocTypeCodes: ["30"] });
  });
});
