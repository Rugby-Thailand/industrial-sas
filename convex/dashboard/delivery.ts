/**
 * Inventory dashboard delivery widgets: jobs past their delivery date that are
 * not delivered yet, and jobs due soon. A sheet is due while it is here, a job
 * on pallets from the day it is added until all of it left.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { MAX_OPEN_PALLET_JOBS } from "../lib/palletJobs";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { leavesPalletJobsOut } from "../model/dashboard/palletJobs";
import {
  DUE_SOON,
  MAX_JOB_ROWS,
  filteredPalletJobs,
  jobRow,
  jobsByDeliveryDate,
  matchesFilters,
  palletJobFacts,
  palletJobRow,
} from "./jobReads";
import { lateJobsPage } from "./lateJobs";
import {
  customerNames,
  dashboardInput,
  liveArgs,
  rowsOfAll,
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
    const { page, isDone, continueCursor } = await lateJobsPage(
      ctx.tenantDb,
      warehouseId,
      {
        today,
        limit: Math.min(MAX_PAGE_SIZE, Math.max(1, size)),
        cursor: args.cursor ?? null,
        palletJobs: !leavesPalletJobsOut(filters),
      },
    );
    const jobs = page.filter((job) =>
      matchesFilters(
        job.kind === "PALLETS" ? palletJobFacts(job.row) : job.row,
        filters,
        today,
      ),
    );
    const [names, products] = await Promise.all([
      customerNames(
        ctx,
        jobs.map(({ row }) => row.customerId),
      ),
      Promise.all(
        jobs.map((job) =>
          job.kind === "PALLETS" && job.row.productId
            ? ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
                "finishedGoodsProducts",
                job.row.productId,
              )
            : null,
        ),
      ),
    ]);
    return {
      ok: true as const,
      items: jobs.map((job, index) =>
        job.kind === "SHEET"
          ? jobRow(job.row, timezone, today, names)
          : palletJobRow(
              job.row,
              today,
              names,
              // A job may have no product yet; then the name is the sheet's.
              products[index]?.name ?? job.row.productText ?? null,
            ),
      ),
      isDone,
      continueCursor,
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
    const window = DUE_SOON(today, settings.soonDays);
    // Nothing due soon is late.
    const [sheets, palletJobs] = filters.lateOnly
      ? [[], []]
      : await Promise.all([
          rowsUpTo(
            jobsByDeliveryDate(ctx.tenantDb, warehouseId, window),
            MAX_JOB_ROWS,
          ),
          rowsOfAll(
            filteredPalletJobs(ctx.tenantDb, warehouseId, filters).map((due) =>
              due(window),
            ),
            MAX_OPEN_PALLET_JOBS,
          ),
        ]);
    if (sheets === null || palletJobs === null)
      return {
        ok: true as const,
        soonDays: settings.soonDays,
        capped: true,
        // The limit is a lower bound only when no filter is checked on the rows.
        count: unappliedFilters(filters, []).length
          ? null
          : (sheets?.length ?? MAX_JOB_ROWS) +
            (palletJobs?.length ?? MAX_OPEN_PALLET_JOBS),
        days: [],
      };
    const rows = [
      ...sheets
        .filter((scan) => matchesFilters(scan, filters, today))
        .map(({ deliveryOn, customerId, customer }) => ({
          deliveryOn: deliveryOn!,
          customerId,
          customer,
        })),
      ...palletJobs.map(({ deliveryOn, customerId }) => ({
        deliveryOn,
        customerId,
        customer: undefined,
      })),
    ].sort((a, b) => a.deliveryOn.localeCompare(b.deliveryOn));
    const names = await customerNames(
      ctx,
      rows.map((job) => job.customerId),
    );
    const days = new Map<
      string,
      { jobs: number; customers: Map<string, number> }
    >();
    for (const job of rows) {
      const day = days.get(job.deliveryOn) ?? {
        jobs: 0,
        customers: new Map(),
      };
      const name =
        (job.customerId && names.get(job.customerId)) ?? job.customer ?? "";
      day.jobs += 1;
      if (name) day.customers.set(name, (day.customers.get(name) ?? 0) + 1);
      days.set(job.deliveryOn, day);
    }
    return {
      ok: true as const,
      soonDays: settings.soonDays,
      capped: false,
      count: rows.length,
      // The rows are in delivery-date order, so the days are too.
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
