/**
 * Gwinnett source terms → lexicon `property_improvement` type / action /
 * status. One function per source vocabulary; each returns `null` for a row
 * that is not property work (signs, zoning, licensing) and `[type, action]`
 * otherwise. `type` may be null when the source text does not say (kept and
 * counted, never guessed).
 *
 * The mappings are source-profile knowledge (permit evidence preflight:
 * "put source terms and classification mappings in the county/source profile
 * and test them with fixtures"). A positive class always comes from explicit
 * source text.
 */
const clean = (value) =>
  value == null ? null : String(value).replace(/\s+/g, " ").trim() || null;

const RESIDENTIAL_CENSUS = /^(101|102|103|104|105|434|438|645|646|647|648)\b/;

/** County weekly report and Accela detail: Type of Work, Census Code, Use. */
export function classifyCountyPermit({ typeOfWork, censusCode, use, commRes }) {
  const work = clean(typeOfWork) ?? "";
  const census = clean(censusCode) ?? "";
  const usage = clean(use) ?? "";
  const residential =
    RESIDENTIAL_CENSUS.test(census) ||
    /Single Family|Townhouse|Duplex|Residential|Mobile Home|Multi-family/i.test(usage) ||
    clean(commRes) === "Residential";
  if (/^Mechanical/.test(work)) return ["MechanicalHVAC", null];
  if (/^Electrical Only$|^Cable TV/.test(work)) return ["Electrical", null];
  if (/^Plumbing/.test(work)) return ["Plumbing", null];
  if (/^Irrigation/.test(work)) return ["LandscapeIrrigation", null];
  if (/^Fire (Sprinkler|Alarm|Commercial Hood)$/.test(work)) return ["FireProtectionSystem", null];
  if (/^Demolition$/.test(work) || /^64[5-9]\b/.test(census)) return ["Demolition", "Remove"];
  if (/^(Land Disturbance|Grubbing)$/.test(work)) return ["SiteDevelopment", null];
  if (/^(Building Addition|Additions?)$/.test(work)) return ["BuildingAddition", "Addition"];
  if (/Swimming Pool/i.test(usage) || /^Swimming Pools$/.test(work)) return ["PoolSpaInstallation", null];
  if (/^Mobile Home$/.test(usage)) return ["MobileHomeRV", null];
  if (/^Moved In House$/.test(usage)) return ["StructureMove", null];
  if (/^(Complete Building|Complete Building Permit|Complete Structure|New Construction|Shell Building)$/.test(work)) {
    return [residential ? "ResidentialConstruction" : "CommercialConstruction", "New"];
  }
  if (/^(Remodel|Interior Finish|Spec Space Complete|Spec Space Incomplete|Tenant Change)$/.test(work)) {
    return ["GeneralBuilding", "Alteration"];
  }
  if (/^(Repair|Fire Repair|Storm Repair)$/.test(work)) return ["GeneralBuilding", "Repair"];
  if (/^(Miscellaneous Construction|Resume Construction|Other)$/.test(work)) return ["GeneralBuilding", null];
  // no type of work printed: the census code alone
  if (!work && /^(101|102|103|104|105)\b/.test(census)) return ["ResidentialConstruction", "New"];
  if (!work && /^(434|437)\b/.test(census)) return ["GeneralBuilding", "Alteration"];
  if (!work && /^(328|438|319|32\d)\b/.test(census)) return ["GeneralBuilding", null];
  return [null, null];
}

/** Accela grid record type, used only when the detail fields give no type. */
export function classifyAccelaRecordType(recordType) {
  const type = clean(recordType) ?? "";
  if (/Electrical/i.test(type)) return ["Electrical", null];
  if (/Mechanical|HVAC/i.test(type)) return ["MechanicalHVAC", null];
  if (/Plumbing|Water Heater/i.test(type)) return ["Plumbing", null];
  if (/Demolition/i.test(type)) return ["Demolition", "Remove"];
  if (/Pool/i.test(type)) return ["PoolSpaInstallation", null];
  if (/Building|Residential|Commercial/i.test(type)) return ["GeneralBuilding", null];
  return [null, null];
}

/**
 * County Accela record status.
 *
 *   issued    Issued / Final / CO Issued …            → Permitted
 *   later     Renewed, Extended                        → Permitted
 *             Completed                                → Completed
 *   expired   Expired (issued, then lapsed)            → no lexicon status
 *   closed    Closed, exactly                          → no lexicon status;
 *             a separate optional source (it does not say the permit was
 *             issued or the work finaled)
 *   skip      everything else (applications, voids, withdrawals)
 *
 * Registration record types count only with an issued status.
 */
export function classifyAccelaStatus(status, recordType) {
  const value = clean(status) ?? "";
  const registration = /Registration/i.test(clean(recordType) ?? "");
  if (/Issued|Final/i.test(value)) return { statusClass: "issued", lexiconStatus: "Permitted" };
  if (registration) return { statusClass: "skip", lexiconStatus: null };
  if (/^(Renewed|Extended)$/i.test(value)) return { statusClass: "later", lexiconStatus: "Permitted" };
  if (/^Completed$/i.test(value)) return { statusClass: "later", lexiconStatus: "Completed" };
  if (/^Expired$/i.test(value)) return { statusClass: "expired", lexiconStatus: null };
  if (/^Closed$/i.test(value)) return { statusClass: "closed", lexiconStatus: null };
  return { statusClass: "skip", lexiconStatus: null };
}

/** City of Lilburn EnerGov case status → lexicon status. */
export const LILBURN_STATUS = Object.freeze({
  Complete: "Completed",
  Active: "Permitted",
  Void: "Cancelled",
  Rejected: "Cancelled",
  Hold: "OnHold",
  "In Review": "Planned",
  Submitted: "Planned",
  "Submitted Online": "Planned",
});

/** City of Lilburn EnerGov case types. */
export function classifyLilburn(caseType) {
  const type = clean(caseType) ?? "";
  if (/^(Sign|Temporary Use|Vacant\/Foreclosed|STR |Zoning|Non-Residential CO|Residential CO)/.test(type)) return null;
  const residential = /\(Residential\)/.test(type);
  if (/^Land Disturbance/.test(type)) return ["SiteDevelopment", null];
  if (/ - New$/.test(type) && /^Building/.test(type)) {
    return [residential ? "ResidentialConstruction" : "CommercialConstruction", "New"];
  }
  if (/ - Shell$/.test(type)) return ["CommercialConstruction", "New"];
  if (/ - Addition$/.test(type)) return ["BuildingAddition", "Addition"];
  if (/ - Demolition/.test(type)) return ["Demolition", "Remove"];
  if (/ - Electrical$/.test(type)) return ["Electrical", null];
  if (/ - Mechanical$/.test(type)) return ["MechanicalHVAC", null];
  if (/ - Plumbing$/.test(type)) return ["Plumbing", null];
  if (/ - Pool/.test(type)) return ["PoolSpaInstallation", "New"];
  if (/ - (Renovation\/Alteration|Interior Finish)$/.test(type)) return ["GeneralBuilding", "Alteration"];
  if (/Tall Structure \(TSP\) - New$/.test(type)) return ["GeneralBuilding", "New"];
  if (/Tall Structure \(TSP\) - Alteration/.test(type)) return ["GeneralBuilding", "Alteration"];
  return ["GeneralBuilding", null];
}

/** City of Peachtree Corners monthly-layer categories. */
export function classifyPeachtreeCorners(category) {
  const value = (clean(category) ?? "").toUpperCase();
  if (!value) return ["GeneralBuilding", null];
  // signs; "Development" is a land development plan, not a building permit
  if (/^SIGN|SIGN BASE|^DEVELOPMENT$/.test(value)) return null;
  const commercial = /^COM/.test(value);
  if (/REROOF|ROOF/.test(value)) return ["Roofing", "Replacement"];
  if (/DEMOLITION/.test(value)) return ["Demolition", "Remove"];
  if (/ADDITION/.test(value)) return ["BuildingAddition", "Addition"];
  if (/NEW/.test(value)) return [commercial ? "CommercialConstruction" : "ResidentialConstruction", "New"];
  if (/ELECTRICAL|SERVICE UPGRADE|LOW VOLTAGE/.test(value)) return ["Electrical", null];
  if (/MECHANICAL|FURNACE/.test(value)) return ["MechanicalHVAC", null];
  if (/PLUMBING|WATER HEATER/.test(value)) return ["Plumbing", null];
  if (/SWIMMING POOL/.test(value)) return ["PoolSpaInstallation", "New"];
  if (/SIDING/.test(value)) return ["ExteriorOpeningsAndFinishes", null];
  if (/FENCE/.test(value)) return ["Fencing", null];
  if (/IRRIGATION/.test(value)) return ["LandscapeIrrigation", null];
  if (/ALTERATION|RENO|REMODEL/.test(value)) return ["GeneralBuilding", "Alteration"];
  return ["GeneralBuilding", null];
}

/** Peachtree Corners: one row → common fields, whatever the month's columns. */
export function peachtreeCornersRow(attributes) {
  const a = attributes ?? {};
  const epochDay = (ms) =>
    Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : null;
  const usDay = (value) => {
    const match = clean(value)?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return match ? `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}` : null;
  };
  const issuedRaw = a.USER_DateIssued ?? a.USER_Date_ ?? a.Date_Issue ?? a.F7;
  return {
    permitNumber: clean(a.USER_PermitNumber ?? a.USER_Permi ?? a.Permit__ ?? a.PermitNum ?? a.Permit_Lis),
    address: clean(a.USER_AddressDisplayString ?? a.USER_Addre ?? a.Address ?? a.F2),
    category: clean(a.USER_Category ?? a.USER_Categ ?? a.Category ?? a.F5),
    issued: typeof issuedRaw === "number" ? epochDay(issuedRaw) : usDay(issuedRaw),
    finaled: typeof a.USER_DateFinaled === "number" ? epochDay(a.USER_DateFinaled) : null,
    parcel: clean(a.USER_ParcelNumber),
  };
}

/** City of Snellville report: type code, its description, project description. */
export function classifySnellville(code, description, projectDescription) {
  const c = `${code ?? ""} ${description ?? ""}`.toUpperCase();
  const d = (projectDescription ?? "").toUpperCase();
  if (/^(SIGN|MENU|ZONING|SAFETY|TEMP USE|ADM VAR|BOA|SUP|OPEN REC|RZ|ANNEX|BUS|ALC|PRIVATE)/.test(c)) return null;
  if (/ROOF/.test(d)) return ["Roofing", "Replacement"];
  if (/^RES NEW/.test(c)) return ["ResidentialConstruction", "New"];
  if (/^COM NEW/.test(c)) return ["CommercialConstruction", "New"];
  if (/^RES ADD/.test(c)) {
    return /REMODEL|RENOVAT|INTERIOR/.test(d) && !/ADDITION/.test(d)
      ? ["GeneralBuilding", "Alteration"]
      : ["BuildingAddition", "Addition"];
  }
  if (/^COM REM/.test(c)) return ["GeneralBuilding", "Alteration"];
  if (/^DEMO/.test(c)) return ["Demolition", "Remove"];
  if (/^(ELEC|EEC)/.test(c)) return ["Electrical", null];
  if (/^HVAC|MECH/.test(c)) return ["MechanicalHVAC", null];
  if (/^PLB|PLUMB/.test(c)) return ["Plumbing", null];
  if (/^POOL/.test(c)) return ["PoolSpaInstallation", "New"];
  if (/^(SDC|SDR|LDP|LAND)/.test(c)) return ["SiteDevelopment", null];
  if (/FENCE/.test(d)) return ["Fencing", null];
  // 2003-2006 permit cards: free-text permit type and property use
  if (/SIGN|BANNER|TEMPORARY USE|ZONING/.test(c)) return null;
  if (/ROOF/.test(c)) return ["Roofing", "Replacement"];
  if (/DEMOL/.test(c)) return ["Demolition", "Remove"];
  if (/POOL/.test(c)) return ["PoolSpaInstallation", "New"];
  if (/ADDITION/.test(c)) return ["BuildingAddition", "Addition"];
  if (/ALT|REMODEL|RENOV|FINISH|REPAIR/.test(c)) return ["GeneralBuilding", "Alteration"];
  if (/ELECTRIC/.test(c)) return ["Electrical", null];
  if (/HVAC|MECHANICAL|HEAT/.test(c)) return ["MechanicalHVAC", null];
  if (/PLUMB/.test(c)) return ["Plumbing", null];
  if (/COMMERCIAL|MULTI-FAMILY|OFFICE|RETAIL|INDUSTRIAL/.test(c) && /NEW/.test(c)) return ["CommercialConstruction", "New"];
  if (/SINGLE FAMILY|DWELLING|RESIDEN|TOWN ?HO|DUPLEX/.test(c) && !/ACCESSORY/.test(c)) return ["ResidentialConstruction", "New"];
  return ["GeneralBuilding", null];
}
