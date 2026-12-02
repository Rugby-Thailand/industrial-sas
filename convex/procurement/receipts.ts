import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { internalMutation } from "../_generated/server";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  applyHoldings,
  committedUnits,
  holdingUnits,
  type HoldingChange,
} from "../model/procurement/orders";
import {
  RECEIVING_LIMITS,
  netShares,
  routeReceiptLine,
  splitOutstanding,
  splitReversal,
  type ExceptionReason,
  type Share,
} from "../model/procurement/receiving";
import { routingKey } from "../model/procurement/requests";
import { ok, type Result } from "../model/result";
import { reachable, scopedQueue } from "./destinations";
import { isCalendarDate, loadDemand, text, writeBalances } from "./orders";
import {
  activeAllocations,
  amendmentPending,
  canTakeOverException,
  describeReceiving,
  exceptionAction,
  exceptionNextAction,
  issuedLines,
  issuedOrders,
  loadIssuedRevision,
  orderEvents,
  orderExceptions,
  receiptOf,
  receivingDetail,
  receivingProgress,
  receivingVersionOf,
  refreshReceiving,
  type IssuedLine,
  type ReceivingEvent,
  type ReceivingException,
} from "./receiving";
import {
  BUYER,
  RECEIVER,
  RELEASER,
  commandOutcome,
  nameReader,
  refuse,
  runCommand,
  type Refusal,
} from "./shared";
import { exceptionReason, receivingStatus } from "./schema";

/*
 * Receipt verification for issued orders. Receivers record dated receipts
 * and corrections (`procurement.receipt.record`); the order's releaser
 * cancels outstanding quantity (`procurement.order.release`); the buyer
 * resolves review exceptions (`procurement.sourcing.manage`), and another
 * buyer takes over one whose owner can no longer. Every event is checked
 * against the currently issued revision, the actor's warehouse scope and
 * the allocations' outstanding balances before its first write, and none
 * touches finished goods or stock. A delivery reference is recorded once
 * per order unless the receiver confirms a separate delivery, so a renewed
 * client request ID cannot repeat a receipt.
 */

type Order = Doc<"procurementOrders">;
type Allocation = Doc<"procurementAllocations">;

const LIST_LIMIT = 50;
/** A receipt may be dated in any timezone's today, never later. */
const LATEST_TIMEZONE_MS = 14 * 60 * 60_000;

const orderTarget = {
  table: "procurementOrders",
  id: ({ orderId }: { orderId: string }) => orderId,
} as const;

const receiverReason = v.union(
  v.literal("DAMAGED"),
  v.literal("EXCESS"),
  v.literal("WRONG_ITEM"),
);

/**
 * The order the event is aimed at, issued and still at the expected
 * revision and, when given, at the receiving balance version the command
 * was opened with: a renewed request ID cannot repeat a change made since.
 */
async function issuedOrder(
  ctx: TenantFunctionContext,
  orderId: string,
  expectedIssuedRevision: number,
  expectedVersion?: number,
): Promise<
  Result<
    {
      order: Order;
      lines: readonly IssuedLine[];
      events: readonly ReceivingEvent[];
    },
    Refusal
  >
> {
  const order = await reachable(
    ctx,
    await ctx.tenantDb.get<Order>("procurementOrders", orderId),
  );
  if (order === null) return refuse("NOT_FOUND");
  if (order.status === "CANCELED") return refuse("ORDER_CANCELED");
  if (order.issuedRevision === undefined) return refuse("NOT_ISSUED");
  if (
    order.issuedRevision !== expectedIssuedRevision ||
    (expectedVersion !== undefined &&
      receivingVersionOf(order) !== expectedVersion)
  )
    return refuse("STALE_REVISION");
  const [revision, allocations, events] = await Promise.all([
    loadIssuedRevision(ctx, order),
    activeAllocations(ctx, order._id),
    orderEvents(ctx, order._id),
  ]);
  if (revision === null) return refuse("NOT_FOUND");
  return ok({ order, lines: issuedLines(revision, allocations), events });
}

/** Distinct order lines named by a command, each issued, in input order. */
function namedLines<Line extends { readonly lineKey: string }>(
  input: readonly Line[],
  lines: readonly IssuedLine[],
): Result<
  readonly { input: Line; issued: IssuedLine; field: string }[],
  Refusal
> {
  if (input.length === 0 || input.length > lines.length)
    return refuse("FIELD_INVALID", "lines");
  const seen = new Set<string>();
  const named = [];
  for (const [index, row] of input.entries()) {
    const field = `lines.${index}`;
    const issued = lines.find((line) => line.line.lineKey === row.lineKey);
    if (issued === undefined || seen.has(row.lineKey))
      return refuse("FIELD_INVALID", field);
    seen.add(row.lineKey);
    named.push({ input: row, issued, field });
  }
  return ok(named);
}

const allocationsOf = (lines: readonly IssuedLine[]) =>
  new Map<string, Allocation>(
    lines.flatMap((line) => line.allocations.map((row) => [row._id, row])),
  );

/** Book signed accepted units to the allocations they were split across. */
async function bookReceived(
  ctx: TenantFunctionContext,
  allocations: ReadonlyMap<string, Allocation>,
  shares: readonly Share[],
  now: number,
) {
  for (const share of shares) {
    const row = allocations.get(share.allocationId)!;
    await ctx.tenantDb.patch("procurementAllocations", row._id, {
      receivedUnits: receiptOf(row).receivedUnits + share.units,
      updatedAt: now,
    });
  }
}

const durableReplay =
  (ctx: TenantFunctionContext, requestId: string) => async () => {
    const event = await ctx.tenantDb
      .byIndex<ReceivingEvent>(
        "procurementReceivingEvents",
        "by_orgId_creationRequestId",
        [{ field: "creationRequestId", value: requestId }],
      )
      .unique();
    return event?.creationRequestHash === undefined
      ? null
      : {
          id: event._id,
          actorUserId: event.recordedByUserId,
          hash: event.creationRequestHash,
        };
  };

function note(value: string | undefined, required: boolean) {
  return text(value, "note", RECEIVING_LIMITS.note, required);
}

/* Queries --------------------------------------------------------------- */

/** Issued orders still being received, most recently changed first. */
export const listReceiving = queryWithOrg({
  ...RECEIVER,
  target: { table: "procurementOrders" },
  args: {
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    items: v.array(
      v.object({
        orderId: v.string(),
        number: v.string(),
        supplierName: v.string(),
        destination: v.string(),
        issuedRevision: v.number(),
        receivingStatus,
        amendmentPending: v.boolean(),
        updatedAt: v.number(),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.optional(v.string()),
  }),
  handler: async (ctx, { cursor, limit }) => {
    const { rows, isDone, continueCursor } = await issuedOrders(
      ctx,
      ["AWAITING", "PARTIAL"],
      limit ?? LIST_LIMIT,
      cursor,
    );
    return {
      items: rows.map((row) => ({
        orderId: row._id,
        number: row.number,
        supplierName: row.supplierName,
        destination: row.destination,
        issuedRevision: row.issuedRevision!,
        receivingStatus: row.receivingStatus ?? ("AWAITING" as const),
        amendmentPending: amendmentPending(row),
        updatedAt: row.updatedAt,
      })),
      isDone,
      ...(continueCursor === undefined ? {} : { continueCursor }),
    };
  },
});

/** One issued order's lines, receipts and exceptions for its receiver. */
export const get = queryWithOrg({
  ...RECEIVER,
  target: orderTarget,
  args: { orderId: v.string() },
  returns: v.union(v.null(), receivingDetail),
  handler: async (ctx, { orderId }) => {
    const order = await reachable(
      ctx,
      await ctx.tenantDb.get<Order>("procurementOrders", orderId),
    );
    return order === null ? null : await describeReceiving(ctx, order);
  },
});

/**
 * The viewer's unresolved review exceptions and those they may take over,
 * oldest first, with owner and next action, at destinations they reach.
 */
export const listExceptions = queryWithOrg({
  ...BUYER,
  target: { table: "procurementReceivingExceptions" },
  args: {},
  returns: v.object({
    items: v.array(
      v.object({
        exceptionId: v.string(),
        orderId: v.string(),
        orderNumber: v.string(),
        lineKey: v.string(),
        description: v.string(),
        unit: v.string(),
        quantityScale: v.number(),
        reason: exceptionReason,
        units: v.number(),
        owner: v.object({ userId: v.string(), name: v.string() }),
        nextAction: exceptionNextAction,
        createdAt: v.number(),
      }),
    ),
    isDone: v.boolean(),
  }),
  handler: async (ctx) => {
    const actor = ctx.tenant.actor._id;
    const takeover = canTakeOverException(ctx);
    const table = "procurementReceivingExceptions";
    const open = { field: "state", value: "OPEN" } as const;
    // Scope applies at the index and takeover eligibility before the
    // bound, so exceptions elsewhere never hide one the viewer may resolve.
    const [owned, others] = await Promise.all([
      scopedQueue<ReceivingException>(
        ctx,
        (destination) =>
          destination === undefined
            ? {
                table,
                index: "by_orgId_ownerUserId_state_createdAt",
                equality: [{ field: "ownerUserId", value: actor }, open],
                field: "createdAt",
              }
            : {
                table,
                index:
                  "by_orgId_ownerUserId_destinationWarehouseId_state_createdAt",
                equality: [
                  { field: "ownerUserId", value: actor },
                  { field: "destinationWarehouseId", value: destination },
                  open,
                ],
                field: "createdAt",
              },
        async () => true,
        LIST_LIMIT + 1,
      ),
      scopedQueue<ReceivingException>(
        ctx,
        (destination) =>
          destination === undefined
            ? {
                table,
                index: "by_orgId_state_createdAt",
                equality: [open],
                field: "createdAt",
              }
            : {
                table,
                index: "by_orgId_destinationWarehouseId_state_createdAt",
                equality: [
                  { field: "destinationWarehouseId", value: destination },
                  open,
                ],
                field: "createdAt",
              },
        // Never the viewer's own: those are read above.
        takeover,
        LIST_LIMIT + 1,
      ),
    ]);
    const rows = [...owned.rows, ...others.rows].sort(
      (a, b) => a.createdAt - b.createdAt,
    );
    const names = nameReader(ctx);
    const reductions = new Map<string, Promise<ReadonlySet<string>>>();
    const reducedLines = async (orderId: string) => {
      const order = await ctx.tenantDb.get<Order>("procurementOrders", orderId);
      if (order === null || !amendmentPending(order)) return new Set<string>();
      const allocations = await activeAllocations(ctx, orderId);
      return new Set(
        allocations
          .filter((row) => row.draftUnits < committedUnits(row))
          .map((row) => row.orderLineKey),
      );
    };
    const items = await Promise.all(
      rows.slice(0, LIST_LIMIT).map(async (row) => {
        if (row.reason === "AMENDMENT_PENDING" && !reductions.has(row.orderId))
          reductions.set(row.orderId, reducedLines(row.orderId));
        const reduced = await reductions.get(row.orderId);
        return {
          exceptionId: row._id,
          orderId: row.orderId,
          orderNumber: row.orderNumber,
          lineKey: row.lineKey,
          description: row.description,
          unit: row.unit,
          quantityScale: row.quantityScale,
          reason: row.reason,
          units: row.units,
          owner: {
            userId: row.ownerUserId,
            name: await names(row.ownerUserId),
          },
          nextAction: exceptionAction(row, reduced?.has(row.lineKey) ?? false),
          createdAt: row.createdAt,
        };
      }),
    );
    return {
      items,
      isDone: owned.complete && others.complete && rows.length <= LIST_LIMIT,
    };
  },
});

/* Commands -------------------------------------------------------------- */

/**
 * Record a dated delivery or service acceptance against the issued
 * revision. Accepted units must fit each line's outstanding balance and are
 * counted once; damaged, excess and wrong items, and receipts on a line a
 * pending amendment reduces, are held as review exceptions. A delivery
 * reference the order already recorded is refused as a duplicate unless
 * `separateDelivery` confirms another delivery under the same reference.
 * That confirmation names the receiving version the receiver reviewed, so
 * a second identical confirmation is refused as stale rather than booked.
 */
export const record = mutationWithOrg({
  ...RECEIVER,
  target: orderTarget,
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedIssuedRevision: v.number(),
    receivedOn: v.string(),
    deliveryReference: v.string(),
    separateDelivery: v.optional(v.boolean()),
    /** The receiving version reviewed; required with `separateDelivery`. */
    expectedVersion: v.optional(v.number()),
    note: v.optional(v.string()),
    lines: v.array(
      v.object({
        lineKey: v.string(),
        acceptedUnits: v.number(),
        service: v.optional(v.boolean()),
        exceptionUnits: v.optional(v.number()),
        exceptionReason: v.optional(receiverReason),
      }),
    ),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.receipt.record",
        requestId,
        table: "procurementReceivingEvents",
        fingerprint: input,
        findDurableReplay: durableReplay(ctx, requestId),
      },
      async (audit, fingerprint) => {
        if (
          input.separateDelivery === true &&
          input.expectedVersion === undefined
        )
          return refuse("FIELD_INVALID", "expectedVersion");
        const current = await issuedOrder(
          ctx,
          input.orderId,
          input.expectedIssuedRevision,
          input.expectedVersion,
        );
        if (!current.ok) return current;
        const { order, lines, events } = current.value;
        if (events.length >= RECEIVING_LIMITS.events)
          return refuse("RECEIVING_LIMIT");
        const now = Date.now();
        const latest = new Date(now + LATEST_TIMEZONE_MS)
          .toISOString()
          .slice(0, 10);
        if (!isCalendarDate(input.receivedOn) || input.receivedOn > latest)
          return refuse("FIELD_INVALID", "receivedOn");
        const reference = text(
          input.deliveryReference,
          "deliveryReference",
          RECEIVING_LIMITS.reference,
          true,
        );
        if (!reference.ok) return reference;
        const deliveryKey = routingKey(reference.value!);
        // Business uniqueness, independent of request replay.
        if (
          input.separateDelivery !== true &&
          (await ctx.tenantDb
            .byIndex<ReceivingEvent>(
              "procurementReceivingEvents",
              "by_orgId_orderId_deliveryKey",
              [
                { field: "orderId", value: order._id },
                { field: "deliveryKey", value: deliveryKey },
              ],
            )
            .first()) !== null
        )
          return refuse("DUPLICATE_DELIVERY", "deliveryReference");
        const remark = note(input.note, false);
        if (!remark.ok) return remark;
        const named = namedLines(input.lines, lines);
        if (!named.ok) return named;
        const booked = [];
        const held: {
          line: IssuedLine["line"];
          reason: ExceptionReason;
          units: number;
          service?: true;
        }[] = [];
        for (const { input: row, issued, field } of named.value) {
          const routed = routeReceiptLine(row, {
            outstandingUnits:
              issued.balance.issuedUnits -
              issued.balance.acceptedUnits -
              issued.balance.canceledUnits,
            reductionPending: issued.reductionPending,
          });
          if (!routed.ok) return refuse(routed.error, field);
          const split =
            routed.value.accepted === 0
              ? []
              : splitOutstanding(
                  issued.allocations.map(receiptOf),
                  routed.value.accepted,
                  "FIRST",
                );
          if (split === null) return refuse("OVER_RECEIPT", field);
          booked.push({
            lineKey: row.lineKey,
            units: routed.value.accepted,
            ...(row.service === true && routed.value.accepted > 0
              ? { service: true }
              : {}),
            split: split as Share[],
          });
          for (const exception of routed.value.exceptions)
            held.push({
              line: issued.line,
              ...exception,
              ...(exception.reason === "AMENDMENT_PENDING" &&
              row.service === true
                ? { service: true as const }
                : {}),
            });
        }
        if (
          held.length > 0 &&
          (await orderExceptions(ctx, order._id)).length + held.length >
            RECEIVING_LIMITS.exceptions
        )
          return refuse("RECEIVING_LIMIT");

        const actor = ctx.tenant.actor._id;
        const eventId = (await ctx.tenantDb.insert(
          "procurementReceivingEvents",
          {
            orderId: order._id,
            kind: "RECEIPT" as const,
            issuedRevision: order.issuedRevision!,
            receivedOn: input.receivedOn,
            deliveryReference: reference.value!,
            deliveryKey,
            ...(remark.value === undefined ? {} : { note: remark.value }),
            lines: booked.map((line) => ({
              ...line,
              split: line.split.map((share) => ({
                allocationId:
                  share.allocationId as Id<"procurementAllocations">,
                units: share.units,
              })),
            })),
            creationRequestId: requestId,
            creationRequestHash: fingerprint,
            recordedAt: now,
            recordedByUserId: actor,
          },
        )) as Id<"procurementReceivingEvents">;
        await bookReceived(
          ctx,
          allocationsOf(lines),
          booked.flatMap((line) => line.split),
          now,
        );
        for (const { line, reason, units, service } of held)
          await ctx.tenantDb.insert("procurementReceivingExceptions", {
            orderId: order._id,
            orderNumber: order.number,
            destinationWarehouseId: order.destinationWarehouseId,
            eventId,
            lineKey: line.lineKey,
            description: line.description,
            unit: line.unit,
            quantityScale: line.quantityScale,
            issuedRevision: order.issuedRevision!,
            reason,
            units,
            ...(service === true ? { service } : {}),
            state: "OPEN" as const,
            ownerUserId: order.buyerUserId,
            createdAt: now,
          });
        await refreshReceiving(ctx, order._id);
        await audit(eventId, ["lines", "receivedUnits"]);
        return ok(eventId);
      },
    ),
});

/**
 * Append a linked correction to a receipt; the original is never edited. A
 * negative change reverses units from the allocations the receipt booked,
 * latest first, and reopens receiving when it restores a balance.
 */
export const correct = mutationWithOrg({
  ...RECEIVER,
  target: orderTarget,
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedIssuedRevision: v.number(),
    expectedVersion: v.number(),
    eventId: v.string(),
    note: v.string(),
    lines: v.array(v.object({ lineKey: v.string(), deltaUnits: v.number() })),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.receipt.correct",
        requestId,
        table: "procurementReceivingEvents",
        fingerprint: input,
        findDurableReplay: durableReplay(ctx, requestId),
      },
      async (audit, fingerprint) => {
        const current = await issuedOrder(
          ctx,
          input.orderId,
          input.expectedIssuedRevision,
          input.expectedVersion,
        );
        if (!current.ok) return current;
        const { order, lines, events } = current.value;
        if (events.length >= RECEIVING_LIMITS.events)
          return refuse("RECEIVING_LIMIT");
        const receipt = events.find((row) => row._id === input.eventId);
        if (receipt === undefined) return refuse("NOT_FOUND", "eventId");
        if (receipt.kind !== "RECEIPT")
          return refuse("NOT_CORRECTABLE", "eventId");
        const reason = note(input.note, true);
        if (!reason.ok) return reason;
        const named = namedLines(input.lines, lines);
        if (!named.ok) return named;
        const corrections = events.filter(
          (row) => row.correctsEventId === receipt._id,
        );
        const booked = [];
        for (const { input: row, issued, field } of named.value) {
          const original = receipt.lines.find(
            (line) => line.lineKey === row.lineKey,
          );
          if (
            original === undefined ||
            !Number.isSafeInteger(row.deltaUnits) ||
            row.deltaUnits === 0
          )
            return refuse("FIELD_INVALID", field);
          if (original.units === 0) return refuse("NOT_CORRECTABLE", field);
          let split: readonly Share[] | null;
          if (row.deltaUnits < 0) {
            const net = netShares([
              original.split,
              ...corrections.flatMap((event) =>
                event.lines
                  .filter((line) => line.lineKey === row.lineKey)
                  .map((line) => line.split),
              ),
            ]);
            split = splitReversal(net, -row.deltaUnits);
            if (split === null) return refuse("OVER_CORRECTION", field);
          } else {
            if (issued.reductionPending)
              return refuse("AMENDMENT_PENDING", field);
            split = splitOutstanding(
              issued.allocations.map(receiptOf),
              row.deltaUnits,
              "FIRST",
            );
            if (split === null) return refuse("OVER_RECEIPT", field);
          }
          booked.push({ lineKey: row.lineKey, units: row.deltaUnits, split });
        }
        const now = Date.now();
        const eventId = (await ctx.tenantDb.insert(
          "procurementReceivingEvents",
          {
            orderId: order._id,
            kind: "CORRECTION" as const,
            issuedRevision: order.issuedRevision!,
            ...(receipt.receivedOn === undefined
              ? {}
              : { receivedOn: receipt.receivedOn }),
            note: reason.value!,
            correctsEventId: receipt._id,
            lines: booked.map((line) => ({
              lineKey: line.lineKey,
              units: line.units,
              split: line.split.map((share) => ({
                allocationId:
                  share.allocationId as Id<"procurementAllocations">,
                units: share.units,
              })),
            })),
            creationRequestId: requestId,
            creationRequestHash: fingerprint,
            recordedAt: now,
            recordedByUserId: ctx.tenant.actor._id,
          },
        )) as Id<"procurementReceivingEvents">;
        await bookReceived(
          ctx,
          allocationsOf(lines),
          booked.flatMap((line) => line.split),
          now,
        );
        await refreshReceiving(ctx, order._id);
        await audit(eventId, ["lines", "receivedUnits"]);
        return ok(eventId);
      },
    ),
});

/**
 * Cancel outstanding (unreceived) issued quantity, latest source first. The
 * canceled demand returns to the buying queue once when it is still
 * needed; otherwise it is recorded as canceled on its request. The command
 * names the receiving version it was opened with, so resubmitting from the
 * same observed balance under a renewed request ID is refused as stale.
 */
export const cancelOutstanding = mutationWithOrg({
  ...RELEASER,
  target: orderTarget,
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedIssuedRevision: v.number(),
    expectedVersion: v.number(),
    reason: v.string(),
    stillNeeded: v.boolean(),
    lines: v.array(v.object({ lineKey: v.string(), units: v.number() })),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.receipt.cancelOutstanding",
        requestId,
        table: "procurementReceivingEvents",
        fingerprint: input,
        findDurableReplay: durableReplay(ctx, requestId),
      },
      async (audit, fingerprint) => {
        const current = await issuedOrder(
          ctx,
          input.orderId,
          input.expectedIssuedRevision,
          input.expectedVersion,
        );
        if (!current.ok) return current;
        const { order, lines, events } = current.value;
        if (events.length >= RECEIVING_LIMITS.events)
          return refuse("RECEIVING_LIMIT");
        if (amendmentPending(order)) return refuse("AMENDMENT_PENDING");
        const reason = text(
          input.reason,
          "reason",
          RECEIVING_LIMITS.note,
          true,
        );
        if (!reason.ok) return reason;
        const named = namedLines(input.lines, lines);
        if (!named.ok) return named;
        const allocations = allocationsOf(lines);
        const booked = [];
        const changes: HoldingChange[] = [];
        for (const { input: row, issued, field } of named.value) {
          const split = splitOutstanding(
            issued.allocations.map(receiptOf),
            row.units,
            "LAST",
          );
          if (split === null) return refuse("NOT_OUTSTANDING", field);
          for (const share of split) {
            const allocation = allocations.get(share.allocationId)!;
            changes.push({
              demandId: allocation.demandId,
              before: holdingUnits(allocation),
              after: committedUnits(allocation) - share.units,
            });
          }
          booked.push({ lineKey: row.lineKey, units: row.units, split });
        }
        const demand = await loadDemand(
          ctx,
          changes.map((change) => change.demandId),
        );
        const held = applyHoldings(demand, changes);
        if (!held.ok) return refuse("INSUFFICIENT_QUANTITY");

        const now = Date.now();
        const withdrawn = new Map<string, number>();
        for (const share of booked.flatMap((line) => line.split)) {
          const allocation = allocations.get(share.allocationId)!;
          withdrawn.set(
            allocation.demandId,
            (withdrawn.get(allocation.demandId) ?? 0) + share.units,
          );
          await ctx.tenantDb.patch("procurementAllocations", allocation._id, {
            draftUnits: committedUnits(allocation) - share.units,
            canceledUnits: receiptOf(allocation).canceledUnits + share.units,
            updatedAt: now,
          });
        }
        await writeBalances(
          ctx,
          demand,
          held.value,
          new Map([...withdrawn].map(([id, units]) => [id, -units])),
          input.stillNeeded ? new Map() : withdrawn,
        );
        const eventId = (await ctx.tenantDb.insert(
          "procurementReceivingEvents",
          {
            orderId: order._id,
            kind: "CANCELLATION" as const,
            issuedRevision: order.issuedRevision!,
            note: reason.value!,
            stillNeeded: input.stillNeeded,
            lines: booked.map((line) => ({
              lineKey: line.lineKey,
              units: line.units,
              split: line.split.map((share) => ({
                allocationId:
                  share.allocationId as Id<"procurementAllocations">,
                units: share.units,
              })),
            })),
            creationRequestId: requestId,
            creationRequestHash: fingerprint,
            recordedAt: now,
            recordedByUserId: ctx.tenant.actor._id,
          },
        )) as Id<"procurementReceivingEvents">;
        await ctx.tenantDb.patch("procurementOrders", order._id, {
          commandVersion: (order.commandVersion ?? order.revision) + 1,
          updatedAt: now,
        });
        await refreshReceiving(ctx, order._id);
        await audit(eventId, ["lines", "canceledUnits"]);
        return ok(eventId);
      },
    ),
});

/**
 * Resolve a review exception: accept its units into the receipt (still
 * within the outstanding balance of the issued revision) or record that
 * they were returned to the supplier and are not counted. A buyer resolving
 * an exception whose owner can no longer manage sourcing takes it over,
 * and the audit records the change of owner.
 */
export const resolveException = mutationWithOrg({
  ...BUYER,
  target: {
    table: "procurementReceivingExceptions",
    id: ({ exceptionId }: { exceptionId: string }) => exceptionId,
  },
  args: {
    requestId: v.string(),
    exceptionId: v.string(),
    expectedIssuedRevision: v.number(),
    expectedVersion: v.number(),
    resolution: v.union(v.literal("ACCEPT"), v.literal("RETURN")),
    note: v.string(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.receipt.resolveException",
        requestId,
        table: "procurementReceivingExceptions",
        fingerprint: input,
        findDurableReplay: async () => {
          const row = await ctx.tenantDb
            .byIndex<ReceivingException>(
              "procurementReceivingExceptions",
              "by_orgId_resolutionRequestId",
              [{ field: "resolutionRequestId", value: requestId }],
            )
            .unique();
          return row?.resolutionRequestHash === undefined ||
            row.resolvedByUserId === undefined
            ? null
            : {
                id: row._id,
                actorUserId: row.resolvedByUserId,
                hash: row.resolutionRequestHash,
              };
        },
      },
      async (audit, fingerprint) => {
        const exception = await ctx.tenantDb.get<ReceivingException>(
          "procurementReceivingExceptions",
          input.exceptionId,
        );
        const takeover =
          exception !== null && (await canTakeOverException(ctx)(exception));
        if (
          exception === null ||
          (exception.ownerUserId !== ctx.tenant.actor._id && !takeover)
        )
          return refuse("NOT_FOUND");
        const current = await issuedOrder(
          ctx,
          exception.orderId,
          input.expectedIssuedRevision,
          input.expectedVersion,
        );
        if (!current.ok) return current;
        if (exception.state !== "OPEN") return refuse("ALREADY_RESOLVED");
        const reason = note(input.note, true);
        if (!reason.ok) return reason;
        const { order, lines, events } = current.value;
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        let acceptedEventId: Id<"procurementReceivingEvents"> | undefined;
        if (input.resolution === "ACCEPT") {
          if (events.length >= RECEIVING_LIMITS.events)
            return refuse("RECEIVING_LIMIT");
          const issued = lines.find(
            (line) => line.line.lineKey === exception.lineKey,
          );
          if (issued === undefined) return refuse("NOT_FOUND");
          if (issued.reductionPending) return refuse("AMENDMENT_PENDING");
          const split = splitOutstanding(
            issued.allocations.map(receiptOf),
            exception.units,
            "FIRST",
          );
          if (split === null) return refuse("OVER_RECEIPT");
          if (await durableReplay(ctx, requestId)())
            return refuse("REQUEST_ARGUMENT_CONFLICT");
          const receipt = events.find((row) => row._id === exception.eventId);
          acceptedEventId = (await ctx.tenantDb.insert(
            "procurementReceivingEvents",
            {
              orderId: order._id,
              kind: "RECEIPT" as const,
              issuedRevision: order.issuedRevision!,
              ...(receipt?.receivedOn === undefined
                ? {}
                : { receivedOn: receipt.receivedOn }),
              note: reason.value!,
              exceptionId: exception._id,
              lines: [
                {
                  lineKey: exception.lineKey,
                  units: exception.units,
                  ...(exception.service === true ? { service: true } : {}),
                  split: split.map((share) => ({
                    allocationId:
                      share.allocationId as Id<"procurementAllocations">,
                    units: share.units,
                  })),
                },
              ],
              creationRequestId: requestId,
              creationRequestHash: fingerprint,
              recordedAt: now,
              recordedByUserId: actor,
            },
          )) as Id<"procurementReceivingEvents">;
          await bookReceived(ctx, allocationsOf(lines), split, now);
        }
        await ctx.tenantDb.patch(
          "procurementReceivingExceptions",
          exception._id,
          {
            state:
              input.resolution === "ACCEPT"
                ? ("ACCEPTED" as const)
                : ("RETURNED" as const),
            resolvedAt: now,
            resolvedByUserId: actor,
            resolutionNote: reason.value!,
            resolutionRequestId: requestId,
            resolutionRequestHash: fingerprint,
            ...(acceptedEventId === undefined ? {} : { acceptedEventId }),
            ...(takeover ? { ownerUserId: actor } : {}),
          },
        );
        await refreshReceiving(ctx, order._id);
        await audit(exception._id, [
          "state",
          ...(takeover ? ["ownerUserId"] : []),
        ]);
        return ok(exception._id);
      },
    ),
});

/**
 * Populate `receivingStatus` for legacy issued orders that were issued before
 * receiving tracking existed so scoped receiving and Finance queries use the
 * `updatedAt`-ordered indexes directly.
 */
export const backfillLegacyReceivingStatus = internalMutation({
  args: {
    orgId: v.id("organizations"),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    updated: v.number(),
    isDone: v.boolean(),
  }),
  handler: async (raw, { orgId, batchSize }) => {
    const limit = Math.max(1, Math.min(Math.floor(batchSize ?? 10), 20));
    const requestId = "backfill-legacy-receiving-status";
    const store = {
      tenantDb: createTenantDocumentAccess(
        { orgId, requestId },
        createMutationTenantStorage(raw, requestId),
      ),
    };
    const rows = await raw.db
      .query("procurementOrders")
      .withIndex("by_orgId_receivingStatus_issuedRevision", (q) =>
        q
          .eq("orgId", orgId)
          .eq("receivingStatus", undefined)
          .gte("issuedRevision", 1),
      )
      .take(limit + 1);
    const page = rows.slice(0, limit);
    let updated = 0;
    for (const row of page) {
      if (row.issuedRevision === undefined || row.receivingStatus !== undefined)
        continue;
      await raw.db.patch(row._id, {
        receivingStatus: await receivingProgress(store, row),
        receivingVersion: row.receivingVersion ?? 0,
      });
      updated += 1;
    }
    return {
      scanned: page.length,
      updated,
      isDone: rows.length <= limit,
    };
  },
});
