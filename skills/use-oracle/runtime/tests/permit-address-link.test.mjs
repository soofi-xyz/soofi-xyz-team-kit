import { describe, expect, it } from "vitest";

import {
  PERMIT_LINK_RULES,
  addressKey,
  createParcelAddressIndex,
  looseAddressKey,
  printedZip,
  withinOneEdit,
} from "../src/permits/address-link.mjs";

describe("address keys", () => {
  it("builds the exact key from the street line only", () => {
    expect(addressKey("0100 Example Oak Drive, Lawrenceville GA 30043")).toBe("100|EXAMPLE OAK DR");
    expect(addressKey("100 EXAMPLE OAK DR STE 208B")).toBe("100|EXAMPLE OAK DR");
    expect(addressKey("2500 Sample Ridge Road Northeast")).toBe("2500|SAMPLE RIDGE RD NE");
    expect(addressKey("EXAMPLE OAK DR")).toBeNull();
    expect(addressKey(null)).toBeNull();
  });

  it("drops directionals and text after the suffix in the loose key", () => {
    expect(looseAddressKey("1912 MAIN ST E")).toBe("1912|MAIN ST");
    expect(looseAddressKey("1912 EAST MAIN ST")).toBe("1912|MAIN ST");
    expect(looseAddressKey("2500 NE SAMPLE RIDGE RD LOT 4 X")).toBe("2500|SAMPLE RIDGE RD");
  });

  it("measures one edit and reads a state-range ZIP", () => {
    expect(withinOneEdit("WILLOWBROOK LN", "WILLOWBROK LN")).toBe(true);
    expect(withinOneEdit("WILLOWBROOK LN", "WILLOWBROOK LA")).toBe(true);
    expect(withinOneEdit("WILLOWBROOK LN", "WILLOWBRK LN")).toBe(false);
    expect(printedZip("77 MAIN ST, EXAMPLEVILLE ZZ 30047", { prefix: "3" })).toBe("30047");
    expect(printedZip("77 MAIN ST STE 12345", { prefix: "3" })).toBeNull();
    expect(printedZip("77 MAIN ST")).toBeNull();
  });
});

describe("parcel address index", () => {
  const index = createParcelAddressIndex([
    { parcelIdentifier: "P1", address: "100 EXAMPLE OAK DR", zip: "30043", scope: "county" },
    { parcelIdentifier: "P2", address: "2500 SAMPLE RIDGE RD NE", zip: "30519", scope: "county" },
    { parcelIdentifier: "P3", address: "77 MAIN ST", zip: "30047", scope: "city" },
    { parcelIdentifier: "P4", address: "77 MAIN ST", zip: "30046", scope: "county" },
    { parcelIdentifier: "P5", address: "410 WILLOWBROOK LN", zip: "30044", scope: "county" },
    { parcelIdentifier: "P6", address: "410 WILLOWBROOM LN", zip: "30044", scope: "county" },
    { parcelIdentifier: "P7", address: "9 AB CT", zip: "30044", scope: "county" },
  ]);

  it("names every rule it can return", () => {
    expect(Object.keys(PERMIT_LINK_RULES)).toEqual([
      "parcel",
      "address",
      "address_countywide",
      "address_loose",
      "address_zip",
      "address_fuzzy",
    ]);
  });

  it("links a printed parcel, then the exact key inside the issuer's area", () => {
    expect(index.linkScoped({ parcelIdentifier: "P1", address: "x", scope: "city" })).toMatchObject({ parcelIdentifier: "P1", rule: "parcel" });
    // two parcels share the address county-wide; only one is in the city
    expect(index.linkScoped({ address: "77 Main Street", scope: "city" })).toMatchObject({ parcelIdentifier: "P3", rule: "address" });
    expect(index.linkScoped({ parcelIdentifier: "GONE", address: "5 NOWHERE RD", scope: "city" })).toMatchObject({ parcelIdentifier: null, reason: "parcel_not_on_roll" });
    expect(index.linkScoped({ address: "no number", scope: "city" }).reason).toBe("no_parcel_unparsable_address");
  });

  it("uses the loose key only on exactly one parcel", () => {
    expect(index.linkCountywide("100 EXAMPLE OAK DR", null)).toMatchObject({ parcelIdentifier: "P1", rule: "address_countywide" });
    expect(index.linkCountywide("2500 SAMPLE RIDGE RD, SAMPLETON ZZ 30519", "30519")).toMatchObject({ parcelIdentifier: "P2", rule: "address_loose" });
  });

  it("breaks a tie by the printed ZIP and refuses it without one", () => {
    expect(index.linkCountywide("77 MAIN ST", "30047")).toMatchObject({ parcelIdentifier: "P3", rule: "address_zip" });
    expect(index.linkCountywide("77 MAIN ST", null)).toMatchObject({ parcelIdentifier: null, reason: "address_on_several_parcels" });
    expect(index.linkCountywide("77 MAIN ST", "30999")).toMatchObject({ parcelIdentifier: null, reason: "address_on_several_parcels" });
  });

  it("accepts a one-edit street only with a printed ZIP and one candidate", () => {
    // WILLOWBROK is one edit from WILLOWBROOK and two from WILLOWBROOM
    expect(index.linkCountywide("410 WILLOWBROK LN", "30044")).toMatchObject({ parcelIdentifier: "P5", rule: "address_fuzzy" });
    expect(index.linkCountywide("410 WILLOWBROK LN", null)).toMatchObject({ parcelIdentifier: null, reason: "address_not_on_roll" });
    expect(index.linkCountywide("410 WILLOWBROK LN", "30519")).toMatchObject({ parcelIdentifier: null, reason: "address_not_on_roll" });
    // one edit from both WILLOWBROOK and WILLOWBROOM
    expect(index.linkCountywide("410 WILLOWBROOX LN", "30044")).toMatchObject({ parcelIdentifier: null, reason: "one_edit_on_several_parcels" });
    // a loose street under six characters never matches by edit distance
    expect(index.linkCountywide("9 AC CT", "30044")).toMatchObject({ parcelIdentifier: null, reason: "address_not_on_roll" });
  });
});
