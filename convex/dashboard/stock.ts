/**
 * Inventory dashboard stock widgets: jobs in stock now, on sheets and on
 * pallets, by time in stock and by customer. Both read each kind's in-stock
 * range (one per filtered customer) and refuse with TOO_MANY_ROWS rather than
 * answer from part of it. Who is late (`lateBy`) counts every open job on
 * pallets, in stock or not.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  MAX_OPEN_PALLET_JOBS,
  customerPalletJobsByDay,
  isInStock,
  openPalletJobs,
  undatedPalletJobs,
} from "../lib/palletJobs";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  customerTextMatches,
  normalizeCustomerName,
} from "../model/customers/customers";
import {
  MAX_JOB_ROWS,
  filteredPalletJobs,
  filteredUndatedPalletJobs,
  listedStock,
  matchesFilters,
  palletJobsByUrgency,
  palletJobsInStock,
  stockByAge,
  stockJobs,
} from "./jobReads";
import {
  MAX_FILTER_VALUES,
  customerNames,
  dashboardInput,
  liveArgs,
  refused,
  rowsOfAll,
  type DashboardInput,
} from "./shared";

/** Upper edges (days in stock, inclusive) of the aging buckets; the last is open. */
export const AGE_BUCKET_EDGES = [7, 30, 60, 90, 180, 365] as const;
const OLDEST_LISTED = 5;
const CUSTOMERS_LISTED = 50;
/** Most customers linked to the warehouse one filter-choice read considers. */
const CUSTOMERS_LINKED_READ = 300;
/** Most matching customers one filter-choice read checks for stock (one row each). */
export const CUSTOMER_CHOICES_CHECKED = 100;
/** "Longer than usual" ignores jobs in stock for less than a month. */
const MIN_LONGER_THAN_USUAL_DAYS = 30;

/** Sheets in stock that match the filters; null when there are too many. */
async function sheetsInStock(
  ctx: TenantFunctionContext,
  { warehouseId, filters, today }: DashboardInput,
) {
  const rows = await rowsOfAll(
    stockJobs(ctx.tenantDb, warehouseId, filters.customerIds),
    MAX_JOB_ROWS,
  );
  return rows && rows.filter((scan) => matchesFilters(scan, filters, today));
}

/** The first `CUSTOMERS_LISTED` of a ranking, and those after them. */
const firstCustomers = <Entry>(ranked: readonly Entry[]) => ({
  listed: ranked.slice(0, CUSTOMERS_LISTED),
  rest: ranked.slice(CUSTOMERS_LISTED),
});

/** Jobs by customer; "" for jobs not linked to one. */
function byCustomerId<Job>(
  jobs: readonly Job[],
  customerOf: (job: Job) => Id<"customers"> | undefined,
) {
  const groups = new Map<Id<"customers"> | "", Job[]>();
  for (const job of jobs) {
    const key = customerOf(job) ?? "";
    const group = groups.get(key);
    if (group) group.push(job);
    else groups.set(key, [job]);
  }
  return [...groups];
}

function median(sorted: readonly number[]) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export const aging = queryWithOrg({
  args: liveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsJobScans" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const [sheets, palletJobs] = await Promise.all([
      sheetsInStock(ctx, input),
      palletJobsInStock(ctx.tenantDb, input),
    ]);
    if (sheets === null || palletJobs === null) return refused("TOO_MANY_ROWS");
    const aged = stockByAge(sheets, palletJobs, input);
    const { settings } = input;
    return {
      ok: true as const,
      total: aged.length,
      buckets: [...AGE_BUCKET_EDGES, null].map((maxDays, index) => {
        const minDays = index === 0 ? 0 : AGE_BUCKET_EDGES[index - 1]! + 1;
        return {
          minDays,
          maxDays,
          jobs: aged.filter(
            ({ days }) =>
              days >= minDays && (maxDays === null || days <= maxDays),
          ).length,
        };
      }),
      oldStockDays: settings.oldStockDays,
      oldStock: aged.filter(({ days }) => days >= settings.oldStockDays).length,
      oldest: await listedStock(ctx, aged.slice(0, OLDEST_LISTED), input),
    };
  },
});

export const byCustomer = queryWithOrg({
  args: liveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsJobScans" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, filters, settings, today } = input;
    const [sheets, pallets, undated] = await Promise.all([
      sheetsInStock(ctx, input),
      palletJobsByUrgency(
        filteredPalletJobs(ctx.tenantDb, warehouseId, filters).map((due) => ({
          due,
          soonDays: settings.soonDays,
        })),
        today,
        filters.lateOnly ? ["late"] : undefined,
      ),
      rowsOfAll(
        filteredUndatedPalletJobs(ctx.tenantDb, warehouseId, filters),
        MAX_OPEN_PALLET_JOBS,
      ),
    ]);
    // With every open job read, those in stock are among them.
    const palletJobs =
      pallets.cut === null && undated !== null
        ? [...pallets.jobs, ...undated].filter(isInStock)
        : await palletJobsInStock(ctx.tenantDb, input);
    if (sheets === null || palletJobs === null) return refused("TOO_MANY_ROWS");
    const aged = stockByAge(sheets, palletJobs, input);
    const isLate = (job: { deliveryOn?: string | undefined }) =>
      job.deliveryOn !== undefined && job.deliveryOn < today;
    const { listed, rest } = firstCustomers(
      byCustomerId(aged, ({ row }) => row.customerId).sort(
        (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
      ),
    );
    const late = firstCustomers(
      byCustomerId([...sheets, ...pallets.jobs], (job) => job.customerId)
        .map(([key, jobs]) => ({
          key,
          late: jobs.filter(isLate).length,
          open: jobs.length,
        }))
        .filter((entry) => entry.late > 0)
        .sort(
          (a, b) =>
            b.late - a.late || b.open - a.open || a.key.localeCompare(b.key),
        ),
    );
    const names = await customerNames(
      ctx,
      [...listed.map(([key]) => key), ...late.listed.map(({ key }) => key)].map(
        (key) => key || undefined,
      ),
    );
    const customer = (key: Id<"customers"> | "") => ({
      customerId: key || null,
      name: key ? (names.get(key) ?? null) : null,
    });
    return {
      ok: true as const,
      total: aged.length,
      longerThanUsual: settings.longerThanUsual,
      customers: listed.map(([key, jobs]) => {
        const days = jobs.map((job) => job.days).sort((a, b) => a - b);
        // Of the jobs still here, not of finished stays (daily history has those).
        const medianInStock = median(days);
        return {
          ...customer(key),
          jobs: jobs.length,
          late: jobs.filter(({ row }) => isLate(row)).length,
          oldStock: days.filter((d) => d >= settings.oldStockDays).length,
          oldestDays: days[days.length - 1]!,
          medianDaysInStock: medianInStock,
          longerThanUsual: days.filter(
            (d) =>
              d >= MIN_LONGER_THAN_USUAL_DAYS &&
              d > settings.longerThanUsual * medianInStock,
          ).length,
        };
      }),
      others: {
        customers: rest.length,
        jobs: rest.reduce((sum, [, jobs]) => sum + jobs.length, 0),
      },
      /** The customers with most late jobs, sheets and jobs on pallets. */
      lateBy: {
        customers: late.listed.map(({ key, ...counts }) => ({
          ...customer(key),
          /** `late` of the `open` ones: sheets in stock and open jobs. */
          ...counts,
        })),
        /** Customers with late jobs past those listed, and their late jobs. */
        others: {
          customers: late.rest.length,
          late: late.rest.reduce((sum, entry) => sum + entry.late, 0),
        },
        /** More open jobs on pallets than were read, the late ones first. */
        capped: pallets.cut !== null,
      },
    };
  },
});

/**
 * Customer filter choices: customers linked to the warehouse (its customer
 * activity rows) that have a sheet in stock there, and those with an open job
 * on pallets, by name. A search matches any part of the name, code, legal
 * names or aliases, as the customer catalogue does. At most
 * CUSTOMERS_LINKED_READ linked customers are read and
 * CUSTOMER_CHOICES_CHECKED matches checked for jobs; past either, `capped`
 * says a narrower search may find more. `selected` names the linked filter
 * values; any that are not the organisation's customers come back in
 * `unknownIds` for the page to drop. `namesOnly` skips the choices.
 */
export const customers = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    search: v.optional(v.string()),
    selected: v.optional(v.array(v.string())),
    namesOnly: v.optional(v.boolean()),
  },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "customers" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const selected = [...new Set(args.selected ?? [])];
    if (selected.length > MAX_FILTER_VALUES) return refused("FILTER_TOO_LARGE");
    // A malformed, foreign-table or other organisation's ID reads as absent.
    const rows = await Promise.all(
      selected.map((id) => ctx.tenantDb.get<Doc<"customers">>("customers", id)),
    );
    const names = {
      selected: rows.flatMap((row) =>
        row ? [{ id: row._id, name: row.name }] : [],
      ),
      unknownIds: selected.filter((_, index) => rows[index] === null),
    };
    if (args.namesOnly)
      return { ok: true as const, customers: [], capped: false, ...names };

    const linkedReader = ctx.tenantDb.byIndex<Doc<"customerWarehouseActivity">>(
      "customerWarehouseActivity",
      "by_orgId_warehouseId_customerId",
      [{ field: "warehouseId", value: args.warehouseId }],
    );
    const [linked, pallets] = await Promise.all([
      linkedReader.upTo(CUSTOMERS_LINKED_READ),
      openPalletJobs(ctx.tenantDb, args.warehouseId),
    ]);
    const onPallets = new Set(pallets.rows.map((job) => job.customerId));
    const needle = normalizeCustomerName(args.search ?? "").slice(0, 100);
    const matches = (
      await Promise.all(
        [
          ...new Set([
            ...linked.rows.map((row) => row.customerId),
            ...onPallets,
          ]),
        ].map((id) => ctx.tenantDb.get<Doc<"customers">>("customers", id)),
      )
    )
      .filter(
        (row): row is Doc<"customers"> =>
          row !== null && (!needle || customerTextMatches(row, needle)),
      )
      .sort((a, b) =>
        a.normalizedName < b.normalizedName
          ? -1
          : a.normalizedName > b.normalizedName
            ? 1
            : 0,
      );
    const checked = matches.slice(0, CUSTOMER_CHOICES_CHECKED);
    const hasJobs = await Promise.all(
      checked.map(
        async ({ _id }) =>
          onPallets.has(_id) ||
          (await stockJobs(ctx.tenantDb, args.warehouseId, [
            _id,
          ])[0]!.first()) !== null ||
          // Only past the limit is a job on pallets not among those read.
          (pallets.dated.truncated &&
            (await customerPalletJobsByDay(
              ctx.tenantDb,
              args.warehouseId,
              _id,
            ).first()) !== null) ||
          (pallets.undated.truncated &&
            (await undatedPalletJobs(
              ctx.tenantDb,
              args.warehouseId,
              _id,
            ).first()) !== null),
      ),
    );
    return {
      ok: true as const,
      customers: checked
        .filter((_, index) => hasJobs[index])
        .map((customer) => ({ id: customer._id, name: customer.name })),
      capped:
        linked.truncated ||
        pallets.truncated ||
        matches.length > CUSTOMER_CHOICES_CHECKED,
      ...names,
    };
  },
});
