/**
 * Stock tells a customer's order that something of it was packed, sent or
 * changed. The order looks at it right after, in a change of its own, so the
 * work on the floor never waits for it and never fails because of it. Nothing
 * happens for a job or shipment without an order. Registers no functions.
 */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { changesOf, type RecordedChange } from "./recorder";

export async function tellOrders(
  ctx: TenantFunctionContext,
  orderIds: Iterable<Id<"salesOrders">>,
) {
  for (const orderId of new Set(orderIds))
    await ctx.scheduler?.runAfter(0, internal.sales.ordersKept.follow, {
      orgId: ctx.tenant.organization._id,
      orderId,
    });
}

/** The orders whose boxes from stock were booked, freed or sent. */
export const ordersSent = (changes: readonly RecordedChange[]) =>
  changesOf<Doc<"stockShipments">>(changes, "stockShipments").flatMap(
    ({ after }) => after.orderId ?? [],
  );
