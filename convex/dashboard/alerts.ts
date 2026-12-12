/**
 * Inventory dashboard alerts ("Do now"): live counts of what needs action.
 * Every count is one bounded range; one that reaches its limit says so with
 * `capped` instead of reading on.
 */
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  DUE_SOON,
  LATE,
  MAX_JOB_ROWS,
  daysAfter,
  inStockSince,
  jobsByDeliveryDate,
  matchesFilters,
  stockJobs,
  undatedJobs,
  type Scan,
} from "./jobReads";
import { dashboardInput, liveArgs, rowsOfAll, rowsUpTo } from "./shared";
import { zoneUse } from "./zoneReads";

const count = (rows: readonly Scan[] | null, keep: (scan: Scan) => boolean) =>
  rows === null
    ? { count: MAX_JOB_ROWS, capped: true }
    : { count: rows.filter(keep).length, capped: false };

export const summary = queryWithOrg({
  args: liveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsJobScans" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, today, filters, settings, timezone } = input;
    const db = ctx.tenantDb;
    const [late, soon, undated, old, zones] = await Promise.all([
      rowsUpTo(jobsByDeliveryDate(db, warehouseId, LATE(today)), MAX_JOB_ROWS),
      rowsUpTo(
        jobsByDeliveryDate(db, warehouseId, DUE_SOON(today, settings.soonDays)),
        MAX_JOB_ROWS,
      ),
      rowsUpTo(undatedJobs(db, warehouseId), MAX_JOB_ROWS),
      rowsOfAll(
        stockJobs(
          db,
          warehouseId,
          filters.customerIds,
          inStockSince(timezone, today, settings.oldStockDays),
        ),
        MAX_JOB_ROWS,
      ),
      zoneUse(ctx, warehouseId, filters.buildingIds),
    ]);
    const matches = (scan: Scan) => matchesFilters(scan, filters, today);
    const lateJobs = late?.filter(matches) ?? null;
    const daysLate = (scan: Scan) => daysAfter(scan.deliveryOn!, today);
    const full = (zones?.zones ?? []).filter(
      ({ level }) => level !== null && level.pct >= settings.zoneFullPct,
    );
    return {
      ok: true as const,
      today,
      settings,
      late: {
        ...count(lateJobs, () => true),
        veryLate: count(
          lateJobs,
          (scan) => daysLate(scan) > settings.veryLateDays,
        ).count,
        // Earliest delivery date first, so the first job is the most late.
        mostDaysLate: lateJobs?.[0] ? daysLate(lateJobs[0]) : 0,
      },
      dueSoon: count(soon, matches),
      oldStock: count(old, matches),
      unreadableDates: count(
        undated,
        (scan) => matches(scan) && scan.deliveryDateStatus === "UNREADABLE",
      ),
      noDeliveryDate: count(
        undated,
        (scan) => matches(scan) && scan.deliveryDateStatus !== "UNREADABLE",
      ),
      // Registered pallets, not jobs: customer and storage-type filters do not apply.
      fullZones: {
        count: full.length,
        codes: full.slice(0, 10).map(({ zone }) => zone.code),
        occupancyReady: zones?.ready ?? false,
        capped: zones === null,
      },
    };
  },
});
