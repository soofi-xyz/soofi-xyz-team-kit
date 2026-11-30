import { execFile } from "node:child_process";
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import path from "node:path";

import { parseCsvRecords } from "../../../core/csv.mjs";
import { createAccelaCasePrefixCollector } from "../../../permits/bulk/accela-case-prefix.mjs";
import { fetchArcgisLayer } from "../../../permits/bulk/arcgis-layer.mjs";
import { fetchDocumentList } from "../../../permits/bulk/document-list.mjs";
import { fetchEnergovPermits } from "../../../permits/bulk/energov-search.mjs";
import { gwinnettPermitProfile } from "../permit-profile.mjs";
import { TAX_DISTRICT_COLUMNS } from "../permit-routing.mjs";
import { classifyAccelaStatus } from "./classify.mjs";
import { buildGwinnettPermitSnapshot } from "./snapshot.mjs";
import {
  isSnellvilleBuildingPermitReport,
  snellvilleReportRows,
} from "./snellville-report.mjs";
import { weeklyReportRows } from "./weekly-report.mjs";

const execFileAsync = promisify(execFile);

/**
 * Gwinnett bulk permit plan for `bin/permit-bulk.mjs`: which collector fills
 * which source directory, how the report documents become rows, and how the
 * linked snapshot is built. Every collect step sends live requests; run one
 * only after the permit evidence preflight and with the catalog's access
 * rules in hand. Nothing here runs in tests.
 */
function route(key) {
  const jurisdiction = gwinnettPermitProfile.jurisdictions.find((item) => item.key === "unincorporated");
  return jurisdiction.adapterRoutes.find((item) => item.key === key).adapterConfig;
}

/** `url` lines, or `originalUrl<TAB>waybackTimestamp[<TAB>cdxDigest]` lines. */
export function parseDocumentList(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const [first, timestamp, digest] = line.split("\t");
      return timestamp
        ? { originalUrl: first, waybackTimestamp: timestamp, cdxDigest: digest ?? null }
        : { url: first };
    });
}

async function documentStep({ dir, flags, requirePdf = true }) {
  if (typeof flags.list !== "string") throw new Error("--list <file> is required: one document URL per line, or originalUrl<TAB>waybackTimestamp lines for archive captures");
  return fetchDocumentList({
    entries: parseDocumentList(await readFile(flags.list, "utf8")),
    outDir: path.join(dir, typeof flags.batch === "string" ? flags.batch : "documents"),
    minimumDelayMs: 2500,
    requirePdf,
  });
}

function years(flags) {
  if (typeof flags.years !== "string" || !/^\d{4}(,\d{4})*$/.test(flags.years)) {
    throw new Error("--years YYYY[,YYYY...] is required");
  }
  return flags.years.split(",").map(Number);
}

async function manifests(dir) {
  const found = [];
  let names;
  try {
    names = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return found;
    throw error;
  }
  for (const entry of names) {
    if (!entry.isDirectory()) continue;
    try {
      const manifest = JSON.parse(await readFile(path.join(dir, entry.name, "manifest.json"), "utf8"));
      found.push({ batch: entry.name, dir: path.join(dir, entry.name), manifest });
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return found;
}

export const gwinnettPermitBulkPlan = Object.freeze({
  countyKey: "gwinnett",

  collect: Object.freeze({
    "weekly-reports": ({ sourceDir, flags }) =>
      documentStep({ dir: path.join(sourceDir, "weekly-reports"), flags }),

    "county-accela": async ({ sourceDir, flags, log }) => {
      const config = route("county-accela");
      const collector = createAccelaCasePrefixCollector({
        baseUrl: config.baseUrl,
        agencyCode: config.agencyCode,
        module: config.module,
        series: config.caseNumberPrefix,
        minimumDelayMs: config.minimumDelayMs,
        outDir: path.join(sourceDir, "county-accela"),
        log,
      });
      const includeClosed = flags["include-closed"] === true;
      const results = [];
      for (const year of years(flags)) {
        results.push(await collector.gridYear(year));
        if (flags.detail === true) {
          results.push(
            await collector.detailYear(year, {
              // detail pages only for rows the snapshot can use
              select: (row) => {
                const { statusClass } = classifyAccelaStatus(row.status, row.recordType);
                return statusClass !== "skip" && (statusClass !== "closed" || includeClosed);
              },
            }),
          );
        }
      }
      return { results, requests: collector.requestCount() };
    },

    lilburn: ({ sourceDir }) => {
      const config = gwinnettPermitProfile.jurisdictions.find((item) => item.key === "lilburn").adapterConfig;
      return fetchEnergovPermits({
        baseUrl: config.baseUrl,
        tenantName: config.expectedTenantName,
        tenantId: config.expectedTenantId,
        minimumDelayMs: config.minimumDelayMs,
        outDir: path.join(sourceDir, "lilburn"),
      });
    },

    "peachtree-corners": async ({ sourceDir, flags }) => {
      if (typeof flags.layers !== "string") throw new Error("--layers <file> is required: one monthly layer name per line");
      const config = gwinnettPermitProfile.jurisdictions.find((item) => item.key === "peachtree-corners").adapterConfig;
      const results = [];
      for (const layer of (await readFile(flags.layers, "utf8")).split("\n").map((line) => line.trim()).filter(Boolean)) {
        if (!/^[A-Za-z0-9_]+$/.test(layer)) throw new Error(`Invalid layer name "${layer}"`);
        results.push({
          layer,
          ...(await fetchArcgisLayer({
            layerUrl: `${config.baseUrl}/${layer}/FeatureServer/0`,
            outDir: path.join(sourceDir, "peachtree-corners", layer),
            minimumDelayMs: config.minimumDelayMs,
          })),
        });
      }
      return results;
    },

    snellville: ({ sourceDir, flags }) =>
      documentStep({ dir: path.join(sourceDir, "snellville"), flags }),

    "county-septic": ({ sourceDir }) => {
      const config = route("county-septic");
      return fetchArcgisLayer({
        layerUrl: config.layerUrl,
        outFields: "OBJECTID,PIN,DOC_NAME",
        minimumDelayMs: config.minimumDelayMs,
        outDir: path.join(sourceDir, "county-septic"),
      });
    },
  }),

  parse: Object.freeze({
    /** Report PDFs → `weekly-reports/<batch>.ndjson` through `pdftotext -layout`. */
    "weekly-reports": async ({ sourceDir, pdfToText = defaultPdfToText }) => {
      const dir = path.join(sourceDir, "weekly-reports");
      const summary = { documents: 0, rows: 0, notReconciled: [] };
      for (const { batch, dir: batchDir, manifest } of await manifests(dir)) {
        const rows = [];
        for (const entry of manifest.filter((item) => item.present)) {
          const parsed = weeklyReportRows(await pdfToText(path.join(batchDir, entry.file)), entry);
          summary.documents += 1;
          if (parsed.reconciled === false) {
            summary.notReconciled.push({ file: entry.file, printed: parsed.printedTotal, parsed: parsed.rows.length });
          }
          rows.push(...parsed.rows);
        }
        await writeFile(path.join(dir, `${batch}.ndjson`), rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
        summary.rows += rows.length;
      }
      return summary;
    },

    /** OCR text boxes (`<batch>/ocr/<file>.ndjson`) → `snellville/<batch>.ndjson`. */
    snellville: async ({ sourceDir }) => {
      const dir = path.join(sourceDir, "snellville");
      const summary = { documents: 0, rows: 0, withoutOcr: [] };
      for (const { batch, dir: batchDir, manifest } of await manifests(dir)) {
        const rows = [];
        for (const entry of manifest.filter((item) => item.present)) {
          if (!isSnellvilleBuildingPermitReport(entry.originalUrl ?? entry.url)) continue;
          let text;
          try {
            text = await readFile(path.join(batchDir, "ocr", `${entry.file}.ndjson`), "utf8");
          } catch (error) {
            if (error?.code !== "ENOENT") throw error;
            summary.withoutOcr.push(entry.file);
            continue;
          }
          const boxes = text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
          const parsed = snellvilleReportRows(boxes, entry);
          summary.documents += 1;
          rows.push(...parsed.rows);
        }
        await writeFile(path.join(dir, `${batch}.ndjson`), rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
        summary.rows += rows.length;
      }
      return summary;
    },
  }),

  /**
   * Parcel index CSV → rows for the snapshot. Columns: `parcel_id`,
   * `address`, `zip` and the tax district (`tax_district`, `source_DISTNUM`
   * or `DISTNUM`). The county seed CSV works when it carries the district.
   */
  async readParcelIndex(csvPath) {
    const rows = parseCsvRecords(await readFile(csvPath, "utf8"));
    const districtColumn = TAX_DISTRICT_COLUMNS.find((column) => rows[0] && column in rows[0]);
    if (!districtColumn) {
      throw new Error(`Parcel index needs a tax district column (${TAX_DISTRICT_COLUMNS.join(", ")})`);
    }
    return rows.map((row) => ({
      parcelIdentifier: row.parcel_id,
      address: row.address ?? row.situs_address ?? null,
      zip: row.zip ?? null,
      taxDistrict: row[districtColumn],
    }));
  },

  async buildSnapshot({ sourceDir, outDir, parcelIndexPath, include }) {
    await mkdir(outDir, { recursive: true });
    return buildGwinnettPermitSnapshot({
      sourceDir,
      outDir,
      include,
      parcels: await this.readParcelIndex(parcelIndexPath),
    });
  },
});

async function defaultPdfToText(file) {
  const { stdout } = await execFileAsync("pdftotext", ["-layout", file, "-"], {
    maxBuffer: 1 << 28,
  });
  return stdout;
}
