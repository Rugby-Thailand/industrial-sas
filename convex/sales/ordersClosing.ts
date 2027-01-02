/**
 * An order is over when everything arrived. Stock tells the order when
 * something of it moved (`stock/ordersTold.ts`), and this looks at it then:
 * first if it is over, and else what waits ready for the customer
 * (`ordersKept.ts`). Nobody closes such an order, and nobody opens one again
 * by hand: when a truck is taken back or something did not arrive, it runs
 * again by itself.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { amountOf, GROUP } from "../model/sales/orders";
import { arrivalReader, isOnTheWay } from "../stock";
import { readGoods, shortText } from "./ordersContent";
import { endKept, lookAgain, tenantOf } from "./ordersKept";
import {
  isTracked,
  ofLine,
  sentOf,
  workNow,
  type OrderJob,
  type OrderWork,
} from "./ordersNow";
import {
  loadOrder,
  saveWaits,
  type Order,
  type OrderDone,
} from "./ordersShared";

type Tenant = Pick<TenantFunctionContext, "tenantDb" | "scheduler">;
/**
 * Only this order's shipments and the trucks that carried its own pieces. Jobs
 * with more pallets than that looks at are searched on the trucks that wait.
 */
async function isOut(
  ctx: Tenant,
  { customerId }: Pick<Order, "customerId">,
  { jobs, stock }: OrderWork,
) {
  if (stock.some(({ waiting }) => waiting)) return true;
  const read = arrivalReader(ctx);
  const large: OrderWork["jobs"][number]["job"][] = [];
  for (const { job } of jobs) {
    const { waiting, cut } = await read(job);
    if (waiting) return true;
    if (cut) large.push(job);
  }
  return large.length > 0 && (await isOnTheWay(ctx, customerId, large));
}
/** Something of it is still to be made, or stands here for them. */
const isMore = ({ jobs, stock }: OrderWork) =>
  jobs.some(({ job }) => job.status === "OPEN") ||
  stock.some(
    ({ shipment, here, fixed }) =>
      shipment.status !== "CANCELLED" && here + fixed > 0,
  );

/**
 * Everything that is made for the order or booked in stock left, as many as
 * were ordered, and where somebody has to say that a truck arrived they did.
 * An item without either does not hold it back, because nothing says when
 * that is done. An order with only such items is closed by hand.
 */
export async function allArrived(
  ctx: Tenant,
  order: Pick<Order, "_id" | "customerId">,
  versionId: Id<"salesOrderVersions">,
): Promise<boolean> {
  const work = await workNow(ctx, order._id);
  if (work.jobs.length + work.stock.length === 0 || isMore(work)) return false;
  const { lines } = await readGoods(ctx, versionId);
  const all = lines.map((line) => {
    const own = ofLine(work, line.no);
    return {
      tracked: isTracked(line, own),
      left: sentOf(own),
      amount: amountOf(line.quantity),
    };
  });
  return (
    all.some(({ left }) => left > 0) &&
    all.every(({ tracked, left, amount }) => !tracked || left >= amount) &&
    !(await isOut(ctx, order, work))
  );
}

/** Close it, or let it run again. True: it is closed now. */
export async function closeIfDone(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
  /** Whose step it was: the history names them. */
  {
    now,
    actor,
    byCustomer,
  }: {
    readonly now: number;
    readonly actor: Id<"users">;
    /** The customer's own, in LINE: the last truck arrived. */
    readonly byCustomer?: true | undefined;
  },
): Promise<boolean> {
  const order = await loadOrder(ctx, orderId);
  // While it is changed there may be more to come.
  if (!order?.versionId || order.change) return false;
  const save = async (
    status: "CLOSED" | "RUNNING",
    kind: "CLOSED" | "OPENED_AGAIN",
  ) => {
    await ctx.tenantDb.patch("salesOrders", orderId, {
      status,
      group: GROUP[status],
      closed:
        status === "CLOSED"
          ? { because: "ALL_ARRIVED" as const, at: now }
          : undefined,
      open: [],
      onlyWaits: undefined,
      revision: order.revision + 1,
      updatedAt: now,
      updatedByUserId: actor,
    });
    await saveWaits(ctx, orderId, [], now);
    await ctx.tenantDb.insert("salesOrderEvents", {
      orderId,
      versionNo: order.versionNo,
      kind,
      byUserId: actor,
      ...(byCustomer ? { byCustomer } : {}),
      at: now,
    });
  };
  if (order.status === "RUNNING") {
    if (!(await allArrived(ctx, order, order.versionId))) return false;
    await endKept(ctx, orderId);
    await save("CLOSED", "CLOSED");
    return true;
  }
  if (order.status !== "CLOSED") return false;
  const work = await workNow(ctx, orderId);
  // Who closed the rest by hand knew what was missing then.
  const stays =
    order.closed?.because === "REST_CLOSED"
      ? !isMore(work) && !(await isOut(ctx, order, work))
      : await allArrived(ctx, order, order.versionId);
  if (stays) return true;
  await save("RUNNING", "OPENED_AGAIN");
  return false;
}

/** What a change answers when the order may be over with it. */
export async function doneOrClosed(
  ctx: Tenant,
  done: OrderDone,
  change: Parameters<typeof closeIfDone>[2],
): Promise<OrderDone> {
  return (await closeIfDone(ctx, done.orderId, change))
    ? { ...done, status: "CLOSED", revision: done.revision + 1 }
    : done;
}

/** A line of the history: this job makes something else now. */
async function sayProduct(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
  { now, actor }: Parameters<typeof closeIfDone>[2],
  { number, productId }: Pick<OrderJob["job"], "number" | "productId">,
) {
  const [order, product] = await Promise.all([
    loadOrder(ctx, orderId),
    productId &&
      ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        productId,
      ),
  ]);
  if (!order || !product) return;
  await ctx.tenantDb.insert("salesOrderEvents", {
    orderId,
    versionNo: order.versionNo,
    kind: "JOBS_CHANGED",
    jobs: [number],
    item: shortText(product.name),
    byUserId: actor,
    at: now,
  });
}

/** Something of the order was packed, left, arrived or changed. */
export const follow = internalMutation({
  args: {
    // From the change that asked for it, never from a client.
    orgId: v.id("organizations"),
    orderId: v.id("salesOrders"),
    byUserId: v.id("users"),
    byCustomer: v.optional(v.literal(true)),
    /** They gave this job of it another product. */
    otherProduct: v.optional(
      v.object({
        number: v.string(),
        productId: v.optional(v.id("finishedGoodsProducts")),
      }),
    ),
  },
  returns: v.null(),
  handler: async (
    raw,
    { orgId, orderId, byUserId, byCustomer, otherProduct },
  ) => {
    const ctx = tenantOf(raw, orgId);
    const change = { now: Date.now(), actor: byUserId, byCustomer };
    if (otherProduct) await sayProduct(ctx, orderId, change, otherProduct);
    if (!(await closeIfDone(ctx, orderId, change)))
      await lookAgain(ctx, orderId, byUserId);
    return null;
  },
});

/** Orders of one page. */
const RECHECKED = 50;
/**
 * Nobody is asked any more whether some trucks arrived. Running orders that
 * only waited for that are over now.
 */
export const recheckArrivals = internalMutation({
  args: {
    orgId: v.id("organizations"),
    byUserId: v.id("users"),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (raw, { orgId, byUserId, cursor }) => {
    const { tenantDb } = tenantOf(raw, orgId);
    const found = await tenantDb
      .byIndex<Order>("salesOrders", "by_orgId_group_updatedAt", [
        { field: "group", value: "RUNNING" },
      ])
      .page({ limit: RECHECKED, cursor, order: "desc" });
    const { follow: look, recheckArrivals: next } =
      internal.sales.ordersClosing;
    for (const { _id: orderId } of found.page)
      await raw.scheduler.runAfter(0, look, { orgId, orderId, byUserId });
    if (!found.isDone)
      await raw.scheduler.runAfter(0, next, {
        orgId,
        byUserId,
        cursor: found.continueCursor,
      });
    return null;
  },
});
