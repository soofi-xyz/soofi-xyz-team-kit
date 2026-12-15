import { describe, expect, it } from "vitest";
import { browserViewFetcher } from "../src/mortgage/browserview.mjs";

const profile = { county: "osceola-fl", state: "FL", requestIdentifierPrefix: "osceola-fl-or", baseUrl: "https://x.test/BrowserView" };
const row = (id, code, name, extra = {}) => ({ doc_id: id, party_code: code, party_name: name, rec_date: "2026-12-01T00:00:00", doc_type: "MTG", file_num: `F${id}`, book: 1, page: 2, legal_1: "LOT 1", _total_rows: 4, ...extra });
const fakeFetch = (rows, info = { encryptData: 0 }) => async (url) => ({ status: 200, json: async () => (String(url).endsWith("clientinfo") ? info : rows) });

describe("browserViewFetcher", () => {
  it("groups party rows into one record per document", async () => {
    const rows = [row(1, "D", "A"), row(1, "R", "BANK"), row(2, "D", "C"), row(2, "R", "MERS")];
    const result = await browserViewFetcher({ baseUrl: profile.baseUrl, docTypes: ["MTG"], profile, fetchImpl: fakeFetch(rows), now: () => new Date(0) })("20261201", "20261201");
    expect(result.complete).toBe(true);
    expect(result.expected).toBe(2);
    expect(result.records[0]).toMatchObject({ requestIdentifier: "osceola-fl-or:F1", recordDate: "2026-12-01", grantors: ["A"], grantees: ["BANK"] });
  });
  it("is not complete when party rows are missing", async () => {
    const result = await browserViewFetcher({ baseUrl: profile.baseUrl, docTypes: ["MTG"], profile, fetchImpl: fakeFetch([row(1, "D", "A")]) })("20261201", "20261201");
    expect(result.complete).toBe(false);
  });
  it("is not complete when a row is outside the window", async () => {
    const rows = [row(1, "D", "A", { _total_rows: 1, rec_date: "2026-11-30T00:00:00" })];
    const result = await browserViewFetcher({ baseUrl: profile.baseUrl, docTypes: ["MTG"], profile, fetchImpl: fakeFetch(rows) })("20261201", "20261201");
    expect(result.complete).toBe(false);
  });
  it("refuses sites that encrypt search fields", async () => {
    const fetcher = browserViewFetcher({ baseUrl: profile.baseUrl, docTypes: ["MTG"], profile, fetchImpl: fakeFetch([], { encryptData: 1 }) });
    await expect(fetcher("20261201", "20261201")).rejects.toThrow(/encrypts/);
  });
});

describe("BrowserView sites that encrypt in the browser", () => {
  it("refuses encrypting sites unless the page itself encrypts (operator's Chrome)", async () => {
    const { browserViewFetcher } = await import("../src/mortgage/browserview.mjs");
    const profile = { county: "polk-fl", state: "FL", requestIdentifierPrefix: "polk-fl-or", baseUrl: "https://x.test" };
    const fetchImpl = async (url) => ({
      status: 200,
      json: async () => (String(url).endsWith("clientinfo") ? { encryptData: "1" } : []),
    });
    const plain = browserViewFetcher({ baseUrl: "https://x.test", docTypes: ["MTG"], profile, fetchImpl });
    await expect(plain("20261201", "20261201")).rejects.toThrow(/encrypts/);
    const inPage = browserViewFetcher({ baseUrl: "https://x.test", docTypes: ["MTG"], profile, fetchImpl, encryptsInBrowser: true });
    expect(await inPage("20261201", "20261201")).toEqual({ records: [], complete: true, expected: 0 });
  });
});
