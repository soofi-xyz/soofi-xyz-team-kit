import { describe, expect, it } from "vitest";
import {
  duProcessCriteria,
  duProcessDate,
  duProcessFetcher,
  parseDuProcessCount,
} from "../src/mortgage/duprocess.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "lamar-ms", state: "MS", requestIdentifierPrefix: "lamar-ms-rec" };
const row = (gin, inst, date) => ({
  gin,
  inst_num: inst,
  file_date: `${date} 10:46:21 AM`,
  from_party: "SMITH JANE",
  to_party: "FIRST BANK",
  book_name: "DOT",
  book_reel: "2188",
  page: "666",
  num_pages: "24",
  instrument_type: "DEED OF TRUST",
  subdivision_name: "CAMP & HINTON ADD.   29",
  block: "73",
  lot_from: "5",
});

/** Answers the count and rows for each instrument type the criteria names. */
const fakeFetch = (byType, max = 5000) => {
  const calls = [];
  const impl = async (url) => {
    const u = new URL(String(url));
    calls.push(u.pathname);
    const [criteria] = JSON.parse(u.searchParams.get("criteria_array"));
    const rows = byType[criteria.inst_type] ?? [];
    const body = u.pathname.endsWith("CriteriaSearchCount")
      ? JSON.stringify({ Count: rows.count ?? rows.length, Max: max })
      : rows;
    return { ok: true, status: 200, json: async () => body };
  };
  impl.calls = calls;
  return impl;
};

describe("DuProcess helpers", () => {
  it("builds the page's own criteria", () => {
    const [c] = duProcessCriteria("DT", "12/01/2026", "12/01/2026");
    expect(c).toMatchObject({ inst_type: "DT", file_date_start: "12/01/2026", file_date_end: "12/01/2026", full_name: "", q_ne: false });
  });

  it("reads the count answer, which is a JSON string", () => {
    expect(parseDuProcessCount('{"Count":9, "Max": 5000}')).toEqual({ count: 9, max: 5000 });
    expect(() => parseDuProcessCount('{"Error":"Too broad"}')).toThrow(/Too broad/);
  });

  it("reads the US file date", () => {
    expect(duProcessDate("12/1/2026 10:46:21 AM")).toBe("2026-12-01");
    expect(duProcessDate("")).toBeNull();
  });
});

describe("DuProcess fetcher", () => {
  const opts = (fetchImpl, docTypes = ["DT", "LHM"]) => ({
    baseUrl: "https://x.test/DuProcessWebInquiry",
    docTypes,
    profile,
    fetchImpl,
    callDelayMs: 0,
    now: () => new Date("2026-12-15T00:00:00Z"),
  });

  it("joins every type and reports the site's own total", async () => {
    const fetchImpl = fakeFetch({ DT: [row("1", "314729", "12/1/2026"), row("2", "314736", "12/1/2026")], LHM: [row("3", "314740", "12/1/2026")] });
    const r = await duProcessFetcher(opts(fetchImpl))("20261201", "20261201");
    expect(r).toMatchObject({ complete: true, expected: 3 });
    expect(r.records.map((x) => x.requestIdentifier)).toEqual(["lamar-ms-rec:314729", "lamar-ms-rec:314736", "lamar-ms-rec:314740"]);
    expect(r.records[0]).toMatchObject({
      recordDate: "2026-12-01",
      book: "2188",
      page: "666",
      pageCount: 24,
      grantors: ["SMITH JANE"],
      grantees: ["FIRST BANK"],
      legalDescriptions: ["SUBDIVISION CAMP & HINTON ADD. 29 BLOCK 73 LOT 5"],
      source: { vendor: "duprocess", globalId: "1" },
    });
  });

  it("skips the row call when a type has no records", async () => {
    const fetchImpl = fakeFetch({ DT: [row("1", "1", "12/1/2026")] });
    await duProcessFetcher(opts(fetchImpl))("20261201", "20261201");
    expect(fetchImpl.calls.filter((p) => p.endsWith("/CriteriaSearch"))).toHaveLength(1);
  });

  it("is not complete when the count is over the cap", async () => {
    const rows = [row("1", "1", "12/1/2026")];
    rows.count = 6000;
    const r = await duProcessFetcher(opts(fakeFetch({ DT: rows }), ["DT"]))("20261201", "20261231");
    expect(r.complete).toBe(false);
  });

  it("is not complete when rows are missing", async () => {
    const rows = [row("1", "1", "12/1/2026")];
    rows.count = 2;
    const r = await duProcessFetcher(opts(fakeFetch({ DT: rows }), ["DT"]))("20261201", "20261201");
    expect(r.complete).toBe(false);
  });

  it("is not complete when a row is outside the window", async () => {
    const r = await duProcessFetcher(opts(fakeFetch({ DT: [row("1", "1", "11/30/2026")] }), ["DT"]))("20261201", "20261201");
    expect(r.complete).toBe(false);
  });

  it("fails on an HTTP error", async () => {
    const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({}) });
    await expect(duProcessFetcher(opts(fetchImpl))("20261201", "20261201")).rejects.toThrow(/HTTP 403/);
  });
});

describe("DuProcess profiles", () => {
  it("every DuProcess county has codes, a state and its own prefix", () => {
    const dup = Object.values(MORTGAGE_PROFILES).filter((p) => p.vendor === "duprocess");
    expect(dup.length).toBe(12);
    for (const p of dup) {
      expect(p.mortgageDocTypeCodes.length).toBeGreaterThan(0);
      expect(p.state).toBe("MS");
      expect(p.requestIdentifierPrefix).toBe(`${p.county}-rec`);
      expect(p.baseUrl).toMatch(/^https:\/\/.+\/DuProcessWebInquiry$/);
    }
  });
});
