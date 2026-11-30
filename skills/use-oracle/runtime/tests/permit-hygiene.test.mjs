import { describe, expect, it } from "vitest";

import {
  DEFAULT_NOT_IMPROVEMENT_TERMS,
  createNotImprovementFilter,
  dedupeByTypeAndNumber,
  filterNotImprovements,
  permitTypeNumberKey,
} from "../src/permits/hygiene.mjs";

describe("not-an-improvement filter", () => {
  it("drops garage sales, special events and registrations by default", () => {
    expect(DEFAULT_NOT_IMPROVEMENT_TERMS).toEqual(["garage sale", "special event", "registration"]);
    const match = createNotImprovementFilter();
    expect(match({ permitType: "Garage Sale Permit" })).toBe("garage sale");
    expect(match({ permitType: "SPECIAL-EVENT / Temporary" })).toBe("special event");
    expect(match({ permitType: "Contractor Registration" })).toBe("registration");
    expect(match({ permitType: "Residential Re-Roof" })).toBeNull();
    // whole words only, and only the named fields
    expect(match({ permitType: "Garage Salesroom Alteration" })).toBeNull();
    expect(match({ permitType: "Electrical", description: "panel for special event hall" })).toBeNull();
    expect(match({})).toBeNull();
  });

  it("takes the term list and the fields from the caller", () => {
    const match = createNotImprovementFilter({ terms: ["Business Licence", ""], fields: ["permitType", "description"] });
    expect(match({ permitType: "business  licence renewal" })).toBe("Business Licence");
    expect(match({ permitType: "Other", description: "Business licence" })).toBe("Business Licence");
    expect(match({ permitType: "Garage Sale" })).toBeNull();
    const { kept, filtered } = filterNotImprovements(
      [{ permitType: "Garage Sale" }, { permitType: "Plumbing" }],
    );
    expect(kept).toEqual([{ permitType: "Plumbing" }]);
    expect(filtered).toEqual([{ row: { permitType: "Garage Sale" }, term: "garage sale" }]);
  });
});

describe("de-duplication by permit type and number", () => {
  it("keeps the first row of each type + number", () => {
    const rows = [
      { permitType: "Building", permitNumber: "B-100", from: "issuer" },
      { permitType: "building", permitNumber: " b 100 ", from: "copy" },
      { permitType: "Electrical", permitNumber: "B-100", from: "issuer" },
      { permitType: "Building", permitNumber: null, from: "a" },
      { permitType: "Building", permitNumber: null, from: "b" },
    ];
    const { kept, duplicates } = dedupeByTypeAndNumber(rows);
    expect(kept.map((row) => row.from)).toEqual(["issuer", "issuer", "a", "b"]);
    expect(duplicates).toEqual([rows[1]]);
    expect(permitTypeNumberKey(rows[0])).toBe("building|b 100");
    expect(permitTypeNumberKey(rows[3])).toBeNull();
  });

  it("de-duplicates across calls and with caller accessors", () => {
    const first = dedupeByTypeAndNumber([{ kind: "Roof", no: "1" }], { typeOf: (row) => row.kind, numberOf: (row) => row.no });
    const second = dedupeByTypeAndNumber(
      [{ kind: "ROOF", no: "1" }, { kind: "Roof", no: "2" }],
      { typeOf: (row) => row.kind, numberOf: (row) => row.no, seen: first.seen },
    );
    expect(second.kept).toEqual([{ kind: "Roof", no: "2" }]);
    expect(second.duplicates).toHaveLength(1);
  });
});
