/**
 * Permit → parcel link rules for sources that print an address instead of (or
 * beside) a parcel identifier: bulk reports, case-number enumerations and city
 * open-data layers.
 *
 * Every rule links only when it lands on EXACTLY ONE roll parcel; anything else
 * stays unlinked with a reason. A link always carries the rule that made it, so
 * each rule's measured accuracy (recorded in the county permit module) can be
 * applied to the permits it linked. The rules, strongest first:
 *
 *   parcel               printed parcel identifier is on the roll
 *   address              exact address key, inside the issuer's own area
 *   address_countywide   exact address key, county-wide (a row its issuer-area
 *                        rules left unlinked)
 *   address_loose        loose key: directionals / quadrant dropped and the
 *                        text after the street suffix cut
 *   address_zip          loose key on several parcels, exactly one of them in
 *                        the permit's printed ZIP
 *   address_fuzzy        same house number, loose street one edit away,
 *                        candidates limited to the permit's printed ZIP
 *
 * County-neutral: the roll rows, the scope (tax district, city) and the ZIP
 * pattern come from the caller.
 */

export const PERMIT_LINK_RULES = Object.freeze({
  parcel: "Printed parcel identifier is on the roll",
  address:
    "Exact address key on exactly one roll parcel inside the issuer's area",
  address_countywide:
    "Exact address key on exactly one roll parcel county-wide",
  address_loose:
    "Loose address key (directionals and quadrant dropped, text after the street suffix cut) on exactly one roll parcel",
  address_zip:
    "Loose address key on several roll parcels, exactly one in the permit's printed ZIP",
  address_fuzzy:
    "Same house number and a loose street one edit away, exactly one candidate in the permit's printed ZIP",
});

const SUFFIX = Object.freeze({
  STREET: "ST", STR: "ST", AVENUE: "AVE", AV: "AVE", DRIVE: "DR", ROAD: "RD",
  LANE: "LN", BOULEVARD: "BLVD", BLV: "BLVD", COURT: "CT", CIRCLE: "CIR",
  PLACE: "PL", PARKWAY: "PKWY", PKY: "PKWY", TRAIL: "TRL", TR: "TRL",
  HIGHWAY: "HWY", FREEWAY: "FWY", EXPRESSWAY: "EXPY", TERRACE: "TER",
  SQUARE: "SQ", CROSSING: "XING", COVE: "CV", POINT: "PT", RIDGE: "RDG",
  MOUNT: "MT", HOLLOW: "HOLW", GLEN: "GLN", HEIGHTS: "HTS", VIEW: "VW",
  VISTA: "VIS", BEND: "BND", CREEK: "CRK", MEADOW: "MDW", MEADOWS: "MDWS",
  SPRINGS: "SPGS", PLAZA: "PLZ", ALLEY: "ALY", CENTER: "CTR",
});
const DIRECTIONS = Object.freeze({
  NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W",
  NORTHEAST: "NE", NORTHWEST: "NW", SOUTHEAST: "SE", SOUTHWEST: "SW",
});
const DIRECTION_VALUES = new Set(Object.values(DIRECTIONS));
const SUFFIX_VALUES = new Set([
  ...Object.values(SUFFIX),
  "WAY", "RUN", "PASS", "PATH", "WALK", "LOOP", "ROW",
]);
const UNIT_PATTERN =
  /\s+(?:APT|UNIT|STE|SUITE|BLDG|#|SPC|LOT|FL|RM)\b\s*[:#]?\s*.*$/i;

/**
 * Exact address key `<house number>|<street>`: first comma-separated part,
 * unit text removed, directions and the street suffix abbreviated. `null`
 * when the line has no leading house number.
 */
export function addressKey(line) {
  if (!line) return null;
  let street = String(line)
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim()
    .split(",")[0]
    .trim();
  const unit = UNIT_PATTERN.exec(street);
  if (unit) street = street.slice(0, unit.index).trim();
  const match = street.match(/^0*(\d+)(?:\s+1\/2)?\s+(.+)$/);
  if (!match) return null;
  const tokens = match[2]
    .replace(/[.,#'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((token) => DIRECTIONS[token] ?? token);
  const last =
    tokens.length > 2 && DIRECTION_VALUES.has(tokens[tokens.length - 1])
      ? tokens.length - 2
      : tokens.length - 1;
  if (last >= 0 && SUFFIX[tokens[last]]) tokens[last] = SUFFIX[tokens[last]];
  return `${match[1]}|${tokens.join(" ")}`;
}

/**
 * Loose address key: the exact key with directionals (including a quadrant
 * such as `NE`) dropped and everything after the first street suffix cut, so
 * `1912 MAIN ST E` and `1912 EAST MAIN ST` share one key.
 */
export function looseAddressKey(line) {
  const key = addressKey(line);
  if (!key) return null;
  const [number, street] = key.split("|");
  const tokens = street
    .split(" ")
    .filter((token) => !DIRECTION_VALUES.has(token));
  const suffixAt = tokens.findIndex(
    (token, index) => index >= 1 && SUFFIX_VALUES.has(token),
  );
  const kept = suffixAt >= 0 ? tokens.slice(0, suffixAt + 1) : tokens;
  return kept.length ? `${number}|${kept.join(" ")}` : null;
}

/** True when the edit distance between two strings is at most one. */
export function withinOneEdit(left, right) {
  if (left === right) return true;
  if (Math.abs(left.length - right.length) > 1) return false;
  let index = 0;
  while (
    index < left.length &&
    index < right.length &&
    left[index] === right[index]
  ) {
    index += 1;
  }
  return (
    left.slice(index + 1) === right.slice(index + 1) ||
    left.slice(index) === right.slice(index + 1) ||
    left.slice(index + 1) === right.slice(index)
  );
}

/**
 * The five-digit ZIP printed at the end of an address, or null. `prefix`
 * limits it to the state's ZIP range (for example "3") so a trailing house or
 * suite number is not read as a ZIP.
 */
export function printedZip(address, { prefix = "" } = {}) {
  const match = String(address ?? "").match(/\b(\d{5})\b\s*$/);
  if (!match) return null;
  return match[1].startsWith(prefix) ? match[1] : null;
}

function addTo(map, key, value) {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(value);
  return set;
}

function only(set) {
  return set?.size === 1 ? [...set][0] : null;
}

/**
 * Index roll parcels for the rules above.
 *
 * @param {Iterable<{parcelIdentifier: string, address?: string|null,
 *   zip?: string|null, scope?: string|null}>} parcels
 *   `scope` is the issuer area the parcel belongs to (a jurisdiction key).
 * @param {{minimumFuzzyStreetLength?: number}} [options]
 */
export function createParcelAddressIndex(
  parcels,
  { minimumFuzzyStreetLength = 6 } = {},
) {
  const roll = new Set();
  const zipOf = new Map();
  const exactAll = new Map();
  const exactByScope = new Map();
  const looseAll = new Map();
  const looseByScope = new Map();
  const looseByNumber = new Map();

  for (const parcel of parcels) {
    const id = parcel.parcelIdentifier;
    if (!id) continue;
    roll.add(id);
    zipOf.set(id, String(parcel.zip ?? "").trim().slice(0, 5));
    const exact = addressKey(parcel.address);
    const loose = looseAddressKey(parcel.address);
    if (exact) {
      addTo(exactAll, exact, id);
      if (parcel.scope) addTo(exactByScope, `${parcel.scope}\u0000${exact}`, id);
    }
    if (loose) {
      const set = addTo(looseAll, loose, id);
      if (parcel.scope) addTo(looseByScope, `${parcel.scope}\u0000${loose}`, id);
      const [number, street] = loose.split("|");
      let streets = looseByNumber.get(number);
      if (!streets) {
        streets = new Map();
        looseByNumber.set(number, streets);
      }
      streets.set(street, set);
    }
  }

  /** Loose key, ZIP tie-break, then one-edit street in the printed ZIP. */
  function linkLoose(address, zip) {
    const loose = looseAddressKey(address);
    if (!loose) return { parcelIdentifier: null, rule: null, reason: "unparsable_address" };
    const hits = looseAll.get(loose);
    if (hits?.size === 1) {
      return { parcelIdentifier: only(hits), rule: "address_loose", reason: null };
    }
    if (hits) {
      if (zip) {
        const inZip = [...hits].filter((id) => zipOf.get(id) === zip);
        if (inZip.length === 1) {
          return { parcelIdentifier: inZip[0], rule: "address_zip", reason: null };
        }
      }
      return { parcelIdentifier: null, rule: null, reason: "address_on_several_parcels" };
    }
    const [number, street] = loose.split("|");
    if (!zip || street.length < minimumFuzzyStreetLength) {
      return { parcelIdentifier: null, rule: null, reason: "address_not_on_roll" };
    }
    const candidates = [];
    for (const [other, set] of looseByNumber.get(number) ?? []) {
      if (street === other || !withinOneEdit(street, other)) continue;
      for (const id of set) if (zipOf.get(id) === zip) candidates.push(id);
    }
    if (candidates.length === 1) {
      return { parcelIdentifier: candidates[0], rule: "address_fuzzy", reason: null };
    }
    return {
      parcelIdentifier: null,
      rule: null,
      reason: candidates.length ? "one_edit_on_several_parcels" : "address_not_on_roll",
    };
  }

  /** Exact key county-wide, then `linkLoose`. */
  function linkCountywide(address, zip, { exactRule = "address_countywide" } = {}) {
    const exact = addressKey(address);
    const hit = exact ? only(exactAll.get(exact)) : null;
    if (hit) return { parcelIdentifier: hit, rule: exactRule, reason: null };
    return linkLoose(address, zip);
  }

  /**
   * The issuer-area rules: printed parcel, then the exact key inside `scope`,
   * then (only when the exact key has no hit at all) the loose key inside it.
   */
  function linkScoped({ parcelIdentifier = null, address = null, scope }) {
    if (parcelIdentifier && roll.has(parcelIdentifier)) {
      return { parcelIdentifier, rule: "parcel", reason: null };
    }
    const exact = addressKey(address);
    const hits = exact ? exactByScope.get(`${scope}\u0000${exact}`) : null;
    if (hits?.size === 1) {
      return { parcelIdentifier: only(hits), rule: "address", reason: null };
    }
    if (!hits) {
      const loose = looseAddressKey(address);
      const looseHit = loose ? only(looseByScope.get(`${scope}\u0000${loose}`)) : null;
      if (looseHit) {
        return { parcelIdentifier: looseHit, rule: "address_loose", reason: null };
      }
    }
    return {
      parcelIdentifier: null,
      rule: null,
      reason: parcelIdentifier
        ? "parcel_not_on_roll"
        : !exact
          ? "no_parcel_unparsable_address"
          : !hits
            ? "no_parcel_address_not_on_roll"
            : "no_parcel_address_on_several_parcels",
    };
  }

  return Object.freeze({
    size: roll.size,
    hasParcel: (id) => roll.has(id),
    zipOf: (id) => zipOf.get(id) ?? null,
    linkLoose,
    linkCountywide,
    linkScoped,
  });
}
