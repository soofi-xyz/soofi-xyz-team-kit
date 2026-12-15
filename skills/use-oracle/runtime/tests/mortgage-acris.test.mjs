import { describe, expect, it } from "vitest";
import { acrisFetcher, acrisWhere, normalizeAcris } from "../src/mortgage/acris.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["kings-ny"];

const masters = [
  { document_id: "D1", doc_type: "MTGE", document_amt: "549000", recorded_datetime: "2026-11-10T00:00:00.000", crfn: "C1", reel_nbr: "0", reel_pg: "0" },
  { document_id: "D2", doc_type: "MTGE", document_amt: "0", recorded_datetime: "2026-11-10T00:00:00.000", crfn: "C2" },
];
const legals = [
  { document_id: "D1", borough: "3", block: "7671", lot: "45", street_number: "3518", street_name: "AVENUE M" },
  { document_id: "D2", borough: "1", block: "100", lot: "7" },
];
const parties = [
  { document_id: "D1", party_type: "1", name: "HOSSAIN, BIBI M" },
  { document_id: "D1", party_type: "2", name: "MORTGAGE ELECTRONIC REGISTRATION SYSTEMS, INC" },
];

/** A fake Socrata that answers the three datasets the way the real one does. */
function fakeSocrata({ goodThrough = "2026-11-30T00:00:00.000", count = masters.length, legalRows = legals } = {}) {
  /** @type {string[]} */
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    const p = Object.fromEntries(u.searchParams);
    let body;
    if (u.pathname.endsWith("bnx9-e6tj.json")) {
      if (p.$select?.startsWith("max(")) body = [{ g: goodThrough }];
      else if (p.$select?.startsWith("count(")) body = [{ n: String(count) }];
      else body = Number(p.$offset) === 0 ? masters : [];
    } else if (u.pathname.endsWith("8h5j-fqxa.json")) body = Number(p.$offset) === 0 ? legalRows : [];
    else body = Number(p.$offset) === 0 ? parties.filter((r) => p.$where.includes(`'${r.document_id}'`)) : [];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetchImpl, calls };
}

describe("NYC ACRIS open data", () => {
  it("filters on document types and the whole recorded day", () => {
    const w = acrisWhere({ docTypes: ["MTGE", "M&CON"], from: "20261110", to: "20261110" });
    expect(w).toBe("doc_type in('MTGE','M&CON') AND recorded_datetime between '2026-11-10T00:00:00' and '2026-11-10T23:59:59'");
  });

  it("maps party 1 to grantors, party 2 to grantees, and the amount", () => {
    const r = normalizeAcris(masters[0], parties, [legals[0]], profile, "2026-12-15T00:00:00Z");
    expect(r.requestIdentifier).toBe("kings-ny-acris:D1");
    expect(r.grantors).toEqual(["HOSSAIN, BIBI M"]);
    expect(r.grantees).toEqual(["MORTGAGE ELECTRONIC REGISTRATION SYSTEMS, INC"]);
    expect(r.consideration).toBe(549000);
    expect(r.book).toBeNull();
    expect(r.legalDescriptions).toEqual(["BBL 3-7671-45, 3518 AVENUE M"]);
  });

  it("keeps only documents whose property is in the county's borough", async () => {
    const { fetchImpl } = fakeSocrata();
    const out = await acrisFetcher({ profile, docTypes: ["MTGE"], fetchImpl, pageDelayMs: 0 })("20261110", "20261110");
    expect(out.complete).toBe(true);
    expect(out.records.map((r) => r.instrumentNumber)).toEqual(["D1"]);
    expect(out.expected).toBe(1);
  });

  it("is not complete for a day after the dataset's good-through date", async () => {
    const { fetchImpl } = fakeSocrata({ goodThrough: "2026-11-30T00:00:00.000" });
    const out = await acrisFetcher({ profile, docTypes: ["MTGE"], fetchImpl, pageDelayMs: 0 })("20261201", "20261201");
    expect(out.complete).toBe(false);
  });

  it("is not complete when the rows read differ from the dataset's count", async () => {
    const { fetchImpl } = fakeSocrata({ count: 3 });
    const out = await acrisFetcher({ profile, docTypes: ["MTGE"], fetchImpl, pageDelayMs: 0 })("20261110", "20261110");
    expect(out.complete).toBe(false);
  });

  it("is not complete when a document has no Legals yet", async () => {
    const { fetchImpl } = fakeSocrata({ legalRows: [legals[0]] });
    const out = await acrisFetcher({ profile, docTypes: ["MTGE"], fetchImpl, pageDelayMs: 0 })("20261110", "20261110");
    expect(out.complete).toBe(false);
  });

  it("has a profile for the four ACRIS boroughs and none for Staten Island", () => {
    expect(["new-york-ny", "bronx-ny", "kings-ny", "queens-ny"].map((k) => MORTGAGE_PROFILES[k].acrisBorough)).toEqual(["1", "2", "3", "4"]);
    expect(MORTGAGE_PROFILES["richmond-ny"]).toBeUndefined();
  });
});
