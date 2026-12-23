/**
 * A customer's recent activity, merged from what is already recorded: jobs
 * scanned and shipped, Customer LINE questions, changes to the customer (its
 * audit events) and notes. Every source is one bounded read, newest first.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { recentCustomerQuestions } from "../customerLine";
import { customerStockJobs, jobScanListReader } from "../lib/jobScanStock";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  groupJobs,
  newestEvents,
  type ActivitySource,
  type JobGroup,
} from "../model/customers/activity";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import {
  customerReadArgs,
  memberNames,
  readCustomerRecords,
} from "./childWrites";
import { editableCustomerFields } from "./validators";
import { allowedCustomerWarehouses } from "./warehouseScope";

/** Lines shown, and the most any one source can fill. */
const EVENTS = 20;
/** Jobs read per warehouse, scanned and shipped each. */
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
  v.object({ kind: v.literal("SCANNED"), ...jobEvent }),
  v.object({
    kind: v.literal("SHIPPED"),
    ...jobEvent,
    shipmentRef: v.optional(v.string()),
    siteName: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("LINE_QUESTION"),
    at: v.number(),
    groupId: v.id("customerLineGroups"),
    sender: v.string(),
    text: v.string(),
    open: v.boolean(),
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

async function warehouseJobs(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  warehouse: Doc<"warehouses">,
): Promise<Source[]> {
  const { timezone } = ctx.tenant.organization.settings;
  const [stockRead, shippedRead] = await Promise.all([
    customerStockJobs(ctx.tenantDb, customerId, warehouse._id).take(
      JOBS + 1,
      "desc",
    ),
    jobScanListReader(ctx.tenantDb, warehouse._id, "SHIPPED", {
      customerId,
    }).take(JOBS + 1, "desc"),
  ]);
  // Stock is read by scan time and shipments by shipping time, so each cutoff
  // is on its own clock.
  const inStock = bounded(stockRead, JOBS, (scan) => scan.createdAt);
  const shipped = bounded(shippedRead, JOBS, (scan) => scan.shippedAt!);
  const line = (kind: "SCANNED" | "SHIPPED") => (group: JobGroup) =>
    ({
      kind,
      ...group,
      factoryOrders: [...group.factoryOrders],
      warehouseName: warehouse.name,
    }) as ActivityEvent;
  const on = (at: number) => businessDate(timezone, at);
  // A job shipped since was scanned too, so its scan is still an event.
  const scans = [...inStock.rows, ...shipped.rows].map((scan) => ({
    at: scan.createdAt,
    on: on(scan.createdAt),
    factoryOrder: scan.factoryOrder,
  }));
  const days = (...cutoffs: readonly (number | undefined)[]) =>
    cutoffs.flatMap((at) => (at === undefined ? [] : [on(at)]));
  return [
    {
      // A shipment left unread was scanned before it shipped, so the day its
      // read stopped may be missing scans as well.
      events: groupJobs(scans, days(inStock.cutoffAt, shipped.cutoffAt)).map(
        line("SCANNED"),
      ),
      cutoffAt: inStock.cutoffAt,
    },
    {
      events: groupJobs(
        shipped.rows.map((scan) => ({
          at: scan.shippedAt!,
          on: on(scan.shippedAt!),
          factoryOrder: scan.factoryOrder,
          shipmentRef: scan.shipmentRef,
          siteName: scan.shipmentSiteName,
        })),
        days(shipped.cutoffAt),
      ).map(line("SHIPPED")),
      cutoffAt: shipped.cutoffAt,
    },
  ];
}

async function questions(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
): Promise<Source> {
  const recent = await recentCustomerQuestions(ctx, customerId, EVENTS);
  return {
    events: (recent?.questions ?? []).map((row) => ({
      kind: "LINE_QUESTION" as const,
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
      questions(ctx, customer._id).then((source) => [source]),
      changes(ctx, customer._id, nameOf).then((source) => [source]),
      notes(ctx, customer._id, nameOf).then((source) => [source]),
    ]);
    return [...newestEvents<ActivityEvent>(sources.flat(), EVENTS)];
  },
});
