import { z } from "zod";

import { PermitSourceError } from "../errors.mjs";

/**
 * Route for sources that are enumerated once by a bulk collector
 * (`src/permits/bulk/*`: published report documents, a case-number
 * enumeration, a public search API paged end to end, an open GIS layer) and
 * have no per-parcel search to run live.
 *
 * `PermitHarvest` serves these jurisdictions from the linked snapshot under
 * `PERMIT_BULK_DIR_<COUNTY>` (`src/permits/bulk-linked.mjs`) before any
 * adapter is created. This adapter is what runs when that snapshot is absent:
 * it reports the parcel as blocked (harvestable later, once the snapshot is
 * built) and never sends a request.
 */
const configSchema = z.object({
  sourceSystem: z.string().min(1),
  bulkCollector: z.string().min(1),
  detailFingerprintVersion: z.string().min(1),
});

function snapshotMissing(jurisdiction) {
  return new PermitSourceError(
    `${jurisdiction.name} permits are read from a bulk snapshot; none is configured (set PERMIT_BULK_DIR_<COUNTY> after building it)`,
    { classification: "blocked", code: "bulk_snapshot_missing" },
  );
}

export function createBulkSnapshotAdapter(jurisdiction) {
  const config = configSchema.parse(jurisdiction.adapterConfig);
  return {
    key: "bulk-snapshot",
    config,
    async probe() {
      return {
        adapterKey: "bulk-snapshot",
        bulkCollector: config.bulkCollector,
        live: false,
      };
    },
    async searchParcel() {
      throw snapshotMissing(jurisdiction);
    },
    async fetchPermitDetail() {
      throw snapshotMissing(jurisdiction);
    },
  };
}
