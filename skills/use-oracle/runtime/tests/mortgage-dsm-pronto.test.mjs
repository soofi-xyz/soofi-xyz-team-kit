import { describe, expect, it } from "vitest";
import { dsmProntoFetcher, splitDsmParties } from "../src/mortgage/dsm-pronto.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "hancock-ms", state: "MS", requestIdentifierPrefix: "hancock-ms-chancery" };

const rec = (id, type = "Deed of Trust", date = "2026-11-10T06:00:00.000Z") => ({
  list_grantors: "SHIYOU SUSAN GAIL</br>SHIYOU RAYBORN A",
  list_grantees: "REISINGER EDWARD S  ",
  index_volume: "Deed of Trust (Mortgages)",
  index_instrument: type,
  instrument_date: date,
  index_book: "2026",
  index_page: 30056,
  page_count: 8,
  last_updated: "2026-11-12T01:02:22.200Z",
  index_id: id,
  client_id: "13650",
});

/** answers[type] = list of {recs, totalCount} pages */
const fakeFetch = (answers) => {
  const calls = [];
  const impl = async (url) => {
    const u = new URL(url);
    calls.push(u);
    const pages = answers[u.searchParams.get("isinst")] ?? [{ recs: [], totalCount: 0 }];
    const page = pages[Number(u.searchParams.get("start")) / 500] ?? { recs: [], totalCount: pages[0].totalCount };
    return { ok: true, status: 200, json: async () => ({ success: true, ...page }) };
  };
  impl.calls = calls;
  return impl;
};

const make = (answers, docTypes = ["Deed of Trust", "Construction Deed of Trust"]) => {
  const fetchImpl = fakeFetch(answers);
  return { fetchImpl, fetcher: dsmProntoFetcher({ clientId: "13650", docTypes, profile, fetchImpl, callDelayMs: 0 }) };
};

describe("DSM ProntoRecInq", () => {
  it("splits the party list", () => {
    expect(splitDsmParties("A &amp; B</br>C <br/> C")).toEqual(["A & B", "C"]);
  });

  it("searches each type for the inclusive day and maps records", async () => {
    const { fetcher, fetchImpl } = make({
      "Deed of Trust": [{ recs: [rec("651420"), rec("651450")], totalCount: 2 }],
      "Construction Deed of Trust": [{ recs: [rec("651460", "Construction Deed of Trust")], totalCount: 1 }],
    });
    const result = await fetcher("20261110", "20261110");
    expect(result.complete).toBe(true);
    expect(result.expected).toBe(3);
    expect(result.records.map((r) => r.instrumentNumber)).toEqual(["651420", "651450", "651460"]);
    expect(result.records[0]).toMatchObject({
      recordDate: "2026-11-10",
      book: "2026",
      page: "30056",
      bookType: "Deed of Trust (Mortgages)",
      pageCount: 8,
      grantors: ["SHIYOU SUSAN GAIL", "SHIYOU RAYBORN A"],
      grantees: ["REISINGER EDWARD S"],
      source: { vendor: "dsm-pronto", globalId: "651420" },
    });
    const first = fetchImpl.calls[0].searchParams;
    expect([first.get("isfrom"), first.get("isto"), first.get("dateradio"), first.get("client")]).toEqual([
      "2026-11-10T00:00:00",
      "2026-11-10T00:00:00",
      "1",
      "13650",
    ]);
  });

  it("pages until the rows reach totalCount", async () => {
    const many = Array.from({ length: 500 }, (_, i) => rec(String(1000 + i)));
    const { fetcher, fetchImpl } = make({ "Deed of Trust": [{ recs: many, totalCount: 501 }, { recs: [rec("9999")], totalCount: 501 }] }, ["Deed of Trust"]);
    const result = await fetcher("20261110", "20261110");
    expect(result.complete).toBe(true);
    expect(result.records).toHaveLength(501);
    expect(fetchImpl.calls.map((u) => u.searchParams.get("start"))).toEqual(["0", "500"]);
  });

  it("splits a window when rows fall short of totalCount", async () => {
    const { fetcher } = make({ "Deed of Trust": [{ recs: [rec("1")], totalCount: 2 }] }, ["Deed of Trust"]);
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("splits a window with a row dated outside it or of another type", async () => {
    let { fetcher } = make({ "Deed of Trust": [{ recs: [rec("1", "Deed of Trust", "2026-11-11T06:00:00.000Z")], totalCount: 1 }] }, ["Deed of Trust"]);
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
    ({ fetcher } = make({ "Deed of Trust": [{ recs: [rec("1", "Release")], totalCount: 1 }] }, ["Deed of Trust"]));
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("refuses an answer without recs and totalCount", async () => {
    const fetcher = dsmProntoFetcher({
      clientId: "13650",
      docTypes: ["Deed of Trust"],
      profile,
      callDelayMs: 0,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ success: false }) }),
    });
    await expect(fetcher("20261110", "20261110")).rejects.toThrow(/without recs/);
  });

  it("has Hancock and Winston profiles with only new-loan types", () => {
    for (const key of ["hancock-ms", "winston-ms"]) {
      const p = MORTGAGE_PROFILES[key];
      expect(p.vendor).toBe("dsm-pronto");
      expect(p.dsmClientId).toMatch(/^\d+$/);
      for (const t of p.mortgageDocTypeCodes) expect(t).not.toMatch(/assign|release|modif|renewal|correct|re-record|substitut/i);
    }
  });
});
