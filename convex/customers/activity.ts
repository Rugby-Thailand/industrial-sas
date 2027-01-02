/**
 * A customer's recent activity, merged from what is already recorded: jobs
 * that came in and left, messages in LINE, changes to the customer (its
 * audit events) and notes. Every source is one bounded read, newest first.
 *
 * A job on a sheet came in when it was scanned and left when it was shipped; a
 * job on pallets came in with its first pallet and left with its last.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { messageKind, recentCustomerMessages } from "../customerLine";
import { customerStockJobs, jobScanListReader } from "../lib/jobScanStock";
import { leftPalletJobs, startedPalletJobs } from "../lib/palletJobs";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  groupJobs,
  newestEvents,
  type ActivitySource,
  type JobGroup,
  type JobMoment,
} from "../model/customers/activity";
import {
  businessDate,
  businessDayStart,
} from "../model/finishedGoods/dailyHistory";
import {
  customerReadArgs,
  memberNames,
  readCustomerRecords,
} from "./childWrites";
import { editableCustomerFields } from "./validators";
import { allowedCustomerWarehouses } from "./warehouseScope";

/** Lines shown, and the most any one source can fill. */
const EVENTS = 20;
/** Jobs read per warehouse, here and left each, sheets and pallets each. */
const JOBS = 50;
/**
 * Audit rows read for the changes shown. Opening a file or refusing a write
 * is audited too, so most rows may be left out.
 */
const AUDIT_ROWS = 99;
const MAX_WAREHOUSES = 20;

const jobEvent = {
  at: v.number(),
  jobs: v.number(),
  factoryOrders: v.array(v.string()),
  more: v.boolean(),
  warehouseName: v.string(),
};
const activityEvent = v.union(
  /** Came in, by a scan or with its first pallet. */
  v.object({ kind: v.literal("SCANNED"), ...jobEvent }),
  v.object({
    kind: v.literal("SHIPPED"),
    ...jobEvent,
    shipmentRef: v.optional(v.string()),
    siteName: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("LINE_MESSAGE"),
    at: v.number(),
    chatId: v.id("customerLineChats"),
    /** What it is: words, a photo, a voice message. */
    messageKind,
    /** Null: LINE did not say who. */
    sender: v.union(v.string(), v.null()),
    text: v.optional(v.string()),
    /** Nobody answered it yet. */
    waiting: v.boolean(),
  }),
  v.object({
    kind: v.literal("CHANGED"),
    at: v.number(),
    /** The audit action, such as `customer.requirements.save`. */
    action: v.string(),
    /** Profile fields a customer edit changed; never their values. */
    fields: v.array(v.string()),
    by: v.union(v.string(), v.null()),
  }),
  v.object({
    kind: v.literal("NOTE"),
    at: v.number(),
    noteId: v.id("customerNotes"),
    text: v.string(),
    by: v.union(v.string(), v.null()),
  }),
);
type ActivityEvent = Infer<typeof activityEvent>;
type Source = ActivitySource<ActivityEvent>;

/** The rows shown out of one more than `limit`, and where the read stopped. */
function bounded<Row>(
  read: readonly Row[],
  limit: number,
  at: (row: Row) => number,
) {
  return {
    rows: read.slice(0, limit),
    ...(read.length > limit ? { cutoffAt: at(read[limit - 1]!) } : {}),
  };
}

/** The jobs of a customer that left a warehouse, on sheets and on pallets. */
async function jobsThatLeft(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  warehouseId: Id<"warehouses">,
) {
  const [shippedRead, leftRead] = await Promise.all([
    jobScanListReader(ctx.tenantDb, warehouseId, "SHIPPED", {
      customerId,
    }).take(JOBS + 1, "desc"),
    leftPalletJobs(ctx.tenantDb, warehouseId, customerId).take(
      JOBS + 1,
      "desc",
    ),
  ]);
  const shipped = bounded(shippedRead, JOBS, (scan) => scan.shippedAt!);
  const left = bounded(leftRead, JOBS, (job) => job.lastLeftAt!);
  const { timezone } = ctx.tenant.organization.settings;
  const on = (at: number) => businessDate(timezone, at);
  const moments: JobMoment[] = [
    ...shipped.rows.map((scan) => sheetLeft(scan, on)),
    ...left.rows.map((job) => palletsLeft(job, on)),
  ];
  return { shipped, left, moments, on };
}
const sheetLeft = (
  scan: Doc<"finishedGoodsJobScans">,
  on: (at: number) => string,
): JobMoment => ({
  at: scan.shippedAt!,
  on: on(scan.shippedAt!),
  factoryOrder: scan.factoryOrder,
  shipmentRef: scan.shipmentRef,
  siteName: scan.shipmentSiteName,
});
const palletsLeft = (
  { lastLeftAt, number }: Pick<Doc<"stockPackJobs">, "lastLeftAt" | "number">,
  on: (at: number) => string,
): JobMoment => ({
  at: lastLeftAt!,
  on: on(lastLeftAt!),
  factoryOrder: number,
});

async function warehouseJobs(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  warehouse: Doc<"warehouses">,
): Promise<Source[]> {
  const [stockRead, packedRead, { shipped, left, moments, on }] =
    await Promise.all([
      customerStockJobs(ctx.tenantDb, customerId, warehouse._id).take(
        JOBS + 1,
        "desc",
      ),
      startedPalletJobs(ctx.tenantDb, warehouse._id, customerId).take(
        JOBS + 1,
        "desc",
      ),
      jobsThatLeft(ctx, customerId, warehouse._id),
    ]);
  // Stock is read by the time it came in and shipments by the time they left,
  // so each cutoff is on its own clock.
  const inStock = bounded(stockRead, JOBS, (scan) => scan.createdAt);
  const packed = bounded(packedRead, JOBS, (job) => job.firstPackedAt!);
  const line = (kind: "SCANNED" | "SHIPPED") => (group: JobGroup) =>
    ({
      kind,
      ...group,
      factoryOrders: [...group.factoryOrders],
      warehouseName: warehouse.name,
    }) as ActivityEvent;
  // A job that left since came in too, so that is still an event.
  const cameIn = [
    ...[...inStock.rows, ...shipped.rows].map((scan) => ({
      at: scan.createdAt,
      on: on(scan.createdAt),
      factoryOrder: scan.factoryOrder,
    })),
    ...[...packed.rows, ...left.rows].flatMap(({ firstPackedAt, number }) =>
      firstPackedAt === undefined
        ? []
        : [{ at: firstPackedAt, on: on(firstPackedAt), factoryOrder: number }],
    ),
  ];
  const days = (...cutoffs: readonly (number | undefined)[]) =>
    cutoffs.flatMap((at) => (at === undefined ? [] : [on(at)]));
  /** The later of two reads' ends: before it, one of them may miss jobs. */
  const latest = (...cutoffs: readonly (number | undefined)[]) => {
    const known = cutoffs.filter((at) => at !== undefined);
    return known.length ? Math.max(...known) : undefined;
  };
  return [
    {
      // A shipment left unread came in before it left, so the day its read
      // stopped may be missing jobs that came in as well.
      events: groupJobs(
        cameIn,
        days(
          inStock.cutoffAt,
          shipped.cutoffAt,
          packed.cutoffAt,
          left.cutoffAt,
        ),
      ).map(line("SCANNED")),
      cutoffAt: latest(inStock.cutoffAt, packed.cutoffAt),
    },
    {
      events: groupJobs(moments, days(shipped.cutoffAt, left.cutoffAt)).map(
        line("SHIPPED"),
      ),
      cutoffAt: latest(shipped.cutoffAt, left.cutoffAt),
    },
  ];
}

async function lineMessages(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
): Promise<Source> {
  const recent = await recentCustomerMessages(ctx, customerId, EVENTS);
  return {
    events: (recent?.messages ?? []).map((row) => ({
      kind: "LINE_MESSAGE" as const,
      ...row,
    })),
    cutoffAt: recent?.cutoffAt,
  };
}

async function changes(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  nameOf: ReturnType<typeof memberNames>,
): Promise<Source> {
  const read = await ctx.tenantDb
    .byIndex<Doc<"auditEvents">>(
      "auditEvents",
      "by_orgId_entityTable_entityId_occurredAt",
      [
        { field: "entityTable", value: "customers" },
        { field: "entityId", value: customerId },
      ],
    )
    .take(AUDIT_ROWS + 1, "desc");
  const { rows, cutoffAt } = bounded(read, AUDIT_ROWS, (row) => row.occurredAt);
  const events = await Promise.all(
    rows
      .filter(
        (row) =>
          row.outcome === "ALLOWED" &&
          row.action.startsWith("customer.") &&
          // The function's own access check is also audited, without changes.
          row.changes?.length,
      )
      .slice(0, EVENTS)
      .map(async (row) => ({
        kind: "CHANGED" as const,
        at: row.occurredAt,
        action: row.action,
        fields: (row.changes ?? [])
          .map(({ field }) => field)
          .filter((field) => Object.hasOwn(editableCustomerFields, field)),
        by: row.actorUserId ? await nameOf(row.actorUserId) : null,
      })),
  );
  return { events, cutoffAt };
}

async function notes(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  nameOf: ReturnType<typeof memberNames>,
): Promise<Source> {
  const read = await ctx.tenantDb
    .byIndex<Doc<"customerNotes">>(
      "customerNotes",
      "by_orgId_customerId_createdAt",
      [{ field: "customerId", value: customerId }],
    )
    .take(EVENTS + 1, "desc");
  const { rows, cutoffAt } = bounded(read, EVENTS, (row) => row.createdAt);
  return {
    events: await Promise.all(
      rows.map(async (row) => ({
        kind: "NOTE" as const,
        at: row.createdAt,
        noteId: row._id,
        text: row.text,
        by: await nameOf(row.createdByUserId),
      })),
    ),
    cutoffAt,
  };
}

export const getCustomerActivity = queryWithOrg({
  ...readCustomerRecords,
  args: { ...customerReadArgs, warehouseId: v.optional(v.string()) },
  returns: v.union(v.null(), v.array(activityEvent)),
  handler: async (ctx, { customerId, warehouseId }) => {
    const customer = await ctx.tenantDb.get<Doc<"customers">>(
      "customers",
      customerId,
    );
    if (!customer) return null;
    const allowed = await allowedCustomerWarehouses(
      ctx,
      undefined,
      warehouseId,
    );
    const nameOf = memberNames(ctx);
    const sources = await Promise.all([
      ...(allowed.hasWarehouseRead ? allowed.warehouses : [])
        .slice(0, MAX_WAREHOUSES)
        .map((warehouse) => warehouseJobs(ctx, customer._id, warehouse)),
      lineMessages(ctx, customer._id).then((source) => [source]),
      changes(ctx, customer._id, nameOf).then((source) => [source]),
      notes(ctx, customer._id, nameOf).then((source) => [source]),
    ]);
    return [...newestEvents<ActivityEvent>(sources.flat(), EVENTS)];
  },
});

/**
 * What left for a customer last, for whoever talks to them, also when the rest
 * of the job is still to come. It reads jobs and nothing else, so a message in
 * a chat does not ask for it again. Null: the member sees no warehouse, which
 * is not the same as no delivery.
 */
export const getLastDelivery = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.union(
    v.null(),
    v.object({
      last: v.union(
        v.null(),
        v.object({
          at: v.number(),
          jobs: v.number(),
          factoryOrders: v.array(v.string()),
        }),
      ),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const [customer, { hasWarehouseRead, warehouses }] = await Promise.all([
      ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
      allowedCustomerWarehouses(ctx),
    ]);
    if (!customer || !hasWarehouseRead || warehouses.length === 0) return null;
    const { timezone } = ctx.tenant.organization.settings;
    const on = (at: number) => businessDate(timezone, at);
    const db = ctx.tenantDb;
    const leftSince = async (
      warehouseId: Id<"warehouses">,
      since: number,
      most: number,
    ) => {
      const pallets = (status: "OPEN" | "CLOSED") =>
        leftPalletJobs(db, warehouseId, customer._id, status, since).take(
          most,
          "desc",
        );
      const [sheets, done, started] = await Promise.all([
        jobScanListReader(db, warehouseId, "SHIPPED", {
          customerId,
          shippedSince: since,
        }).take(most, "desc"),
        pallets("CLOSED"),
        pallets("OPEN"),
      ]);
      return [
        ...sheets.map((scan) => sheetLeft(scan, on)),
        ...[...done, ...started].map((job) => palletsLeft(job, on)),
      ];
    };
    // The newest job of each warehouse says which day, and only that is read.
    const newest = await Promise.all(
      warehouses.slice(0, MAX_WAREHOUSES).map(async ({ _id }) => {
        const moments = await leftSince(_id, 0, 1);
        return { _id, at: Math.max(0, ...moments.map(({ at }) => at)) };
      }),
    );
    const { _id, at } = newest.reduce((a, b) => (b.at > a.at ? b : a));
    const [last] = at
      ? groupJobs(
          await leftSince(_id, businessDayStart(timezone, on(at)), JOBS),
        )
      : [];
    return {
      last: last
        ? {
            at: last.at,
            jobs: last.jobs,
            factoryOrders: [...last.factoryOrders],
          }
        : null,
    };
  },
});
