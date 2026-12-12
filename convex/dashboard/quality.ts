/**
 * Inventory dashboard data quality, live: readable delivery dates, matched
 * locations and AI reads kept without correction among jobs in stock, and
 * measured pallets (rules in `convex/model/dashboard/dataQuality.ts`).
 *
 * One bounded range each: the jobs in stock (per filtered customer, or the
 * whole warehouse) and the warehouse's pallets not retired. A read that
 * reaches its limit returns null for that part instead of reading on.
 * Pallets have no customer or building, so filters never narrow them.
 */
import type { Doc } from "../_generated/dataModel";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { jobQuality, palletQuality } from "../model/dashboard/dataQuality";
import { MAX_JOB_ROWS, matchesFilters, stockJobs } from "./jobReads";
import {
  dashboardInput,
  liveArgs,
  rowsOfAll,
  rowsUpTo,
  unappliedFilters,
} from "./shared";

/** Most pallets `summary` checks; beyond it the pallet part is null. */
export const MAX_PALLET_ROWS = 2_000;

export const summary = queryWithOrg({
  args: liveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsJobScans" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, today, filters } = input;
    const db = ctx.tenantDb;
    const [scans, pallets] = await Promise.all([
      rowsOfAll(stockJobs(db, warehouseId, filters.customerIds), MAX_JOB_ROWS),
      rowsUpTo(
        db.byIndex<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          "by_orgId_warehouseId_retiredAt_status_statusChangedAt",
          [
            { field: "warehouseId", value: warehouseId },
            { field: "retiredAt", value: undefined, missing: true },
          ],
        ),
        MAX_PALLET_ROWS,
      ),
    ]);
    // Late only would leave out every job without a readable date.
    const scope = { ...filters, lateOnly: false };
    return {
      ok: true as const,
      unappliedFilters: unappliedFilters(filters, [
        "customerIds",
        "buildingIds",
        "storageFormats",
      ]),
      /** Null: more jobs in stock than one read checks. */
      jobs:
        scans &&
        jobQuality(scans.filter((scan) => matchesFilters(scan, scope, today))),
      /** Null: more pallets than one read checks. */
      pallets: pallets && palletQuality(pallets),
    };
  },
});
