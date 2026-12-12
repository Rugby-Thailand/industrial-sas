/**
 * Inventory dashboard stock widgets: jobs in stock now, by time since scan
 * and by customer. Both read the in-stock range (one per filtered customer)
 * and refuse with TOO_MANY_ROWS rather than answer from part of it.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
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
  daysInStock,
  jobRow,
  matchesFilters,
  stockJobs,
  type Scan,
} from "./jobReads";
import {
  MAX_FILTER_VALUES,
  customerNames,
  dashboardInput,
  liveArgs,
  refused,
  rowsOfAll,
  rowsUpTo,
  type DashboardInput,
} from "./shared";

/** Upper edges (days since scan, inclusive) of the aging buckets; the last is open. */
export const AGE_BUCKET_EDGES = [7, 30, 60, 90, 180, 365] as const;
const OLDEST_LISTED = 5;
const CUSTOMERS_LISTED = 50;
/** Most customers linked to the warehouse one filter-choice read considers. */
export const CUSTOMERS_LINKED_READ = 300;
/** Most matching customers one filter-choice read checks for stock (one row each). */
export const CUSTOMER_CHOICES_CHECKED = 100;
/** "Longer than usual" ignores jobs in stock for less than a month. */
const MIN_LONGER_THAN_USUAL_DAYS = 30;

type Aged = { scan: Scan; days: number };

/** Jobs in stock that match the filters, with their days since scan, oldest first. */
async function agedStock(ctx: TenantFunctionContext, input: DashboardInput) {
  const { warehouseId, today, filters, timezone } = input;
  const rows = await rowsOfAll(
    stockJobs(ctx.tenantDb, warehouseId, filters.customerIds),
    MAX_JOB_ROWS,
  );
  if (rows === null) return null;
  return rows
    .filter((scan) => matchesFilters(scan, filters, today))
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((scan): Aged => ({ scan, days: daysInStock(scan, timezone, today) }));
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
    const aged = await agedStock(ctx, input);
    if (aged === null) return refused("TOO_MANY_ROWS");
    const { settings, today, timezone } = input;
    const oldest = aged.slice(0, OLDEST_LISTED).map(({ scan }) => scan);
    const names = await customerNames(
      ctx,
      oldest.map((scan) => scan.customerId),
    );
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
      oldest: oldest.map((scan) => jobRow(scan, timezone, today, names)),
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
    const aged = await agedStock(ctx, input);
    if (aged === null) return refused("TOO_MANY_ROWS");
    const { settings, today } = input;
    // Jobs not linked to a customer form one group.
    const groups = new Map<string, Aged[]>();
    for (const job of aged) {
      const key = job.scan.customerId ?? "";
      const group = groups.get(key);
      if (group) group.push(job);
      else groups.set(key, [job]);
    }
    const ranked = [...groups].sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
    );
    const listed = ranked.slice(0, CUSTOMERS_LISTED);
    const names = await customerNames(
      ctx,
      listed.map(([key]) => (key ? (key as Id<"customers">) : undefined)),
    );
    const others = ranked.slice(CUSTOMERS_LISTED);
    return {
      ok: true as const,
      total: aged.length,
      longerThanUsual: settings.longerThanUsual,
      customers: listed.map(([key, jobs]) => {
        const days = jobs.map((job) => job.days).sort((a, b) => a - b);
        // Of the jobs still here, not of finished stays (daily history has those).
        const medianInStock = median(days);
        return {
          customerId: key ? (key as Id<"customers">) : null,
          name: key ? (names.get(key) ?? null) : null,
          jobs: jobs.length,
          late: jobs.filter(
            ({ scan }) =>
              scan.deliveryOn !== undefined && scan.deliveryOn < today,
          ).length,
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
        customers: others.length,
        jobs: others.reduce((sum, [, jobs]) => sum + jobs.length, 0),
      },
    };
  },
});

/**
 * Customer filter choices: customers linked to the warehouse (its customer
 * activity rows) that have a job in stock there, by name. A search matches
 * any part of the name, code, legal names or aliases, as the customer
 * catalogue does. At most CUSTOMERS_LINKED_READ linked customers are read and
 * CUSTOMER_CHOICES_CHECKED matches checked for stock; past either, `capped`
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
    const allLinked = await rowsUpTo(linkedReader, CUSTOMERS_LINKED_READ);
    // Too many to read them all: the first rows by ID, reported as capped.
    const linked =
      allLinked ?? (await linkedReader.take(TENANT_INDEX_MAX_PAGE_SIZE));
    const needle = normalizeCustomerName(args.search ?? "").slice(0, 100);
    const matches = (
      await Promise.all(
        linked.map((row) =>
          ctx.tenantDb.get<Doc<"customers">>("customers", row.customerId),
        ),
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
    const inStock = await Promise.all(
      checked.map(
        async (customer) =>
          (await stockJobs(ctx.tenantDb, args.warehouseId, [
            customer._id,
          ])[0]!.first()) !== null,
      ),
    );
    return {
      ok: true as const,
      customers: checked
        .filter((_, index) => inStock[index])
        .map((customer) => ({ id: customer._id, name: customer.name })),
      capped: allLinked === null || matches.length > CUSTOMER_CHOICES_CHECKED,
      ...names,
    };
  },
});
