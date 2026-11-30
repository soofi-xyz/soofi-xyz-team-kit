import { gwinnettPermitBulkPlan } from "./gwinnett/permits/bulk-plan.mjs";

/**
 * County bulk permit plans: the collectors, report parsers and snapshot
 * builder behind `bin/permit-bulk.mjs`. A plan exists for a county whose
 * permit profile routes sources through the `bulk-snapshot` adapter.
 */
const plans = new Map([[gwinnettPermitBulkPlan.countyKey, gwinnettPermitBulkPlan]]);

export const permitBulkPlanCountyKeys = Object.freeze([...plans.keys()].sort());

export function requirePermitBulkPlan(countyKey) {
  const plan = plans.get(countyKey);
  if (!plan) {
    throw new Error(
      `No bulk permit plan for --county "${countyKey}". Known: ${permitBulkPlanCountyKeys.join(", ")}`,
    );
  }
  return plan;
}
