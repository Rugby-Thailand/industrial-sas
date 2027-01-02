/**
 * Stock tells a customer's order that something of it was packed, sent,
 * arrived or changed. The order looks at it right after, in a change of its
 * own, so the work on the floor never waits for it and never fails because of
 * it. Nothing happens for a job or shipment without an order. Registers no
 * functions.
 */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { ByCustomer } from "./byWhom";
import { arrivalRequired, customerIdOf } from "./customerFloor";
import { jobLinesOf, type JobId } from "./palletJobs";
import { changesOf, type RecordedChange } from "./recorder";

type Dispatch = Doc<"stockDispatches">;
type Job = Doc<"stockPackJobs">;
type Shipment = Doc<"stockShipments">;

export async function tellOrders(
  ctx: TenantFunctionContext & ByCustomer,
  orderIds: Iterable<Id<"salesOrders">>,
  /** Somebody gave this job another product: the order's history says it. */
  otherProduct?: Pick<Job, "number" | "productId">,
) {
  for (const orderId of new Set(orderIds))
    await ctx.scheduler?.runAfter(0, internal.sales.ordersClosing.follow, {
      orgId: ctx.tenant.organization._id,
      orderId,
      byUserId: ctx.tenant.actor._id,
      ...(ctx.byCustomer ? { byCustomer: true as const } : {}),
      ...(otherProduct ? { otherProduct } : {}),
    });
}

/** Nobody is asked any more about some trucks: in a warehouse, or a customer's. */
export const isArrivalLifted = (changes: readonly RecordedChange[]) =>
  changesOf<Doc<"stockSettings">>(changes, "stockSettings").some(
    ({ before, after }) =>
      before?.flow?.arrive === "must" && after.flow?.arrive !== "must",
  ) ||
  changesOf<Doc<"customers">>(changes, "customers").some(
    ({ before, after }) => before?.floor?.arrive && !after.floor?.arrive,
  );
/** Orders that only waited for a word about those trucks are over then. */
export const arrivalsNotAsked = async (ctx: TenantFunctionContext) => {
  await ctx.scheduler?.runAfter(
    0,
    internal.sales.ordersClosing.recheckArrivals,
    {
      orgId: ctx.tenant.organization._id,
      byUserId: ctx.tenant.actor._id,
    },
  );
};

/** The orders whose boxes from stock were booked, freed or sent. */
export const ordersSent = (changes: readonly RecordedChange[]) =>
  changesOf<Shipment>(changes, "stockShipments").flatMap(
    ({ after }) => after.orderId ?? [],
  );

/**
 * The orders of a truck of which somebody said now what arrived, or took that
 * back. Its boxes do not always change with that, so the jobs may not tell it.
 */
export async function ordersArrived(
  ctx: TenantFunctionContext,
  changes: readonly RecordedChange[],
): Promise<Id<"salesOrders">[]> {
  const jobs = new Set<JobId>();
  const shipments = new Set<Id<"stockShipments">>();
  for (const { before, after } of changesOf<Dispatch>(
    changes,
    "stockDispatches",
  ))
    if (
      before &&
      ((before.awaits === "must") !== (after.awaits === "must") ||
        Boolean(before.arrival) !== Boolean(after.arrival))
    ) {
      if (after.shipmentId) shipments.add(after.shipmentId);
      for (const { palletId } of after.pallets)
        for (const { jobId } of await jobLinesOf(ctx, palletId))
          jobs.add(jobId);
    }
  const found = await Promise.all([
    ...[...jobs].map((id) => ctx.tenantDb.getX<Job>("stockPackJobs", id)),
    ...[...shipments].map((id) =>
      ctx.tenantDb.getX<Shipment>("stockShipments", id),
    ),
  ]);
  return found.flatMap(({ orderId }) => orderId ?? []);
}

/** Until an order is over, what is made for it is for its customer alone. */
export const isUnfinished = async (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  orderId: Id<"salesOrders">,
) =>
  (await ctx.tenantDb.getX<Doc<"salesOrders">>("salesOrders", orderId))
    .group !== "DONE";

/** Trucks of one warehouse that wait for a word, the last ones that left. */
const MAX_WAITING = 100;

/**
 * Whether something of these jobs is on a truck of which somebody must say that
 * it arrived, and nobody did. For a job with more pallets than `arrivalReader`
 * looks at: this reads the trucks that wait, whosever they are. An older one
 * does not hold the order: when it says later that less arrived, the order
 * runs again.
 */
export async function isOnTheWay(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  customerId: Id<"customers">,
  jobs: readonly Pick<Job, "_id" | "warehouseId">[],
): Promise<boolean> {
  const isAsked = arrivalRequired(ctx);
  const own = new Set<string>(jobs.map(({ _id }) => _id));
  for (const warehouseId of new Set(jobs.map((one) => one.warehouseId))) {
    const waiting = await ctx.tenantDb
      .byIndex<Dispatch>(
        "stockDispatches",
        "by_orgId_warehouseId_awaits_sentAt",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "awaits", value: "must" },
        ],
      )
      .take(MAX_WAITING, "desc");
    for (const one of waiting)
      if (customerIdOf(one.to) === customerId && (await isAsked(one)))
        for (const { palletId } of one.pallets)
          if (
            (await jobLinesOf(ctx, palletId)).some(({ jobId }) =>
              own.has(jobId),
            )
          )
            return true;
  }
  return false;
}
