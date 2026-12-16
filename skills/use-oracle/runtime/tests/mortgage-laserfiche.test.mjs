import { describe, expect, it } from "vitest";
import { laserficheFetcher } from "../src/mortgage/laserfiche.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["cowlitz-wa"];
const doc = (afn, type, date = "12/1/2026") => ({
  name: `${afn}-0`,
  entryId: Number(afn),
  metadata: [
    { name: "Rec Doc AFN", values: [afn] },
    { name: "Rec Doc Document Type", values: [type] },
    { name: "Rec Doc Grantee", values: ["FIDELITY NATIONAL TITLE COMPANY, MORTGAGE ELECTRONIC REGISTRATION SYSTEMS"] },
    { name: "Rec Doc Grantor", values: ["BROOKHART LISA, JOHNSON JUSTIN MARCUS"] },
    { name: "Rec Doc Parcel", values: ["05590"] },
    { name: "Rec Doc Recording Date", values: [date] },
    { name: "Rec Doc Type Desc", values: ["Deed Of Trust"] },
  ],
});
const site = (pages) => {
  const calls = [];
  let n = 0;
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push([url, init]);
      const headers = { getSetCookie: () => ["AcceptsCookies=1; path=/"], get: (k) => (k === "location" && n++ === 0 ? "/WLAudPublic/CookieCheck.aspx" : null) };
      if (!init.method) return { status: n === 1 ? 302 : 200, headers, text: async () => "<html></html>" };
      return { status: 200, headers, json: async () => ({ data: pages.shift() }) };
    },
  };
};
const opts = (fetchImpl) => ({
  baseUrl: profile.baseUrl,
  repo: "CCIMAGES",
  searchPath: profile.laserficheSearchPath,
  docTypes: ["DTRUST"],
  profile,
  fetchImpl,
  pageDelayMs: 0,
});

describe("Laserfiche WebLink", () => {
  it("lists every document, pages on the same search, and keeps documents carrying a wanted code", async () => {
    const s = site([
      { hitCount: 3, searchUUID: "u1", results: [doc("1", "DTRUST"), doc("2", "RECON")] },
      { hitCount: 3, searchUUID: "u1", results: [doc("3", "AGRMT, ASGREN, DTRUST, FIX")] },
    ]);
    const out = await laserficheFetcher(opts(s.fetchImpl))("20261201", "20261201");
    expect(out.complete).toBe(true);
    expect(out.records.map((r) => r.instrumentNumber)).toEqual(["1", "3"]);
    expect(out.records[0]).toMatchObject({ recordDate: "2026-12-01", grantors: ["BROOKHART LISA", "JOHNSON JUSTIN MARCUS"], parcelIds: ["05590"] });
    const posts = s.calls.filter(([, i]) => i.method === "POST").map(([, i]) => JSON.parse(i.body));
    expect(posts[0]).toMatchObject({ startIdx: 0, getNewListing: true, searchSyn: expect.stringContaining('>="12/01/2026"') });
    expect(posts[1]).toMatchObject({ startIdx: 200, getNewListing: false, searchUuid: "u1" });
  });

  it("is incomplete when rows fall short of hitCount or leave the window", async () => {
    let s = site([{ hitCount: 2, searchUUID: "u", results: [doc("1", "DTRUST")] }, { hitCount: 2, searchUUID: "u", results: [] }]);
    expect((await laserficheFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
    s = site([{ hitCount: 1, searchUUID: "u", results: [doc("1", "DTRUST", "12/2/2026")] }]);
    expect((await laserficheFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
  });
});
