import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsForMembership } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { PROCUREMENT_PERMISSION } from "../model/authorization/navigationPermissions";
import { committedUnits } from "../model/procurement/orders";
import {
  RECEIVING_LIMITS,
  receivingStatus as statusOf,
  type AllocationReceipt,
  type LineReceipt,
} from "../model/procurement/receiving";
import { destinationAccess, scopedRows } from "./destinations";
import { nameReader } from "./shared";
import {
  exceptionReason,
  exceptionState,
  receivingEventKind,
  receivingStatus,
  sendChannel,
} from "./schema";

/*
 * Receiving reads shared by the receiver, buyer and Finance endpoints, and
 * the receiving-progress refresh that order commands also call. Balances
 * live on the allocations; the events and exceptions are append-only
 * evidence.
 */

type Order = Doc<"procurementOrders">;
/** Only the tenant-scoped database, so worker settlement can refresh too. */
type Store = Pick<TenantFunctionContext, "tenantDb">;
type Revision = Doc<"procurementOrderRevisions">;
type Allocation = Doc<"procurementAllocations">;
export type ReceivingEvent = Doc<"procurementReceivingEvents">;
export type ReceivingException = Doc<"procurementReceivingExceptions">;

/** Allocations of one order; one order has at most 50 sources. */
const ALLOCATION_LIMIT = 50;

export const receiptOf = (allocation: Allocation): AllocationReceipt => ({
  id: allocation._id,
  orderedUnits: allocation.orderedUnits,
  receivedUnits: allocation.receivedUnits ?? 0,
  canceledUnits: allocation.canceledUnits ?? 0,
});

/** An issued revision is replaced while an unsent amendment is pending. */
export const amendmentPending = (order: Order) =>
  order.issuedRevision !== undefined && order.dispatchStatus === "NOT_SENT";

/** The receiving balance version a command must have opened with. */
export const receivingVersionOf = (order: Order) => order.receivingVersion ?? 0;

export const loadIssuedRevision = (ctx: TenantFunctionContext, order: Order) =>
  order.issuedRevision === undefined
    ? Promise.resolve(null)
    : ctx.tenantDb
        .byIndex<Revision>(
          "procurementOrderRevisions",
          "by_orgId_orderId_revision",
          [
            { field: "orderId", value: order._id },
            { field: "revision", value: order.issuedRevision },
          ],
        )
        .unique();

export const activeAllocations = async (ctx: Store, orderId: string) =>
  (
    await ctx.tenantDb
      .byIndex<Allocation>("procurementAllocations", "by_orgId_orderId", [
        { field: "orderId", value: orderId },
      ])
      .all(ALLOCATION_LIMIT)
  ).filter((row) => row.status === "ACTIVE");

export const orderEvents = (ctx: TenantFunctionContext, orderId: string) =>
  ctx.tenantDb
    .byIndex<ReceivingEvent>(
      "procurementReceivingEvents",
      "by_orgId_orderId_recordedAt",
      [{ field: "orderId", value: orderId }],
    )
    .all(RECEIVING_LIMITS.events);

export const orderExceptions = (ctx: Store, orderId: string) =>
  ctx.tenantDb
    .byIndex<ReceivingException>(
      "procurementReceivingExceptions",
      "by_orgId_orderId",
      [{ field: "orderId", value: orderId }],
    )
    .all(RECEIVING_LIMITS.exceptions);

export interface IssuedLine {
  readonly line: Revision["lines"][number];
  /** In the order the issued revision lists the line's sources. */
  readonly allocations: readonly Allocation[];
  /** A pending amendment would reduce this line below its issued quantity. */
  readonly reductionPending: boolean;
  readonly balance: LineReceipt;
}

export function issuedLines(
  revision: Revision,
  allocations: readonly Allocation[],
): readonly IssuedLine[] {
  const byId = new Map(allocations.map((row) => [row._id as string, row]));
  return revision.lines.map((line) => {
    const rows = line.sources.flatMap((source) => {
      const row = byId.get(source.allocationId);
      return row === undefined ? [] : [row];
    });
    const sum = (pick: (row: AllocationReceipt) => number) =>
      rows.reduce((total, row) => total + pick(receiptOf(row)), 0);
    return {
      line,
      allocations: rows,
      reductionPending: rows.some(
        (row) => row.draftUnits < committedUnits(row),
      ),
      balance: {
        issuedUnits: sum((row) => row.orderedUnits),
        acceptedUnits: sum((row) => row.receivedUnits),
        canceledUnits: sum((row) => row.canceledUnits),
      },
    };
  });
}

/**
 * Recompute an issued order's receiving progress after its balances,
 * exceptions or amendment state changed in this mutation.
 */
export async function refreshReceiving(ctx: Store, orderId: string) {
  const order = await ctx.tenantDb.get<Order>("procurementOrders", orderId);
  if (order === null || order.issuedRevision === undefined) return;
  const [allocations, exceptions] = await Promise.all([
    activeAllocations(ctx, order._id),
    orderExceptions(ctx, order._id),
  ]);
  const lines = new Map<string, LineReceipt>();
  for (const row of allocations) {
    const { orderedUnits, receivedUnits, canceledUnits } = receiptOf(row);
    const line = lines.get(row.orderLineKey) ?? {
      issuedUnits: 0,
      acceptedUnits: 0,
      canceledUnits: 0,
    };
    lines.set(row.orderLineKey, {
      issuedUnits: line.issuedUnits + orderedUnits,
      acceptedUnits: line.acceptedUnits + receivedUnits,
      canceledUnits: line.canceledUnits + canceledUnits,
    });
  }
  const status = statusOf({
    lines: [...lines.values()],
    openExceptions: exceptions.filter((row) => row.state === "OPEN").length,
    amendmentPending: amendmentPending(order),
  });
  await ctx.tenantDb.patch("procurementOrders", order._id, {
    receivingStatus: status,
    receivingVersion: receivingVersionOf(order) + 1,
    updatedAt: Date.now(),
  });
}

/* Projection ------------------------------------------------------------ */

const person = v.object({ userId: v.string(), name: v.string() });
const lineUnits = v.array(v.object({ lineKey: v.string(), units: v.number() }));

export const exceptionNextAction = v.union(
  v.literal("ISSUE_AMENDMENT"),
  v.literal("RESOLVE"),
  v.literal("NONE"),
);

export const receivingDetail = v.object({
  orderId: v.string(),
  number: v.string(),
  supplierName: v.string(),
  currency: v.string(),
  destination: v.string(),
  issuedRevision: v.number(),
  /** The receiving balance version; commands send the one they opened. */
  version: v.number(),
  receivingStatus,
  amendmentPending: v.boolean(),
  issue: v.optional(
    v.object({
      channel: sendChannel,
      recipient: v.string(),
      sentAt: v.number(),
    }),
  ),
  totalMinor: v.number(),
  lines: v.array(
    v.object({
      lineKey: v.string(),
      description: v.string(),
      unit: v.string(),
      quantityScale: v.number(),
      unitPriceMinor: v.number(),
      amountMinor: v.number(),
      issuedUnits: v.number(),
      acceptedUnits: v.number(),
      canceledUnits: v.number(),
      outstandingUnits: v.number(),
      reductionPending: v.boolean(),
    }),
  ),
  events: v.array(
    v.object({
      eventId: v.string(),
      kind: receivingEventKind,
      issuedRevision: v.number(),
      receivedOn: v.optional(v.string()),
      deliveryReference: v.optional(v.string()),
      note: v.optional(v.string()),
      correctsEventId: v.optional(v.string()),
      exceptionId: v.optional(v.string()),
      stillNeeded: v.optional(v.boolean()),
      lines: v.array(
        v.object({
          lineKey: v.string(),
          units: v.number(),
          service: v.optional(v.boolean()),
        }),
      ),
      /** Receipts only: accepted units left after their corrections. */
      remaining: v.optional(lineUnits),
      recordedBy: person,
      recordedAt: v.number(),
    }),
  ),
  exceptions: v.array(
    v.object({
      exceptionId: v.string(),
      eventId: v.string(),
      lineKey: v.string(),
      reason: exceptionReason,
      units: v.number(),
      state: exceptionState,
      owner: person,
      ownedByViewer: v.boolean(),
      /** Its owner can no longer manage sourcing; a buyer may take it over. */
      takeoverAvailable: v.optional(v.boolean()),
      nextAction: exceptionNextAction,
      createdAt: v.number(),
      resolvedBy: v.optional(person),
      resolvedAt: v.optional(v.number()),
      resolutionNote: v.optional(v.string()),
    }),
  ),
});

export const exceptionAction = (
  row: ReceivingException,
  reductionPending: boolean,
) =>
  row.state !== "OPEN"
    ? ("NONE" as const)
    : row.reason === "AMENDMENT_PENDING" && reductionPending
      ? ("ISSUE_AMENDMENT" as const)
      : ("RESOLVE" as const);

type TakeoverContext = Pick<
  TenantFunctionContext,
  "tenantDb" | "members" | "tenant"
>;

/**
 * Whether the viewer may take over an open exception another buyer owns:
 * its owner is no longer an active member who manages sourcing and reaches
 * the order's destination, so nobody else would ever resolve it. The
 * caller holds the sourcing grant and has checked the order's destination.
 */
export function canTakeOverException(ctx: TakeoverContext) {
  const owners = new Map<string, Promise<boolean>>();
  const ownerCanResolve = async (userId: string, warehouseId: string) => {
    const member = await ctx.members.get(userId);
    if (!member?.active) return false;
    const [grants, membership] = await Promise.all([
      grantedPermissionsForMembership(ctx.tenantDb, member.membershipId, [
        PROCUREMENT_PERMISSION.sourcingManage,
      ]),
      ctx.tenantDb.get<Doc<"memberships">>("memberships", member.membershipId),
    ]);
    if (grants.length === 0 || membership === null) return false;
    if (membership.scopeMode === "ORG_WIDE") return true;
    const scope = await ctx.tenantDb
      .byIndex<Doc<"membershipWarehouses">>(
        "membershipWarehouses",
        "by_orgId_membershipId_warehouseId",
        [
          { field: "membershipId", value: membership._id },
          { field: "warehouseId", value: warehouseId },
        ],
      )
      .unique();
    return scope !== null;
  };
  return async (row: ReceivingException) => {
    if (row.state !== "OPEN" || row.ownerUserId === ctx.tenant.actor._id)
      return false;
    const key = `${row.ownerUserId}:${row.destinationWarehouseId}`;
    let resolvable = owners.get(key);
    if (resolvable === undefined) {
      resolvable = ownerCanResolve(row.ownerUserId, row.destinationWarehouseId);
      owners.set(key, resolvable);
    }
    return !(await resolvable);
  };
}

/** An issued order's receipt evidence against its issued revision, or null. */
export async function describeReceiving(
  ctx: TenantFunctionContext,
  order: Order,
  names: ReturnType<typeof nameReader> = nameReader(ctx),
) {
  if (order.issuedRevision === undefined) return null;
  const [revision, allocations, events, exceptions] = await Promise.all([
    loadIssuedRevision(ctx, order),
    activeAllocations(ctx, order._id),
    orderEvents(ctx, order._id),
    orderExceptions(ctx, order._id),
  ]);
  if (revision === null) return null;
  const who = async (userId: string) => ({ userId, name: await names(userId) });
  const remaining = (event: ReceivingEvent) => {
    const corrections = events.filter(
      (row) => row.correctsEventId === event._id,
    );
    return event.lines.map((line) => ({
      lineKey: line.lineKey,
      units: corrections.reduce(
        (units, row) =>
          units +
          (row.lines.find((change) => change.lineKey === line.lineKey)?.units ??
            0),
        line.units,
      ),
    }));
  };
  const lines = issuedLines(revision, allocations);
  // Only a viewer who manages sourcing is offered another buyer's exception.
  const sourcing = PROCUREMENT_PERMISSION.sourcingManage;
  const takeover =
    ctx.permission.code === sourcing ||
    ((await ctx.permissionGrants?.([sourcing])) ?? []).includes(sourcing)
      ? canTakeOverException(ctx)
      : async () => false;
  return {
    orderId: order._id,
    number: order.number,
    supplierName: order.supplierName,
    currency: revision.currency,
    destination: revision.destination,
    issuedRevision: revision.revision,
    version: receivingVersionOf(order),
    receivingStatus: order.receivingStatus ?? ("AWAITING" as const),
    amendmentPending: amendmentPending(order),
    ...(revision.issue === undefined
      ? {}
      : {
          issue: {
            channel: revision.issue.channel,
            recipient: revision.issue.recipient,
            sentAt: revision.issue.sentAt,
          },
        }),
    totalMinor: revision.totalMinor,
    lines: lines.map(({ line, balance, reductionPending }) => ({
      lineKey: line.lineKey,
      description: line.description,
      unit: line.unit,
      quantityScale: line.quantityScale,
      unitPriceMinor: line.unitPriceMinor,
      amountMinor: line.amountMinor,
      ...balance,
      outstandingUnits:
        balance.issuedUnits - balance.acceptedUnits - balance.canceledUnits,
      reductionPending,
    })),
    events: await Promise.all(
      events.map(async (event) => ({
        eventId: event._id,
        kind: event.kind,
        issuedRevision: event.issuedRevision,
        ...(event.receivedOn === undefined
          ? {}
          : { receivedOn: event.receivedOn }),
        ...(event.deliveryReference === undefined
          ? {}
          : { deliveryReference: event.deliveryReference }),
        ...(event.note === undefined ? {} : { note: event.note }),
        ...(event.correctsEventId === undefined
          ? {}
          : { correctsEventId: event.correctsEventId }),
        ...(event.exceptionId === undefined
          ? {}
          : { exceptionId: event.exceptionId }),
        ...(event.stillNeeded === undefined
          ? {}
          : { stillNeeded: event.stillNeeded }),
        lines: event.lines.map(({ lineKey, units, service }) => ({
          lineKey,
          units,
          ...(service === undefined ? {} : { service }),
        })),
        ...(event.kind === "RECEIPT" ? { remaining: remaining(event) } : {}),
        recordedBy: await who(event.recordedByUserId),
        recordedAt: event.recordedAt,
      })),
    ),
    exceptions: await Promise.all(
      exceptions.map(async (row) => ({
        exceptionId: row._id,
        eventId: row.eventId,
        lineKey: row.lineKey,
        reason: row.reason,
        units: row.units,
        state: row.state,
        owner: await who(row.ownerUserId),
        ownedByViewer: row.ownerUserId === ctx.tenant.actor._id,
        ...((await takeover(row)) ? { takeoverAvailable: true } : {}),
        nextAction: exceptionAction(
          row,
          lines.some(
            (line) =>
              line.line.lineKey === row.lineKey && line.reductionPending,
          ),
        ),
        createdAt: row.createdAt,
        ...(row.resolvedByUserId === undefined
          ? {}
          : { resolvedBy: await who(row.resolvedByUserId) }),
        ...(row.resolvedAt === undefined ? {} : { resolvedAt: row.resolvedAt }),
        ...(row.resolutionNote === undefined
          ? {}
          : { resolutionNote: row.resolutionNote }),
      })),
    ),
  };
}

/**
 * Issued orders in the given receiving states at destinations the member
 * reaches, most recently changed first.
 */
export async function issuedOrders(
  ctx: TenantFunctionContext,
  statuses: readonly Order["receivingStatus"][],
  limit: number,
) {
  const { rows: found, complete } = await scopedRows(ctx, (destination) =>
    Promise.all([
      ...statuses.map((status) =>
        destination === undefined
          ? ctx.tenantDb
              .byIndex<Order>(
                "procurementOrders",
                "by_orgId_receivingStatus_updatedAt",
                [{ field: "receivingStatus", value: status }],
              )
              .take(limit + 1, "desc")
          : ctx.tenantDb
              .byIndex<Order>(
                "procurementOrders",
                "by_orgId_destinationWarehouseId_receivingStatus_updatedAt",
                [
                  { field: "destinationWarehouseId", value: destination },
                  { field: "receivingStatus", value: status },
                ],
              )
              .take(limit + 1, "desc"),
      ),
    ]).then((batches) => batches.flat()),
  );
  // Orders issued before receiving was deployed have no receipt activity yet.
  const reach = destinationAccess(ctx);
  const legacy = await ctx.tenantDb
    .byIndex<Order>(
      "procurementOrders",
      "by_orgId_receivingStatus_issuedRevision",
      [{ field: "receivingStatus", missing: true, value: undefined }],
      { field: "issuedRevision", lower: { inclusive: true, value: 1 } },
    )
    .take(limit + 1, "desc");
  const reachable = await Promise.all(
    legacy.map(async (row) =>
      (await reach(row.destinationWarehouseId)) ? row : null,
    ),
  );
  const rows = [...found, ...reachable.filter((row) => row !== null)].sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
  return {
    rows: rows.slice(0, limit),
    isDone: complete && legacy.length <= limit && rows.length <= limit,
  };
}
