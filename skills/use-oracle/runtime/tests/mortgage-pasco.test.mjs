import { describe, expect, it } from "vitest";
import { parsePascoList, pascoFetcher } from "../src/mortgage/pasco.mjs";

const row = (n, date, type = "MORTGAGE") =>
  `<tr><td >BORROWER ${n}</td><td >LENDER ${n}</td><td ><input type="button"/></td><td ><A HREF="x">${n}</A></td>` +
  `<td >${date}</td><td >12:10PM</td><td >11508</td><td >1706</td><td >${type}</td><td >LT ${n}</td></tr>`;

/** A fake Pasco: instruments 2026000100..2026000400; 12/1 is 200..299, others are 11/30 and 12/2. */
const site = (gap = -1) => async (url) => {
  const start = Number(new URL(url).searchParams.get("instrStart"));
  let html = "<table>";
  for (let n = Math.max(start, 2026000100); n < start + 100 && n <= 2026000400; n += 1) {
    if (n === gap) continue;
    const date = n < 2026000200 ? "11/30/2026" : n < 2026000300 ? "12/1/2026" : "12/2/2026";
    html += row(n, date, n % 3 === 0 ? "MORTGAGE" : "DEED / PROPERTY TRANSFER");
  }
  return { status: 200, text: async () => html + "</table>" };
};
const profile = { county: "pasco-fl", state: "FL", requestIdentifierPrefix: "pasco-fl-or" };

describe("Pasco instrument list", () => {
  it("reads one row per document", () => {
    expect(parsePascoList(row(2026190007, "10/8/2026"))[0]).toMatchObject({
      instrument: 2026190007,
      recordDate: "2026-10-08",
      docType: "MORTGAGE",
      name: "BORROWER 2026190007",
      crossName: "LENDER 2026190007",
    });
  });

  it("walks a whole day and keeps only mortgages", async () => {
    const f = pascoFetcher({ baseUrl: "https://x.test", docTypes: ["MORTGAGE"], profile, fetchImpl: site(), pageDelayMs: 0 });
    const r = await f("20261201", "20261201");
    expect(r.complete).toBe(true);
    expect(r.records).toHaveLength(34);
    expect(r.records.every((x) => x.recordDate === "2026-12-01")).toBe(true);
  });

  it("is not complete when a number inside the day is missing", async () => {
    const f = pascoFetcher({ baseUrl: "https://x.test", docTypes: ["MORTGAGE"], profile, fetchImpl: site(2026000250), pageDelayMs: 0 });
    expect((await f("20261201", "20261201")).complete).toBe(false);
  });
});
