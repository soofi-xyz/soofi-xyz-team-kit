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
 *   vendor: "acclaim" | "publicsearch" | "hillsclerk-ori" | "maricopa-recorder-api" | "harris-cclerk-rp" | "aumentum-recorder" | "browserview" | "eagleweb" | "i2" | "tyler-selfservice" | "pasco-clerk" | "avenu-clearview" | "nyc-acris" | "landmarkweb" | "edoctec" | "missoula-research" | "bis-ky" | "bis-carolina" | "skagit-recording" | "laserfiche-weblink" | "press",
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
 *   encryptsInBrowser?: boolean,
 *   tylerSearchId?: string,
 *   tylerDateField?: string,
 *   humanCheck?: boolean,
 *   tylerDocTypes?: ReadonlyArray<readonly [string, string]>,
 *   acrisBorough?: string,
 *   offices?: readonly {name: string, baseUrl: string}[],
 *   docTypeNameInclude?: string,
 *   docTypeNameExclude?: string,
 *   bisMode?: "it" | "name",
 *   laserficheRepo?: string,
 *   laserficheSearchPath?: string,
 *   bisDocTypeNames?: readonly string[],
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

/**
 * @param {string} county - County key.
 * @param {string} borough - ACRIS borough code (1 Manhattan, 2 Bronx, 3 Brooklyn, 4 Queens); a document belongs
 *   to the county when one of its Legals rows is in this borough.
 * @param {string} name - Borough name.
 * @returns {MortgageProfile} New York City ACRIS open-data profile.
 */
function nycAcris(county, borough, name) {
  return Object.freeze({
    county,
    state: "NY",
    vendor: "nyc-acris",
    baseUrl: "https://data.cityofnewyork.us",
    host: "data.cityofnewyork.us",
    requestIdentifierPrefix: `${county}-acris`,
    timeZone: "America/New_York",
    acrisBorough: borough,
    // ACRIS Document Control Codes (open data 7isb-wh4c, 2026-12-15): MTGE MORTGAGE, M&CON MORTGAGE AND
    // CONSOLIDATION, CMTG COLLATERAL MORTGAGE, SMTG SUNDRY MORTGAGE. Master mortgages, agreements,
    // modifications, spreaders, assignments, satisfactions, releases and corrections are not harvested.
    mortgageDocTypeCodes: Object.freeze(["MTGE"]),
    extraMortgageDocTypeCodes: Object.freeze(["M&CON", "CMTG", "SMTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes: `${name}: NYC Department of Finance ACRIS through NYC Open Data (Real Property Master, Parties, Legals). The ACRIS website's document search is closed to robots (robots.txt Disallow /DS/), so only the open-data API is read; its robots.txt allows it. No login, no CAPTCHA. Open data is published through its good_through_date (about two weeks behind).`,
  });
}

/**
 * @param {{county: string, state: string, baseUrl: string, timeZone: string, codes: string[], extra?: string[], note: string}} o
 * @returns {MortgageProfile} Avenu 20/20 Perfect Vision I2 office profile (searching free, no account).
 */
function avenuI2(o) {
  return Object.freeze({
    county: o.county,
    state: o.state,
    vendor: "i2",
    baseUrl: o.baseUrl,
    host: new URL(o.baseUrl).host,
    requestIdentifierPrefix: `${o.county}-rec`,
    timeZone: o.timeZone,
    mortgageDocTypeCodes: Object.freeze(o.codes),
    extraMortgageDocTypeCodes: Object.freeze(o.extra ?? []),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes: `Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-warranty/no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA. ${o.note}`,
  });
}

/**
 * @param {{county: string, state: string, baseUrl: string, timeZone: string, codes: string[], extra?: string[], note: string}} o
 * @returns {MortgageProfile} Pioneer/Catalis LandmarkWeb profile (anonymous index search, no CAPTCHA).
 */
function landmarkWeb(o) {
  return Object.freeze({
    county: o.county,
    state: o.state,
    vendor: "landmarkweb",
    baseUrl: o.baseUrl,
    host: new URL(o.baseUrl).host,
    requestIdentifierPrefix: `${o.county}-rec`,
    timeZone: o.timeZone,
    mortgageDocTypeCodes: Object.freeze(o.codes),
    extraMortgageDocTypeCodes: Object.freeze(o.extra ?? []),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes: `LandmarkWeb. Anonymous index search after the site's own as-is disclaimer (no indemnity); robots.txt 404; no CAPTCHA key on the search panel. One search returns at most 2000 rows. ${o.note}`,
  });
}

/** Vermont mortgage type names kept from an all-types I2 search (each town keeps its own type list). */
const VT_MORTGAGE_INCLUDE = String.raw`\b(?:MORTG\w*|MTGE?\.?|HOME EQUITY|DEED OF TRUST)\b|^M?S?D\b`;
const VT_MORTGAGE_EXCLUDE = String.raw`DISCHARG|RELEASE|\bREL\b|ASSIGN|ASSING|SUBORD|SUBDN|MODIF|MODID|\bMOD\b|WAIVER|\bPOA\b|NOTE\b|AFFIDAVIT|CONSENT|ADDENDUM|EXHIBIT|SCHEDULE|LICENSE|NOTICE|RE-?RECORD|CLARIF|EXTENSION|INSURANCE|SIGNATURE|PAGE|TRANSFER|ASSUMPTION|ATTACHMENT|SUPPL|RIDER|INDENTUR|MORTGAGEE|SATISF|PARTIAL|AMEND|CORRECT|PRIORITY`;

/**
 * @param {{county: string, towns: [string, string][], note: string}} o - towns as [name, I2 office URL]
 * @returns {MortgageProfile} Vermont county read from the I2 offices of the towns that put their land records online.
 */
function vermontTowns(o) {
  return Object.freeze({
    county: o.county,
    state: "VT",
    vendor: "i2",
    baseUrl: o.towns[0][1],
    host: new URL(o.towns[0][1]).host,
    offices: Object.freeze(o.towns.map(([name, baseUrl]) => Object.freeze({ name, baseUrl }))),
    docTypeNameInclude: VT_MORTGAGE_INCLUDE,
    docTypeNameExclude: VT_MORTGAGE_EXCLUDE,
    requestIdentifierPrefix: `${o.county}-rec`,
    timeZone: "America/New_York",
    mortgageDocTypeCodes: Object.freeze(["-2"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes: `Vermont land records are kept by each town clerk. Only these towns' indexes are on Avenu I2 (free search, no account, plain disclaimer, no CAPTCHA): ${o.towns.map(([n]) => n).join(", ")}. Each town is searched for all types and the mortgage types are kept by name (MORTGAGE, MORTGAGE DEED, COMMERCIAL/HOME EQUITY/LINE OF CREDIT mortgages); discharges, assignments, riders, modifications and waivers are left out. Other towns in the county are not covered. ${o.note}`,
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
    extraMortgageDocTypeCodes: Object.freeze(["MTGEX", "MTGDOCEX", "MTGINTEX", "DMTG"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): M 106, MTGEX 158,
    // MTGDOCEX 161, MTGINTEX 159. DEED/MORTGAGE COMBO DMTG 170 included
    // (Richard, 2026-12-15: purchase mortgages are undercounted without it).
    // Not harvested: MODIFIED MORTGAGE (MM 118). Closing deeds: D 80, DEX 160.
    acclaimDocTypeIds: Object.freeze([106, 158, 161, 159, 170]),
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
    // MORTGAGES BY MUNICIPALITY: the city is the lender on a lot/block (read 2026-12-15:
    // Jersey City loans on owners' parcels). Included per Richard, 2026-12-15.
    extraMortgageDocTypeCodes: Object.freeze(["MORTGAGES BY MUNICIPALITY"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): MORTGAGES 134,
    // MORTGAGESMUN 135.
    acclaimDocTypeIds: Object.freeze([134, 135]),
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
  "eagle-co": Object.freeze({
    county: "eagle-co",
    state: "CO",
    vendor: "acclaim",
    baseUrl: "https://acclaim.eaglecounty.us/AcclaimWeb",
    host: "acclaim.eaglecounty.us",
    requestIdentifierPrefix: "eagle-co-or",
    timeZone: "America/Denver",
    mortgageDocTypeCodes: Object.freeze(["159"]),
    extraMortgageDocTypeCodes: Object.freeze(["236"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): DEED OF TRUST 68 (code 159), MORTGAGE 88 (code 236). Left out until decided: DEED OF TRUST/INTERVAL (150, timeshare).
    acclaimDocTypeIds: Object.freeze([68, 88]),
    defaultWindow: "day",
    // Form default From Record Date; not a written coverage statement.
    earliest: "17740101",
    verifiedAt: "2026-12-15",
    notes:
      "Eagle County Clerk and Recorder on Acclaim. Standard no-warranty disclaimer per session (operator-approved 2026-12-15). Answers plain HTTP; no robots.txt rules; no CAPTCHA on the doc-type search page.",
  }),
  "grand-co": Object.freeze({
    county: "grand-co",
    state: "CO",
    vendor: "acclaim",
    baseUrl: "https://recording.co.grand.co.us/acclaimweb",
    host: "recording.co.grand.co.us",
    requestIdentifierPrefix: "grand-co-or",
    timeZone: "America/Denver",
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["T", "MOR", "REM"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): DT 327, T 588 (both DEED OF TRUST), MOR 422, REM 521. Left out: chattel mortgages (CHATMTG 210, CM 215), RATDT 505.
    acclaimDocTypeIds: Object.freeze([327, 588, 422, 521]),
    defaultWindow: "day",
    // Form default From Record Date; not a written coverage statement.
    earliest: "19600101",
    verifiedAt: "2026-12-15",
    notes:
      "Grand County Clerk and Recorder on Acclaim. Standard no-warranty disclaimer per session (operator-approved 2026-12-15). Answers plain HTTP; no robots.txt rules; no CAPTCHA on the doc-type search page.",
  }),
  "santa-rosa-fl": Object.freeze({
    county: "santa-rosa-fl",
    state: "FL",
    vendor: "acclaim",
    baseUrl: "https://acclaim.srccol.com/AcclaimWeb",
    host: "acclaim.srccol.com",
    requestIdentifierPrefix: "santa-rosa-fl-or",
    timeZone: "America/Chicago",
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG2", "MTG3", "MTG4"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): MTG 101, MTG2 102 (no intangible), MTG3 103 (no doc and no intangible), MTG4 135 (no doc).
    acclaimDocTypeIds: Object.freeze([101, 102, 103, 135]),
    defaultWindow: "day",
    // Form default From Record Date; not a written coverage statement.
    earliest: "19820101",
    verifiedAt: "2026-12-15",
    notes:
      "Santa Rosa County Clerk on Acclaim. Standard no-warranty disclaimer per session (operator-approved 2026-12-15). Answers plain HTTP; no robots.txt rules; no CAPTCHA on the doc-type search page.",
  }),
  "horry-sc": Object.freeze({
    county: "horry-sc",
    state: "SC",
    vendor: "acclaim",
    baseUrl: "https://acclaimweb.horrycounty.org/acclaimweb",
    host: "acclaimweb.horrycounty.org",
    requestIdentifierPrefix: "horry-sc-or",
    timeZone: "America/New_York",
    mortgageDocTypeCodes: Object.freeze(["002"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): MORTGAGE 199 (code 002). Left out until decided: mortgage book, bond and misc types (005, 025, 089, 091, 118, 502).
    acclaimDocTypeIds: Object.freeze([199]),
    defaultWindow: "day",
    // Form default From Record Date; not a written coverage statement.
    earliest: "19840101",
    verifiedAt: "2026-12-15",
    notes:
      "Horry County Register of Deeds on Acclaim. Standard no-warranty disclaimer per session (operator-approved 2026-12-15). Answers plain HTTP; no robots.txt rules; no CAPTCHA on the doc-type search page.",
  }),
  "pickens-sc": Object.freeze({
    county: "pickens-sc",
    state: "SC",
    vendor: "acclaim",
    baseUrl: "https://www.pickensscrod.us/AcclaimWeb",
    host: "www.pickensscrod.us",
    requestIdentifierPrefix: "pickens-sc-or",
    timeZone: "America/New_York",
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG NO FEE"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): MTG 241, MTG NO FEE 242. Affidavits, agreements and other M/ types are not new loans.
    acclaimDocTypeIds: Object.freeze([241, 242]),
    defaultWindow: "day",
    // Form default From Record Date; not a written coverage statement.
    earliest: "18280101",
    verifiedAt: "2026-12-15",
    notes:
      "Pickens County Register of Deeds on Acclaim. Standard no-warranty disclaimer per session (operator-approved 2026-12-15). Answers plain HTTP; no robots.txt rules; no CAPTCHA on the doc-type search page.",
  }),
  "chelan-wa": Object.freeze({
    county: "chelan-wa",
    state: "WA",
    vendor: "acclaim",
    baseUrl: "https://acclaim.co.chelan.wa.us/acclaimweb",
    host: "acclaim.co.chelan.wa.us",
    requestIdentifierPrefix: "chelan-wa-or",
    timeZone: "America/Los_Angeles",
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): DT 101, MTG 119.
    acclaimDocTypeIds: Object.freeze([101, 119]),
    defaultWindow: "day",
    // Form default From Record Date; not a written coverage statement.
    earliest: "18800101",
    verifiedAt: "2026-12-15",
    notes:
      "Chelan County Auditor on Acclaim. Standard no-warranty disclaimer per session (operator-approved 2026-12-15). Answers plain HTTP; no robots.txt rules; no CAPTCHA on the doc-type search page.",
  }),
  "douglas-wa": Object.freeze({
    county: "douglas-wa",
    state: "WA",
    vendor: "acclaim",
    baseUrl: "https://edocs.douglascountywa.gov/AcclaimWeb",
    host: "edocs.douglascountywa.gov",
    requestIdentifierPrefix: "douglas-wa-or",
    timeZone: "America/Los_Angeles",
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    // Acclaim doc-type ids from the form's own list (2026-12-15): DT 112, MTG 159. REDT (reinstatement) not harvested.
    acclaimDocTypeIds: Object.freeze([112, 159]),
    defaultWindow: "day",
    // Form default From Record Date; not a written coverage statement.
    earliest: "19690117",
    verifiedAt: "2026-12-15",
    notes:
      "Douglas County Auditor on Acclaim. Standard no-warranty disclaimer per session (operator-approved 2026-12-15). Answers plain HTTP; no robots.txt rules; no CAPTCHA on the doc-type search page.",
  }),
  "osceola-fl": Object.freeze({
    county: "osceola-fl",
    state: "FL",
    vendor: "browserview",
    baseUrl: "https://officialrecords.osceolaclerk.org/BrowserView",
    host: "officialrecords.osceolaclerk.org",
    requestIdentifierPrefix: "osceola-fl-or",
    timeZone: "America/New_York",
    // Codes from api/document/doctypes, search group MORTGAGE (2026-12-15). Left out until
    // decided: NOTE and the TIMESHARE MORTGAGE group (TSMTG, TSMTG1, TSMOD).
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG1", "MTG2", "MTG3"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Osceola County Clerk on BrowserView (NewVision). Anonymous JSON search, encryptData 0, no CAPTCHA, robots.txt 404. One row per party; grouped by doc_id.",
  }),
  "pinal-az": Object.freeze({
    county: "pinal-az",
    state: "AZ",
    vendor: "acclaim",
    baseUrl: "https://acclaim.pinalcountyaz.gov/AcclaimWeb",
    host: "acclaim.pinalcountyaz.gov",
    requestIdentifierPrefix: "pinal-az-or",
    timeZone: "America/Phoenix",
    mortgageDocTypeCodes: Object.freeze([]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    // Cloudflare answers 403 to programs: read the ids from the doc-type form in the
    // operator's Chrome, then run with --cdp. Empty ids make the fetcher refuse to run.
    // Read 2026-12-15 from the operator Chrome: DOT - DEED OF TRUST 55, DOT S - SECURE DEED OF TRUST 306,
    // MTG - MORTGAGE 82. Assignments, modifications, releases, riders and trustee notices are not harvested.
    acclaimDocTypeIds: Object.freeze(["55", "306", "82"]),
    defaultWindow: "day",
    notes:
      "Pinal County Recorder on Acclaim behind Cloudflare. Runs only through real-browser-session (--cdp, operator's own Chrome, operator clicks any check). Disclaimer approved in Richard's handoff.",
  }),
  "san-diego-ca": Object.freeze({
    county: "san-diego-ca",
    state: "CA",
    vendor: "acclaim",
    baseUrl: "https://arcc-acclaim.sdcounty.ca.gov",
    host: "arcc-acclaim.sdcounty.ca.gov",
    requestIdentifierPrefix: "san-diego-ca-or",
    timeZone: "America/Los_Angeles",
    mortgageDocTypeCodes: Object.freeze([]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    // Akamai answers 403 to programs: read the ids (and confirm the base path) in the
    // operator's Chrome, then run with --cdp. Empty ids make the fetcher refuse to run.
    // Read 2026-12-15 from the operator Chrome: DEED OF TRUST (007) 519, DEED OF TRUST WITH ASSIGNMENT OF
    // RENTS (002) 989, MORTGAGE (014) 526. Assignments, modifications, trust agreements and trustee notices are not harvested.
    acclaimDocTypeIds: Object.freeze(["519", "989", "526"]),
    defaultWindow: "day",
    notes:
      "San Diego Assessor/Recorder/County Clerk on Acclaim behind Akamai. Runs only through real-browser-session (--cdp, operator's own Chrome, operator clicks any check). Disclaimer approved in Richard's handoff.",
  }),
  "spokane-wa": Object.freeze({
    county: "spokane-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://recording.spokanecounty.org/recorder",
    host: "recording.spokanecounty.org",
    requestIdentifierPrefix: "spokane-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from the doc-type list on eagleweb/docSearch.jsp (2026-12-15). Not harvested:
    // assignments (ADT, AM) and releases (PRM).
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Spokane County Auditor on Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer; robots.txt 404; no CAPTCHA.",
  }),
  "lassen-ca": Object.freeze({
    county: "lassen-ca",
    state: "CA",
    vendor: "eagleweb",
    baseUrl: "https://eagleweb.co.lassen.ca.us/eweb",
    host: "eagleweb.co.lassen.ca.us",
    requestIdentifierPrefix: "lassen-ca-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Construction Deed of Trust CDT, Deed of Trust DT, Mortgage MO. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["CDT", "MO"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "clear-creek-co": Object.freeze({
    county: "clear-creek-co",
    state: "CO",
    vendor: "eagleweb",
    baseUrl: "https://erecording.co.clear-creek.co.us:8443/clearcreekrecorder",
    host: "erecording.co.clear-creek.co.us:8443",
    requestIdentifierPrefix: "clear-creek-co-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "garfield-co": Object.freeze({
    county: "garfield-co",
    state: "CO",
    vendor: "eagleweb",
    baseUrl: "https://crpubrecords.garfieldcountyco.gov:8443/recorder",
    host: "crpubrecords.garfieldcountyco.gov:8443",
    requestIdentifierPrefix: "garfield-co-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust & Security Agree 628, Mortgage 236, Trust Deed 421. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["421"]),
    extraMortgageDocTypeCodes: Object.freeze(["628", "236"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "logan-co": Object.freeze({
    county: "logan-co",
    state: "CO",
    vendor: "eagleweb",
    baseUrl: "https://logancountyco-recorder.tylerhost.net/recorder",
    host: "logancountyco-recorder.tylerhost.net",
    requestIdentifierPrefix: "logan-co-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Construction Deed Of Trust CONDT, Deed Of Trust DT, Mortgage MTGE, Second Deed Of Trust SDT, Trust Deed TRUSTD. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT", "TRUSTD"]),
    extraMortgageDocTypeCodes: Object.freeze(["CONDT", "MTGE", "SDT"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "johnston-nc": Object.freeze({
    county: "johnston-nc",
    state: "NC",
    vendor: "eagleweb",
    baseUrl: "https://erec.johnstonnc.com/recorder",
    host: "erec.johnstonnc.com",
    requestIdentifierPrefix: "johnston-nc-rec",
    timeZone: "America/New_York",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): DEED OF TRUST DT, MORTGAGE MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "lancaster-ne": Object.freeze({
    county: "lancaster-ne",
    state: "NE",
    vendor: "eagleweb",
    baseUrl: "https://lancastercountyne-recorder.tylerhost.net/lancasterrecorder",
    host: "lancastercountyne-recorder.tylerhost.net",
    requestIdentifierPrefix: "lancaster-ne-rec",
    timeZone: "America/Chicago",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed of Trust DTRUST, Mortgage MTGE, Second Deed of Trust 2DOT, Second Mortgage 2MTGE. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DTRUST"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTGE", "2DOT", "2MTGE"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "lubbock-tx": Object.freeze({
    county: "lubbock-tx",
    state: "TX",
    vendor: "eagleweb",
    baseUrl: "https://erecord.lubbockcounty.gov/recorder",
    host: "erecord.lubbockcounty.gov",
    requestIdentifierPrefix: "lubbock-tx-rec",
    timeZone: "America/Chicago",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): DEED OF TRUST DT. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "box-elder-ut": Object.freeze({
    county: "box-elder-ut",
    state: "UT",
    vendor: "eagleweb",
    baseUrl: "https://erecord.boxeldercountyut.gov/eaglesoftware",
    host: "erecord.boxeldercountyut.gov",
    requestIdentifierPrefix: "box-elder-ut-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): MORTGAGE MTG, TRUST DEED TD. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["TD"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "kane-ut": Object.freeze({
    county: "kane-ut",
    state: "UT",
    vendor: "eagleweb",
    baseUrl: "https://eagleweb.kane.utah.gov/eaglesoftware",
    host: "eagleweb.kane.utah.gov",
    requestIdentifierPrefix: "kane-ut-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): 2nd Trust Deed 25, Construction Trust Deed 23, Home Equity Deed of Trust 24, Mortgage 16, Mortgage MORTGAGE, Trust Deed 11. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["11"]),
    extraMortgageDocTypeCodes: Object.freeze(["25", "23", "24", "16", "MORTGAGE"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "juab-ut": Object.freeze({
    county: "juab-ut",
    state: "UT",
    vendor: "eagleweb",
    baseUrl: "https://juabcountyut-recorder.tylerhost.net/recorder",
    host: "juabcountyut-recorder.tylerhost.net",
    requestIdentifierPrefix: "juab-ut-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Mortgage 102, Trust Deed 101. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["101"]),
    extraMortgageDocTypeCodes: Object.freeze(["102"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "summit-ut": Object.freeze({
    county: "summit-ut",
    state: "UT",
    vendor: "eagleweb",
    baseUrl: "https://property.summitcounty.org/eaglesoftware",
    host: "property.summitcounty.org",
    requestIdentifierPrefix: "summit-ut-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Mortgage 100, Trust Deed 102. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["102"]),
    extraMortgageDocTypeCodes: Object.freeze(["100"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "clallam-wa": Object.freeze({
    county: "clallam-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://erecording.clallamcountywa.gov/recorder",
    host: "erecording.clallamcountywa.gov",
    requestIdentifierPrefix: "clallam-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed of Trust DTR, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DTR"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "benton-wa": Object.freeze({
    county: "benton-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://erecording.co.benton.wa.us/recorder",
    host: "erecording.co.benton.wa.us",
    requestIdentifierPrefix: "benton-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "grant-wa": Object.freeze({
    county: "grant-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://grantcountywa-recorder.tylerhost.net/grantrecorder",
    host: "grantcountywa-recorder.tylerhost.net",
    requestIdentifierPrefix: "grant-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed of Trust DT, Mortgage MTG, Trust Deed TRSTD. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT", "TRSTD"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "island-wa": Object.freeze({
    county: "island-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://auditor.islandcountywa.gov/recorder",
    host: "auditor.islandcountywa.gov",
    requestIdentifierPrefix: "island-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "jefferson-wa": Object.freeze({
    county: "jefferson-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://er-web.co.jefferson.wa.us/recorder",
    host: "er-web.co.jefferson.wa.us",
    requestIdentifierPrefix: "jefferson-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "kitsap-wa": Object.freeze({
    county: "kitsap-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://kcwaimg.kitsap.gov/recorder",
    host: "kcwaimg.kitsap.gov",
    requestIdentifierPrefix: "kitsap-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "thurston-wa": Object.freeze({
    county: "thurston-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://eagleweb.co.thurston.wa.us/thurstonrecorder",
    host: "eagleweb.co.thurston.wa.us",
    requestIdentifierPrefix: "thurston-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "walla-walla-wa": Object.freeze({
    county: "walla-walla-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://recorder.co.walla-walla.wa.us/recorder",
    host: "recorder.co.walla-walla.wa.us",
    requestIdentifierPrefix: "walla-walla-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "fremont-wy": Object.freeze({
    county: "fremont-wy",
    state: "WY",
    vendor: "eagleweb",
    baseUrl: "https://fremontcountywy-recorder.tylerhost.net/recorder",
    host: "fremontcountywy-recorder.tylerhost.net",
    requestIdentifierPrefix: "fremont-wy-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): MORTGAGE MTG. Assignments, releases,
    // corrections, addenda, master forms, chattel and historical codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); plain no-warranty disclaimer (no indemnity); robots.txt allows; no CAPTCHA.",
  }),
  "kent-de": Object.freeze({
    county: "kent-de",
    state: "DE",
    vendor: "i2",
    baseUrl: "https://i2g.uslandrecords.com/DE/Kent2/D/Default.aspx",
    host: "i2g.uslandrecords.com",
    requestIdentifierPrefix: "kent-de-rec",
    timeZone: "America/New_York",
    // Values from the page's own Document Type list (2026-12-15): MORTGAGE 17757. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["17757"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "wyoming-ny": Object.freeze({
    county: "wyoming-ny",
    state: "NY",
    vendor: "i2",
    baseUrl: "https://i2n.uslandrecords.com/NY/Wyoming/D/Default.aspx",
    host: "i2n.uslandrecords.com",
    requestIdentifierPrefix: "wyoming-ny-rec",
    timeZone: "America/New_York",
    // Values from the page's own Document Type list (2026-12-15): MORTGAGE 200. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["200"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "seneca-ny": Object.freeze({
    county: "seneca-ny",
    state: "NY",
    vendor: "i2",
    baseUrl: "https://i2o.uslandrecords.com/NY/Seneca/D/Default.aspx",
    host: "i2o.uslandrecords.com",
    requestIdentifierPrefix: "seneca-ny-rec",
    timeZone: "America/New_York",
    // Values from the page's own Document Type list (2026-12-15): MORTGAGE 12. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["12"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "angelina-tx": Object.freeze({
    county: "angelina-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2i.uslandrecords.com/TX/Angelina/D/Default.aspx",
    host: "i2i.uslandrecords.com",
    requestIdentifierPrefix: "angelina-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 474, MORTGAGE 641, TRUST DEED 919. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["474", "919"]),
    extraMortgageDocTypeCodes: Object.freeze(["641"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "gloucester-nj": Object.freeze({
    county: "gloucester-nj",
    state: "NJ",
    vendor: "i2",
    baseUrl: "https://i2e.uslandrecords.com/NJ/Gloucester/D/Default.aspx",
    host: "i2e.uslandrecords.com",
    requestIdentifierPrefix: "gloucester-nj-rec",
    timeZone: "America/New_York",
    // Values from the page's own Document Type list (2026-12-15): MORTGAGE 39. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["39"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "bandera-tx": Object.freeze({
    county: "bandera-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2i.uslandrecords.com/TX/Bandera/D/Default.aspx",
    host: "i2i.uslandrecords.com",
    requestIdentifierPrefix: "bandera-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 443, MORTGAGE 662. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["443"]),
    extraMortgageDocTypeCodes: Object.freeze(["662"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "san-jacinto-tx": Object.freeze({
    county: "san-jacinto-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2j.uslandrecords.com/TX/SanJacinto/D/Default.aspx",
    host: "i2j.uslandrecords.com",
    requestIdentifierPrefix: "san-jacinto-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 18, MORTGAGE 155. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["18"]),
    extraMortgageDocTypeCodes: Object.freeze(["155"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "cherokee-tx": Object.freeze({
    county: "cherokee-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2i.uslandrecords.com/TX/Cherokee/D/Default.aspx",
    host: "i2i.uslandrecords.com",
    requestIdentifierPrefix: "cherokee-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 434, MORTGAGE 601, TRUST DEED 869. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["434", "869"]),
    extraMortgageDocTypeCodes: Object.freeze(["601"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "cooke-tx": Object.freeze({
    county: "cooke-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2i.uslandrecords.com/TX/Cooke/D/Default.aspx",
    host: "i2i.uslandrecords.com",
    requestIdentifierPrefix: "cooke-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 10, MORTGAGE 221, TRUST DEED 252. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["10", "252"]),
    extraMortgageDocTypeCodes: Object.freeze(["221"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "wilbarger-tx": Object.freeze({
    county: "wilbarger-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2j.uslandrecords.com/TX/Wilbarger/D/default.aspx",
    host: "i2j.uslandrecords.com",
    requestIdentifierPrefix: "wilbarger-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 514, MORTGAGE 273, TRUST DEED 43. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["514", "43"]),
    extraMortgageDocTypeCodes: Object.freeze(["273"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "hutchinson-tx": Object.freeze({
    county: "hutchinson-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2i.uslandrecords.com/TX/Hutchinson/D/Default.aspx",
    host: "i2i.uslandrecords.com",
    requestIdentifierPrefix: "hutchinson-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 547, MORTGAGE 819, TRUST DEED 1203. Assignments, releases,
    // amendments, corrections, certified copies, chattel, collateral and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["547", "1203"]),
    extraMortgageDocTypeCodes: Object.freeze(["819"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; plain no-liability disclaimer (no indemnity); robots.txt 404; no CAPTCHA.",
  }),
  "pinellas-fl": Object.freeze({
    county: "pinellas-fl",
    state: "FL",
    vendor: "acclaim",
    baseUrl: "https://officialrecords.mypinellasclerk.gov",
    host: "officialrecords.mypinellasclerk.gov",
    requestIdentifierPrefix: "pinellas-fl-or",
    timeZone: "America/New_York",
    mortgageDocTypeCodes: Object.freeze([]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    // Read 2026-12-15 from the operator Chrome, MORTGAGE group: MORTGAGE (MTG) 875, Mortgage Exempt Tax
    // (MTGET) 876, Mortgage No Intangible Tax (MTGNIT) 877. The group's other ids are retired "Unknown" codes;
    // assignments, modifications, releases and satisfactions are not harvested.
    acclaimDocTypeIds: Object.freeze(["875", "876", "877"]),
    defaultWindow: "day",
    notes:
      "Pinellas Clerk Official Records on Acclaim behind a Cloudflare challenge. Runs only through real-browser-session (--cdp, operator's own Chrome, operator clicks any check). Plain no-warranty disclaimer.",
  }),
  "pima-az": Object.freeze({
    county: "pima-az",
    state: "AZ",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://pimacountyaz-web.tylerhost.net/web",
    host: "pimacountyaz-web.tylerhost.net",
    requestIdentifierPrefix: "pima-az-rec",
    timeZone: "America/Phoenix",
    mortgageDocTypeCodes: Object.freeze(["MTG", "TRDD", "DOT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    tylerSearchId: "DOCSEARCH55S8",
    // Read 2026-12-15 from the site's own document-type list. Assignments, modifications,
    // releases, trustee notices and trusts are not harvested.
    tylerDocTypes: Object.freeze([
      Object.freeze(["MTG", "MORTGAGE"]),
      Object.freeze(["TRDD", "TRUST DEED"]),
      Object.freeze(["DOT", "DEED OF TRUST"]),
    ]),
    defaultWindow: "day",
    notes:
      "Pima County Recorder on Tyler Self-Service. reCAPTCHA before the disclaimer (indemnity wording; Richard approved accepting 2026-12-15): runs only through real-browser-session (--cdp), the operator ticks the box.",
  }),
  "san-bernardino-ca": Object.freeze({
    county: "san-bernardino-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://arcselfservice.sbcounty.gov/web",
    host: "arcselfservice.sbcounty.gov",
    requestIdentifierPrefix: "san-bernardino-ca-rec",
    timeZone: "America/Los_Angeles",
    mortgageDocTypeCodes: Object.freeze(["0232", "0005", "0919"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    tylerSearchId: "DOCSEARCH516S3",
    // Read 2026-12-15 from the site's own document-type list. Assignments, modifications,
    // releases, trustee notices and trusts are not harvested.
    tylerDocTypes: Object.freeze([
      Object.freeze(["0232", "MORTGAGE"]),
      Object.freeze(["0005", "DEED OF TRUST"]),
      Object.freeze(["0919", "SUBORDINATED DEED OF TRUST"]),
    ]),
    defaultWindow: "day",
    notes:
      "San Bernardino County Recorder on Tyler Self-Service. reCAPTCHA before the disclaimer (indemnity wording; Richard approved accepting 2026-12-15): runs only through real-browser-session (--cdp), the operator ticks the box.",
  }),
  "polk-fl": Object.freeze({
    county: "polk-fl",
    state: "FL",
    vendor: "browserview",
    baseUrl: "https://apps.polkcountyclerk.net/browserviewor",
    host: "apps.polkcountyclerk.net",
    requestIdentifierPrefix: "polk-fl-or",
    timeZone: "America/New_York",
    // Read 2026-12-15 from api/document/doctypes in the operator's Chrome: MTG (MORTGAGE (OF ANY KIND)),
    // MTG ETC (MORTGAGE), MTGNT (MORTGAGE (NO TAXES)), MTGCU (MORTGAGE CREDIT UNION). Modifications,
    // extensions, satisfactions, chattel and summary mortgages are not harvested.
    mortgageDocTypeCodes: Object.freeze(["MTG", "MTG ETC", "MTGNT", "MTGCU"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    encryptsInBrowser: true,
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Polk Clerk BrowserView. The server resets non-browser connections and the page encrypts search fields, so it runs only through real-browser-session (--cdp, operator's own Chrome), with the page's own encryption. Richard approved the real-browser route.",
  }),
  "pasco-fl": Object.freeze({
    county: "pasco-fl",
    state: "FL",
    vendor: "pasco-clerk",
    baseUrl: "https://app.pascoclerk.com",
    host: "app.pascoclerk.com",
    requestIdentifierPrefix: "pasco-fl-or",
    timeZone: "America/New_York",
    // The list's document-type column (2026-12-15). Satisfactions, assignments, modifications
    // and releases have their own types and are not kept.
    mortgageDocTypeCodes: Object.freeze(["MORTGAGE"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Pasco Clerk in-house OR search. No date-only search: walks the Instrument list (100 per request) across the day; complete only when the day's instrument numbers run without a gap and both neighbouring days were seen. No robots.txt, no CAPTCHA, no account. Only the first party pair per document.",
  }),
  "sacramento-ca": Object.freeze({
    county: "sacramento-ca",
    state: "CA",
    vendor: "avenu-clearview",
    baseUrl: "https://recordersdocumentindex.saccounty.gov",
    host: "recordersdocumentindex.saccounty.gov",
    requestIdentifierPrefix: "sacramento-ca-rec",
    timeZone: "America/Los_Angeles",
    // Filing codes read 2026-12-15 from the site's Advanced Search list: 230 DEED OF TRUST,
    // 229 CONSTRUCTION DEED OF TRUST, 236 MORTGAGE. Amended, assignment, assumption, subordination,
    // fictitious and release codes are not harvested.
    mortgageDocTypeCodes: Object.freeze(["230", "229", "236"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Sacramento Clerk/Recorder on Avenu Clearview. F5 bot script and session key headers: runs only through real-browser-session (--cdp), through the page's own $http. Plain no-liability disclaimer. Rows carry the first grantor and grantee only.",
  }),
  "chester-pa": Object.freeze({
    county: "chester-pa",
    state: "PA",
    vendor: "eagleweb",
    baseUrl: "https://chesterpa.countygovernmentrecords.com/ChesterRecorder",
    host: "chesterpa.countygovernmentrecords.com",
    requestIdentifierPrefix: "chester-pa-rec",
    timeZone: "America/New_York",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Mortgage MTG, Re-Recorded Mortgage RRM. Assignments, releases and corrections
    // are not harvested.
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["RRM"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; no CAPTCHA.",
  }),
  "crane-tx": Object.freeze({
    county: "crane-tx",
    state: "TX",
    vendor: "eagleweb",
    baseUrl: "https://cranetx.countygovernmentrecords.com/CraneTX",
    host: "cranetx.countygovernmentrecords.com",
    requestIdentifierPrefix: "crane-tx-rec",
    timeZone: "America/Chicago",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): DEED OF TRUST DT, DEED OF TRUST AND MORTGAGE DTMTG, HOME EQUITY DEED OF TRUST HEDT, MORTGAGE MTG. Assignments, releases and corrections
    // are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["DTMTG", "HEDT", "MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; no CAPTCHA.",
  }),
  "tom-green-tx": Object.freeze({
    county: "tom-green-tx",
    state: "TX",
    vendor: "eagleweb",
    baseUrl: "https://tomgreentx.countygovernmentrecords.com/TomGreenTXRecorder",
    host: "tomgreentx.countygovernmentrecords.com",
    requestIdentifierPrefix: "tom-green-tx-rec",
    timeZone: "America/Chicago",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): DEED OF TRUST DT. Assignments, releases and corrections
    // are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; no CAPTCHA.",
  }),
  "pacific-wa": Object.freeze({
    county: "pacific-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://pacificwa.countygovernmentrecords.com/pacificwa",
    host: "pacificwa.countygovernmentrecords.com",
    requestIdentifierPrefix: "pacific-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust DT, Mortgage MTG. Assignments, releases and corrections
    // are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; no CAPTCHA.",
  }),
  "whitman-wa": Object.freeze({
    county: "whitman-wa",
    state: "WA",
    vendor: "eagleweb",
    baseUrl: "https://whitmanwa.countygovernmentrecords.com/whitmanrecorder",
    host: "whitmanwa.countygovernmentrecords.com",
    requestIdentifierPrefix: "whitman-wa-rec",
    timeZone: "America/Los_Angeles",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Deed Of Trust 202, Mortgage 200. Assignments, releases and corrections
    // are not harvested.
    mortgageDocTypeCodes: Object.freeze(["202"]),
    extraMortgageDocTypeCodes: Object.freeze(["200"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb. Site's own Public Login button (no account); disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; no CAPTCHA.",
  }),
  "castro-tx": Object.freeze({
    county: "castro-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2i.uslandrecords.com/TX/Castro/D/Default.aspx",
    host: "i2i.uslandrecords.com",
    requestIdentifierPrefix: "castro-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): Deed of Trust 17, Mortgage 124, TRUST DEED 184. Assignments, releases,
    // modifications, satisfactions, agreements and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["17", "184"]),
    extraMortgageDocTypeCodes: Object.freeze(["124"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; robots.txt 404; no CAPTCHA. Plain no-liability disclaimer.",
  }),
  "san-augustine-tx": Object.freeze({
    county: "san-augustine-tx",
    state: "TX",
    vendor: "i2",
    baseUrl: "https://i2j.uslandrecords.com/TX/SanAugustine/D/Default.aspx",
    host: "i2j.uslandrecords.com",
    requestIdentifierPrefix: "san-augustine-tx-rec",
    timeZone: "America/Chicago",
    // Values from the page's own Document Type list (2026-12-15): DEED OF TRUST 10, MORTGAGE 9901445, MORTGAGE 1160, TRUST DEED 1013. Assignments, releases,
    // modifications, satisfactions, agreements and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["10", "1013"]),
    extraMortgageDocTypeCodes: Object.freeze(["9901445", "1160"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; robots.txt 404; no CAPTCHA. Plain no-liability disclaimer.",
  }),
  "nassau-ny": Object.freeze({
    county: "nassau-ny",
    state: "NY",
    vendor: "i2",
    baseUrl: "https://i2p.uslandrecords.com/NY/Nassau/D/Default.aspx",
    host: "i2p.uslandrecords.com",
    requestIdentifierPrefix: "nassau-ny-rec",
    timeZone: "America/New_York",
    // Values from the page's own Document Type list (2026-12-15): MTG-Mortgage 31, M90-MORTGAGE - GENERAL 100707, GN1-MORTGAGE-NATURAL-1 100767, IN1-MORTGAGE NATURAL 1 100779, MN1-MORTGAGE NATURAL -1 100691, MN3-MORTGAGE NATURAL -3 100711, I03-MORTGAGE 3 FAMILY 100788, M33-MORTGAGE 3-6 FAMILY 100805, M07-MORTGAGE-COMMERCIAL 100634, I07-MORTGAGE - COMMERCIAL 100778, M91-MORTGAGE - TORRENS 100730, ME1-MORTGAGE WITH AFFIDAVIT 100799, ME7-MORTGAGE COMMERCIAL W/AFFIDAVI 100794, MF1-MORTGAGE FED CREDIT UNION MF1 100690, MF2-MORTGAGE FED CREDIT UNION2 MF2 100700, MS1-MORTGAGE -SBA 100698, MSS-MORTGAGE NO FEES 100719, MU1-MORTGAGE UNDER $10 100695, MT7-BRC - MORTGAGE 100679. Assignments, releases,
    // modifications, satisfactions, agreements and master forms are not harvested.
    mortgageDocTypeCodes: Object.freeze(["31"]),
    extraMortgageDocTypeCodes: Object.freeze(["100707", "100767", "100779", "100691", "100711", "100788", "100805", "100634", "100778", "100730", "100799", "100794", "100690", "100700", "100698", "100719", "100695", "100679"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Avenu 20/20 Perfect Vision I2. Searching is free with no account; robots.txt 404; no CAPTCHA. Disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15.",
  }),
  "fayette-ky": Object.freeze({
    county: "fayette-ky",
    state: "KY",
    vendor: "bis-ky",
    baseUrl: "https://fayettedeeds.com/landrecords/index.php",
    host: "fayettedeeds.com",
    requestIdentifierPrefix: "fayette-ky-rec",
    timeZone: "America/New_York",
    // Instrument types from the site's own list (2026-12-15). Mortgage assignments and releases,
    // and the MISC MTG BK / MISC CONDO MTG book entries, are not harvested.
    mortgageDocTypeCodes: Object.freeze(["020"]),
    extraMortgageDocTypeCodes: Object.freeze(["024", "023", "027"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "BIS land records (Fayette County Clerk). Free search, no account, no disclaimer; robots.txt 404; no CAPTCHA. 020 MORTGAGE, 024 COND MORTGAGE, 023 MORT W/ASSIGNMT, 027 COND MTG W/ASSN. One search returns at most 1,000 records.",
  }),
  "spartanburg-sc": Object.freeze({
    county: "spartanburg-sc",
    state: "SC",
    vendor: "bis-carolina",
    baseUrl: "https://search.spartanburgdeeds.com",
    host: "search.spartanburgdeeds.com",
    requestIdentifierPrefix: "spartanburg-sc-rec",
    timeZone: "America/New_York",
    bisMode: "it",
    bisDocTypeNames: Object.freeze(["MORTGAGE", "MORTGAGE (REAL PROPERTY)", "TRUST INDENTURE (MTG)"]),
    mortgageDocTypeCodes: Object.freeze(["4"]),
    extraMortgageDocTypeCodes: Object.freeze(["6", "16"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "BIS registry lookup (Spartanburg Register of Deeds). Free search, no account, plain as-is disclaimer accepted; robots.txt 404; no CAPTCHA. Instrument types 4 MORTGAGE, 6 MORTGAGE (REAL PROPERTY), 16 TRUST INDENTURE (MTG); assignments, satisfactions and modifications are not harvested. Rows are one per party; the Record Count is checked against them.",
  }),
  "columbus-nc": Object.freeze({
    county: "columbus-nc",
    state: "NC",
    vendor: "bis-carolina",
    baseUrl: "https://search.columbusdeeds.com",
    host: "search.columbusdeeds.com",
    requestIdentifierPrefix: "columbus-nc-rec",
    timeZone: "America/New_York",
    bisMode: "name",
    bisDocTypeNames: Object.freeze(["D/T"]),
    mortgageDocTypeCodes: Object.freeze(["D/T"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "BIS land records (Register of Deeds). Free search, no account, disclaimer accepted; robots.txt 404; no CAPTCHA. The site has no server-side type filter, so every party row of the day is read (blank-name search) and checked against the Record Count, then D/T (deed of trust) rows are kept. Satisfactions, releases and assignments are not harvested.",
  }),
  "robeson-nc": Object.freeze({
    county: "robeson-nc",
    state: "NC",
    vendor: "bis-carolina",
    baseUrl: "https://robeson.bislandrecords.com",
    host: "robeson.bislandrecords.com",
    requestIdentifierPrefix: "robeson-nc-rec",
    timeZone: "America/New_York",
    bisMode: "name",
    bisDocTypeNames: Object.freeze(["D/T"]),
    mortgageDocTypeCodes: Object.freeze(["D/T"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "BIS land records (Register of Deeds). Free search, no account, disclaimer accepted; robots.txt 404; no CAPTCHA. The site has no server-side type filter, so every party row of the day is read (blank-name search) and checked against the Record Count, then D/T (deed of trust) rows are kept. Satisfactions, releases and assignments are not harvested.",
  }),
  "skagit-wa": Object.freeze({
    county: "skagit-wa",
    state: "WA",
    vendor: "skagit-recording",
    baseUrl: "https://classic.skagitcountywa.gov/search/Recording/",
    host: "classic.skagitcountywa.gov",
    requestIdentifierPrefix: "skagit-wa-rec",
    timeZone: "America/Los_Angeles",
    // Type names from the site's own list (2026-12-15). Amendments, modifications, assignments,
    // satisfactions and trustee's sale notices are not harvested.
    mortgageDocTypeCodes: Object.freeze(["Deed Of Trust", "Mortgage"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Skagit County Auditor recording search. Free, no account, no CAPTCHA; robots.txt 404. One search per type; the site prints the record total and page count, and every page is read.",
  }),
  "cowlitz-wa": Object.freeze({
    county: "cowlitz-wa",
    state: "WA",
    vendor: "laserfiche-weblink",
    baseUrl: "https://www.cowlitzinfo.net/WLAudPublic/",
    host: "www.cowlitzinfo.net",
    requestIdentifierPrefix: "cowlitz-wa-rec",
    timeZone: "America/Los_Angeles",
    laserficheRepo: "CCIMAGES",
    laserficheSearchPath: "CustomSearch.aspx?SearchName=SearchAuditorsPublicRecords&dbid=0&repo=CCIMAGES",
    // Codes from the documents themselves (two weeks of November 2026 tallied, 2026-12-15). Reconveyances,
    // substitutions of trustee, assignments, modifications (MODDT) and satisfactions (SMTG) are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DTRUST"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTG", "MORTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Cowlitz County Auditor Laserfiche WebLink public records. Free, no account, no CAPTCHA; robots.txt 404. Every document of the window is listed and checked against the site's hitCount, then documents whose type codes include DTRUST are kept (one document can carry several codes).",
  }),
  "burlington-nj": Object.freeze({
    county: "burlington-nj",
    state: "NJ",
    vendor: "press",
    baseUrl: "https://press.co.burlington.nj.us/press/clerk/ClerkHome.aspx?op=basic",
    host: "press.co.burlington.nj.us",
    requestIdentifierPrefix: "burlington-nj-rec",
    timeZone: "America/New_York",
    // Types from the site's own list (2026-12-15). Amendments, assignments, cancellations, consolidations,
    // corrections, discharges, extensions, modifications, postponements and subordinations are not harvested.
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTGNC", "MSA"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Burlington County Clerk PRESS search, By Document Type, county-wide. Free, no account, no CAPTCHA; robots.txt 404; terms are an as-is disclaimer. MTG MORTGAGE, MTGNC MORTGAGE-NO CHARGE, MSA MORTGAGE SECURITY AGREEMENT. The site prints no total: every pager page is read and a type reaching the 2,000-record limit is never called complete. Rows are one per party pair, grouped by instrument.",
  }),
  "missoula-mt": Object.freeze({
    county: "missoula-mt",
    state: "MT",
    vendor: "missoula-research",
    baseUrl: "https://gis.missoulacounty.us/ResearchAPI/api/ResearchAPI",
    host: "gis.missoulacounty.us",
    requestIdentifierPrefix: "missoula-mt-rec",
    timeZone: "America/Denver",
    // From the site's own Document Type lookup (2026-12-15). Modifications, satisfactions, partial
    // reconveyances, substitutions of trustee and trustee's sale notices are not harvested.
    mortgageDocTypeCodes: Object.freeze(["DT", "MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["TI", "MUC"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Missoula County Land Research. The page's own public JSON search (no account, no key); plain warranty disclaimer; robots.txt 404; no CAPTCHA. DT Deed Of Trust, TI Trust Indenture, MTG Mortgage, MUC Mortgage & Financing Statement. One call per type, at most 500 rows, so a type at 500 is never called complete.",
  }),
  "ouray-co": Object.freeze({
    county: "ouray-co",
    state: "CO",
    vendor: "tyler-selfservice",
    baseUrl: "https://ouraycountyco-web.tylerhost.net/web",
    host: "ouraycountyco-web.tylerhost.net",
    requestIdentifierPrefix: "ouray-co-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH422S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // From the site's own list (search/documentTypes, 2026-12-15). TRUST DEED OR TRUST TRANSFER DEED and
    // CHATTEL MORTGAGE are left out (transfers / personal property), as are extensions, amendments,
    // modifications, assignments and releases.
    tylerDocTypes: Object.freeze([
      ["DOT", "DEED OF TRUST"],
      ["DOTCONS", "CONSTRUCTION DEED OF TRUST "],
      ["DOTRC", "REVOLVING CREDIT DEED OF TRUST"],
      ["DOTMINE", "DEED OF TRUST MINING"],
      ["MORT", "MORTGAGE"],
      ["DEEDMORT", "MORTGAGE DEED"],
      ["AMOR", "AMORTIZATION MORTGAGE"],
    ].map((x) => Object.freeze(x))),
    mortgageDocTypeCodes: Object.freeze(["DOT", "MORT", "DEEDMORT"]),
    extraMortgageDocTypeCodes: Object.freeze(["DOTCONS", "DOTRC", "DOTMINE", "AMOR"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check seen: plain HTTP; the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt 404; no terms against automated access.",
  }),
  "phillips-co": Object.freeze({
    county: "phillips-co",
    state: "CO",
    vendor: "tyler-selfservice",
    baseUrl: "https://pcc.phillipscogov.com:8443/web",
    host: "pcc.phillipscogov.com:8443",
    requestIdentifierPrefix: "phillips-co-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH1449S1",
    tylerDateField: "field_RecDate_DOT",
    // From the site's own list (search/documentTypes, 2026-12-15). DeedOfTrust&Modification,
    // ChattelMortgage and SecurityAgreement are left out, as are extensions, amendments, assumptions,
    // assignments, modifications, subordinations and releases.
    tylerDocTypes: Object.freeze([
      ["DT", "DeedOfTrust"],
      ["DTR", "DeedOfTrust&Rider"],
      ["DTPT", "DeedOfTrust/privateTrustee"],
      ["DTINT", "DeedOfTrust/interval"],
      ["PNDT", "PromissoryNote&DeedTrust"],
      ["TRUSTD", "TrustDeed"],
      ["MTGE", "Mortgage"],
      ["MTGED", "MortgageDeed"],
      ["REMTGE", "RealEstateMortgage"],
      ["CONMTG", "ContractAndMortgage"],
      ["INCOMT", "InstallmentContract&Mtg"],
    ].map((x) => Object.freeze(x))),
    mortgageDocTypeCodes: Object.freeze(["DT", "MTGE"]),
    extraMortgageDocTypeCodes: Object.freeze(["DTR", "DTPT", "DTINT", "PNDT", "TRUSTD", "MTGED", "REMTGE", "CONMTG", "INCOMT"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service on the county's own server, no human check: plain HTTP; disclaimer with indemnify/hold-harmless wording (accepted per Richard 2026-12-15); robots.txt 404; copies are ordered by phone, the index search is free.",
  }),
  "apache-az": Object.freeze({
    county: "apache-az",
    state: "AZ",
    vendor: "tyler-selfservice",
    baseUrl: "https://eaglerecorder.co.apache.az.us/web",
    host: "eaglerecorder.co.apache.az.us",
    requestIdentifierPrefix: "apache-az-rec",
    timeZone: "America/Phoenix",
    tylerSearchId: "DOCSEARCH138S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MG", "MORTGAGE"], ["DT", "DEED OF TRUST"], ["DTSA", "DEED OF TRUST & SECURITY"]]),
    mortgageDocTypeCodes: Object.freeze(["MG", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["DTSA"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "mariposa-ca": Object.freeze({
    county: "mariposa-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://mariposacountyca-web.tylerhost.net/web",
    host: "mariposacountyca-web.tylerhost.net",
    requestIdentifierPrefix: "mariposa-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH630S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MORT", "MORTGAGE"], ["CDTR", "CONSTRUCTION DEED OF TRUST"], ["DT", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MORT", "CDTR", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service. Since 2026-12-15 tylerhost.net answers programs with an AWS WAF Human Verification page, so operator's Chrome only (--cdp); accepts the plain disclaimer; robots.txt allows; no terms against automated access.",
  }),
  "broomfield-co": Object.freeze({
    county: "broomfield-co",
    state: "CO",
    vendor: "tyler-selfservice",
    baseUrl: "https://selfservice.broomfield.org/web",
    host: "selfservice.broomfield.org",
    requestIdentifierPrefix: "broomfield-co-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH335S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["DT", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "montezuma-co": Object.freeze({
    county: "montezuma-co",
    state: "CO",
    vendor: "tyler-selfservice",
    baseUrl: "https://recordspublicaccess.co.montezuma.co.us:8445/web",
    host: "recordspublicaccess.co.montezuma.co.us:8445",
    requestIdentifierPrefix: "montezuma-co-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH2762S1",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTGE", "Mortgage"], ["MTGED", "Mortgage Deed"], ["REMTGE", "Real Estate Mortgage"], ["TRUSTD", "Trust Deed"], ["DT", "Deed Of Trust"], ["INSTMTG", "Installment Mortgage"]]),
    mortgageDocTypeCodes: Object.freeze(["MTGE", "MTGED", "REMTGE", "TRUSTD", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze(["INSTMTG"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "lyon-nv": Object.freeze({
    county: "lyon-nv",
    state: "NV",
    vendor: "tyler-selfservice",
    baseUrl: "https://records.lyon-county.org/web",
    host: "records.lyon-county.org",
    requestIdentifierPrefix: "lyon-nv-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH197S2",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["440", "MORTGAGE"], ["270", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["440", "270"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "rio-arriba-nm": Object.freeze({
    county: "rio-arriba-nm",
    state: "NM",
    vendor: "tyler-selfservice",
    baseUrl: "https://erecords.rio-arriba.org/web",
    host: "erecords.rio-arriba.org",
    requestIdentifierPrefix: "rio-arriba-nm-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH146S6",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "Mortgage"], ["REM", "Real Estate Mortgage"], ["DTRST", "Deed Of Trust"], ["CONSTRMTG", "Construction Mortgage"], ["LCM", "Line of Credit Mortgage"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "REM", "DTRST"]),
    extraMortgageDocTypeCodes: Object.freeze(["CONSTRMTG", "LCM"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "cleveland-ok": Object.freeze({
    county: "cleveland-ok",
    state: "OK",
    vendor: "tyler-selfservice",
    baseUrl: "https://clerk.clevelandcountyok.com/web",
    host: "clerk.clevelandcountyok.com",
    requestIdentifierPrefix: "cleveland-ok-rec",
    timeZone: "America/Chicago",
    tylerSearchId: "DOCSEARCH26S3",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["M", "MORTGAGE"]]),
    mortgageDocTypeCodes: Object.freeze(["M"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "mason-wa": Object.freeze({
    county: "mason-wa",
    state: "WA",
    vendor: "tyler-selfservice",
    baseUrl: "https://recording.masoncountywa.gov:8443/web",
    host: "recording.masoncountywa.gov:8443",
    requestIdentifierPrefix: "mason-wa-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH675S2",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTGE", "Mortgage"], ["DEDTR", "Deed Of Trust"]]),
    mortgageDocTypeCodes: Object.freeze(["MTGE", "DEDTR"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "sevier-ut": Object.freeze({
    county: "sevier-ut",
    state: "UT",
    vendor: "tyler-selfservice",
    baseUrl: "https://docs.sevier.utah.gov:8443/web",
    host: "docs.sevier.utah.gov:8443",
    requestIdentifierPrefix: "sevier-ut-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH3094S3",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["100", "Mortgage"], ["102", "Trust Deed"], ["103", "Deed of Trust"]]),
    mortgageDocTypeCodes: Object.freeze(["100", "102", "103"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "shasta-ca": Object.freeze({
    county: "shasta-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    baseUrl: "https://recorderselfservice.shastacounty.gov/web",
    host: "recorderselfservice.shastacounty.gov",
    requestIdentifierPrefix: "shasta-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH344S6",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["DTR", "DEED OF TRUST"], ["CDT", "CONSTRUCTION DEED OF TRUST"], ["NMOR", "NOTE & MORTGAGE"], ["DTFF", "DEED OF TRUST & FIXTURE FILING"], ["ADDT", "ADVANCE DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "DTR", "CDT"]),
    extraMortgageDocTypeCodes: Object.freeze(["NMOR", "DTFF", "ADDT"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "sonoma-ca": Object.freeze({
    county: "sonoma-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    baseUrl: "https://crarecords.sonomacounty.ca.gov/Web",
    host: "crarecords.sonomacounty.ca.gov",
    requestIdentifierPrefix: "sonoma-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH429S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["TRD", "TRUST DEED"], ["MTGC", "CONSTRUCTION MORTGAGE"], ["TRDC", "TRUST DEED CONST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "TRD"]),
    extraMortgageDocTypeCodes: Object.freeze(["MTGC", "TRDC"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "kent-mi": Object.freeze({
    county: "kent-mi",
    state: "MI",
    vendor: "tyler-selfservice",
    baseUrl: "https://deedsselfservice.kentcountymi.gov/web",
    host: "deedsselfservice.kentcountymi.gov",
    requestIdentifierPrefix: "kent-mi-rec",
    timeZone: "America/Detroit",
    tylerSearchId: "DOCSEARCH138S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MORTGAGE", "MORTGAGE"]]),
    mortgageDocTypeCodes: Object.freeze(["MORTGAGE"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "nye-nv": Object.freeze({
    county: "nye-nv",
    state: "NV",
    vendor: "tyler-selfservice",
    baseUrl: "https://nyecountynv-web.tylerhost.net/web",
    host: "nyecountynv-web.tylerhost.net",
    requestIdentifierPrefix: "nye-nv-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH2633S4",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["DT", "Deed of Trust"]]),
    mortgageDocTypeCodes: Object.freeze(["DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "durham-nc": Object.freeze({
    county: "durham-nc",
    state: "NC",
    vendor: "tyler-selfservice",
    baseUrl: "https://rodweb.dconc.gov/web",
    host: "rodweb.dconc.gov",
    requestIdentifierPrefix: "durham-nc-rec",
    timeZone: "America/New_York",
    tylerSearchId: "DOCSEARCH5S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["DT", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the plain disclaimer; robots.txt allows; no terms against automated access.",
  }),
  "wayne-ny": Object.freeze({
    county: "wayne-ny",
    state: "NY",
    vendor: "tyler-selfservice",
    baseUrl: "https://waynecountyclerk.waynecountyny.gov/web",
    host: "waynecountyclerk.waynecountyny.gov",
    requestIdentifierPrefix: "wayne-ny-rec",
    timeZone: "America/New_York",
    tylerSearchId: "DOCSEARCH872S7",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["M", "Mortgage"], ["MCEM", "Mortgage/cema"]]),
    mortgageDocTypeCodes: Object.freeze(["M"]),
    extraMortgageDocTypeCodes: Object.freeze(["MCEM"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "navarro-tx": Object.freeze({
    county: "navarro-tx",
    state: "TX",
    vendor: "tyler-selfservice",
    baseUrl: "https://navarrocountytx-web.tylerhost.net/web",
    host: "navarrocountytx-web.tylerhost.net",
    requestIdentifierPrefix: "navarro-tx-rec",
    timeZone: "America/Chicago",
    tylerSearchId: "DOCSEARCH144S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["M", "MORTGAGE"], ["DT", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["M", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "rockwall-tx": Object.freeze({
    county: "rockwall-tx",
    state: "TX",
    vendor: "tyler-selfservice",
    baseUrl: "https://rockwalltx-web.tylerhost.net/web",
    host: "rockwalltx-web.tylerhost.net",
    requestIdentifierPrefix: "rockwall-tx-rec",
    timeZone: "America/Chicago",
    tylerSearchId: "DOCSEARCH542S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["DOT", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["DOT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service, no human check: plain HTTP accepts the disclaimer has indemnify/hold-harmless wording, accepted per Richard 2026-12-15; robots.txt allows; no terms against automated access.",
  }),
  "alpine-ca": Object.freeze({
    county: "alpine-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://erss.alpinecountyca.gov/web",
    host: "erss.alpinecountyca.gov",
    requestIdentifierPrefix: "alpine-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH4S3",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["TRDC", "TRUST DEED CONSTRUCTION"], ["TRD", "TRUST DEEDS"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["TRDC", "TRD"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "kittitas-wa": Object.freeze({
    county: "kittitas-wa",
    state: "WA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://aur.co.kittitas.wa.us/web",
    host: "aur.co.kittitas.wa.us",
    requestIdentifierPrefix: "kittitas-wa-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH213S5",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "Mortgage"], ["DT", "Deed Of Trust"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "lamar-tx": Object.freeze({
    county: "lamar-tx",
    state: "TX",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://lamarcountytx-web.tylerhost.net/web",
    host: "lamarcountytx-web.tylerhost.net",
    requestIdentifierPrefix: "lamar-tx-rec",
    timeZone: "America/Chicago",
    tylerSearchId: "DOCSEARCH1307S1",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["DT", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "butte-ca": Object.freeze({
    county: "butte-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://recorder.buttecounty.ca.gov/web",
    host: "recorder.buttecounty.ca.gov",
    requestIdentifierPrefix: "butte-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH481S3",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MORT", "MORTGAGE"], ["CDTR", "CONSTRUCTION DEED OF TRUST"], ["DTRU", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MORT", "CDTR", "DTRU"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "mineral-nv": Object.freeze({
    county: "mineral-nv",
    state: "NV",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://records.mineralcountynv.us/web",
    host: "records.mineralcountynv.us",
    requestIdentifierPrefix: "mineral-nv-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH202S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["REM", "REAL ESTATE MORTGAGE"], ["DOT", "DEED OF TRUST"], ["DAR", "DEED OF TRUST/ASM RENTS"]]),
    mortgageDocTypeCodes: Object.freeze(["REM", "DOT"]),
    extraMortgageDocTypeCodes: Object.freeze(["DAR"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "los-alamos-nm": Object.freeze({
    county: "los-alamos-nm",
    state: "NM",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://eaglerecorderselfservice.losalamosnm.us/web",
    host: "eaglerecorderselfservice.losalamosnm.us",
    requestIdentifierPrefix: "los-alamos-nm-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH138S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MORT", "MORTGAGE"], ["LACFMORTGAGE", "LACF MORTGAGE"]]),
    mortgageDocTypeCodes: Object.freeze(["MORT"]),
    extraMortgageDocTypeCodes: Object.freeze(["LACFMORTGAGE"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the plain disclaimer. robots.txt allows; no terms against automated access.",
  }),
  "el-dorado-ca": Object.freeze({
    county: "el-dorado-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://recorderclerkservice.edcgov.us/elweb",
    host: "recorderclerkservice.edcgov.us",
    requestIdentifierPrefix: "el-dorado-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH458S7",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["366", "MORTGAGE"], ["52", "CONSTRUCTION DEED OF TRUST"], ["7", "DEED OF TRUST"], ["372", "MORTGAGE REAL PROP"]]),
    mortgageDocTypeCodes: Object.freeze(["366", "52", "7"]),
    extraMortgageDocTypeCodes: Object.freeze(["372"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "roosevelt-nm": Object.freeze({
    county: "roosevelt-nm",
    state: "NM",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://rooseveltcountynm-selfservice.tylerhost.net/web",
    host: "rooseveltcountynm-selfservice.tylerhost.net",
    requestIdentifierPrefix: "roosevelt-nm-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH424S2",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "Mortgage"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "sandoval-nm": Object.freeze({
    county: "sandoval-nm",
    state: "NM",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://scclerk.sandovalcountynm.gov/web",
    host: "scclerk.sandovalcountynm.gov",
    requestIdentifierPrefix: "sandoval-nm-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH331S2",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["MTGD", "MORTGAGE DEED"], ["DOT", "DEED OF TRUST"], ["FM", "FIRST MORTGAGE"], ["PMM", "PURCHASE MONEY MORTGAGE"], ["RESCONSMORTGAGE", "RES CONS MORTGAGE"], ["RESSONSMORTGAGE", "RES SONS MORTGAGE"], ["DT", "DEED TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "MTGD", "DOT"]),
    extraMortgageDocTypeCodes: Object.freeze(["FM", "PMM", "RESCONSMORTGAGE", "RESSONSMORTGAGE", "DT"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "tooele-ut": Object.freeze({
    county: "tooele-ut",
    state: "UT",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://tylerpublicrecords.tooeleco.gov/web",
    host: "tylerpublicrecords.tooeleco.gov",
    requestIdentifierPrefix: "tooele-ut-rec",
    timeZone: "America/Denver",
    tylerSearchId: "DOCSEARCH994S1",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["100", "MORTGAGE"], ["120", "TRUST DEED"], ["123", "TRUST DEED W/A/R"], ["133", "TRUST DEED, A/R, SA, FF"], ["131", "TRUST DEED/SUB AGREE"]]),
    mortgageDocTypeCodes: Object.freeze(["100", "120"]),
    extraMortgageDocTypeCodes: Object.freeze(["123", "133", "131"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "wagoner-ok": Object.freeze({
    county: "wagoner-ok",
    state: "OK",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://wcerecording.com:8443/web",
    host: "wcerecording.com:8443",
    requestIdentifierPrefix: "wagoner-ok-rec",
    timeZone: "America/Chicago",
    tylerSearchId: "DOCSEARCH26S3",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["SM", "SECOND MORTGAGE"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG"]),
    extraMortgageDocTypeCodes: Object.freeze(["SM"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "sutter-ca": Object.freeze({
    county: "sutter-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://crrecords.suttercounty.org/web",
    host: "crrecords.suttercounty.org",
    requestIdentifierPrefix: "sutter-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH481S3",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MORT", "MORTGAGE"], ["DTRU", "DEED OF TRUST"], ["DTCO", "DEED OF TRUST CONSTRUCTION"]]),
    mortgageDocTypeCodes: Object.freeze(["MORT", "DTRU"]),
    extraMortgageDocTypeCodes: Object.freeze(["DTCO"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "yuba-ca": Object.freeze({
    county: "yuba-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://recorder.co.yuba.ca.us:8443/web",
    host: "recorder.co.yuba.ca.us:8443",
    requestIdentifierPrefix: "yuba-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH145S2",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTGE", "MORTGAGE"], ["CDTR", "CONSTRUCTION DEED OF TRUST"], ["DTRU", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTGE", "CDTR", "DTRU"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "santa-barbara-ca": Object.freeze({
    county: "santa-barbara-ca",
    state: "CA",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://records.sbcrecorder.com/web",
    host: "records.sbcrecorder.com",
    requestIdentifierPrefix: "santa-barbara-ca-rec",
    timeZone: "America/Los_Angeles",
    tylerSearchId: "DOCSEARCH439S3",
    tylerDateField: "field_RecordingDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MORT", "MORTGAGE"], ["CTDE", "CONSTRUCTION DEED OF TRUST"], ["DTRU", "DEED OF TRUST"], ["DTRUC", "DEED OF TRUST-CONSTRUCTION"], ["DTNF", "DEED OF TRUST-NO FEE"]]),
    mortgageDocTypeCodes: Object.freeze(["MORT", "CTDE", "DTRU"]),
    extraMortgageDocTypeCodes: Object.freeze(["DTRUC", "DTNF"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "coconino-az": Object.freeze({
    county: "coconino-az",
    state: "AZ",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://eagleassessor.coconino.az.gov:8444/web",
    host: "eagleassessor.coconino.az.gov:8444",
    requestIdentifierPrefix: "coconino-az-rec",
    timeZone: "America/Phoenix",
    tylerSearchId: "DOCSEARCH1982S3",
    tylerDateField: "field_rdate_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["M", "MORTGAGE/DEED OF TRUST"], ["DOT", "DEED OF TRUST"], ["DTSA", "DEED OF TRUST SECURITY AGREEMENT"]]),
    mortgageDocTypeCodes: Object.freeze(["M", "DOT"]),
    extraMortgageDocTypeCodes: Object.freeze(["DTSA"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the plain disclaimer. robots.txt allows; no terms against automated access.",
  }),
  "franklin-tx": Object.freeze({
    county: "franklin-tx",
    state: "TX",
    vendor: "tyler-selfservice",
    humanCheck: true,
    baseUrl: "https://countyclerkrecords.co.franklin.tx.us/web",
    host: "countyclerkrecords.co.franklin.tx.us",
    requestIdentifierPrefix: "franklin-tx-rec",
    timeZone: "America/Chicago",
    tylerSearchId: "DOCSEARCH508S1",
    tylerDateField: "field_RecDateID_DOT",
    // Document types from the site's own list (2026-12-15). Assignments, releases, modifications
    // and other mortgage-related documents are not harvested.
    tylerDocTypes: Object.freeze([["MTG", "MORTGAGE"], ["DT", "DEED OF TRUST"]]),
    mortgageDocTypeCodes: Object.freeze(["MTG", "DT"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler Self-Service behind reCAPTCHA: operator's Chrome only (--cdp); the operator ticks the box and accepts the indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15. robots.txt allows; no terms against automated access.",
  }),
  "washington-ut": Object.freeze({
    county: "washington-ut",
    state: "UT",
    vendor: "eagleweb",
    baseUrl: "https://eweb.washco.utah.gov:8443/recorder",
    host: "eweb.washco.utah.gov:8443",
    requestIdentifierPrefix: "washington-ut-rec",
    timeZone: "America/Denver",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): Trust Deed 102, Mortgage 100, Trust Deed Note 103.
    // Master Deed of Trust 016, assignments and reconveyances are not harvested.
    mortgageDocTypeCodes: Object.freeze(["102"]),
    extraMortgageDocTypeCodes: Object.freeze(["100", "103"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Tyler EagleWeb (county-hosted). Site's own Enter / public login (no account); plain disclaimer; no robots.txt; no CAPTCHA.",
  }),
  "new-york-ny": nycAcris("new-york-ny", "1", "Manhattan (New York County)"),
  "bronx-ny": nycAcris("bronx-ny", "2", "Bronx County"),
  "kings-ny": nycAcris("kings-ny", "3", "Brooklyn (Kings County)"),
  "queens-ny": nycAcris("queens-ny", "4", "Queens County"),
  // Document Type values read from each office's own Advanced list on 2026-12-15. Assignments, releases,
  // discharges, amendments, modifications, subordinations, re-recordings, riders and trusts are not harvested.
  "schuylkill-pa": avenuI2({
    county: "schuylkill-pa", state: "PA", timeZone: "America/New_York",
    baseUrl: "https://i2m.uslandrecords.com/PA/Schuylkill/D/Default.aspx",
    codes: ["41"],
    extra: ["632", "715"],
    note: "MTGE 41 (the type in use; 12 on 2026-12-01), MORTGAGE 632, MTG 715. Linked from the Avenu PALR2 county list.",
  }),
  "bristol-ri": avenuI2({
    county: "bristol-ri", state: "RI", timeZone: "America/New_York",
    baseUrl: "https://i2l.uslandrecords.com/RI/Barrington/D/Default.aspx",
    codes: ["141"],
    extra: ["53"],
    note: "Town of Barrington only (Rhode Island land records are kept by each town; Bristol and Warren are not covered). MORTGAGE 141, C/MTG 53.",
  }),
  "kent-ri": avenuI2({
    county: "kent-ri", state: "RI", timeZone: "America/New_York",
    baseUrl: "https://i2l.uslandrecords.com/RI/Warwick/D/Default.aspx",
    codes: ["149"],
    extra: ["254", "81", "240", "322"],
    note: "City of Warwick only (Coventry, East Greenwich, West Greenwich and West Warwick are not covered). MORTGAGE 149, MTG 254, CONDO MORTGAGE 81, MORTGAGE AGREEMENT 240, MTGAGR 322.",
  }),
  "newport-ri": avenuI2({
    county: "newport-ri", state: "RI", timeZone: "America/New_York",
    baseUrl: "https://i2l.uslandrecords.com/RI/Newport/D/Default.aspx",
    codes: ["89"],
    extra: ["184", "90", "93", "152"],
    note: "City of Newport only (the other Newport County towns are not covered). MTG 89, MORTGAGE 184, MTG D 90, MTG&SECR 93, REV MTG 152.",
  }),
  "upton-tx": avenuI2({
    county: "upton-tx", state: "TX", timeZone: "America/Chicago",
    baseUrl: "https://i2j.uslandrecords.com/TX/Upton/D/Default.aspx",
    codes: ["101728"],
    extra: ["79", "101523", "101522", "75", "101735", "1208"],
    note: "DEED OF TRUST 101728, DEED TRUST 79, DEED TRUST MORTG 101523, DEED TRUST SEC AGR 101522, DEED TRUST FINANCIAL STATE 75, D/T TO SEC ASMPT 101735, HOME EQUITY 1208 (Texas home-equity security instrument).",
  }),
  // LandmarkWeb Document Type ids read from each site's own list on 2026-12-15. Assignments, releases,
  // satisfactions, modifications and re-recordings are not harvested.
  "sussex-de": landmarkWeb({
    county: "sussex-de", state: "DE", timeZone: "America/New_York",
    baseUrl: "https://deeds.sussexcountyde.gov/LandmarkWeb",
    codes: ["219"],
    extra: ["99", "218", "323", "324", "100", "101", "325", "102", "220", "70", "306"],
    note: "MTG-M 219 (the type in use), MORTGAGE 99/218/323/324, MTG 100, MTGE 101/325, MTGG 102/220, DOT 70/306 (-M/-D/-I are book series). Rows carry the parcel id in the legal.",
  }),
  "jefferson-al": landmarkWeb({
    county: "jefferson-al", state: "AL", timeZone: "America/Chicago",
    baseUrl: "https://landmarkweb.jccal.org/LandmarkWeb",
    codes: ["340"],
    extra: ["10832", "10889", "11098"],
    note: "MTG 340/10832, MTG_MAPBIR 10889, MTG_LR 11098, all labelled MTG OR AMEND OF MTG by the Probate Court: the index does not separate new mortgages from amendments. Behind Imperva (cookies only, no challenge).",
  }),
  "hernando-fl": landmarkWeb({
    county: "hernando-fl", state: "FL", timeZone: "America/New_York",
    baseUrl: "https://or.hernandoclerk.com/LandmarkWeb",
    codes: ["1015"],
    extra: ["1016", "1017", "1018", "1019", "1020", "1231", "1251", "1140", "1141", "1142", "1143", "1144", "1145"],
    note: "MTG 1015, MTG1-MTG6 1016-1020/1231, MTG8 1251 (new money only), MTGX-MTGX5 1140-1145.",
  }),
  "indian-river-fl": landmarkWeb({
    county: "indian-river-fl", state: "FL", timeZone: "America/New_York",
    baseUrl: "https://ori.indian-river.org",
    codes: ["126"],
    extra: ["678", "679", "716"],
    note: "MTG 126, MTGNOI 678, MTGTEX 679, MTGA 716 (mortgage with affidavit).",
  }),
  // eDocTec Document Type ids read from the site's own list on 2026-12-15. The whole day is read and
  // the deed-of-trust types are kept by name; assignments, releases, corrections and modifications are not.
  "comanche-tx": Object.freeze({
    county: "comanche-tx",
    state: "TX",
    vendor: "edoctec",
    baseUrl: "https://www.edoctecinc.com/ComanchePublicRecords",
    host: "www.edoctecinc.com",
    requestIdentifierPrefix: "comanche-tx-rec",
    timeZone: "America/Chicago",
    mortgageDocTypeCodes: Object.freeze(["155"]),
    extraMortgageDocTypeCodes: Object.freeze(["62", "82", "132", "134", "136", "213", "175", "310", "323", "181", "177", "314", "283", "105"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "eDocTec Public Records for the Comanche County Clerk. Index search is free with no account (login only buys copies); disclaimer only; robots.txt 404; no CAPTCHA. DEED OF TRUST 155, HOME EQUITY DEED/TRUST 62, CONSTRUCTION DEED TRUST 82, CONSUMER (HOME EQUITY) DEED OF TRUST 132/134, D/T with security agreement or UCC 136/213/175, MASTER FORM D/T 310/323, HOMESTEAD LIEN CONTRACT & D/T 181, CONTRACT FOR IMPROVEMENTS WITH D/T 177, MECHANICS LIEN WITH D/T 314, D/T & ASSIGNMENT OF MECH LIEN 283, ASSUMPTION D/T 105.",
  }),
  // Vermont: the towns of each county whose land records are on Avenu I2 (read 2026-12-15).
  "addison-vt": vermontTowns({
    county: "addison-vt",
    towns: [["Lincoln", "https://i2j.uslandrecords.com/VT/Lincoln/D/Default.aspx"]],
    note: "",
  }),
  "caledonia-vt": vermontTowns({
    county: "caledonia-vt",
    towns: [["StJohnsbury", "https://i2k.uslandrecords.com/VT/StJohnsbury/D/Default.aspx"]],
    note: "",
  }),
  "chittenden-vt": vermontTowns({
    county: "chittenden-vt",
    towns: [["Burlington", "https://i2j.uslandrecords.com/VT/Burlington/D/Default.aspx"], ["Jericho", "https://i2j.uslandrecords.com/VT/Jericho/D/Default.aspx"], ["Shelburne", "https://i2k.uslandrecords.com/VT/Shelburne/D/Default.aspx"], ["Westford", "https://i2k.uslandrecords.com/VT/Westford/D/Default.aspx"], ["Williston", "https://i2k.uslandrecords.com/VT/Williston/D/Default.aspx"], ["Winooski", "https://i2o.uslandrecords.com/VT/Winooski/D/Default.aspx"]],
    note: "",
  }),
  "franklin-vt": vermontTowns({
    county: "franklin-vt",
    towns: [["Highgate", "https://i2j.uslandrecords.com/VT/Highgate/D/Default.aspx"], ["FairField", "https://i2j.uslandrecords.com/VT/FairField/D/Default.aspx"], ["Fairfax", "https://i2j.uslandrecords.com/VT/Fairfax/D/Default.aspx"], ["Sheldon", "https://i2k.uslandrecords.com/VT/Sheldon/D/Default.aspx"]],
    note: "",
  }),
  "grand-isle-vt": vermontTowns({
    county: "grand-isle-vt",
    towns: [["NorthHero", "https://i2k.uslandrecords.com/VT/NorthHero/D/Default.aspx"]],
    note: "",
  }),
  "lamoille-vt": vermontTowns({
    county: "lamoille-vt",
    towns: [["Johnson", "https://i2j.uslandrecords.com/VT/Johnson/D/Default.aspx"]],
    note: "",
  }),
  "orange-vt": vermontTowns({
    county: "orange-vt",
    towns: [["Newbury", "https://i2k.uslandrecords.com/VT/Newbury/D/Default.aspx"]],
    note: "",
  }),
  "washington-vt": vermontTowns({
    county: "washington-vt",
    towns: [["BarreCity", "https://i2j.uslandrecords.com/VT/BarreCity/D/Default.aspx"], ["Moretown", "https://i2j.uslandrecords.com/VT/Moretown/D/Default.aspx"], ["Waterbury", "https://i2n.uslandrecords.com/VT/Waterbury/D/Default.aspx"]],
    note: "Middlesex is also on I2 (i2m) but its index was certified only through 11/03/2026 on 2026-12-15, so it is not read.",
  }),
  "windham-vt": vermontTowns({
    county: "windham-vt",
    towns: [["Brattleboro", "https://i2j.uslandrecords.com/VT/Brattleboro/D/default.aspx"]],
    note: "",
  }),
  "windsor-vt": vermontTowns({
    county: "windsor-vt",
    towns: [["Springfield", "https://i2k.uslandrecords.com/VT/Springfield/D/Default.aspx"]],
    note: "Barnard is on I2 behind a paid Day Pass and is not read.",
  }),
  // Duval TX keeps a free-text type list (thousands of entries), so the whole day is read and deeds of
  // trust are kept by name: names that start as a deed of trust, mortgage or Texas home-equity
  // instrument (including ones combined with an assignment of rents or a financing statement), but not
  // amendments, corrections, modifications, releases, extensions, assumptions or supplements.
  "duval-tx": Object.freeze({
    ...vermontTowns({ county: "duval-tx", towns: [["Duval", "https://i2i.uslandrecords.com/TX/Duval/D/Default.aspx"]], note: "" }),
    state: "TX",
    timeZone: "America/Chicago",
    docTypeNameInclude: String.raw`^(?:1ST |2ND )?(?:D\/?TR?\b|DT\b|DEED OF TRUST|MORTG(?:AGE)?\b|MASTER MORTGAGE|(?:TEXAS |TX )?HOME EQUITY|HE DT|TEXAS DEED OF TRUST|DT HOME EQUITY)`,
    docTypeNameExclude: String.raw`AMND|AMEND|\bMOD|\bCOR|CORR|\bREL\b|RELEASE|SUBORD|\bEXT\b|EXTENSION|ASMP|ASSUM|\bSAT\b|NOTICE|SUPL|SUPP|ADDENDUM|AFFT|\bPART\b`,
    notes:
      "Avenu 20/20 Perfect Vision I2, free search, no account, plain disclaimer, no CAPTCHA. The County Clerk's index was certified only through 10/02/2026 on 2026-12-15, so later days stay incomplete until it catches up. Each day is read for all types and deeds of trust are kept by name (D/T, DT, DEED OF TRUST, MORTGAGE, Texas home equity security instruments, incl. ones combined with assignment of rents or a financing statement); amendments, corrections, modifications, releases, extensions, assumptions and supplements are left out.",
  }),
  "muskegon-mi": Object.freeze({
    county: "muskegon-mi",
    state: "MI",
    vendor: "eagleweb",
    baseUrl: "https://www.muskegonrecords.com/recorder",
    host: "www.muskegonrecords.com",
    requestIdentifierPrefix: "muskegon-mi-rec",
    timeZone: "America/Detroit",
    // Codes from eagleweb/docSearch.jsp (2026-12-15): MORTGAGE M01, USDA/MORTGAGE Z01, OTHER MORTGAGE M22.
    // Assignments, discharges, partial releases, amendments, assumptions, modifications, subordinations,
    // converted (legacy) records and trust deeds (conveyances into a trust) are not harvested.
    mortgageDocTypeCodes: Object.freeze(["M01"]),
    extraMortgageDocTypeCodes: Object.freeze(["Z01", "M22"]),
    defaultWindow: "day",
    verifiedAt: "2026-12-15",
    notes:
      "Muskegon County Register of Deeds on Tyler EagleWeb. Site's own Public Login (guest, no account); indemnify/hold-harmless disclaimer accepted per Richard 2026-12-15; robots.txt 404; no CAPTCHA.",
  }),
  "robertson-tx": avenuI2({
    county: "robertson-tx", state: "TX", timeZone: "America/Chicago",
    baseUrl: "https://i2j.uslandrecords.com/TX/Robertson/D/Default.aspx",
    codes: ["69"],
    extra: ["101918", "64", "101767", "101911", "102171", "101919", "102084", "102578", "200", "102032", "1553"],
    note: "DEED OF TRUST 69, DEED TRUST 101918, deed-of-trust-to-secure-assumption variants 64/101767/101911/102171/101919/102084, MORTGAGE 102578, TRUST DEED 200, UCC FRM DT 102032, HOME SECURITY INSTRUMENT 1553 (Texas home-equity deed of trust). Master forms, extensions, transfers and releases are not harvested.",
  }),
  "marion-tx": avenuI2({
    county: "marion-tx", state: "TX", timeZone: "America/Chicago",
    baseUrl: "https://i2i.uslandrecords.com/TX/Marion/D/Default.aspx",
    codes: ["258"],
    extra: ["5", "196", "382", "73", "887"],
    note: "DEED OF TRUST 258, DEED TRUST 5, D/T - F/S 196, D/T TO SEC ASMPT 382, MORTGAGE 73, TRUST DEED 887. Master and supplemental D/Ts are not harvested.",
  }),
  "mcmullen-tx": avenuI2({
    county: "mcmullen-tx", state: "TX", timeZone: "America/Chicago",
    baseUrl: "https://i2j.uslandrecords.com/TX/McMullen/D/Default.aspx",
    codes: ["8"],
    extra: ["247", "294", "263"],
    note: "Deed of Trust 8, MORTGAGE 247, D/T TO SEC ASMPT 294, TRUST DEED 263.",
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
