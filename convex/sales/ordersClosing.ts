/**
 * An order is over when everything arrived. Stock tells the order when
 * something of it moved (`stock/ordersTold.ts`), and this looks at it then:
 * first if it is over, and else what waits ready for the customer
 * (`ordersKept.ts`). Nobody closes such an order, and nobody opens one again
 * by hand: when a truck is taken back or something did not arrive, it runs
 * again by itself.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { amountOf, GROUP } from "../model/sales/orders";
import { isOnTheWay } from "../stock";
import { stockNow, type OrderStock } from "./ordersChangeStock";
import { jobsNow, type OrderJob } from "./ordersChangeWork";
import { readGoods, shortText } from "./ordersContent";
import { endKept, lookAgain, tenantOf } from "./ordersKept";
import { amountIn } from "./ordersProgress";
import {
  loadOrder,
  saveWaits,
  type Order,
  type OrderDone,
} from "./ordersShared";

type Tenant = Pick<TenantFunctionContext, "tenantDb" | "scheduler">;
interface Parts {
  readonly jobs: readonly OrderJob[];
  readonly stock: readonly OrderStock[];
}
/** What an order still has; jobs a change ended have no part in it. */
const partsOf = async (
  ctx: Tenant,
  orderId: Id<"salesOrders">,
): Promise<Parts> => {
  const [jobs, stock] = await Promise.all([
    jobsNow(ctx, orderId),
    stockNow(ctx, orderId),
  ]);
  return { jobs, stock };
};
const isOut = (
  ctx: Tenant,
  { customerId }: Pick<Order, "customerId">,
  { jobs, stock }: Parts,
) =>
  isOnTheWay(
    ctx,
    customerId,
    jobs.map(({ job }) => job),
    stock.map(({ row }) => row),
  );
/** Something of it is still to be made, or stands here for them. */
const isMore = ({ jobs, stock }: Parts) =>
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
  const parts = await partsOf(ctx, order._id);
  const { jobs, stock } = parts;
  if (jobs.length + stock.length === 0 || isMore(parts)) return false;
  const { lines } = await readGoods(ctx, versionId);
  const all = lines.map(({ no, make, whenNeeded, quantity }) => {
    const own = jobs.filter(({ row }) => row.line === no);
    const booked = stock.filter(({ row }) => row.line === no);
    const left = [
      ...own.map(({ job }) => amountIn(job.left)),
      ...booked.map((one) => one.left),
    ].reduce((sum, one) => sum + one, 0);
    return {
      tracked:
        make !== undefined ||
        whenNeeded === true ||
        own.length + booked.length > 0,
      left,
      amount: amountOf(quantity),
    };
  });
  return (
    all.some(({ left }) => left > 0) &&
    all.every(({ tracked, left, amount }) => !tracked || left >= amount) &&
    !(await isOut(ctx, order, parts))
  );
}

/** Close it, or let it run again. True: it is closed now. */
export async function closeIfDone(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
  /** Whose step it was: the history names them. */
  { now, actor }: { readonly now: number; readonly actor: Id<"users"> },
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
  const parts = await partsOf(ctx, orderId);
  if (!isMore(parts) && !(await isOut(ctx, order, parts))) return true;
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
    /** They gave this job of it another product. */
    otherProduct: v.optional(
      v.object({
        number: v.string(),
        productId: v.optional(v.id("finishedGoodsProducts")),
      }),
    ),
  },
  returns: v.null(),
  handler: async (raw, { orgId, orderId, byUserId, otherProduct }) => {
    const ctx = tenantOf(raw, orgId);
    const change = { now: Date.now(), actor: byUserId };
    if (otherProduct) await sayProduct(ctx, orderId, change, otherProduct);
    if (!(await closeIfDone(ctx, orderId, change)))
      await lookAgain(ctx, orgId, orderId, byUserId);
    return null;
  },
});
