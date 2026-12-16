import { describe, expect, it } from "vitest";
import { cogovFetcher, parseCogovResults } from "../src/mortgage/dci-cogov.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "canadian-ok", state: "OK", requestIdentifierPrefix: "canadian-ok-clerk" };
const BASE = "https://search.cogov.net/Okcana";

const doc = (id, num, { file = "11-10-2026 08:06:07 AM", type = "M" } = {}) =>
  `<tr id="a${id}"><td></td><td class="docNum">${num}</td><td>RB-6324</td><td>795</td><td>15</td><td>${file}</td><td>${type}</td><td>11-09-2026</td><td></td><td>15,500.00</td></tr>` +
  `<tr id="b${id}"><td colspan="10"><table class="subtables"><tbody><tr><td><table class="grantor"><tbody><tr><td>Modglin, Aaron</td></tr><tr><td>Modglin, Aaron Lee &amp; Michelle</td></tr></tbody></table></td>` +
  `<td><table class="grantee"><tbody><tr><td>Employees Federal Credit Union</td></tr></tbody></table></td><td></td>` +
  `<td><table class="landsubd"><tbody><tr><td>12</td><td>2</td><td>Autumn Chase</td></tr></tbody></table></td><td></td><td></td></tr></tbody></table></td></tr>`;
const page = (docs) => `<span id="duration">76</span><table class="recbase"><thead></thead><tbody>${docs.join("")}</tbody></table>`;

const fetcherFor = (pages, docTypes = ["M"]) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = new URLSearchParams(init.body);
    calls.push(body);
    return { ok: true, status: 200, text: async () => pages[body.get("instrtype_t")] };
  };
  return { calls, fetcher: cogovFetcher({ baseUrl: BASE, docTypes, profile, fetchImpl, callDelayMs: 0 }) };
};

describe("Dimensional Concepts cogov", () => {
  it("parses documents with parties, legal and amount", () => {
    const [d] = parseCogovResults(page([doc("4359403", "R-2026-29083")]));
    expect(d).toEqual({
      id: "4359403",
      docNumber: "R-2026-29083",
      book: "RB-6324",
      page: "795",
      pageCount: 15,
      fileDate: "2026-11-10",
      instrType: "M",
      instrDate: "2026-11-09",
      amount: 15500,
      grantors: ["Modglin, Aaron", "Modglin, Aaron Lee & Michelle"],
      grantees: ["Employees Federal Credit Union"],
      legal: ["Autumn Chase BLOCK 2 LOT 12"],
    });
  });

  it("reads 'No records found.' as an empty day and anything else as an error", () => {
    expect(parseCogovResults("<div>0 No records found.</div>")).toEqual([]);
    expect(parseCogovResults("<html>Server Error</html>")).toBeNull();
  });

  it("posts the type and file dates and maps records", async () => {
    const { fetcher, calls } = fetcherFor({ M: page([doc("1", "R-2026-1"), doc("2", "R-2026-2")]) });
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 2 });
    expect(result.records[0]).toMatchObject({ instrumentNumber: "R-2026-1", book: "6324", bookType: "RB", consideration: 15500, recordDate: "2026-11-10" });
    expect([calls[0].get("instrtype_t"), calls[0].get("filedate_lo_d"), calls[0].get("filedate_hi_d")]).toEqual(["M", "11/10/2026", "11/10/2026"]);
  });

  it("splits a window with a row filed outside it or of another type", async () => {
    let { fetcher } = fetcherFor({ M: page([doc("1", "R-2026-1", { file: "11-11-2026 08:00:00 AM" })]) });
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = fetcherFor({ M: page([doc("1", "R-2026-1", { type: "AM" })]) }));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("throws on an answer that is not a result page", async () => {
    const { fetcher } = fetcherFor({ M: "<html>oops</html>" });
    await expect(fetcher("20261110", "20261110")).rejects.toThrow(/without a result table/);
  });

  it("has a Canadian profile with Mortgage only", () => {
    expect(MORTGAGE_PROFILES["canadian-ok"]).toMatchObject({ vendor: "dci-cogov", mortgageDocTypeCodes: ["M"] });
  });
});
