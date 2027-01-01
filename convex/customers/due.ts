/**
 * What is due, in stock and shipped on time for a customer, and the customers
 * list's Due mode. Due is a sheet while it is in stock and a job on pallets
 * from the day it is added until all of it left. Needs customer read and
 * warehouse access, not the dashboard permission. A warehouse the member
 * cannot see adds nothing. The caller passes `today`, so the clock never
 * enters a cached query.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  AGE_BUCKET_EDGES,
  DUE_SOON,
  LATE,
  MAX_JOB_ROWS,
  dashboardSettingsRow,
  jobsByDeliveryDate,
  palletJobsByUrgency,
  palletJobsDue,
  rowsUpTo,
  settingsValues,
  stockByAge,
  undatedJobs,
} from "../dashboard";
import { historyStartedAt } from "../lib/dailyHistory";
import { customerStockJobs } from "../lib/jobScanStock";
import {
  MAX_OPEN_PALLET_JOBS,
  isInStock,
  startedPalletJobs,
  undatedPalletJobs,
  type PalletJob,
} from "../lib/palletJobs";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  DUE_GROUPS,
  NOTHING_DUE,
  addDue,
  byUrgency,
  dueGroupOf,
  dueKeyOf,
  mostUrgent,
  sumDue,
  type DueCounts,
} from "../model/customers/due";
import { onTimeShare } from "../model/customers/records";
import { DUE_STEPS } from "../model/dashboard/palletJobs";
import { isDashboardDate } from "../model/dashboard/period";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import { addDays, inclusiveDayCount } from "../model/hr/calendar";
import { byLeaving, palletsOf } from "../model/stock/packJobs";
import { customerReadArgs, readCustomerRecords } from "./childWrites";
import { allowedCustomerWarehouses } from "./warehouseScope";

type Scan = Doc<"finishedGoodsJobScans">;
type Stats = Doc<"finishedGoodsDailyStats">;
/** Warehouses one read covers; the page says when there are more. */
const MAX_WAREHOUSES = 20;
/** Shipped on time looks back at most this many days. */
const SHIPPED_DAYS = 365;
/** Daily history rows one read sums, across warehouses. */
const MAX_SHIPPED_ROWS = 2_000;
/** Due jobs the list reads across warehouses. */
const MAX_DUE_ROWS = 1_000;
const MAX_UNDATED_ROWS = 500;
const DUE_CUSTOMERS_LISTED = 200;
/** Jobs on pallets the customer page names; the Jobs page has them all. */
const PALLET_JOBS_NAMED = 5;
/** Read past the list, for linked customers that no longer exist. */
const DUE_CUSTOMERS_SPARE = 20;

const dueCounts = v.object({
  late: v.number(),
  today: v.number(),
  soon: v.number(),
  later: v.number(),
  undated: v.number(),
});
const palletCounts = v.object({
  left: v.number(),
  due: v.number(),
  all: v.number(),
});
const scopeArgs = {
  today: v.string(),
  /** One warehouse, or all the member may see. Null when they may not see it. */
  warehouseId: v.optional(v.string()),
};

/** The warehouses this member sees, with each one's soon days; null without access. */
async function dueScope(
  ctx: TenantFunctionContext,
  { today, warehouseId }: { today: string; warehouseId?: string | undefined },
) {
  if (!isDashboardDate(today)) throw new Error("DATE_INVALID");
  const allowed = await allowedCustomerWarehouses(ctx, undefined, warehouseId);
  if (!allowed.hasWarehouseRead) return null;
  if (warehouseId !== undefined && allowed.warehouses.length === 0) return null;
  const warehouses = await Promise.all(
    allowed.warehouses.slice(0, MAX_WAREHOUSES).map(async (warehouse) => ({
      warehouse,
      soonDays: settingsValues(await dashboardSettingsRow(ctx, warehouse._id))
        .soonDays,
    })),
  );
  const soonDays = [...new Set(warehouses.map((entry) => entry.soonDays))];
  return {
    warehouses,
    /** Null when the warehouses use different limits. */
    soonDays: soonDays.length === 1 ? soonDays[0]! : null,
    complete: allowed.complete && allowed.warehouses.length <= MAX_WAREHOUSES,
  };
}

type DueScope = NonNullable<Awaited<ReturnType<typeof dueScope>>>;
/** A job on pallets names its warehouse, which has its own soon days. */
const soonDaysByWarehouse = ({ warehouses }: DueScope) => {
  const days = new Map(
    warehouses.map(({ warehouse, soonDays }) => [warehouse._id, soonDays]),
  );
  return (warehouseId: Id<"warehouses">) => days.get(warehouseId) ?? 0;
};

/**
 * The customer's shipments since history began, at most a year back. A
 * warehouse whose days no longer fit the read is left out whole, and
 * `complete` says so.
 */
async function shippedOnTime(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  warehouseIds: readonly Id<"warehouses">[],
  today: string,
) {
  const none = { shipped: null, complete: true };
  const startedAt = await historyStartedAt(ctx.tenantDb);
  if (startedAt === null) return none;
  const { timezone } = ctx.tenant.organization.settings;
  const started = businessDate(timezone, startedAt);
  const earliest = addDays(today, 1 - SHIPPED_DAYS);
  const since = started > earliest ? started : earliest;
  if (since > today) return none;
  const days: Stats[] = [];
  let complete = true;
  for (const warehouseId of warehouseIds) {
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<Stats>(
        "finishedGoodsDailyStats",
        "by_orgId_warehouseId_customerId_businessDate",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "customerId", value: customerId },
        ],
        {
          field: "businessDate",
          lower: { value: since, inclusive: true },
          upper: { value: today, inclusive: true },
        },
      )
      .upTo(MAX_SHIPPED_ROWS - days.length);
    if (truncated) {
      complete = false;
      break;
    }
    days.push(...rows);
  }
  const sum = (
    field: "jobsShipped" | "shippedOnTime" | "shippedLate" | "daysLateSum",
  ) => days.reduce((total, row) => total + row[field], 0);
  const jobs = sum("jobsShipped");
  if (!jobs) return { shipped: null, complete };
  const onTime = sum("shippedOnTime");
  const late = sum("shippedLate");
  return {
    complete,
    shipped: {
      since,
      jobs,
      onTime,
      late,
      undated: Math.max(0, jobs - onTime - late),
      averageDaysLate: late ? sum("daysLateSum") / late : 0,
      share: onTimeShare({
        onTime,
        late,
        historyDays: inclusiveDayCount(since, today),
      }),
    },
  };
}

/** The customer's open jobs without a day, within one limit for all places. */
async function keptPallets(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  warehouses: DueScope["warehouses"],
) {
  const jobs: PalletJob[] = [];
  for (const { warehouse } of warehouses) {
    const { rows, truncated } = await undatedPalletJobs(
      ctx.tenantDb,
      warehouse._id,
      customerId,
    ).upTo(MAX_OPEN_PALLET_JOBS - jobs.length);
    jobs.push(...rows);
    if (truncated) return { jobs, more: true };
  }
  return { jobs, more: false };
}

/**
 * The customer's open jobs on pallets, the earliest delivery day first; those
 * that have no day yet (`kept`); and those of both in stock (`here`), null when
 * they are more than one read holds.
 */
async function openPallets(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  today: string,
  warehouses: DueScope["warehouses"],
) {
  const [{ jobs, cut }, kept] = await Promise.all([
    palletJobsByUrgency(
      warehouses.map(({ warehouse, soonDays }) => ({
        soonDays,
        due: palletJobsDue(ctx.tenantDb, warehouse._id, customerId),
      })),
      today,
    ),
    keptPallets(ctx, customerId, warehouses),
  ]);
  // With every open job read, those in stock are among them.
  let started: PalletJob[] | null = [...jobs, ...kept.jobs];
  if (cut !== null || kept.more) {
    started = [];
    for (const { warehouse } of warehouses) {
      const rows: readonly PalletJob[] | null = await rowsUpTo(
        startedPalletJobs(ctx.tenantDb, warehouse._id, customerId),
        Math.max(1, MAX_JOB_ROWS - started.length),
      );
      if (rows === null) {
        started = null;
        break;
      }
      started.push(...rows);
    }
  }
  return {
    jobs: jobs.sort((a, b) => byLeaving(a.deliveryOn, b.deliveryOn)),
    cut,
    kept: {
      ...kept,
      // What is packed and waits for them comes first.
      jobs: kept.jobs.sort(
        (a, b) =>
          Number(isInStock(b)) - Number(isInStock(a)) ||
          (a.firstPackedAt ?? a.createdAt) - (b.firstPackedAt ?? b.createdAt),
      ),
    },
    here: started && started.filter(isInStock),
  };
}

export const getCustomerWork = queryWithOrg({
  ...readCustomerRecords,
  args: { ...customerReadArgs, ...scopeArgs },
  returns: v.union(
    v.null(),
    v.object({
      complete: v.boolean(),
      /** Null when there are too many jobs in stock to read. */
      stock: v.union(
        v.null(),
        v.object({
          /** Sheets in stock and open jobs on pallets, in stock or not. */
          due: dueCounts,
          /** Open jobs on pallets, the first few by delivery day. */
          palletJobs: v.object({
            count: v.number(),
            /**
             * The first of late, soon and later with more jobs than one read
             * covers: that figure of `due` and those after it are at least.
             */
            cut: v.union(v.null(), ...DUE_STEPS.map((step) => v.literal(step))),
            first: v.array(
              v.object({
                jobId: v.id("stockPackJobs"),
                warehouseId: v.id("warehouses"),
                number: v.string(),
                deliveryOn: v.string(),
                pallets: palletCounts,
              }),
            ),
          }),
          /**
           * Open jobs on pallets without a delivery day: kept here until the
           * customer needs them. They are not in `due`, and never late.
           */
          kept: v.object({
            count: v.number(),
            /** More than were read: the figures are at least. */
            more: v.boolean(),
            /** Pallets of these jobs that are here. */
            pallets: v.number(),
            first: v.array(
              v.object({
                jobId: v.id("stockPackJobs"),
                warehouseId: v.id("warehouses"),
                number: v.string(),
                /** Pallets here now, and since when the first of them. */
                here: v.number(),
                since: v.union(v.number(), v.null()),
                pallets: palletCounts,
              }),
            ),
          }),
          soonDays: v.union(v.number(), v.null()),
          /** Sheets and jobs on pallets in stock, as are the ages and the oldest. */
          jobs: v.number(),
          /** How many of them are on pallets. */
          jobsOnPallets: v.number(),
          /** Jobs per age band, as on the dashboard; the last band is open. */
          ages: v.array(
            v.object({
              minDays: v.number(),
              maxDays: v.union(v.number(), v.null()),
              jobs: v.number(),
            }),
          ),
          oldest: v.union(
            v.null(),
            v.object({ factoryOrder: v.string(), days: v.number() }),
          ),
          /** Sheets late or due today, by warehouse: shipping works in one at a time. */
          ready: v.array(
            v.object({
              warehouseId: v.id("warehouses"),
              name: v.string(),
              jobs: v.number(),
            }),
          ),
        }),
      ),
      shipped: v.union(
        v.null(),
        v.object({
          since: v.string(),
          jobs: v.number(),
          onTime: v.number(),
          late: v.number(),
          undated: v.number(),
          averageDaysLate: v.number(),
          share: v.union(v.number(), v.null()),
        }),
      ),
    }),
  ),
  handler: async (ctx, { customerId, today, warehouseId }) => {
    const [customer, scope] = await Promise.all([
      ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
      dueScope(ctx, { today, warehouseId }),
    ]);
    if (!customer || !scope) return null;
    const { timezone } = ctx.tenant.organization.settings;
    const ids = scope.warehouses.map(({ warehouse }) => warehouse._id);
    // Run shipment history and in-stock scans in parallel across warehouses.
    const readStock = async () => {
      const read: { rows: readonly Scan[]; index: number }[] = [];
      let remaining = MAX_JOB_ROWS;
      for (const [index, { warehouse }] of scope.warehouses.entries()) {
        const rows = await rowsUpTo(
          customerStockJobs(ctx.tenantDb, customerId, warehouse._id),
          Math.max(1, remaining),
        );
        if (rows === null || rows.length > remaining) return null;
        remaining -= rows.length;
        read.push({ rows, index });
      }
      return read;
    };
    const [{ shipped, complete }, read, pallets] = await Promise.all([
      shippedOnTime(ctx, customer._id, ids, today),
      readStock(),
      openPallets(ctx, customer._id, today, scope.warehouses),
    ]);
    if (read === null || pallets.here === null)
      return { complete: false, stock: null, shipped };
    const byWarehouse = read.map(({ rows, index }) => {
      const { warehouse, soonDays } = scope.warehouses[index]!;
      const due = rows.reduce(
        (counts, scan) =>
          addDue(counts, dueKeyOf(scan.deliveryOn, today, soonDays)),
        NOTHING_DUE,
      );
      return { warehouse, due };
    });
    const soonDaysOf = soonDaysByWarehouse(scope);
    const palletsDue = pallets.jobs.reduce(
      (counts, job) =>
        addDue(
          counts,
          dueKeyOf(job.deliveryOn, today, soonDaysOf(job.warehouseId)),
        ),
      NOTHING_DUE,
    );
    const jobs = stockByAge(
      read.flatMap(({ rows }) => rows),
      pallets.here,
      { timezone, today },
    );
    const oldest = jobs[0];
    return {
      complete: scope.complete && complete,
      stock: {
        due: sumDue([...byWarehouse.map(({ due }) => due), palletsDue]),
        palletJobs: {
          count: pallets.jobs.length,
          cut: pallets.cut,
          first: pallets.jobs.slice(0, PALLET_JOBS_NAMED).map((job) => ({
            jobId: job._id,
            warehouseId: job.warehouseId,
            number: job.number,
            // Read by day, so each has one.
            deliveryOn: job.deliveryOn!,
            pallets: palletsOf(job),
          })),
        },
        kept: {
          count: pallets.kept.jobs.length,
          more: pallets.kept.more,
          pallets: pallets.kept.jobs.reduce(
            (sum, { palletsHere }) => sum + palletsHere,
            0,
          ),
          first: pallets.kept.jobs.slice(0, PALLET_JOBS_NAMED).map((job) => ({
            jobId: job._id,
            warehouseId: job.warehouseId,
            number: job.number,
            here: job.palletsHere,
            since: job.firstPackedAt ?? null,
            pallets: palletsOf(job),
          })),
        },
        soonDays: scope.soonDays,
        jobs: jobs.length,
        jobsOnPallets: pallets.here.length,
        ages: [...AGE_BUCKET_EDGES, null].map((maxDays, index) => {
          const minDays = index === 0 ? 0 : AGE_BUCKET_EDGES[index - 1]! + 1;
          return {
            minDays,
            maxDays,
            jobs: jobs.filter(
              ({ days }) =>
                days >= minDays && (maxDays === null || days <= maxDays),
            ).length,
          };
        }),
        oldest: oldest
          ? {
              factoryOrder:
                oldest.kind === "SHEET"
                  ? oldest.row.factoryOrder
                  : oldest.row.number,
              days: oldest.days,
            }
          : null,
        ready: byWarehouse.flatMap(({ warehouse, due }) => {
          const ready = due.late + due.today;
          return ready
            ? [
                {
                  warehouseId: warehouse._id,
                  name: warehouse.name,
                  jobs: ready,
                },
              ]
            : [];
        }),
      },
      shipped,
    };
  },
});

/** Each customer once, under its most urgent group, the earliest date first. */
export const listDueCustomers = queryWithOrg({
  ...readCustomerRecords,
  args: {
    ...scopeArgs,
    /** Count due customers without reading undated scans or hydrating customer rows. */
    summaryOnly: v.optional(v.boolean()),
  },
  returns: v.union(
    v.null(),
    v.object({
      soonDays: v.union(v.number(), v.null()),
      customers: v.array(
        v.object({
          customerId: v.id("customers"),
          name: v.string(),
          code: v.string(),
          group: v.union(...DUE_GROUPS.map((group) => v.literal(group))),
          late: v.number(),
          today: v.number(),
          soon: v.number(),
          /** The earliest delivery date still due. */
          earliestOn: v.string(),
        }),
      ),
      /** Due customer count (capped at list size) when `summaryOnly` skips row hydration. */
      dueCustomerCount: v.optional(v.number()),
      /** Due jobs whose ticket is not linked to a customer yet. */
      unlinked: v.number(),
      /** Jobs in stock left out because no usable date was read. */
      undated: v.object({ jobs: v.number(), complete: v.boolean() }),
      /** False when more jobs are due than one read covers. */
      complete: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const scope = await dueScope(ctx, args);
    if (!scope) return null;
    const { today, summaryOnly = false } = args;
    const groups = new Map<
      Id<"customers">,
      { counts: DueCounts; earliestOn: string }
    >();
    let unlinked = 0;
    let complete = scope.complete;
    let remaining = MAX_DUE_ROWS;
    const undated = { jobs: 0, complete: scope.complete };
    const add = (
      job: Pick<Scan, "customerId" | "deliveryOn">,
      soonDays: number,
    ) => {
      if (!job.customerId) {
        unlinked += 1;
        return;
      }
      const group = groups.get(job.customerId);
      const deliveryOn = job.deliveryOn ?? today;
      groups.set(job.customerId, {
        counts: addDue(
          group?.counts ?? NOTHING_DUE,
          dueKeyOf(job.deliveryOn, today, soonDays),
        ),
        earliestOn:
          group && group.earliestOn < deliveryOn
            ? group.earliestOn
            : deliveryOn,
      });
    };
    const pallets = await palletJobsByUrgency(
      scope.warehouses.map(({ warehouse, soonDays }) => ({
        soonDays,
        due: palletJobsDue(ctx.tenantDb, warehouse._id),
      })),
      today,
      ["late", "soon"],
    );
    if (pallets.cut) complete = false;
    const soonDaysOf = soonDaysByWarehouse(scope);
    for (const job of pallets.jobs) add(job, soonDaysOf(job.warehouseId));
    for (const { warehouse, soonDays } of scope.warehouses) {
      const readDue = remaining > 0 || complete;
      const readUndated =
        !summaryOnly && (undated.jobs < MAX_UNDATED_ROWS || undated.complete);
      if (!readDue && !readUndated) break;
      const range = readDue
        ? jobsByDeliveryDate(ctx.tenantDb, warehouse._id, {
            lower: LATE(today).lower,
            upper: DUE_SOON(today, soonDays).upper,
          })
        : null;
      const [dueResult, undatedResult] = await Promise.all([
        range
          ? remaining > 0
            ? range.upTo(remaining)
            : range
                .first()
                .then((row) => ({ rows: [], truncated: row !== null }))
          : null,
        readUndated
          ? undated.jobs < MAX_UNDATED_ROWS
            ? undatedJobs(ctx.tenantDb, warehouse._id).upTo(
                MAX_UNDATED_ROWS - undated.jobs,
              )
            : undatedJobs(ctx.tenantDb, warehouse._id)
                .first()
                .then((row) => ({ rows: [], truncated: row !== null }))
          : null,
      ]);
      if (dueResult) {
        if (dueResult.truncated) complete = false;
        remaining -= dueResult.rows.length;
        for (const scan of dueResult.rows) add(scan, soonDays);
      }
      if (undatedResult) {
        undated.jobs += undatedResult.rows.length;
        if (undatedResult.truncated) undated.complete = false;
      }
    }
    const due = [...groups].flatMap(([customerId, { counts, earliestOn }]) => {
      const group = dueGroupOf(counts);
      return group ? [{ customerId, counts, group, earliestOn }] : [];
    });
    if (summaryOnly) {
      return {
        soonDays: scope.soonDays,
        customers: [],
        dueCustomerCount: Math.min(due.length, DUE_CUSTOMERS_LISTED),
        unlinked,
        undated: { jobs: 0, complete: false },
        complete: complete && due.length <= DUE_CUSTOMERS_LISTED,
      };
    }
    // Only the customers that can be shown are read.
    const urgent = mostUrgent(due, DUE_CUSTOMERS_LISTED + DUE_CUSTOMERS_SPARE);
    const rows = await Promise.all(
      urgent.map(async ({ customerId, counts, group, earliestOn }) => {
        const customer = await ctx.tenantDb.get<Doc<"customers">>(
          "customers",
          customerId,
        );
        return customer
          ? {
              customerId,
              name: customer.name,
              code: customer.code,
              group,
              late: counts.late,
              today: counts.today,
              soon: counts.soon,
              earliestOn,
            }
          : null;
      }),
    );
    const customers = rows
      .filter((row) => row !== null)
      .sort((a, b) => byUrgency(a, b) || a.name.localeCompare(b.name));
    return {
      soonDays: scope.soonDays,
      customers: customers.slice(0, DUE_CUSTOMERS_LISTED),
      unlinked,
      undated,
      complete:
        complete &&
        urgent.length === due.length &&
        customers.length <= DUE_CUSTOMERS_LISTED,
    };
  },
});
