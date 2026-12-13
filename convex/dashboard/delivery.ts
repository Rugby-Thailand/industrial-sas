/**
 * Inventory dashboard delivery widgets: jobs still here past their delivery
 * date, and jobs due soon. Both read the in-stock delivery-date range only.
 */
import { v } from "convex/values";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  DUE_SOON,
  LATE,
  MAX_JOB_ROWS,
  jobRow,
  jobsByDeliveryDate,
  matchesFilters,
} from "./jobReads";
import {
  customerNames,
  dashboardInput,
  liveArgs,
  rowsUpTo,
  unappliedFilters,
} from "./shared";

const MAX_PAGE_SIZE = 50;
/** Customers named per due date. */
const NAMES_PER_DAY = 5;

/**
 * Late jobs, most days late first, one bounded page at a time. Filters are
 * checked on the page read, so a filtered page may hold fewer rows (or none)
 * and still continue.
 */
export const late = queryWithOrg({
  args: {
    ...liveArgs,
    cursor: v.optional(v.union(v.string(), v.null())),
    pageSize: v.optional(v.number()),
  },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsJobScans" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, today, filters, timezone } = input;
    const size = Math.trunc(args.pageSize ?? 20);
    const range = jobsByDeliveryDate(ctx.tenantDb, warehouseId, LATE(today));
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, size));
    // LINE needs only the first cards. Workspace selection already consumed
    // the transaction's one native pagination call, so read one lookahead row.
    const preview =
      ctx.channel === "LINE" && args.cursor === null
        ? await range.take(limit + 1)
        : null;
    const page = preview
      ? {
          page: preview.slice(0, limit),
          isDone: preview.length <= limit,
          continueCursor: "",
        }
      : await range.page({ limit, cursor: args.cursor ?? undefined });
    const rows = page.page.filter((scan) =>
      matchesFilters(scan, filters, today),
    );
    const names = await customerNames(
      ctx,
      rows.map((scan) => scan.customerId),
    );
    return {
      ok: true as const,
      items: rows.map((scan) => jobRow(scan, timezone, today, names)),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** Jobs due today through the "ship soon" window, by due date. */
export const soon = queryWithOrg({
  args: liveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsJobScans" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, today, filters, settings } = input;
    // Nothing due soon is late.
    const read = filters.lateOnly
      ? []
      : await rowsUpTo(
          jobsByDeliveryDate(
            ctx.tenantDb,
            warehouseId,
            DUE_SOON(today, settings.soonDays),
          ),
          MAX_JOB_ROWS,
        );
    if (read === null)
      return {
        ok: true as const,
        soonDays: settings.soonDays,
        capped: true,
        // The limit is a lower bound only when no filter is checked on the rows.
        count: unappliedFilters(filters, []).length ? null : MAX_JOB_ROWS,
        days: [],
      };
    const rows = read.filter((scan) => matchesFilters(scan, filters, today));
    const names = await customerNames(
      ctx,
      rows.map((scan) => scan.customerId),
    );
    const days = new Map<
      string,
      { jobs: number; customers: Map<string, number> }
    >();
    for (const scan of rows) {
      const day = days.get(scan.deliveryOn!) ?? {
        jobs: 0,
        customers: new Map(),
      };
      const name =
        (scan.customerId && names.get(scan.customerId)) ?? scan.customer ?? "";
      day.jobs += 1;
      if (name) day.customers.set(name, (day.customers.get(name) ?? 0) + 1);
      days.set(scan.deliveryOn!, day);
    }
    return {
      ok: true as const,
      soonDays: settings.soonDays,
      capped: false,
      count: rows.length,
      // Rows arrive in delivery-date order, so the days do too.
      days: [...days].map(([deliveryOn, day]) => ({
        deliveryOn,
        jobs: day.jobs,
        customers: [...day.customers]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, NAMES_PER_DAY)
          .map(([name, jobs]) => ({ name, jobs })),
        customerCount: day.customers.size,
      })),
    };
  },
});
