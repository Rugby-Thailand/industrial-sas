/**
 * An order is over when everything arrived. Stock tells the order when
 * something of it moved (`stock/ordersTold.ts`), and this looks at it then.
 * Nobody closes such an order, and nobody opens one again by hand: when a
 * truck is taken back or something did not arrive, it runs again by itself.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { mintRequestId } from "../lib/requestId";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { amountOf, GROUP } from "../model/sales/orders";
import { isOnTheWay } from "../stock";
import { readGoods } from "./ordersContent";
import { loadOrder, type OrderDone } from "./ordersShared";
import { readJobs } from "./ordersWork";

type Tenant = Pick<TenantFunctionContext, "tenantDb">;
type Job = Doc<"stockPackJobs">;

/** The jobs an order still has; those a change ended have no part in it. */
async function jobsOf(ctx: Tenant, orderId: Id<"salesOrders">) {
  const rows = (await readJobs(ctx, orderId)).filter(({ over }) => !over);
  return Promise.all(
    rows.map(async ({ line, jobId }) => ({
      line,
      job: await ctx.tenantDb.getX<Job>("stockPackJobs", jobId),
    })),
  );
}

/**
 * Everything that is made for the order left, as many as were ordered, and
 * where somebody has to say that a truck arrived they did. An item without a
 * job does not hold it back, because nothing says when that is done. An order
 * with only such items is closed by hand.
 */
export async function allArrived(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
  versionId: Id<"salesOrderVersions">,
): Promise<boolean> {
  const jobs = await jobsOf(ctx, orderId);
  if (
    jobs.length === 0 ||
    jobs.some(({ job }) => job.closedBecause !== "ALL_LEFT")
  )
    return false;
  const { lines } = await readGoods(ctx, versionId);
  const left = (no: number) =>
    jobs
      .filter(({ line }) => line === no)
      .reduce((sum, { job }) => sum + Math.round(job.left * 1_000), 0);
  return (
    lines.every(
      ({ no, make, quantity }) => !make || left(no) >= amountOf(quantity),
    ) &&
    !(await isOnTheWay(
      ctx,
      jobs.map(({ job }) => job),
    ))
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
      revision: order.revision + 1,
      updatedAt: now,
      updatedByUserId: actor,
    });
    await ctx.tenantDb.insert("salesOrderEvents", {
      orderId,
      versionNo: order.versionNo,
      kind,
      byUserId: actor,
      at: now,
    });
  };
  if (order.status === "RUNNING") {
    if (!(await allArrived(ctx, orderId, order.versionId))) return false;
    await save("CLOSED", "CLOSED");
    return true;
  }
  if (order.status !== "CLOSED") return false;
  const jobs = (await jobsOf(ctx, orderId)).map(({ job }) => job);
  if (
    jobs.some(({ status }) => status === "OPEN") ||
    (await isOnTheWay(ctx, jobs))
  ) {
    await save("RUNNING", "OPENED_AGAIN");
    return false;
  }
  return true;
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

/** Something of the order was packed, left, arrived or changed. */
export const follow = internalMutation({
  args: {
    // From the change that asked for it, never from a client.
    orgId: v.id("organizations"),
    orderId: v.id("salesOrders"),
    byUserId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, { orgId, orderId, byUserId }) => {
    await closeIfDone(tenantOf(ctx, orgId), orderId, {
      now: Date.now(),
      actor: byUserId,
    });
    return null;
  },
});

function tenantOf(ctx: MutationCtx, orgId: Id<"organizations">): Tenant {
  const requestId = mintRequestId();
  return {
    tenantDb: createTenantDocumentAccess(
      { orgId, requestId },
      createMutationTenantStorage(ctx, requestId),
    ),
  };
}
