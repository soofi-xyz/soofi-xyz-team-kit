import { describe, expect, it } from "vitest";
import { MISSOULA_ROW_CAP, missoulaFetcher, normalizeMissoula } from "../src/mortgage/missoula.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["missoula-mt"];
const row = (n, code = "DT", date = "2026-12-01") => ({
  Grantor: "WEBER JEFFREY L|WEBER AMY M",
  Grantee: "HORIZON CREDIT UNION|OLD REPUBLIC NATIONAL TITLE INS CO",
  DateFiled: date,
  DocumentId: `id${n}`,
  DocumentType: code,
  Book: "1136",
  BookType: "MICRO",
  Page: "869",
  Parcel: "0000559973",
  DocumentTitle: `20261880${n}`,
  DocumentLegalSummary: "Subdivision EL MAR ESTATES PH1 WEST Lot 14 Block 1    Parcel: 0000559973",
  LegalRemarks: "",
});
const site = (answers) => {
  const urls = [];
  return { urls, fetchImpl: async (url) => { urls.push(url); return { status: 200, json: async () => answers.shift() }; } };
};
const opts = (fetchImpl) => ({ baseUrl: profile.baseUrl, docTypes: ["DT", "TI"], profile, fetchImpl, pageDelayMs: 0 });

describe("Missoula Land Research", () => {
  it("normalizes a row", () => {
    expect(normalizeMissoula(row(6), profile, "b", "t")).toMatchObject({
      requestIdentifier: "missoula-mt-rec:202618806",
      recordDate: "2026-12-01",
      grantors: ["WEBER JEFFREY L", "WEBER AMY M"],
      grantees: ["HORIZON CREDIT UNION", "OLD REPUBLIC NATIONAL TITLE INS CO"],
      parcelId: "0000559973",
      legalDescriptions: ["Subdivision EL MAR ESTATES PH1 WEST Lot 14 Block 1 Parcel: 0000559973"],
    });
  });

  it("asks once per type with MMDDYYYY dates and joins the answers", async () => {
    const s = site([[row(1), row(2)], [row(3, "TI")]]);
    const out = await missoulaFetcher(opts(s.fetchImpl))("20261201", "20261201");
    expect(out).toMatchObject({ complete: true, expected: 3 });
    expect(s.urls[0]).toMatch(/docCode=DT&startdate=12012026&enddate=12012026$/);
    expect(s.urls[1]).toMatch(/docCode=TI/);
  });

  it("is incomplete at the 500-row cap or with a row outside the window", async () => {
    let s = site([Array.from({ length: MISSOULA_ROW_CAP }, (_, i) => row(i)), []]);
    expect((await missoulaFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
    s = site([[row(1, "DT", "2026-12-02")], []]);
    expect((await missoulaFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
  });
});
