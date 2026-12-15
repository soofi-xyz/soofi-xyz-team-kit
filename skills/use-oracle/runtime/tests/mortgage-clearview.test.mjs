import { describe, expect, it } from "vitest";
import { clearviewFetcher, clearviewSearchUrl, splitClearviewNames } from "../src/mortgage/clearview.mjs";

const profile = { county: "sacramento-ca", state: "CA", requestIdentifierPrefix: "sacramento-ca-rec" };
const row = (id, date = "12/1/2026") => ({
  ID: String(id),
  PrimaryDocNumber: `20261201${id}`,
  DocumentDate: date,
  FilingCode: "DEED OF TRUST<br/>ASSIGNMENT OF RENTS",
  Names: `(R) BORROWER ${id}<br/>(E) LENDER ${id}`,
  BookType: "",
  BookNumber: "",
  NumberOfPages: "0",
});

describe("Avenu Clearview", () => {
  it("builds the page's own search URL", () => {
    const u = new URL(clearviewSearchUrl("https://x.test", { filingCode: "230", from: "20261201", to: "20261201", rows: 500, startRow: 0 }));
    expect(u.pathname).toBe("/SearchService/api/Search/GetSearchResults");
    expect(u.searchParams.get("FilingCode")).toBe("230");
    expect(u.searchParams.get("MinRecordedDate")).toBe("12/01/2026");
    expect(u.searchParams.get("Rows")).toBe("500");
  });

  it("splits grantor (R) and grantee (E)", () => {
    expect(splitClearviewNames("(R) A B<br/>(E) C INC")).toEqual({ grantors: ["A B"], grantees: ["C INC"] });
  });

  it("is complete when each code's rows equal its count; a code with 0 results sends no list", async () => {
    const getJson = async (url) => {
      const code = new URL(url).searchParams.get("FilingCode");
      return code === "230" ? { ResultCount: 2, SearchResults: [row(1), row(2)] } : { ResultCount: 0 };
    };
    const f = clearviewFetcher({ baseUrl: "https://x.test", filingCodes: ["230", "229"], profile, getJson, pageDelayMs: 0 });
    const r = await f("20261201", "20261201");
    expect(r.complete).toBe(true);
    expect(r.records).toHaveLength(2);
    expect(r.records[0]).toMatchObject({ docType: "DEED OF TRUST", grantors: ["BORROWER 1"], grantees: ["LENDER 1"] });
  });

  it("is not complete when fewer rows arrive than the count", async () => {
    const getJson = async () => ({ ResultCount: 3, SearchResults: [row(1), row(2)] });
    const f = clearviewFetcher({ baseUrl: "https://x.test", filingCodes: ["230"], profile, getJson, pageDelayMs: 0, pageSize: 500 });
    expect((await f("20261201", "20261201")).complete).toBe(false);
  });
});
