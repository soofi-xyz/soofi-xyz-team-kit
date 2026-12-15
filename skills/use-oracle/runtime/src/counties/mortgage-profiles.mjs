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
 *   vendor: "acclaim" | "publicsearch" | "hillsclerk-ori" | "maricopa-recorder-api" | "harris-cclerk-rp" | "aumentum-recorder" | "browserview" | "eagleweb" | "i2" | "tyler-selfservice" | "pasco-clerk" | "avenu-clearview" | "compiled-idx" | "nebraska-deeds-online" | "thecountyrecorder" | "recorderworks",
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
 *   idxTypeNames?: readonly string[],
 *   tcrCountyKey?: string, tcrCountyName?: string, ndoCountyId?: string,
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
/**
 * Compiled Technologies IDX Search county (WV clerks, some OH recorders).
 *
 * @param {string} county - County key with state suffix.
 * @param {string} baseUrl - The site's own IDX Search page.
 * @param {readonly string[]} typeNames - New-loan document types exactly as the site lists them.
 * @param {string} [notes] - Extra notes.
 * @returns {MortgageProfile} Profile.
 */
function compiledIdx(county, baseUrl, typeNames, notes = "") {
  return Object.freeze({
    county,
    state: county.slice(-2).toUpperCase(),
    vendor: "compiled-idx",
    baseUrl,
    host: new URL(baseUrl).host,
    requestIdentifierPrefix: `${county}-rec`,
    timeZone: "America/New_York",
    idxTypeNames: Object.freeze([...typeNames]),
    mortgageDocTypeCodes: Object.freeze([...typeNames]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-16",
    notes:
      "Compiled Technologies IDX Search. Public index, no login, no disclaimer; robots.txt 404; no CAPTCHA. The site's Date Range key covers its last 365 days only. " +
      "Assignments, releases, modifications, memoranda and trustee papers are not harvested." +
      (notes ? ` ${notes}` : ""),
  });
}

function recorderWorks(county, baseUrl, typeNames, notes = "") {
  return Object.freeze({
    county,
    state: "CA",
    vendor: "recorderworks",
    baseUrl,
    host: new URL(baseUrl).host,
    requestIdentifierPrefix: `${county}-rec`,
    timeZone: "America/Los_Angeles",
    mortgageDocTypeCodes: Object.freeze([...typeNames]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-16",
    notes:
      "RecorderWorks Internet (public Grantor/Grantee index). No login, no CAPTCHA, robots.txt 404, no terms on automated use. " +
      "Searches by document type name (ids read from the home page each run); one row per document. Assignments, reconveyances, " +
      "modifications and substitutions are not harvested." +
      (notes ? ` ${notes}` : ""),
  });
}

function theCountyRecorder(county, countyKey, countyName, timeZone) {
  return Object.freeze({
    county,
    state: county.slice(-2).toUpperCase(),
    vendor: "thecountyrecorder",
    baseUrl: `https://www.thecountyrecorder.com/Introduction.aspx?CK=${countyKey}`,
    host: "www.thecountyrecorder.com",
    tcrCountyKey: String(countyKey),
    tcrCountyName: countyName,
    requestIdentifierPrefix: `${county}-rec`,
    timeZone,
    mortgageDocTypeCodes: Object.freeze(["DEED OF TRUST", "MORTGAGE"]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-16",
    notes:
      "theCountyRecorder.com (Saul's Creek Engineering), one shared site for small AZ and CO recorders. As-is disclaimer only " +
      "(accepting approved by Richard), no login, no CAPTCHA, robots.txt 404, no terms on automated use. Searches the Mortgage " +
      "document group, checks every document the site counts was read, keeps deeds of trust and mortgages (subordinations, " +
      "notes and the like are left out). One shared website: run one county at a time.",
  });
}

function nebraskaDeeds(county, countyId, typeCodes) {
  return Object.freeze({
    county,
    state: "NE",
    vendor: "nebraska-deeds-online",
    baseUrl: `https://www.nebraskadeedsonline.us/search.aspx?county=${countyId}`,
    host: "www.nebraskadeedsonline.us",
    ndoCountyId: String(countyId),
    requestIdentifierPrefix: `${county}-rod`,
    timeZone: "America/Chicago",
    mortgageDocTypeCodes: Object.freeze([...typeCodes]),
    extraMortgageDocTypeCodes: Object.freeze([]),
    defaultWindow: "day",
    verifiedAt: "2026-12-16",
    notes:
      "Nebraska Deeds Online (one shared site for Nebraska Registers of Deeds). Public index, no login, no CAPTCHA, robots.txt 404, no terms page. " +
      "Type codes differ by county; the codes kept are the ones named deed of trust, trust deed or mortgage (including second, third and subordinate). " +
      "Assignments, releases, modifications and trustee papers are not harvested. One shared website: run one Nebraska county at a time.",
  });
}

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
  "boone-wv": compiledIdx("boone-wv", "http://129.71.203.53/", ["DEED OF TRUST", "TRUST DEED"]),
  "brooke-wv": compiledIdx("brooke-wv", "http://129.71.117.252/", ["DEED OF TRUST"]),
  "cabell-wv": compiledIdx("cabell-wv", "http://recordscabellcountyclerk.org/", ["TRUST DEED"]),
  "crawford-oh": compiledIdx("crawford-oh", "https://crawfordoh.compiled-technologies.com/", ["MORTGAGE"]),
  "fayette-wv": compiledIdx("fayette-wv", "http://129.71.202.7/", ["TRUST DEED"]),
  "gallia-oh": compiledIdx("gallia-oh", "https://recorder.galliacountyoh.gov/Default.aspx", ["MORTGAGE"]),
  "gilmer-wv": compiledIdx("gilmer-wv", "https://www.gilmercountywv.gov/idxsearch/", ["DEED OF TRUST", "DEED OF TRUST NO FEE"]),
  "grant-wv": compiledIdx("grant-wv", "http://129.71.112.124/", ["TRUST DEED", "TRUST DEED (NO FEE)", "MORTGAGE"]),
  "greenbrier-wv": compiledIdx("greenbrier-wv", "http://129.71.205.208/", ["TRUST DEED"]),
  "hancock-wv": compiledIdx("hancock-wv", "https://hancockwv.compiled-technologies.com/", ["TRUST DEEDS"]),
  "jefferson-wv": compiledIdx("jefferson-wv", "http://documents.jeffersoncountywv.org/", ["DEED OF TRUST", "PRE PRINTED DEED OF TRUST", "MORTGAGE"]),
  "lewis-wv": compiledIdx("lewis-wv", "http://inquiry.lewiscountywv.org/", ["DEED OF TRUST", "DEED OF TRUST NO FEE"]),
  "lincoln-wv": compiledIdx("lincoln-wv", "http://129.71.206.62/Default.aspx", ["DEED OF TRUST", "DEED OF TRUST NO FEE"]),
  "logan-wv": compiledIdx("logan-wv", "https://loganwv.compiled-technologies.com/", ["TRUST DEED"]),
  "marion-wv": compiledIdx("marion-wv", "http://129.71.118.22/", ["DEED OF TRUST", "DEED OF TRUST W PLAT"]),
  "marshall-wv": compiledIdx("marshall-wv", "http://129.71.117.225/Default.aspx", ["DEED OF TRUST", "DEED OF TRUST NO FEE"]),
  "mason-wv": compiledIdx("mason-wv", "http://129.71.206.28/", ["TRUST DEED"]),
  "mineral-wv": compiledIdx("mineral-wv", "http://129.71.112.118/Default.aspx", ["DEED OF TRUST", "MORTGAGE"], "Mineral indexes only the borrower; the lender is the first words of the description."),
  "mingo-wv": compiledIdx("mingo-wv", "https://mingowv.compiled-technologies.com/", ["TRUST DEED"]),
  "morgan-wv": compiledIdx("morgan-wv", "http://129.71.118.67/", ["DEED OF TRUST"]),
  "nicholas-wv": compiledIdx("nicholas-wv", "https://nicholaswv.compiled-technologies.com/", ["TRUST DEED", "DEEDS OF TRUST"]),
  "ohio-wv": compiledIdx("ohio-wv", "http://129.71.117.182/", ["DEED OF TRUST", "CREDIT LINE D/T", "DEED OF TRUST RESTRICTED"]),
  "pleasants-wv": compiledIdx("pleasants-wv", "https://pleasantswv.compiled-technologies.com/IDXSearch/", ["TRUST DEED"]),
  "preston-wv": compiledIdx("preston-wv", "https://prestonwv.compiled-technologies.com/IDXSearch/", ["TRUST DEED"]),
  "randolph-wv": compiledIdx("randolph-wv", "http://129.71.117.90/", ["DEED OF TRUST"]),
  "roane-wv": compiledIdx("roane-wv", "http://129.71.205.30/", ["DEED OF TRUST"]),
  "taylor-wv": compiledIdx("taylor-wv", "https://taylorwv.compiled-technologies.com/", ["DEED OF TRUST"]),
  "tyler-wv": compiledIdx("tyler-wv", "https://tylerwv.compiled-technologies.com/IDXSearch/", ["DEED OF TRUST"]),
  "wayne-wv": compiledIdx("wayne-wv", "http://www.waynecountywv.us/IDXSearch/Default.aspx", ["TRUST DEED"]),
  "wood-wv": compiledIdx("wood-wv", "https://inquiries.woodcountywv.com/legacywebinquiry/default.aspx", ["TRUST"], "Wood lists two types named TRUST; both are read. Check a few documents before relying on it."),
  "merced-ca": recorderWorks("merced-ca", "https://web2.co.merced.ca.us/RWInternet/", ["TRUST DEED", "MORTGAGE", "TD & FIX FILING", "TD/SEC AGM", "TD/A/UCC1", "TD/A&SE AG"], "Merced lists two types named MORTGAGE (MTG and MRT); both are read."),
  "modoc-ca": recorderWorks("modoc-ca", "https://rwindex.co.modoc.ca.us/RecorderWorksInternet/", ["DEED OF TRUST", "MORTGAGE"]),
  "orange-ca": recorderWorks("orange-ca", "https://cr.occlerkrecorder.gov/RecorderWorksInternet/", ["TRUST DEED", "CONSTR TRUST DD", "MORTGAGE"]),
  "san-mateo-ca": recorderWorks("san-mateo-ca", "https://apps.smcacre.org/recorderworks/", ["DEED OF TRUST", "MORTGAGE"]),
  "stanislaus-ca": recorderWorks("stanislaus-ca", "https://crweb.stancounty.com/RecorderWorksInternet/", ["TRUST DEED", "MORTGAGE", "MORTGAGE REAL ESTATE"]),
  "cochise-az": theCountyRecorder("cochise-az", 18, "COCHISE", "America/Phoenix"),
  "graham-az": theCountyRecorder("graham-az", 1, "GRAHAM", "America/Phoenix"),
  "greenlee-az": theCountyRecorder("greenlee-az", 2, "GREENLEE", "America/Phoenix"),
  "la-paz-az": theCountyRecorder("la-paz-az", 3, "LA PAZ", "America/Phoenix"),
  "navajo-az": theCountyRecorder("navajo-az", 4, "NAVAJO", "America/Phoenix"),
  "santa-cruz-az": theCountyRecorder("santa-cruz-az", 8, "SANTA CRUZ", "America/Phoenix"),
  "baca-co": theCountyRecorder("baca-co", 13, "BACA", "America/Denver"),
  "cheyenne-co": theCountyRecorder("cheyenne-co", 15, "CHEYENNE", "America/Denver"),
  "dolores-co": theCountyRecorder("dolores-co", 20, "DOLORES", "America/Denver"),
  "huerfano-co": theCountyRecorder("huerfano-co", 17, "HUERFANO", "America/Denver"),
  "kiowa-co": theCountyRecorder("kiowa-co", 12, "KIOWA", "America/Denver"),
  "lincoln-co": theCountyRecorder("lincoln-co", 14, "LINCOLN", "America/Denver"),
  "san-juan-co": theCountyRecorder("san-juan-co", 9, "SAN JUAN", "America/Denver"),
  "sedgwick-co": theCountyRecorder("sedgwick-co", 21, "SEDGWICK", "America/Denver"),
  "washington-co": theCountyRecorder("washington-co", 22, "WASHINGTON", "America/Denver"),
  "adams-ne": nebraskaDeeds("adams-ne", 14, ["MTG"]),
  "antelope-ne": nebraskaDeeds("antelope-ne", 26, ["DOT", "MOR", "SUBMTG", "TD"]),
  "banner-ne": nebraskaDeeds("banner-ne", 85, ["DOT", "MOR", "TD"]),
  "boone-ne": nebraskaDeeds("boone-ne", 23, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "box-butte-ne": nebraskaDeeds("box-butte-ne", 65, ["DOT", "MTG", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "TRUSTD"]),
  "boyd-ne": nebraskaDeeds("boyd-ne", 63, ["DOT", "MOR", "TD"]),
  "brown-ne": nebraskaDeeds("brown-ne", 75, ["DOT", "MOR", "SDOT", "TD"]),
  "burt-ne": nebraskaDeeds("burt-ne", 31, ["DOT", "MOR", "SB MTG", "TD"]),
  "butler-ne": nebraskaDeeds("butler-ne", 25, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "cass-ne": nebraskaDeeds("cass-ne", 20, ["DOT", "MTG", "SECDOT", "SECMTG", "SUBMTG", "TD"]),
  "cedar-ne": nebraskaDeeds("cedar-ne", 13, ["DOT", "MOR", "TD"]),
  "chase-ne": nebraskaDeeds("chase-ne", 72, ["DOT", "MOR", "SDOT", "TD"]),
  "clay-ne": nebraskaDeeds("clay-ne", 30, ["DOT", "MOR", "SDOT", "SM", "TD"]),
  "colfax-ne": nebraskaDeeds("colfax-ne", 43, ["DOT", "MOR"]),
  "cuming-ne": nebraskaDeeds("cuming-ne", 24, ["D T", "MTG", "SUBOMO"]),
  "dakota-ne": nebraskaDeeds("dakota-ne", 70, ["DT", "MTG", "SUBMTG"]),
  "dawes-ne": nebraskaDeeds("dawes-ne", 69, ["DOT", "MTG", "SUBMOR", "TD"]),
  "dawson-ne": nebraskaDeeds("dawson-ne", 18, ["DOT", "MTGE"]),
  "fillmore-ne": nebraskaDeeds("fillmore-ne", 34, ["DOT", "MOR", "SMTG", "T/D", "TRDEED"]),
  "frontier-ne": nebraskaDeeds("frontier-ne", 60, ["DOT", "MOR", "TD"]),
  "furnas-ne": nebraskaDeeds("furnas-ne", 38, ["DOT", "MTG", "SUBDOT", "TD"]),
  "gage-ne": nebraskaDeeds("gage-ne", 3, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "garden-ne": nebraskaDeeds("garden-ne", 77, ["DOT", "MOR", "TD"]),
  "garfield-ne": nebraskaDeeds("garfield-ne", 83, ["DOT", "MOR", "TD"]),
  "gosper-ne": nebraskaDeeds("gosper-ne", 73, ["DOT", "MOR", "SM", "TD"]),
  "greeley-ne": nebraskaDeeds("greeley-ne", 62, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "hall-ne": nebraskaDeeds("hall-ne", 8, ["DOT", "MORTG", "SECMGT"]),
  "hamilton-ne": nebraskaDeeds("hamilton-ne", 28, ["DOT", "MOR", "SDOT", "SUBDOT", "SM", "TD"]),
  "harlan-ne": nebraskaDeeds("harlan-ne", 51, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "hitchcock-ne": nebraskaDeeds("hitchcock-ne", 67, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "howard-ne": nebraskaDeeds("howard-ne", 49, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "TRDEED"]),
  "jefferson-ne": nebraskaDeeds("jefferson-ne", 33, ["DOT", "MOR", "TD"]),
  "johnson-ne": nebraskaDeeds("johnson-ne", 57, ["DOT", "MTG", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "TD"]),
  "kearney-ne": nebraskaDeeds("kearney-ne", 52, ["DOT", "MTG", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "TRUSTD"]),
  "keith-ne": nebraskaDeeds("keith-ne", 68, ["DOT", "MOR", "SECDOT", "SBDOT", "SUBMOR", "TD"]),
  "madison-ne": nebraskaDeeds("madison-ne", 7, ["DOT", "MTG", "SUBDOT", "TRDEED"]),
  "merrick-ne": nebraskaDeeds("merrick-ne", 46, ["DOT", "MTG", "SMTG", "TD"]),
  "nance-ne": nebraskaDeeds("nance-ne", 58, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "nemaha-ne": nebraskaDeeds("nemaha-ne", 44, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "nuckolls-ne": nebraskaDeeds("nuckolls-ne", 42, ["DOT", "MOR", "SDOT", "SM", "TD"]),
  "pawnee-ne": nebraskaDeeds("pawnee-ne", 54, ["DOT", "MOR", "TD"]),
  "perkins-ne": nebraskaDeeds("perkins-ne", 74, ["DOT", "MOR", "TD"]),
  "phelps-ne": nebraskaDeeds("phelps-ne", 37, ["DOT", "MOR", "TD"]),
  "pierce-ne": nebraskaDeeds("pierce-ne", 40, ["DOT", "MOR", "TD"]),
  "platte-ne": nebraskaDeeds("platte-ne", 10, ["DOT", "MTGE", "SDOT", "SUBMG"]),
  "red-willow-ne": nebraskaDeeds("red-willow-ne", 48, ["DOT", "MOR", "TD"]),
  "rock-ne": nebraskaDeeds("rock-ne", 81, ["DOT", "MTGE", "TRDEED"]),
  "saline-ne": nebraskaDeeds("saline-ne", 22, ["DOT", "MTG", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "THMTGE", "TRDEED"]),
  "saunders-ne": nebraskaDeeds("saunders-ne", 6, ["DOT", "MTG", "SECDOT", "SECMTG"]),
  "scotts-bluff-ne": nebraskaDeeds("scotts-bluff-ne", 21, ["DOT", "MTG", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG"]),
  "seward-ne": nebraskaDeeds("seward-ne", 16, ["DOT", "MTGE", "SECDOT", "SECMTG", "SUBDOT", "SUBMTG", "TRDEED"]),
  "sioux-ne": nebraskaDeeds("sioux-ne", 80, ["DOT", "MORT", "MOR", "TRUST"]),
  "stanton-ne": nebraskaDeeds("stanton-ne", 53, ["DOT", "MOR", "SBM", "TD"]),
  "thayer-ne": nebraskaDeeds("thayer-ne", 32, ["TD", "DOT", "MOR", "SDOD", "SM"]),
  "thurston-ne": nebraskaDeeds("thurston-ne", 55, ["DOT", "MOR", "SDOT", "SECMTG", "SMTG", "TD"]),
  "valley-ne": nebraskaDeeds("valley-ne", 47, ["DOT", "MTG", "SUBDOT", "TD"]),
  "washington-ne": nebraskaDeeds("washington-ne", 29, ["DOT", "MOR", "SMTG"]),
  "wayne-ne": nebraskaDeeds("wayne-ne", 27, ["DOT", "MTG", "SMTG", "TD"]),
  "webster-ne": nebraskaDeeds("webster-ne", 45, ["DOT", "MOR", "SM", "TD"]),
  "york-ne": nebraskaDeeds("york-ne", 17, ["DOT", "MOR", "TRD"]),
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
