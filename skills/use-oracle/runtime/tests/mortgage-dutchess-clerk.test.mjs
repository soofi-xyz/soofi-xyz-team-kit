import { describe, expect, it } from "vitest";
import { dutchessClerkFetcher, dutchessSearchUrl, parseDutchessResults } from "../src/mortgage/dutchess-clerk.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const BASE = "https://apps.dutchessny.gov/County-Clerk-Document-Search";
const profile = { county: "dutchess-ny", state: "NY", requestIdentifierPrefix: "dutchess-ny-clerk" };

const row = (party, doc, partyType = "Mortgagor", other = "HUDSON VALLEY FCU", date = "11/10/2026") =>
  `<tr><td>${party}</td><td></td><td></td><td>Mortgage</td><td>2026</td><td>${doc}</td><td></td><td></td><td>Washington</td><td>${partyType}</td><td>${date}</td><td></td><td>${other}</td><td></td></tr>`;
const page = (rows, totalPages) =>
  `<select name="x$DocumentCategoryList"></select><input type="hidden" name="ctl00$ctl00$InternetApplication_Body$WebApplication_Body$TotalPageCount" id="TotalPageCount" value="${totalPages}" /><table>${rows.join("")}</table>`;

const fakeFetch = (pages) => {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    const n = Number(new URL(url).searchParams.get("page"));
    return { ok: true, status: 200, text: async () => pages[n - 1] };
  };
  impl.calls = calls;
  return impl;
};
const fetcherFor = (pages) => {
  const fetchImpl = fakeFetch(pages);
  return { fetchImpl, fetcher: dutchessClerkFetcher({ baseUrl: BASE, profile, fetchImpl, callDelayMs: 0 }) };
};

describe("Dutchess clerk", () => {
  it("builds the page's own doubly encoded search URL", () => {
    expect(dutchessSearchUrl(BASE, { category: "1", type: "1", from: "11/10/2026", to: "11/10/2026", page: 2 })).toBe(
      `${BASE}/Search.aspx?q=doccats%3D1%26doctypes%3D1%26startdate%3D11%252F10%252F2026%26enddate%3D11%252F10%252F2026&page=2`,
    );
  });

  it("parses party rows and the page count", () => {
    const parsed = parseDutchessResults(page([row("BACHMAN GLORIA A", "2341")], 1));
    expect(parsed.totalPages).toBe(1);
    expect(parsed.rows[0]).toMatchObject({ party: "BACHMAN GLORIA A", year: "2026", docNumber: "2341", partyType: "Mortgagor", date: "2026-11-10" });
  });

  it("groups parties into one record per document, repeated rows once", async () => {
    const { fetcher } = fetcherFor([
      page(
        [
          row("A", "2341"),
          row("A", "2341"),
          row("HUDSON VALLEY FCU", "2341", "Mortgagee", "A"),
          row("B", "2342"),
        ],
        1,
      ),
    ]);
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 2 });
    expect(result.records[0]).toMatchObject({ instrumentNumber: "2026-2341", grantors: ["A"], grantees: ["HUDSON VALLEY FCU"] });
  });

  it("pages and requires full pages before the last", async () => {
    const full = Array.from({ length: 100 }, (_, i) => row(`P${i}`, String(1000 + i)));
    let { fetcher, fetchImpl } = fetcherFor([page(full, 2), page([row("Z", "9999")], 2)]);
    expect((await fetcher("20261110", "20261110")).expected).toBe(101);
    expect(fetchImpl.calls).toHaveLength(2);
    ({ fetcher } = fetcherFor([page(full.slice(1), 2), page([row("Z", "9999")], 2)]));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("splits when the page count changes or a row is outside the window", async () => {
    const full = Array.from({ length: 100 }, (_, i) => row(`P${i}`, String(1000 + i)));
    let { fetcher } = fetcherFor([page(full, 2), page([row("Z", "9999")], 3)]);
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = fetcherFor([page([row("A", "1", "Mortgagor", "X", "11/11/2026")], 1)]));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("refuses a page without a page count", async () => {
    const { fetcher } = fetcherFor(["<html>error</html>"]);
    await expect(fetcher("20261110", "20261110")).rejects.toThrow(/page count/);
  });

  it("has a Dutchess profile for new mortgages only", () => {
    expect(MORTGAGE_PROFILES["dutchess-ny"]).toMatchObject({ vendor: "dutchess-clerk", mortgageDocTypeCodes: ["Mortgage"] });
  });
});
