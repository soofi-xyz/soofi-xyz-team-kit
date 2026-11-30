/**
 * Gwinnett permit routing: the roll's tax district (`DISTNUM`) decides the
 * permit authority. A district is a number with optional CID / TAD letters
 * (`7`, `07FT`, `10E`, `20CT`, `01BT`); the number is the city, `1` is
 * unincorporated land. The postal city is not used: it does not follow city
 * limits.
 *
 * The seed must carry the district in one of `TAX_DISTRICT_COLUMNS`. Without
 * it the hook returns null and the parcel is recorded `unrouted`.
 */
export const TAX_DISTRICT_COLUMNS = Object.freeze([
  "tax_district",
  "source_DISTNUM",
  "DISTNUM",
]);

const DISTRICT_JURISDICTION = Object.freeze({
  1: "unincorporated",
  2: "buford",
  3: "dacula",
  4: "duluth",
  5: "grayson",
  6: "lawrenceville",
  7: "lilburn",
  8: "loganville",
  9: "norcross",
  10: "snellville",
  11: "sugar-hill",
  12: "suwanee",
  15: "berkeley-lake",
  17: "rest-haven",
  18: "auburn",
  19: "braselton",
  20: "peachtree-corners",
  21: "mulberry",
});

export function jurisdictionForTaxDistrict(value) {
  const match = /^0?(\d{1,2})[A-Z]{0,2}$/.exec(
    String(value ?? "").trim().toUpperCase(),
  );
  if (!match) return null;
  return DISTRICT_JURISDICTION[Number(match[1])] ?? null;
}

export function resolveJurisdiction({ seedRow }) {
  for (const column of TAX_DISTRICT_COLUMNS) {
    const key = jurisdictionForTaxDistrict(seedRow?.[column]);
    if (key) return key;
  }
  return null;
}
