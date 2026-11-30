import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  createParcelAddressIndex,
  printedZip,
} from "../../../permits/address-link.mjs";
import { readArcgisLayerRows } from "../../../permits/bulk/arcgis-layer.mjs";
import {
  finishedAccelaGridYears,
  readAccelaDetailYear,
  readAccelaGridYear,
} from "../../../permits/bulk/accela-case-prefix.mjs";
import { readEnergovRows } from "../../../permits/bulk/energov-search.mjs";
import {
  PERMIT_RECORD_SCHEMA_VERSION,
  createStablePermitId,
  normalizedPermitRecordSchema,
} from "../../../permits/contracts.mjs";
import {
  normalizeGwinnettParcelIdentifier,
  normalizeSourcePayload,
} from "../../../permits/normalization.mjs";
import { gwinnettPermitProfile } from "../permit-profile.mjs";
import { jurisdictionForTaxDistrict } from "../permit-routing.mjs";
import {
  LILBURN_STATUS,
  classifyAccelaRecordType,
  classifyAccelaStatus,
  classifyCountyPermit,
  classifyLilburn,
  classifyPeachtreeCorners,
  classifySnellville,
  peachtreeCornersRow,
} from "./classify.mjs";

/**
 * Build the Gwinnett linked permit snapshot that `PermitHarvest` reads through
 * `PERMIT_BULK_DIR_GWINNETT` (`src/permits/bulk-linked.mjs`). No source
 * traffic: it reads what the bulk collectors wrote.
 *
 * Source directory (each part optional; a missing part is reported, not
 * guessed):
 *
 *   weekly-reports/*.ndjson         rows of `weeklyReportRows` (current and archived reports)
 *   county-accela/grid|detail/<y>/  `accela-case-prefix` collector; only finished years are read
 *   lilburn/                        `energov-search` collector
 *   peachtree-corners/<layer>/      `arcgis-layer` collector, one directory per monthly layer
 *   snellville/*.ndjson             rows of `snellvilleReportRows`
 *   county-septic/                  `arcgis-layer` collector (optional source)
 *
 * Output:
 *
 *   <outDir>/<jurisdiction key>/linked-permits.jsonl + summary.json
 *       every record linked to a parcel of that jurisdiction, whichever source
 *       issued it; `source_system` and `sourcePayload.sourceKey` name the
 *       source, `sourcePayload.link.rule` the link rule
 *   <outDir>/unlinked.jsonl        valid permits left unlinked, with the reason
 *   <outDir>/snapshot-summary.json counts per source, link rule and reason
 *
 * Link rules, in order, each only on exactly one roll parcel
 * (`src/permits/address-link.mjs`; measured accuracy in `link-evidence.mjs`):
 * printed parcel → exact address in the issuer's tax district → loose key →
 * ZIP tie-break → one-edit street in the printed ZIP. A county row whose
 * printed parcel is retired links by its printed address county-wide.
 *
 * Optional sources are off unless named in `include`:
 *   "accela-closed"  Accela status Closed. It does not say the permit was
 *                    issued or the work finaled; no lexicon status.
 *   "septic"         septic tank record layer: parcel and document name
 *                    only; no date, no permit number, no status.
 */
const COUNTY = gwinnettPermitProfile.countyKey;
const ZIP = { prefix: "3" };

const SOURCES = Object.freeze({
  weekly: {
    sourceKey: "weekly-permits-issued-reports",
    issuer: "unincorporated",
    sourceSystem: "gwinnett_county_weekly_report_permits",
    fingerprint: "gwinnett-weekly-report-v1",
  },
  accela: {
    sourceKey: "accela-citizen-access",
    issuer: "unincorporated",
    sourceSystem: "gwinnett_county_accela_permits",
    fingerprint: "gwinnett-accela-case-prefix-v1",
  },
  accelaClosed: {
    sourceKey: "accela-citizen-access-closed-status",
    issuer: "unincorporated",
    sourceSystem: "gwinnett_county_accela_closed_permits",
    fingerprint: "gwinnett-accela-case-prefix-v1",
    optional: true,
    caveat:
      "Accela status Closed: does not say the permit was issued or the work finaled. No lexicon status is written.",
  },
  septic: {
    sourceKey: "septic-tank-records-layer",
    issuer: "unincorporated",
    sourceSystem: "gwinnett_county_septic_record_permits",
    fingerprint: "gwinnett-septic-layer-v1",
    optional: true,
    caveat:
      "Septic tank record: a parcel identifier and a document name only. No date, no permit number, no status; the lexicon has no septic type, so the type is Plumbing.",
  },
  lilburn: {
    sourceKey: "energov-self-service-search",
    issuer: "lilburn",
    sourceSystem: "gwinnett_lilburn_energov_permits",
    fingerprint: "gwinnett-lilburn-energov-search-v1",
  },
  peachtreeCorners: {
    sourceKey: "city-arcgis-monthly-permit-layers",
    issuer: "peachtree-corners",
    sourceSystem: "gwinnett_peachtree_corners_arcgis_permits",
    fingerprint: "gwinnett-peachtree-corners-layers-v1",
  },
  snellville: {
    sourceKey: "monthly-permits-issued-reports",
    issuer: "snellville",
    sourceSystem: "gwinnett_snellville_report_permits",
    fingerprint: "gwinnett-snellville-report-v1",
  },
});

const clean = (value) =>
  value == null ? null : String(value).replace(/\s+/g, " ").trim() || null;
const usDay = (value) => {
  const match = clean(value)?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return match ? `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}` : null;
};
const isoDay = (value) => clean(value)?.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;

function pinOrNull(value) {
  if (!clean(value)) return null;
  try {
    return normalizeGwinnettParcelIdentifier(value);
  } catch {
    return null;
  }
}

/** A URL as a lexicon `source_http_request` GET (query split out). */
export function getRequest(url) {
  const parsed = new URL(url);
  const multiValueQueryString = {};
  for (const [key, value] of parsed.searchParams) {
    (multiValueQueryString[key] ??= []).push(value);
  }
  return {
    method: "GET",
    url: `${parsed.origin}${parsed.pathname}`,
    multiValueQueryString,
  };
}

/** A report document URL as fetched. An archive capture must be the scheme-less raw form. */
function documentRequest(url) {
  if (/id_\/https?:/.test(url)) {
    throw new Error(`Archive capture was not fetched in scheme-less form: ${url}`);
  }
  return { method: "GET", url, multiValueQueryString: {} };
}

async function readNdjsonDir(dir) {
  let names;
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".ndjson")).sort();
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const rows = [];
  for (const name of names) {
    for (const line of (await readFile(path.join(dir, name), "utf8")).split("\n")) {
      if (line.trim()) rows.push(JSON.parse(line));
    }
  }
  return rows;
}

async function directoryExists(dir) {
  try {
    await readdir(dir);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export async function buildGwinnettPermitSnapshot({
  sourceDir,
  outDir,
  parcels,
  include = [],
  today = new Date().toISOString().slice(0, 10),
  clock = Date.now,
}) {
  const includeClosed = include.includes("accela-closed");
  const includeSeptic = include.includes("septic");
  const notFuture = (date) => (date && date <= today ? date : null);

  // --- roll ----------------------------------------------------------------
  const jurisdictionOf = new Map();
  const rollRows = [];
  for (const parcel of parcels) {
    const pin = pinOrNull(parcel.parcelIdentifier);
    if (!pin) continue;
    const jurisdiction = jurisdictionForTaxDistrict(parcel.taxDistrict);
    jurisdictionOf.set(pin, jurisdiction);
    rollRows.push({
      parcelIdentifier: pin,
      address: parcel.address,
      zip: parcel.zip,
      scope: jurisdiction,
    });
  }
  if (rollRows.length === 0) throw new Error("Parcel index is empty");
  const index = createParcelAddressIndex(rollRows);

  // --- accounting ----------------------------------------------------------
  const perSource = {};
  const stats = (source) =>
    (perSource[source.sourceKey] ??= {
      sourceSystem: source.sourceSystem,
      optional: source.optional === true,
      caveat: source.caveat ?? null,
      rows: 0,
      skippedNotPropertyWork: 0,
      duplicate: 0,
      linked: 0,
      linkedByRule: {},
      linkedByStatusAndRule: {},
      unlinked: {},
      unclassified: {},
      firstIssueDate: null,
      lastIssueDate: null,
    });
  const tally = (object, key) => {
    object[key] = (object[key] ?? 0) + 1;
  };
  const byJurisdiction = new Map();
  const unlinked = [];
  const seenLinks = new Set();
  const idParcels = new Map();
  const missing = [];

  function miss(source, reason, evidence) {
    tally(stats(source).unlinked, reason);
    unlinked.push({ sourceKey: source.sourceKey, sourceSystem: source.sourceSystem, reason, ...evidence });
  }

  function put(source, pin, id, link, fields) {
    const st = stats(source);
    const linkKey = `${source.issuer}\u0000${id}\u0000${pin}`;
    if (seenLinks.has(linkKey)) {
      st.duplicate += 1;
      return false;
    }
    seenLinks.add(linkKey);
    // the same permit on a second parcel gets its own stable record key
    const idKey = `${source.issuer}\u0000${id}`;
    const sourceRecordId = idParcels.has(idKey) ? `${id}@${pin}` : id;
    idParcels.set(idKey, true);
    const filedUnder = jurisdictionOf.get(pin) ?? "unrouted";
    const record = normalizedPermitRecordSchema.parse({
      schemaVersion: PERMIT_RECORD_SCHEMA_VERSION,
      property_improvement_id: createStablePermitId({
        countyKey: COUNTY,
        jurisdictionKey: source.issuer,
        sourceRecordId,
      }),
      property_id: null,
      parcel_identifier: pin,
      permit_number: fields.permitNumber ?? null,
      improvement_type: fields.rawType ?? null,
      improvement_status: fields.rawStatus ?? null,
      improvement_action: null,
      permit_issue_date: fields.issued ?? null,
      application_received_date: fields.applied ?? null,
      final_inspection_date: fields.finaled ?? null,
      permit_close_date: null,
      completion_date: null,
      expiration_date: null,
      opened_date: fields.opened ?? null,
      source_system: source.sourceSystem,
      county_name: gwinnettPermitProfile.countyName,
      project_description: null,
      description: null,
      estimated_job_value: null,
      fee: null,
      countyKey: COUNTY,
      jurisdictionKey: source.issuer,
      sourceRecordId,
      sourceUrl: fields.sourceUrl,
      requestedParcelIdentifier: pin,
      requestedPropertyId: null,
      workAddress: clean(fields.address),
      isRoofPermit: fields.lexicon.improvement_type === "Roofing" || /\broof/i.test(fields.rawType ?? ""),
      contractors: [],
      inspections: [],
      relatedRecords: [],
      sourcePayload: normalizeSourcePayload({
        sourceKey: source.sourceKey,
        optionalSource: source.optional === true,
        sourceCaveat: source.caveat ?? null,
        filedUnderJurisdiction: filedUnder,
        requestIdentifier: fields.requestIdentifier ?? id,
        link: {
          rule: link.rule,
          printedParcel: fields.printedParcel ?? null,
          printedParcelOnRoll: fields.printedParcel ? link.rule === "parcel" : null,
        },
        lexicon: fields.lexicon,
        sourceHttpRequest: fields.request,
        sourceRole: fields.sourceRole ?? "primary",
        detailFingerprintVersion: source.fingerprint,
      }),
    });
    if (!byJurisdiction.has(filedUnder)) byJurisdiction.set(filedUnder, []);
    byJurisdiction.get(filedUnder).push(record);
    st.linked += 1;
    tally(st.linkedByRule, link.rule);
    if (fields.statusClass) tally(st.linkedByStatusAndRule, `${fields.statusClass}|${link.rule}`);
    const date = record.permit_issue_date;
    if (date) {
      if (!st.firstIssueDate || date < st.firstIssueDate) st.firstIssueDate = date;
      if (!st.lastIssueDate || date > st.lastIssueDate) st.lastIssueDate = date;
    }
    return true;
  }

  // --- 1. county weekly reports -------------------------------------------
  const weeklyCaseNumbers = new Set();
  const weekly = await readNdjsonDir(path.join(sourceDir, "weekly-reports"));
  if (!weekly) missing.push("weekly-reports");
  else {
    const source = SOURCES.weekly;
    const issueDay = (row) => usDay(row.issuedOn) ?? "9999";
    // oldest issue first: a case reissued in a later week keeps its first issue date
    weekly.sort((a, b) => issueDay(a).localeCompare(issueDay(b)));
    for (const row of weekly) {
      if (row.caseNumber) weeklyCaseNumbers.add(row.caseNumber);
      stats(source).rows += 1;
      const id = row.caseNumber ?? `${row.documentFile}#block${row.block}`;
      if (!clean(row.parcel)) {
        miss(source, "no_parcel", { id, document: row.documentFile });
        continue;
      }
      const printed = pinOrNull(row.parcel);
      let link;
      if (printed && index.hasParcel(printed)) {
        link = { parcelIdentifier: printed, rule: "parcel" };
      } else {
        // retired or split parcel: the printed address, county-wide
        link = index.linkCountywide(row.address, printedZip(row.address, ZIP), { exactRule: "address" });
        if (!link.parcelIdentifier) {
          miss(source, `parcel_not_on_roll_${link.reason}`, { id, parcel: row.parcel, address: row.address, document: row.documentFile });
          continue;
        }
      }
      const [type, action] = classifyCountyPermit(row);
      if (!type) tally(stats(source).unclassified, `${row.typeOfWork ?? "null"} / ${row.censusCode ?? "null"}`);
      put(source, link.parcelIdentifier, id, link, {
        permitNumber: row.caseNumber ?? null,
        rawType: clean(row.typeOfWork) ?? clean(row.censusCode),
        rawStatus: "Issued",
        issued: usDay(row.issuedOn),
        address: row.address,
        printedParcel: row.parcel,
        sourceUrl: row.documentUrl,
        request: documentRequest(row.documentUrl),
        sourceRole: row.sourceRole,
        lexicon: { improvement_type: type, improvement_action: action, improvement_status: "Permitted" },
      });
    }
  }

  // --- 2. county Accela: case numbers the weekly reports do not carry ------
  const accelaDir = path.join(sourceDir, "county-accela");
  const accelaYears = await finishedAccelaGridYears(accelaDir);
  if (accelaYears.length === 0) missing.push("county-accela");
  else {
    const details = new Map();
    for (const year of accelaYears) {
      for (const detail of await readAccelaDetailYear(accelaDir, year)) {
        details.set(detail.caseNumber, detail);
      }
    }
    const field = (text, pattern) => {
      const match = text?.match(pattern);
      return match ? match[1].replace(/\s*\|\s*$/, "").trim() || null : null;
    };
    const done = new Set();
    for (const year of accelaYears) {
      for (const row of await readAccelaGridYear(accelaDir, year)) {
        if (!row.caseNumber || done.has(row.caseNumber)) continue;
        done.add(row.caseNumber);
        const { statusClass, lexiconStatus } = classifyAccelaStatus(row.status, row.recordType);
        const source = statusClass === "closed" ? SOURCES.accelaClosed : SOURCES.accela;
        if (statusClass === "skip" || (statusClass === "closed" && !includeClosed)) {
          stats(SOURCES.accela).rows += 1;
          stats(SOURCES.accela).skippedNotPropertyWork += 1;
          continue;
        }
        stats(source).rows += 1;
        if (weeklyCaseNumbers.has(row.caseNumber)) {
          stats(source).duplicate += 1;
          continue;
        }
        const registration = /Registration/i.test(row.recordType ?? "");
        const detail = details.get(row.caseNumber);
        const text = detail?.text ?? null;
        const printedRaw = field(text, /Parcel Number:\s*\|?\s*([0-9]{4}[A-Z ] ?[0-9]{2,3}[A-Z]?)/);
        const printed = pinOrNull(printedRaw);
        let link;
        if (printed && index.hasParcel(printed)) {
          link = { parcelIdentifier: printed, rule: "parcel" };
        } else {
          link = index.linkCountywide(row.address, registration ? null : printedZip(row.address, ZIP), { exactRule: "address" });
          // registrations keep the exact rule only
          if (registration && link.rule !== "address") link = { parcelIdentifier: null, reason: link.reason ?? "registration_exact_rule_only" };
          if (!link.parcelIdentifier) {
            miss(source, printedRaw ? "parcel_not_on_roll" : !detail ? `no_detail_${link.reason}` : "no_parcel_on_detail", {
              id: row.caseNumber,
              parcel: printedRaw,
              address: row.address,
            });
            continue;
          }
        }
        const typeOfWork = field(text, /Type of Work[^:|]*:\s*\|?\s*([^|]+)/);
        let [type, action] = classifyCountyPermit({
          typeOfWork,
          censusCode: field(text, /Census Code[^:|]*::?\s*\|?\s*([^|]+)/),
          use: field(text, /\bUse:\s*\|?\s*([^|]+)/),
        });
        if (!type) [type, action] = classifyAccelaRecordType(row.recordType);
        if (!type) tally(stats(source).unclassified, `${typeOfWork ?? "null"} / ${row.recordType ?? "null"}`);
        if (!row.detailUrl) {
          miss(source, "no_record_url", { id: row.caseNumber, address: row.address });
          continue;
        }
        const opened = notFuture(usDay(row.date));
        put(source, link.parcelIdentifier, row.caseNumber, link, {
          permitNumber: row.caseNumber,
          rawType: typeOfWork ?? clean(row.recordType),
          rawStatus: clean(row.status),
          // the grid date is the record's opened date; Accela lists publish no issue date
          applied: opened,
          opened,
          address: row.address,
          printedParcel: printedRaw,
          sourceUrl: row.detailUrl,
          request: getRequest(row.detailUrl),
          statusClass,
          lexicon: { improvement_type: type, improvement_action: action, improvement_status: lexiconStatus },
        });
      }
    }
  }

  // a city row its own district rules left unlinked: county-wide rules
  const cityLink = (scope, printed, address, zip) => {
    const scoped = index.linkScoped({ parcelIdentifier: printed, address, scope });
    if (scoped.parcelIdentifier || !address) return scoped;
    const wide = index.linkCountywide(address, zip);
    return wide.parcelIdentifier ? wide : scoped;
  };

  // --- 3. Lilburn EnerGov ---------------------------------------------------
  const lilburnDir = path.join(sourceDir, "lilburn");
  if (!(await directoryExists(lilburnDir))) missing.push("lilburn");
  else {
    const source = SOURCES.lilburn;
    for await (const { entity, request } of readEnergovRows(lilburnDir)) {
      stats(source).rows += 1;
      const classified = classifyLilburn(entity.CaseType);
      if (!classified) {
        stats(source).skippedNotPropertyWork += 1;
        continue;
      }
      // AddressDisplay runs city/state/ZIP onto the street: key from the structured parts
      const a = entity.Address ?? {};
      const street =
        [a.AddressLine1, a.PreDirection, a.AddressLine2, a.StreetTypeName, a.PostDirection]
          .map(clean)
          .filter(Boolean)
          .join(" ") || null;
      const zip = clean(a.PostalCode)?.slice(0, 5) ?? printedZip(entity.AddressDisplay, ZIP);
      const link = cityLink("lilburn", pinOrNull(entity.MainParcel), street, zip);
      if (!link.parcelIdentifier) {
        miss(source, link.reason, { id: entity.CaseNumber, parcel: clean(entity.MainParcel), address: clean(entity.AddressDisplay) });
        continue;
      }
      put(source, link.parcelIdentifier, entity.CaseNumber, link, {
        permitNumber: entity.CaseNumber,
        rawType: clean(entity.CaseType),
        rawStatus: clean(entity.CaseStatus),
        issued: notFuture(isoDay(entity.IssueDate)),
        applied: notFuture(isoDay(entity.ApplyDate)),
        finaled: notFuture(isoDay(entity.FinalDate)),
        address: street ?? entity.AddressDisplay,
        printedParcel: clean(entity.MainParcel),
        sourceUrl: request.url,
        request,
        lexicon: {
          improvement_type: classified[0],
          improvement_action: classified[1],
          improvement_status: LILBURN_STATUS[entity.CaseStatus] ?? null,
        },
      });
    }
  }

  // --- 4. Peachtree Corners monthly layers ----------------------------------
  const ptcDir = path.join(sourceDir, "peachtree-corners");
  if (!(await directoryExists(ptcDir))) missing.push("peachtree-corners");
  else {
    const source = SOURCES.peachtreeCorners;
    for (const layer of (await readdir(ptcDir)).sort()) {
      if (!(await directoryExists(path.join(ptcDir, layer)))) continue;
      for await (const { attributes, requestUrl } of readArcgisLayerRows(path.join(ptcDir, layer))) {
        stats(source).rows += 1;
        const row = peachtreeCornersRow(attributes);
        const classified = classifyPeachtreeCorners(row.category);
        if (!classified) {
          stats(source).skippedNotPropertyWork += 1;
          continue;
        }
        if (!row.permitNumber) {
          miss(source, "no_permit_number", { layer, address: row.address });
          continue;
        }
        const link = cityLink("peachtree-corners", pinOrNull(row.parcel), row.address, printedZip(row.address, ZIP));
        if (!link.parcelIdentifier) {
          miss(source, link.reason, { id: row.permitNumber, parcel: row.parcel, address: row.address, layer });
          continue;
        }
        const finaled = notFuture(row.finaled);
        put(source, link.parcelIdentifier, row.permitNumber, link, {
          permitNumber: row.permitNumber,
          rawType: row.category,
          rawStatus: finaled ? "Finaled" : "Issued",
          issued: notFuture(row.issued),
          finaled,
          address: row.address,
          printedParcel: row.parcel,
          sourceUrl: requestUrl,
          request: getRequest(requestUrl),
          lexicon: {
            improvement_type: classified[0],
            improvement_action: classified[1],
            improvement_status: finaled ? "Completed" : "Permitted",
          },
        });
      }
    }
  }

  // --- 5. Snellville monthly reports (OCR) ----------------------------------
  const snellville = await readNdjsonDir(path.join(sourceDir, "snellville"));
  if (!snellville) missing.push("snellville");
  else {
    const source = SOURCES.snellville;
    const done = new Set();
    for (const row of snellville) {
      stats(source).rows += 1;
      if (!row.project) {
        miss(source, "no_project_number", { document: row.documentFile, page: row.page });
        continue;
      }
      if (done.has(row.project)) {
        // a project re-printed in a later month
        stats(source).duplicate += 1;
        continue;
      }
      done.add(row.project);
      const classified = classifySnellville(row.typeCode, row.typeDescription, row.description);
      if (!classified) {
        stats(source).skippedNotPropertyWork += 1;
        continue;
      }
      // the 2003-2006 cards print the Real Estate ID
      const link = cityLink("snellville", pinOrNull(row.parcel), row.address, printedZip(row.address, ZIP));
      if (!link.parcelIdentifier) {
        miss(source, link.reason, { id: row.project, address: row.address, document: row.documentFile, page: row.page });
        continue;
      }
      const completed = notFuture(row.completed);
      put(source, link.parcelIdentifier, `SNV-${row.project}`, link, {
        permitNumber: row.project,
        requestIdentifier: `SNV-${row.project}`,
        rawType: clean([row.typeCode, row.typeDescription].filter(Boolean).join(" ")),
        rawStatus: clean(row.status) ?? "Issued",
        issued: notFuture(row.issued),
        applied: notFuture(row.applied),
        finaled: completed,
        address: row.address,
        printedParcel: row.parcel,
        sourceUrl: row.documentUrl,
        request: documentRequest(row.documentUrl),
        sourceRole: row.sourceRole,
        lexicon: {
          improvement_type: classified[0],
          improvement_action: classified[1],
          improvement_status: completed ? "Completed" : "Permitted",
        },
      });
    }
  }

  // --- 6. optional: county septic tank records ------------------------------
  const septicDir = path.join(sourceDir, "county-septic");
  if (includeSeptic) {
    if (!(await directoryExists(septicDir))) missing.push("county-septic");
    else {
      const source = SOURCES.septic;
      for await (const { attributes, requestUrl } of readArcgisLayerRows(septicDir)) {
        stats(source).rows += 1;
        const document = clean(attributes.DOC_NAME);
        const printed = pinOrNull(attributes.PIN);
        if (!printed || !document) {
          miss(source, "no_parcel", { objectId: attributes.OBJECTID ?? null });
          continue;
        }
        if (!index.hasParcel(printed)) {
          miss(source, "parcel_not_on_roll", { objectId: attributes.OBJECTID ?? null, parcel: clean(attributes.PIN), document });
          continue;
        }
        put(source, printed, `SEPTIC-${document}`, { rule: "parcel" }, {
          permitNumber: null,
          requestIdentifier: document,
          rawType: "Septic tank record",
          rawStatus: null,
          address: null,
          printedParcel: clean(attributes.PIN),
          sourceUrl: requestUrl,
          request: getRequest(requestUrl),
          lexicon: { improvement_type: "Plumbing", improvement_action: null, improvement_status: null },
        });
      }
    }
  }

  // --- write -----------------------------------------------------------------
  await mkdir(outDir, { recursive: true });
  const completedAt = new Date(clock()).toISOString();
  const jurisdictions = {};
  for (const [key, records] of [...byJurisdiction].sort(([a], [b]) => a.localeCompare(b))) {
    records.sort(
      (a, b) =>
        a.parcel_identifier.localeCompare(b.parcel_identifier) ||
        a.sourceRecordId.localeCompare(b.sourceRecordId),
    );
    const body = records.map((record) => JSON.stringify(record)).join("\n") + "\n";
    const snapshotSha256 = createHash("sha256").update(body).digest("hex");
    const dir = path.join(outDir, key);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "linked-permits.jsonl"), body);
    const bySource = {};
    for (const record of records) tally(bySource, record.sourcePayload.sourceKey);
    const summary = {
      jurisdictionKey: key,
      routeKey: "primary",
      adapterKey: "bulk-snapshot",
      snapshotSha256,
      completedAt,
      detailFingerprintVersion: "gwinnett-bulk-snapshot-v1",
      records: records.length,
      parcels: new Set(records.map((record) => record.parcel_identifier)).size,
      recordsBySource: bySource,
      optionalSourcesIncluded: [...include].sort(),
    };
    await writeFile(path.join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    jurisdictions[key] = { records: summary.records, parcels: summary.parcels, recordsBySource: bySource };
  }
  await writeFile(
    path.join(outDir, "unlinked.jsonl"),
    unlinked.map((row) => JSON.stringify(row)).join("\n") + (unlinked.length ? "\n" : ""),
  );
  const allParcels = new Set();
  for (const records of byJurisdiction.values()) for (const record of records) allParcels.add(record.parcel_identifier);
  const summary = {
    schemaVersion: "elephant.permit-bulk-snapshot-summary.v1",
    countyKey: COUNTY,
    completedAt,
    rollParcels: index.size,
    parcelsWithPermits: allParcels.size,
    linkedPermits: [...byJurisdiction.values()].reduce((sum, records) => sum + records.length, 0),
    unlinkedPermits: unlinked.length,
    optionalSourcesIncluded: [...include].sort(),
    accelaYears,
    missingSources: missing,
    sources: perSource,
    jurisdictions,
  };
  await writeFile(path.join(outDir, "snapshot-summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}
