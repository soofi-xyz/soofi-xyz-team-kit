/**
 * Mortgage source profiles: one per county Clerk/Recorder Official Records
 * portal that the mortgage harvest can read.
 *
 * `requestIdentifierPrefix` matches the loan `request_identifier` already in
 * Persist (`<prefix>:<instrument>`, for example `duval-or:2025129715`), so a
 * harvested document joins to its existing loan.
 *
 * @module src/counties/mortgage-profiles
 */

/**
 * @typedef {{
 *   county: string,
 *   state: string,
 *   vendor: "acclaim" | "publicsearch" | "hillsclerk-ori" | "maricopa-recorder-api" | "harris-cclerk-rp" | "aumentum-recorder",
 *   defaultWindow?: "day" | "month" | "year",
 *   earliest?: string,
 *   baseUrl: string,
 *   host?: string,
 *   bookType?: string,
 *   requestIdentifierPrefix: string,
 *   mortgageDocTypeCodes: readonly string[],
 *   extraMortgageDocTypeCodes?: readonly string[],
 *   acclaimDocTypeIds?: readonly number[],
 *   timeZone?: string,
 *   verifiedAt: string,
 *   notes: string,
 * }} MortgageProfile
 */

/**
 * @param {string} county - County key.
 * @param {string} name - Display name.
 * @returns {MortgageProfile} Texas publicsearch.us profile.
 */
function texasPublicsearch(county, name, extra = []) {
  return Object.freeze({
    county,
    state: "TX",
    vendor: "publicsearch",
    baseUrl: `https://${county}.tx.publicsearch.us`,
    host: `${county}.tx.publicsearch.us`,
    requestIdentifierPrefix: `${county}-or`,
    // DT = DEED OF TRUST, the Texas mortgage instrument.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    // Other new-loan instrument codes seen in the county's own doc-type counts (2026-11-26).
    // Modifications (MODT), releases and trustee deeds are deliberately excluded.
    extraMortgageDocTypeCodes: Object.freeze(extra),
    verifiedAt: "2026-11-26",
    notes: `${name} County Clerk on Neumo publicsearch.us. Cloudflare non-interactive check; data over the same-origin WebSocket. Index has no loan amount ($0.00 consideration); the amount is in the document image.`,
  });
}

/** @type {Readonly<Record<string, MortgageProfile>>} */
export const MORTGAGE_PROFILES = Object.freeze({
  duval: Object.freeze({
    county: "duval",
    state: "FL",
    vendor: "acclaim",
    baseUrl: "https://or.duvalclerk.com",
    bookType: "OR",
    requestIdentifierPrefix: "duval-or",
    // MTGTF = "TAX FREE MORTGAGE" (Florida intangible/doc-stamp exempt), seen in the pilot.
    mortgageDocTypeCodes: Object.freeze(["MTG", "MTGTF"]),
    // Other mortgage codes with their Acclaim doc-type ids (MTGCU 111, EMTG 93, MTGG 112, MTGND 155, MTGNI 113).
    extraMortgageDocTypeCodes: Object.freeze(["MTGCU", "EMTG", "MTGG", "MTGND", "MTGNI"]),
    // Acclaim doc-type ids for the listing search: MTG 110, MTGTF 114, MTGCU 111, EMTG 93,
    // MTGG 112, MTGND 155, MTGNI 113. Releases (SAT 129, SATNF 130, RELEASE 126,
    // PTL REL 125) are known but not harvested until that decision is made.
    acclaimDocTypeIds: Object.freeze([110, 114, 111, 93, 112, 155, 113]),
    defaultWindow: "month",
    verifiedAt: "2026-11-26",
    notes:
      "Acclaim portal. Disclaimer acceptance required per session. The whole-document PDF is scanned images (no text layer) and took about 52 s for 21 pages. US hosting egress timed out until the operator changed networks.",
  }),
  bexar: texasPublicsearch("bexar", "Bexar", ["MORTG", "M MORTG"]),
  collin: texasPublicsearch("collin", "Collin"),
  dallas: texasPublicsearch("dallas", "Dallas", ["CORR DT", "D/T & ASGMT", "MTG", "MDT", "MORTGAGE"]),
  denton: texasPublicsearch("denton", "Denton", ["MTG", "MDT", "ASSUMED MORTGAG", "COLLATERAL MTG", "AMENDED MORTGAG"]),
  // DTU in Tarrant is UCC filings, not deeds of trust.
  tarrant: texasPublicsearch("tarrant", "Tarrant", ["MDT"]),
  hillsborough: Object.freeze({
    county: "hillsborough",
    state: "FL",
    vendor: "hillsclerk-ori",
    baseUrl: "https://publicaccess.hillsclerk.com",
    requestIdentifierPrefix: "hillsborough-or",
    mortgageDocTypeCodes: Object.freeze(["MTG", "MTGNDOC", "MTGNT", "MTGNIT", "MTGREV"]),
    defaultWindow: "month",
    earliest: "19640826",
    verifiedAt: "2026-11-26",
    notes: "Open JSON search API, no gate. Whole result set per call; Truncated or a cut JSON response means split. Free daily D/P bulk files keep about two months.",
  }),
  maricopa: Object.freeze({
    county: "maricopa",
    state: "AZ",
    vendor: "maricopa-recorder-api",
    baseUrl: "https://publicapi.recorder.maricopa.gov",
    requestIdentifierPrefix: "maricopa-or",
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    defaultWindow: "day",
    earliest: "19470101",
    verifiedAt: "2026-11-26",
    notes: "Public JSON API, pages of 200, no offset cap. Names need one detail call per record. No APN, legal description or amount.",
  }),
  mecklenburg: Object.freeze({
    county: "mecklenburg",
    state: "NC",
    vendor: "aumentum-recorder",
    baseUrl: "https://meckrod.manatron.com",
    requestIdentifierPrefix: "mecklenburg-or",
    mortgageDocTypeCodes: Object.freeze(["D/T", "MTG"]),
    defaultWindow: "day",
    earliest: "19900301",
    verifiedAt: "2026-11-26",
    notes: "Aumentum Recorder; disclaimer accepted with operator approval. Infragistics form needs real Chrome. 20 rows per page with a TotalRows count. Pre-1990 is image-only (meckrodhistorical.com).",
  }),
  harris: Object.freeze({
    county: "harris",
    state: "TX",
    vendor: "harris-cclerk-rp",
    baseUrl: "https://www.cclerk.hctx.net/applications/websearch",
    requestIdentifierPrefix: "harris-or",
    mortgageDocTypeCodes: Object.freeze(["D/T"]),
    defaultWindow: "day",
    earliest: "19600101",
    verifiedAt: "2026-11-26",
    notes: "ASP.NET WebForms search, 200 rows per page with Next postbacks. Multi-day ranges warn 'too many records'. Images need login. Bulk FTP sold by County Clerk Data Sales.",
  }),
  // New counties carry the state in the key (lake-fl), so same-name counties in other
  // states never collide. Existing keys above are unchanged.
  "lake-fl": Object.freeze({
    county: "lake-fl",
    state: "FL",
    vendor: "acclaim",
    baseUrl: "https://officialrecords.lakecountyclerk.org",
    host: "officialrecords.lakecountyclerk.org",
    bookType: "O",
    requestIdentifierPrefix: "lake-fl-or",
    timeZone: "America/New_York",
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    // MTGE "exempt from both mtg docs and int tax", MTGED "exempt from mtg docs",
    // MTGEI "exempt from int tax", MTGC "consideration amounts different".
    extraMortgageDocTypeCodes: Object.freeze(["MTGE", "MTGED", "MTGEI", "MTGC"]),
    // Acclaim doc-type ids from the form's own list (61 types): MTG 41, MTGE 160, MTGED 161,
    // MTGEI 162, MTGC 163. Not harvested: MOD 39, ASG 17, SAT 55, REL 52, PR 50, FIN 29.
    // Closing deeds: D 26, DE 159, TD 122.
    acclaimDocTypeIds: Object.freeze([41, 160, 161, 162, 163]),
    defaultWindow: "day",
    // Form default From Record Date (10/11/1884); not a written coverage statement.
    earliest: "18841011",
    verifiedAt: "2026-12-15",
    notes:
      "Lake County Clerk on classic Acclaim (Telerik 2012) at the host root. Disclaimer per session (operator-approved). Grid JSON is lowercase {data,total}, RecordDate is /Date(ms)/, DocType is the code; rows carry TransactionId (closing id) and an empty ParcelNumber. 2026-12-01 one-day window: 69 rows = portal total 69. robots.txt returns HTTP 500 (no file). No CAPTCHA seen.",
  }),
  "brevard-fl": Object.freeze({
    county: "brevard-fl",
    state: "FL",
    vendor: "acclaim",
    baseUrl: "https://vaclmweb1.brevardclerk.us/AcclaimWeb",
    host: "vaclmweb1.brevardclerk.us",
    requestIdentifierPrefix: "brevard-fl-or",
    timeZone: "America/New_York",
    mortgageDocTypeCodes: Object.freeze(["M"]),
    // MTGEX "exempt doc & intangible taxes", MTGDOCEX "exempt doc stamp tax",
    // MTGINTEX "exempt intangible tax".
    extraMortgageDocTypeCodes: Object.freeze(["MTGEX", "MTGDOCEX", "MTGINTEX"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): M 106, MTGEX 158,
    // MTGDOCEX 161, MTGINTEX 159. Left out until a person decides: DEED/MORTGAGE COMBO
    // (DMTG 170). Not harvested: MODIFIED MORTGAGE (MM 118). Closing deeds: D 80, DEX 160.
    acclaimDocTypeIds: Object.freeze([106, 158, 161, 159]),
    defaultWindow: "day",
    // Form default From Record Date (1/1/1981); not a written coverage statement.
    earliest: "19810101",
    verifiedAt: "2026-12-15",
    notes:
      "Brevard County Clerk on AcclaimWeb under /AcclaimWeb. Disclaimer per session (operator-approved). Answers plain HTTP (200); robots.txt is a 404 (no file). No CAPTCHA seen.",
  }),
  "hudson-nj": Object.freeze({
    county: "hudson-nj",
    state: "NJ",
    vendor: "acclaim",
    baseUrl: "https://acclaim.hcnj.us/AcclaimWeb",
    host: "acclaim.hcnj.us",
    requestIdentifierPrefix: "hudson-nj-or",
    timeZone: "America/New_York",
    mortgageDocTypeCodes: Object.freeze(["MORTGAGES"]),
    // Acclaim doc-type id from the form's own list (2026-12-15): MORTGAGES 134. Left out
    // until a person decides: MORTGAGES BY MUNICIPALITY (MORTGAGESMUN 135).
    acclaimDocTypeIds: Object.freeze([134]),
    defaultWindow: "day",
    // No earliest: the form shows no start date; confirm the index start with the Register.
    verifiedAt: "2026-12-15",
    notes:
      "Hudson County Register on AcclaimWeb under /AcclaimWeb. Disclaimer per session (operator-approved). Answers plain HTTP (200). No CAPTCHA seen.",
  }),
  "franklin-wa": Object.freeze({
    county: "franklin-wa",
    state: "WA",
    vendor: "acclaim",
    baseUrl: "https://recording.franklin.co.franklin.wa.us:4444",
    host: "recording.franklin.co.franklin.wa.us:4444",
    requestIdentifierPrefix: "franklin-wa-or",
    timeZone: "America/Los_Angeles",
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): DT 88, MTG 111. Left out
    // until a person decides: DEED OF TRUST SECURE (DTS 193), MORTGAGE SECURE (MTGS 194).
    // Not harvested: assignments, trustee notices and trustee deeds.
    acclaimDocTypeIds: Object.freeze([88, 111]),
    defaultWindow: "day",
    // Form default From Record Date (1/1/1880); not a written coverage statement.
    earliest: "18800101",
    verifiedAt: "2026-12-15",
    notes:
      "Franklin County (WA) Auditor on Acclaim at the host root on port 4444. Disclaimer per session (operator-approved). Answers plain HTTP. No CAPTCHA seen.",
  }),
  "pend-oreille-wa": Object.freeze({
    county: "pend-oreille-wa",
    state: "WA",
    vendor: "acclaim",
    baseUrl: "https://aptitudeweb.pendoreille.org/AcclaimWeb",
    host: "aptitudeweb.pendoreille.org",
    requestIdentifierPrefix: "pend-oreille-wa-or",
    timeZone: "America/Los_Angeles",
    mortgageDocTypeCodes: Object.freeze(["DOT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MT"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): DOT 159, MT 215.
    // Corrected, amended and assigned instruments are not harvested.
    acclaimDocTypeIds: Object.freeze([159, 215]),
    defaultWindow: "day",
    // Form default From Record Date (1/1/1880); not a written coverage statement.
    earliest: "18800101",
    verifiedAt: "2026-12-15",
    notes:
      "Pend Oreille County Auditor on AcclaimWeb under /AcclaimWeb. Disclaimer per session (operator-approved). Answers plain HTTP; no reCAPTCHA on the doc-type search page (2026-12-15).",
  }),
});

/**
 * @param {string} county - County key.
 * @returns {MortgageProfile} Profile.
 */
export function requireMortgageProfile(county) {
  const profile = MORTGAGE_PROFILES[county];
  if (!profile) {
    throw new Error(
      `No mortgage profile for county "${county}". Known: ${Object.keys(MORTGAGE_PROFILES).join(", ")}`,
    );
  }
  return profile;
}
