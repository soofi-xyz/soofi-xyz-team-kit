/**
 * Tarrant County, TX municipal permits → lexicon `property_improvement` type,
 * action and status. The rules the 2026-11 gap-fill published (archive
 * baguqeerauyztzy3dbtg4k7sod62q4rfiege3dct7fwvwk7kvt5z4askk6j7a) with: only
 * explicit source text drives a value, anything unmapped stays null, and an
 * Expired status stays null (the lexicon has no Expired value).
 *
 * `classify({typeText, status, completed})` is the `classify` hook of
 * `src/permits/bulk/vendor-rows.mjs`: `typeText` is the vendor's permit type
 * (EnerGov: `CaseType | CaseWorkclass`; MyGov: project title), `completed`
 * is true when the vendor already marks the project complete.
 */

/** First match wins. */
export const TYPE_RULES = Object.freeze([
  [/solar/i, "Solar"],
  [/re-?roof|roof/i, "Roofing"],
  [/demoli/i, "Demolition"],
  [/fire (alarm|sprinkler|suppression|line)|fire -|sprinkler|underground fire|fire protection|hood suppression/i, "FireProtectionSystem"],
  [/irrigation|backflow|lawn sprinkler/i, "LandscapeIrrigation"],
  [/swimming pool|pool|spa|hot tub/i, "PoolSpaInstallation"],
  [/fence|screening wall/i, "Fencing"],
  [/gas (line|test|piping)|gas permit|\bgas\b/i, "GasInstallation"],
  [/plumb|water heater|sewer|water line|slab leak|water meter/i, "Plumbing"],
  [/mechanic|hvac|furnace|compressor|condenser|air handler|a\/c\b/i, "MechanicalHVAC"],
  [/electric|generator|panel|service change|charger|power storage|battery/i, "Electrical"],
  [/window|door replacement|siding/i, "ExteriorOpeningsAndFinishes"],
  [/drive ?approach|driveway/i, "DrivewayPermit"],
  [/right of way|row permit|\brow\b/i, "RightOfWayPermit"],
  [/tree removal/i, "VegetationRemoval"],
  [/water well/i, "WellPermit"],
  [/move|relocat/i, "StructureMove"],
  [/mobile home|manufactured home/i, "MobileHomeRV"],
  [
    /(new|initial).*(single family|residence|dwelling|duplex|townhome)|residential new|new construction application.*resid|building residential: new construction/i,
    "ResidentialConstruction",
  ],
  [
    /new commercial|commercial.*new|non-residential new|multi-?family building|commercial: new construction|shell building/i,
    "CommercialConstruction",
  ],
  [/addition/i, "BuildingAddition"],
  [/swppp|civil construction|grading|site development|paving|flatwork|retaining wall/i, "SiteDevelopment"],
  [
    /building|remodel|alteration|repair|foundation|accessory|shed|carport|pergola|patio|deck|porch|arbor|finish.?out|rehabilitation|structure/i,
    "GeneralBuilding",
  ],
]);

export const ACTION_RULES = Object.freeze([
  [/demoli|removal/i, "Remove"],
  [/addition/i, "Addition"],
  [/\bnew\b|new construction|initial/i, "New"],
  [/replace|changeout|re-?roof|re-?pipe/i, "Replacement"],
  [/repair/i, "Repair"],
  [/alteration|remodel|finish.?out|rehab/i, "Alteration"],
]);

const STATUS_VALUES = {
  Completed: ["finaled", "final", "complete", "completed", "closed", "admin final", "certificate issued", "coo issued", "approved - final", "finalized"],
  Permitted: ["issued", "issued/open", "approved", "fees paid", "active", "permit issued", "plan review approved"],
  Planned: ["in review", "submitted", "submitted - online", "fees due", "plan review requires resubmit", "pending", "request", "applied", "processing", "processed", "incomplete"],
  OnHold: ["on hold", "stop work order", "suspend", "suspended", "hold"],
  Cancelled: ["void", "withdrawn", "withdrew", "denied", "disapproved", "cancel", "deny", "cancelled", "canceled", "rejected"],
};
export const STATUS_MAP = Object.freeze(
  Object.fromEntries(Object.entries(STATUS_VALUES).flatMap(([value, raws]) => raws.map((raw) => [raw, value]))),
);

/**
 * Permit types that are not improvements (snapshot plan `notImprovementTerms`,
 * whole-word match on the permit type). Garage sales, rentals, registrations,
 * events, vendors, temporary signs and tents, receipts and inspections without
 * a permit.
 */
export const TARRANT_NOT_IMPROVEMENT_TERMS = Object.freeze([
  "garage sale",
  "rental management",
  "short term rental",
  "facility rental",
  "registration",
  "license renewal",
  "quadplex renewal",
  "vacant building renewal",
  "special event",
  "special events",
  "temporary sign",
  "sign temporary",
  "tent",
  "canopy",
  "mobile vendor",
  "mobile food",
  "food truck",
  "food vendor",
  "temporary food",
  "itinerant food",
  "food manager",
  "food handler",
  "regulated facility",
  "massage",
  "alcoholic beverage",
  "open records",
  "fireworks",
  "clean and show",
  "receipts",
  "misc insp",
  "consultation",
  "tap fees",
  "apartment inspections",
  "health",
]);

const first = (rules, text) => {
  for (const [pattern, value] of rules) if (pattern.test(text)) return value;
  return null;
};

export function tarrantImprovementType(typeText) {
  return typeText ? first(TYPE_RULES, typeText) : null;
}

export function tarrantImprovementAction(typeText) {
  return typeText ? first(ACTION_RULES, typeText) : null;
}

export function tarrantImprovementStatus(status, { completed = false } = {}) {
  if (completed) return "Completed";
  return STATUS_MAP[String(status ?? "").trim().toLowerCase()] ?? null;
}

export function classify({ typeText, status, completed = false }) {
  return {
    improvement_type: tarrantImprovementType(typeText),
    improvement_action: tarrantImprovementAction(typeText),
    improvement_status: tarrantImprovementStatus(status, { completed }),
  };
}

export default classify;
