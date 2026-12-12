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
import {
  dashboardInput,
  liveArgs,
  rowsOfAll,
  rowsUpTo,
  unappliedFilters,
} from "./shared";
import { zoneUse } from "./zoneReads";

type Keep = ((scan: Scan) => boolean) | null;

/**
 * A count over one bounded read. A read that stopped at its limit is
 * `capped`: the limit is a lower bound only when every row read counts, so a
 * count that checks the rows (`keep`: a filter, a date status) is then null.
 */
const count = (rows: readonly Scan[] | null, keep: Keep) =>
  rows === null
    ? { count: keep ? null : MAX_JOB_ROWS, capped: true }
    : { count: keep ? rows.filter(keep).length : rows.length, capped: false };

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
    const late = jobsByDeliveryDate(db, warehouseId, LATE(today));
    // Nothing due soon or without a date is late.
    const none = Promise.resolve([] as const);
    const [lateRows, soon, undated, old, zones] = await Promise.all([
      rowsUpTo(late, MAX_JOB_ROWS),
      filters.lateOnly
        ? none
        : rowsUpTo(
            jobsByDeliveryDate(
              db,
              warehouseId,
              DUE_SOON(today, settings.soonDays),
            ),
            MAX_JOB_ROWS,
          ),
      filters.lateOnly
        ? none
        : rowsUpTo(undatedJobs(db, warehouseId), MAX_JOB_ROWS),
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
    // Filters the range does not apply itself, checked on each row read.
    const checked = (applied: Parameters<typeof unappliedFilters>[1]) =>
      unappliedFilters(filters, applied).length > 0 ? matches : null;
    const lateKeep = checked(["lateOnly"]);
    const lateJobs =
      lateRows && (lateKeep ? lateRows.filter(lateKeep) : lateRows);
    const daysLate = (scan: Scan) => daysAfter(scan.deliveryOn!, today);
    // Earliest delivery date first, so the first job is the most late. A
    // capped read still has its first row; a filter may leave it out.
    const mostLate = lateJobs ? lateJobs[0] : await late.first();
    const full = (zones?.zones ?? []).filter(
      ({ level }) => level !== null && level.pct >= settings.zoneFullPct,
    );
    const status = (wanted: Scan["deliveryDateStatus"]) => (scan: Scan) =>
      matches(scan) && scan.deliveryDateStatus === wanted;
    return {
      ok: true as const,
      today,
      settings,
      late: {
        ...count(lateRows, lateKeep),
        // Unknown (null) once the late read is capped.
        veryLate:
          lateJobs &&
          lateJobs.filter((scan) => daysLate(scan) > settings.veryLateDays)
            .length,
        mostDaysLate: !mostLate
          ? 0
          : matches(mostLate)
            ? daysLate(mostLate)
            : null,
      },
      dueSoon: count(soon, checked([])),
      oldStock: count(old, checked(["customerIds"])),
      unreadableDates: count(undated, status("UNREADABLE")),
      noDeliveryDate: count(undated, status("MISSING")),
      /** Saved before ticket dates were read: no date status at all. */
      notRead: count(undated, status(undefined)),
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
