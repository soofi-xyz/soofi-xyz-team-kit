/**
 * Avenu "Clearview Records Manager" public index (Sacramento CA, recordersdocumentindex.saccounty.gov).
 *
 * Verified 2026-12-15: the Angular app gets a key from SearchConfiguration/GetSecureKey and puts it
 * in headers (encryptedkey, password, authorization) on every SearchService call, and an F5 bot
 * script guards the site. So every request is made from the operator's own Chrome tab through the
 * page's own Angular `$http` (real-browser-session, --cdp); the operator's tab has accepted the
 * plain no-liability disclaimer.
 *
 * One search per filing code: `GET SearchService/api/Search/GetSearchResults?…&FilingCode=<id>&
 * MinRecordedDate=MM/DD/YYYY&MaxRecordedDate=…&Rows=<n>&StartRow=<k>` answers
 * {ResultCount, SearchResults[]}. A window is complete only when, for every code, the rows read
 * equal that code's ResultCount and every row's date is inside the window. Result rows carry the
 * first grantor (R) and grantee (E) only.
 */

const KEYS = [
  "APN", "Acres", "AddressLineOne", "AddressLineTwo", "AreaCode", "Block", "BookNo", "BookType", "Building",
  "BuildingHigh", "BuildingLow", "ChildDocumentGlobalID", "City", "CityArea", "CityPhase", "CityVillageCode", "Code",
  "CornerLetter", "CornerNumber", "CountryCode", "County", "CountyCode", "Division", "DocNumberFrom", "DocNumberTo",
  "DocumentClass", "EventDateFrom", "EventDateTo", "FilingCode", "FilingCodeGroupID", "FilingCodeRefiners",
  "FirstName", "FirstQtrSect", "FrameNumberFrom", "FrameNumberThrough", "GarageHigh", "GarageLow", "GovernmentUnit",
  "HighLot", "Info", "IsBasicSearch", "IsExactMatch", "LastName", "LegalDescription", "LotTract", "LotType", "LowLot",
  "MaxRecordedDate", "MiddleName", "MinRecordedDate", "Name", "NameRefiners", "NameTypeID", "NotInSidwellFl",
  "NumAcres", "OneHalfCode", "PageNo", "PageNumberFrom", "PageNumberThrough", "ParentDocumentGlobalID", "PartOneCode",
  "PartTwoCode", "Pin", "PlatName", "PrimaryFirstName", "PrimaryLastName", "PrimaryMiddleName", "ProfileID",
  "PropertyID", "PropertyPhase", "PropertyUnit", "Range", "RangeDirection", "RefinementTokens", "RollNumber",
  "RollType", "Rows", "SearchText", "SecDocNumberFrom", "SecDocNumberTo", "SecondQtrSect", "SecondaryFirstName",
  "SecondaryLastName", "SecondaryMiddleName", "Section", "SectionHalf", "SectionLot", "SectionQuarters",
  "SheetNumberFrom", "SheetNumberThrough", "SortFields", "SortOrders", "SplitUnit", "StartRow", "State", "Suffix",
  "TertiaryFirstName", "TertiaryLastName", "TertiaryMiddleName", "ThirdQtrSect", "TownCode", "TownDirection",
  "TownhomeID", "Township", "UnderPin", "YearRefiners", "ZipCode", "ZipCodeFour",
];

/**
 * The search URL the page itself sends, for one filing code and date range.
 * @param {string} baseUrl
 * @param {{filingCode: string, from: string, to: string, rows: number, startRow: number}} q
 */
export function clearviewSearchUrl(baseUrl, q) {
  const us = (d) => `${d.slice(4, 6)}/${d.slice(6, 8)}/${d.slice(0, 4)}`;
  const set = {
    DocumentClass: "OfficialRecords",
    FilingCode: q.filingCode,
    IsBasicSearch: "false",
    MaxRecordedDate: us(q.to),
    MinRecordedDate: us(q.from),
    NameTypeID: "0",
    ProfileID: "Public",
    Rows: String(q.rows),
    StartRow: String(q.startRow),
  };
  const params = new URLSearchParams();
  for (const k of KEYS) params.append(k, set[k] ?? "");
  return `${baseUrl.replace(/\/+$/, "")}/SearchService/api/Search/GetSearchResults?${params}`;
}

/** @param {string} names - e.g. "(R) LYNCH ALADRIAN<br/>(E) OCMBC INC" */
export function splitClearviewNames(names) {
  const parts = String(names ?? "").split(/<br\s*\/?>/i).map((s) => s.trim());
  const pick = (tag) => parts.filter((p) => p.startsWith(`(${tag})`)).map((p) => p.slice(3).trim()).filter(Boolean);
  return { grantors: pick("R"), grantees: pick("E") };
}

/**
 * A fetch that runs a GET through the page's own Angular `$http` (which adds the site's key headers).
 * @param {any} page - puppeteer Page open on the Clearview site.
 */
export function clearviewPageGet(page) {
  /** @param {string} url */
  return async (url) =>
    page.evaluate(async (u) => {
      // @ts-ignore the page's own angular
      const $http = angular.element(document.body).injector().get("$http");
      const res = await $http.get(u);
      return res.data;
    }, url);
}

/**
 * @param {{
 *   baseUrl: string,
 *   filingCodes: readonly string[],
 *   profile: {county: string, state: string, requestIdentifierPrefix: string},
 *   getJson: (url: string) => Promise<any>,
 *   now?: () => Date,
 *   pageSize?: number,
 *   pageDelayMs?: number,
 * }} options
 */
export function clearviewFetcher(options) {
  if (!options.filingCodes?.length) throw new Error(`${options.profile.county}: no filing codes configured`);
  const now = options.now ?? (() => new Date());
  const size = options.pageSize ?? 500;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  return async (from, to) => {
    const lo = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`;
    const hi = `${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}`;
    const byId = new Map();
    let expected = 0;
    let first = true;
    for (const code of options.filingCodes) {
      /** @type {number | null} */
      let count = null;
      let read = 0;
      for (let start = 0; count === null || start < count; start += size) {
        if (!first) await wait(options.pageDelayMs ?? 1500);
        first = false;
        const data = await options.getJson(clearviewSearchUrl(options.baseUrl, { filingCode: code, from, to, rows: size, startRow: start }));
        count = Number(data?.ResultCount);
        if (!Number.isFinite(count)) return { records: [], complete: false, expected: null };
        // No matches: the site sends ResultCount 0 and leaves the list out.
        if (count === 0) break;
        if (!Array.isArray(data.SearchResults)) return { records: [], complete: false, expected: null };
        if (data.SearchResults.length === 0) break;
        read += data.SearchResults.length;
        for (const row of data.SearchResults) byId.set(String(row.ID), { ...row, filingCodeId: code });
      }
      if (read !== count) return { records: [], complete: false, expected: null };
      expected += count;
    }
    const capturedAt = now().toISOString();
    const records = [];
    for (const row of byId.values()) {
      const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(row.DocumentDate ?? ""));
      const day = d ? `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : null;
      if (!day || day < lo || day > hi) return { records: [], complete: false, expected: null };
      const { grantors, grantees } = splitClearviewNames(row.Names);
      records.push({
        schemaVersion: "elephant.mortgage-index.v1",
        county: options.profile.county,
        state: options.profile.state,
        requestIdentifier: `${options.profile.requestIdentifierPrefix}:${row.PrimaryDocNumber}`,
        instrumentNumber: String(row.PrimaryDocNumber),
        recordDate: day,
        book: row.BookNumber || null,
        page: null,
        bookType: row.BookType || null,
        pageCount: Number(row.NumberOfPages) || null,
        docType: String(row.FilingCode ?? "").split(/<br\s*\/?>/i)[0].trim() || null,
        grantors,
        grantees,
        consideration: null,
        legalDescriptions: [],
        source: {
          vendor: "avenu-clearview",
          internalId: String(row.ID),
          filingCodeId: row.filingCodeId,
          allFilingCodes: String(row.FilingCode ?? "").split(/<br\s*\/?>/i).map((s) => s.trim()).filter(Boolean),
          firstPartiesOnly: true,
          capturedAt,
        },
      });
    }
    // One document can carry two searched codes; documents are counted once.
    if (records.length > expected) return { records: [], complete: false, expected: null };
    return { records, complete: true, expected: records.length };
  };
}
