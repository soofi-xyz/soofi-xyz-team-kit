import { describe, expect, it } from "vitest";
import { greenwoodDocSearchFetcher, greenwoodSearchBody } from "../src/mortgage/greenwood-docsearch.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "greenwood-sc", state: "SC", requestIdentifierPrefix: "greenwood-sc-rod" };
const doc = (id, type = "Mortgage", recorded = "11/10/2026") => ({
  id, instrumentNumber: `2026000${id}`, bookPage: "3129-656", volume: "Mortgage", documentType: type,
  fromNames: [{ name: "Sprouse Amy A" }], toNames: [{ name: "Fairway Independent Mortgage Corporation" }, { name: "Mers" }],
  legalDescription: "Unit 12 Karlie Hill Townhouses Phase I", recorded, recordedTime: "9:50 AM", numPages: 16,
  imagePath: "Mortgages/PDF/3129/Mortgage-3129-0656.pdf", amount: "", related: [],
});
const answer = (totRec, details) => ({ totRec, errMsg: "", details });

const fetcherFor = (answers) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => answers[calls.length - 1] };
  };
  return { calls, fetcher: greenwoodDocSearchFetcher({ profile, fetchImpl, callDelayMs: 0 }) };
};

describe("Greenwood docsearch", () => {
  it("builds the page's own Mortgages-only Name search", () => {
    expect(greenwoodSearchBody("20261110", "20261111", 300)).toMatchObject({
      action: "getResults", searchType: "Name", txt: "", mortgages: true, deeds: false, plats: false, taxLiens: false,
      fromDate: "11/10/2026", toDate: "11/11/2026", offsetRows: 300, fetchRows: 300,
    });
  });

  it("reads every document, checks totRec, and keeps new mortgages", async () => {
    const { fetcher, calls } = fetcherFor([answer(3, [doc(1), doc(2, "Satisfaction"), doc(3, "Corrected Mortgage")])]);
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 1 });
    expect(calls[0].url).toBe("https://www.greenwoodsc.gov/docsearchrod/asp/webAPI");
    expect(result.records[0]).toMatchObject({
      instrumentNumber: "20260001", recordDate: "2026-11-10", book: "3129", page: "656", pageCount: 16,
      grantors: ["Sprouse Amy A"], grantees: ["Fairway Independent Mortgage Corporation", "Mers"],
    });
    expect(result.records[0].source.imageUrl).toBe("https://www.greenwoodsc.gov/ClerkOfCourtHome/Mortgages/PDF/3129/Mortgage-3129-0656.pdf");
  });

  it("pages by offsetRows until totRec documents are read", async () => {
    const first = Array.from({ length: 300 }, (_, i) => doc(i + 1, "Satisfaction"));
    const { fetcher, calls } = fetcherFor([answer(301, first), answer(301, [doc(999)])]);
    const result = await fetcher("20261101", "20261130");
    expect(result).toMatchObject({ complete: true, expected: 1 });
    expect(calls.map((c) => c.body.offsetRows)).toEqual([0, 300]);
  });

  it("is incomplete when documents fall short of totRec or a date is outside", async () => {
    let { fetcher } = fetcherFor([answer(2, [doc(1)]), answer(2, [])]);
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = fetcherFor([answer(1, [doc(1, "Mortgage", "11/11/2026")])]));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("throws on an answer without totRec", async () => {
    const { fetcher } = fetcherFor([{ oops: true }]);
    await expect(fetcher("20261110", "20261110")).rejects.toThrow(/totRec/);
  });

  it("has a Greenwood profile", () => {
    expect(MORTGAGE_PROFILES["greenwood-sc"]).toMatchObject({ vendor: "greenwood-docsearch", mortgageDocTypeCodes: ["Mortgage"] });
  });
});
