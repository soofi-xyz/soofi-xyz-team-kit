import { validatePermitProfile } from "../permit-profile.mjs";

/**
 * Gwinnett County, GA (FIPS 13135) permit authorities.
 *
 * The county issues building permits only on unincorporated land; each of the
 * sixteen cities issues its own (2020 Gwinnett service delivery strategy).
 * Routing is by the roll's tax district (`permit-routing.mjs`), never by the
 * postal city: most "Lawrenceville" addresses are unincorporated.
 *
 * Every harvestable source here is enumerated once by a bulk collector and
 * read through `PERMIT_BULK_DIR_GWINNETT` (adapter `bulk-snapshot`). County
 * records also cover parcels that are in a city today (permits issued before
 * incorporation, county facilities); the snapshot files each linked record
 * under the parcel's current jurisdiction and keeps the issuing source on the
 * record (`source_system`, `sourcePayload.sourceKey`).
 *
 * Catalog with coverage numbers and blockers: `docs/gwinnett-sources.yaml`.
 * Findings and measured link accuracy: `docs/gwinnett-permit-findings.md`.
 */
const ORA = "Georgia Open Records Act";

function city({
  key,
  name,
  status,
  portalKey,
  portalUrl,
  access,
  blockerType,
  office,
  scope,
  requestUrl,
  route = "records-first",
  historicalRecords = true,
}) {
  return {
    key,
    name,
    routingCities: [],
    defaultForUnmatchedCity: false,
    status,
    historicalRecords,
    adapterKey: null,
    adapterConfig: null,
    parcelSearchFormat: "source-specific",
    sources: [
      {
        key: portalKey,
        url: portalUrl,
        role: access === "unavailable" ? "records-information" : "historical-search",
        access,
        blockerType,
        enumerationStatus: "blocked",
      },
    ],
    recordsRequest: office
      ? { recipientOffice: office, systemScope: scope, route, requestUrl }
      : null,
  };
}

export const gwinnettPermitProfile = validatePermitProfile({
  countyKey: "gwinnett",
  countyName: "Gwinnett",
  stateCode: "GA",
  countyFips: "13135",
  parcelIdentifierPattern: "^R\\d{4}[A-Z ]\\d{2,3}[A-Z]?$",
  parcelIdentifierFormat: "gwinnett-pin",
  defaultRoutingPolicy: "explicit-only",
  jurisdictions: [
    {
      key: "unincorporated",
      name: "Unincorporated Gwinnett County",
      routingCities: [],
      defaultForUnmatchedCity: true,
      status: "supported",
      historicalRecords: true,
      adapterKey: "bulk-snapshot",
      adapterConfig: {
        bulkCollector: "document-report",
        sourceSystem: "gwinnett_county_weekly_report_permits",
        detailFingerprintVersion: "gwinnett-weekly-report-v1",
        minimumDelayMs: 1500,
        contractorDetailCapability: "not-exposed",
      },
      adapterRoutes: [
        {
          key: "county-accela",
          adapterKey: "bulk-snapshot",
          adapterConfig: {
            bulkCollector: "accela-case-prefix",
            baseUrl: "https://aca-prod.accela.com",
            agencyCode: "GWINNETT",
            module: "Building",
            caseNumberPrefix: "BLD",
            sourceSystem: "gwinnett_county_accela_permits",
            detailFingerprintVersion: "gwinnett-accela-case-prefix-v1",
            minimumDelayMs: 2000,
            contractorDetailCapability: "not-exposed",
          },
        },
        {
          key: "county-accela-closed",
          adapterKey: "bulk-snapshot",
          adapterConfig: {
            bulkCollector: "accela-case-prefix",
            baseUrl: "https://aca-prod.accela.com",
            agencyCode: "GWINNETT",
            module: "Building",
            caseNumberPrefix: "BLD",
            sourceSystem: "gwinnett_county_accela_closed_permits",
            detailFingerprintVersion: "gwinnett-accela-case-prefix-v1",
            minimumDelayMs: 2000,
            optionalSource: true,
            sourceCaveat:
              "Accela status Closed does not say the permit was issued or the work finaled; no lexicon status is written. Off unless asked for.",
          },
        },
        {
          key: "county-septic",
          adapterKey: "bulk-snapshot",
          adapterConfig: {
            bulkCollector: "arcgis-layer",
            layerUrl:
              "https://gis3.gwinnettcounty.com/mapvis/rest/services/GISDataBrowser/GC_Utilities/MapServer/1",
            sourceSystem: "gwinnett_county_septic_record_permits",
            detailFingerprintVersion: "gwinnett-septic-layer-v1",
            minimumDelayMs: 2000,
            optionalSource: true,
            sourceCaveat:
              "Septic tank record layer: a parcel identifier and a document name only. No date, no permit number, no status. Off unless asked for.",
          },
        },
      ],
      parcelSearchFormat: "source-specific",
      sources: [
        {
          key: "weekly-permits-issued-reports",
          url: "https://www.gwinnettcounty.com/government/departments/planning-development/building-services/building-permits-issued",
          role: "published-report",
          access: "public",
          enumerationStatus: "bounded-only",
          historyStartDate: "2022-01-01",
          contractorDetailCapability: "not-exposed",
          implementationStatus:
            "ported-collector-and-parser-fixture-tested-no-live-run-from-the-kit",
        },
        {
          key: "weekly-permits-issued-reports-archive",
          url: "https://web.archive.org/web/*/www.gwinnettcounty.com/static/departments/planning/pdf/*",
          role: "published-report",
          access: "public",
          enumerationStatus: "bounded-only",
          historyStartDate: "2010-01-01",
          historicalBoundary:
            "County weekly reports 2010-2021, gone from the county site; Internet Archive raw captures of the county's own PDFs. Weeks of 2011, 2012, 2014 and 2017 were never captured.",
          contractorDetailCapability: "not-exposed",
        },
        {
          key: "accela-citizen-access",
          url: "https://aca-prod.accela.com/GWINNETT/Cap/CapHome.aspx?module=Building&TabName=Building",
          role: "historical-search",
          access: "public",
          anonymousAccess: true,
          adapterRouteKey: "county-accela",
          enumerationStatus: "bounded-only",
          historyStartDate: "1996-01-01",
          historicalBoundary:
            "No date-range search and no export; enumerated by case-number prefix, one year at a time. A year counts only when its enumeration finished.",
          contractorDetailCapability: "unknown",
        },
        {
          key: "accela-citizen-access-closed-status",
          url: "https://aca-prod.accela.com/GWINNETT/Cap/CapHome.aspx?module=Building&TabName=Building",
          role: "historical-search",
          access: "public",
          anonymousAccess: true,
          adapterRouteKey: "county-accela-closed",
          enumerationStatus: "bounded-only",
          contractorDetailCapability: "unknown",
          implementationStatus: "optional-source-off-by-default",
        },
        {
          key: "septic-tank-records-layer",
          url: "https://gis3.gwinnettcounty.com/mapvis/rest/services/GISDataBrowser/GC_Utilities/MapServer/1",
          role: "daily-bulk-export",
          access: "public",
          anonymousAccess: true,
          adapterRouteKey: "county-septic",
          enumerationStatus: "bounded-only",
          contractorDetailCapability: "not-exposed",
          implementationStatus: "optional-source-off-by-default",
        },
      ],
      recordsRequest: null,
    },
    {
      key: "lilburn",
      name: "City of Lilburn",
      routingCities: [],
      defaultForUnmatchedCity: false,
      status: "supported",
      historicalRecords: true,
      adapterKey: "bulk-snapshot",
      adapterConfig: {
        bulkCollector: "energov-search",
        baseUrl: "https://energov.cityoflilburn.com/energov_prod/selfservice",
        expectedTenantId: "1",
        expectedTenantName: "energov_prod",
        sourceSystem: "gwinnett_lilburn_energov_permits",
        detailFingerprintVersion: "gwinnett-lilburn-energov-search-v1",
        minimumDelayMs: 1500,
        contractorDetailCapability: "unknown",
      },
      parcelSearchFormat: "source-specific",
      sources: [
        {
          key: "energov-self-service-search",
          url: "https://energov.cityoflilburn.com/energov_prod/selfservice#/home",
          role: "historical-search",
          access: "public",
          anonymousAccess: true,
          enumerationStatus: "bounded-only",
          historyStartDate: "2015-01-01",
          contractorDetailCapability: "unknown",
        },
      ],
      recordsRequest: null,
    },
    {
      key: "peachtree-corners",
      name: "City of Peachtree Corners",
      routingCities: [],
      defaultForUnmatchedCity: false,
      status: "supported",
      historicalRecords: true,
      adapterKey: "bulk-snapshot",
      adapterConfig: {
        bulkCollector: "arcgis-layer",
        baseUrl: "https://services3.arcgis.com/jEYjQXUX2JTVoctH/arcgis/rest/services",
        sourceSystem: "gwinnett_peachtree_corners_arcgis_permits",
        detailFingerprintVersion: "gwinnett-peachtree-corners-layers-v1",
        minimumDelayMs: 1500,
        contractorDetailCapability: "not-exposed",
      },
      parcelSearchFormat: "source-specific",
      sources: [
        {
          key: "city-arcgis-monthly-permit-layers",
          url: "https://services3.arcgis.com/jEYjQXUX2JTVoctH/arcgis/rest/services",
          role: "published-report",
          access: "public",
          anonymousAccess: true,
          enumerationStatus: "bounded-only",
          historyStartDate: "2018-09-01",
          historicalBoundary:
            "37 monthly building-permit layers, September 2018 to November 2021. Later permits are only in BS&A Online.",
          contractorDetailCapability: "not-exposed",
        },
        {
          key: "bsa-online",
          url: "https://bsaonline.com/Home/MunicipalityHome?uid=2417",
          role: "historical-search",
          access: "blocked",
          adapterRouteKey: null,
          blockerType: "captcha",
          enumerationStatus: "blocked",
        },
      ],
      recordsRequest: null,
    },
    {
      key: "snellville",
      name: "City of Snellville",
      routingCities: [],
      defaultForUnmatchedCity: false,
      status: "supported",
      historicalRecords: true,
      adapterKey: "bulk-snapshot",
      adapterConfig: {
        bulkCollector: "document-report",
        sourceSystem: "gwinnett_snellville_report_permits",
        detailFingerprintVersion: "gwinnett-snellville-report-v1",
        minimumDelayMs: 1500,
        contractorDetailCapability: "not-exposed",
      },
      parcelSearchFormat: "source-specific",
      sources: [
        {
          key: "monthly-permits-issued-reports",
          url: "https://www.snellville.gov/planning-and-development/building-development-permitting/permits-issued",
          role: "published-report",
          access: "public",
          enumerationStatus: "bounded-only",
          historicalBoundary:
            "Scanned monthly reports, the last twelve months only; text needs OCR (not bundled).",
          contractorDetailCapability: "not-exposed",
        },
        {
          key: "monthly-permits-issued-reports-archive",
          url: "https://web.archive.org/web/*/www.snellville.org/Data/Sites/1/media/planning-development/documents/issued-building-permits/*",
          role: "published-report",
          access: "public",
          enumerationStatus: "bounded-only",
          historyStartDate: "2003-01-01",
          historicalBoundary:
            "Internet Archive raw captures of the city's own reports: 2003-2006, 2011-2012, 2015-2016, 2019-2023, 2025. Other months were never captured.",
          contractorDetailCapability: "not-exposed",
        },
      ],
      recordsRequest: {
        recipientOffice: "City of Snellville City Clerk (" + ORA + ")",
        systemScope: "Building permits issued, all years, with parcel number",
        route: "records-first",
        requestUrl:
          "https://www.snellville.gov/planning-and-development/building-development-permitting/permits-issued",
      },
    },
    city({
      key: "mulberry",
      name: "City of Mulberry",
      status: "blocked",
      portalKey: "sagesgov-search",
      portalUrl: "https://www.sagesgov.com/mulberry-ga/Portal/Home.aspx",
      access: "blocked",
      blockerType: "captcha",
      office: "City of Mulberry City Clerk (" + ORA + ")",
      scope: "SagesGov building permits issued 2025 to date, with parcel number",
      requestUrl: "https://www.sagesgov.com/mulberry-ga/Portal/Home.aspx",
    }),
    city({
      key: "duluth",
      name: "City of Duluth",
      status: "blocked",
      portalKey: "iworq-portal",
      portalUrl: "https://duluthpermit.portal.iworq.net/portalhome/duluthpermit",
      access: "blocked",
      blockerType: "automation-refused",
      office: "City of Duluth City Clerk (" + ORA + ")",
      scope: "iWorQ building permits issued, all years, with parcel number",
      requestUrl:
        "https://www.duluthga.net/services/planning___development/inspections/index.php",
    }),
    city({
      key: "sugar-hill",
      name: "City of Sugar Hill",
      status: "custodian-only",
      portalKey: "building-services-page",
      portalUrl:
        "https://cityofsugarhill.com/services/planning-development/building-services/",
      access: "unavailable",
      blockerType: "custodian-only",
      office: "City of Sugar Hill City Clerk (" + ORA + ")",
      scope: "Building permits issued, all years, with parcel number",
      requestUrl:
        "https://cityofsugarhill.com/services/planning-development/building-services/",
    }),
    city({
      key: "lawrenceville",
      name: "City of Lawrenceville",
      status: "blocked",
      portalKey: "energov-self-service",
      portalUrl:
        "https://cityoflawrencevillega-energovweb.tylerhost.net/apps/selfservice#/home",
      access: "blocked",
      blockerType: "automation-refused",
      office: "City of Lawrenceville City Clerk (" + ORA + ")",
      scope: "EnerGov permits (all case types), all years, with MainParcel",
      route: "api-first",
      requestUrl: "https://www.lawrencevillega.org/269/Online-Services",
    }),
    city({
      key: "suwanee",
      name: "City of Suwanee",
      status: "blocked",
      portalKey: "bsa-online",
      portalUrl:
        "https://suwanee.com/services/planning-services-zoning/building-permits-inspections",
      access: "blocked",
      blockerType: "captcha",
      office: "City of Suwanee City Clerk (" + ORA + ")",
      scope: "BS&A building permits issued, all years, with parcel number",
      requestUrl:
        "https://suwanee.com/services/planning-services-zoning/building-permits-inspections",
    }),
    city({
      key: "buford",
      name: "City of Buford",
      status: "custodian-only",
      portalKey: "inspection-department-page",
      portalUrl: "https://www.cityofbuford.com/inspection-department",
      access: "unavailable",
      blockerType: "custodian-only",
      office: "City of Buford City Clerk (" + ORA + ")",
      scope: "Building permits issued, all years, with parcel number",
      requestUrl: "https://www.cityofbuford.com/inspection-department",
    }),
    city({
      key: "norcross",
      name: "City of Norcross",
      status: "custodian-only",
      portalKey: "eplan-solutions",
      portalUrl: "https://norcrossga.eps.cloud/",
      access: "blocked",
      blockerType: "login",
      office: "City of Norcross City Clerk (" + ORA + ")",
      scope: "Building permits issued, all years, with parcel number",
      requestUrl: "https://norcrossga.net/903/Permits",
    }),
    city({
      key: "dacula",
      name: "City of Dacula",
      status: "custodian-only",
      portalKey: "city-hall-page",
      portalUrl: "https://daculaga.gov/node/2671",
      access: "unavailable",
      blockerType: "custodian-only",
      office: "City of Dacula City Clerk (" + ORA + ")",
      scope: "Building permits issued, all years, with parcel number",
      requestUrl: "https://daculaga.gov/node/2671",
    }),
    city({
      key: "braselton",
      name: "Town of Braselton",
      status: "custodian-only",
      portalKey: "building-inspections-page",
      portalUrl:
        "https://www.braselton.gov/departments/planning/building_permit_applications_and_information.php",
      access: "unavailable",
      blockerType: "custodian-only",
      office: "Town of Braselton Town Clerk (" + ORA + ")",
      scope: "Building permits issued on Gwinnett parcels, all years",
      requestUrl:
        "https://www.braselton.gov/departments/planning/building_permit_applications_and_information.php",
    }),
    city({
      key: "grayson",
      name: "City of Grayson",
      status: "blocked",
      portalKey: "iworq-portal",
      portalUrl: "https://graysonga.portal.iworq.net/portalhome/graysonga",
      access: "blocked",
      blockerType: "automation-refused",
      office: "City of Grayson City Clerk (" + ORA + ")",
      scope: "iWorQ building permits issued, all years, with parcel number",
      requestUrl: "https://cityofgrayson.org/forms-and-applications/",
    }),
    city({
      key: "loganville",
      name: "City of Loganville",
      status: "custodian-only",
      portalKey: "building-projects-payment-portal",
      portalUrl:
        "https://loganvillega.municipalonlinepayments.com/loganvillega/buildingprojects",
      access: "unavailable",
      blockerType: "custodian-only",
      office: "City of Loganville City Clerk (" + ORA + ")",
      scope: "Building permits issued on Gwinnett parcels, all years",
      requestUrl: "https://www.loganville-ga.gov/business/permits.php",
    }),
    city({
      key: "berkeley-lake",
      name: "City of Berkeley Lake",
      status: "custodian-only",
      portalKey: "permits-and-inspections-page",
      portalUrl:
        "https://berkeleylakega.sophicity.com/BuildingPermitsandInspections.aspx",
      access: "unavailable",
      blockerType: "custodian-only",
      office: "City of Berkeley Lake City Clerk (" + ORA + ")",
      scope: "Building permits issued, all years",
      requestUrl:
        "https://berkeleylakega.sophicity.com/BuildingPermitsandInspections.aspx",
    }),
    city({
      key: "auburn",
      name: "City of Auburn",
      status: "custodian-only",
      portalKey: "building-permits-page",
      portalUrl:
        "https://www.cityofauburn-ga.org/community-development/building-permits",
      access: "unavailable",
      blockerType: "custodian-only",
      office: "City of Auburn City Clerk (" + ORA + ")",
      scope: "Building permits issued on Gwinnett parcels, all years",
      requestUrl:
        "https://www.cityofauburn-ga.org/community-development/building-permits",
    }),
    city({
      key: "rest-haven",
      name: "City of Rest Haven",
      status: "unavailable",
      historicalRecords: false,
      portalKey: "issuer-not-determined",
      portalUrl:
        "https://dca.georgia.gov/document/plans/2020-gwinnett-county-service-delivery-strategy/download",
      access: "unavailable",
      blockerType: "identity-unproven",
    }),
  ],
  publication: {
    bucket: "elephant-oracle-query-table",
    propertyQueryTableIpnsLabel: "oracle-query-table-gwinnett",
    permitTableIpnsLabel: "oracle-permit-table-gwinnett",
    coverageIpnsLabel: "oracle-dataset-coverage-gwinnett",
  },
});
