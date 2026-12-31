/**
 * The customer's order as a photo or a file. It shows prices, so only who may
 * see them opens it: it is not on the customer's page, and the Planner does
 * not hear of it.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  finishUpload,
  removeDocument,
  signDocuments,
  signedDocument,
  startUpload,
  uploadStarted,
} from "../customers";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { ok, type Result } from "../model/result";
import { ORDER_LIMITS as LIMITS, orderSeen } from "../model/sales/orders";
import {
  loadOrder,
  onOrder,
  orderCommandArgs,
  orderOutcome,
  orderRightsOf,
  runOrderCommand,
  type Order,
  type OrderChange,
  type OrderRefusal,
} from "./ordersShared";
import { refuse } from "./shared";

const DOCUMENT = "customerDocuments";
const orderId = v.id("salesOrders");
const documentId = v.id(DOCUMENT);

const readLinks = (ctx: TenantFunctionContext, id: Id<"salesOrders">) =>
  ctx.tenantDb
    .byIndex<Doc<"salesOrderFiles">>("salesOrderFiles", "by_orgId_orderId", [
      { field: "orderId", value: id },
    ])
    .all(LIMITS.files);

/** Only for somebody who may see a price. */
export async function readOrderFiles(
  ctx: TenantFunctionContext,
  id: Id<"salesOrders">,
) {
  const rows = await Promise.all(
    (await readLinks(ctx, id)).map(async (link) => ({
      link,
      document: await ctx.tenantDb.get<Doc<typeof DOCUMENT>>(
        DOCUMENT,
        link.documentId,
      ),
    })),
  );
  return rows.flatMap(({ link, document }) =>
    document?.state === "SALES" ? [{ link, document }] : [],
  );
}

/** An order that was dropped is only to look at. */
async function openOrder(
  ctx: TenantFunctionContext,
  id: Id<"salesOrders">,
): Promise<Result<Order, OrderRefusal>> {
  const order = await loadOrder(ctx, id);
  if (order === null) return refuse("NOT_FOUND");
  return order.status === "DROPPED" ? refuse("STEP_IS_OVER") : ok(order);
}

/** The first of two steps: send the file to `uploadUrl`, then `finish`. */
export const start = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: {
    orderId,
    title: v.string(),
    contentType: v.string(),
    size: v.number(),
  },
  returns: uploadStarted,
  handler: async (ctx, { orderId: id, ...file }) => {
    const order = await openOrder(ctx, id);
    if (!order.ok)
      return { status: "refused" as const, code: order.error.code };
    if ((await readLinks(ctx, id)).length >= LIMITS.files)
      return { status: "refused" as const, code: "TOO_MANY_FILES" };
    return await startUpload(ctx, {
      customerId: order.value.customerId,
      kind: "OTHER",
      onlySales: true,
      ...file,
    });
  },
});

/** Files count in neither number, so nobody's open page goes stale. */
const fileCommand = (
  ctx: TenantFunctionContext,
  operation: string,
  args: { readonly requestId: string; readonly orderId: Id<"salesOrders"> },
  run: (
    order: Order,
    change: OrderChange,
  ) => Promise<Result<unknown, OrderRefusal>>,
) =>
  runOrderCommand(
    ctx,
    { operation, args, fields: ["files"] },
    async (change) => {
      const order = await openOrder(ctx, args.orderId);
      if (!order.ok) return order;
      const done = await run(order.value, change);
      if (!done.ok) return done;
      const { _id, revision, answers, status, versionNo } = order.value;
      return ok({ orderId: _id, revision, answers, status, versionNo });
    },
  );

/** After the upload. */
export const finish = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderCommandArgs, orderId, documentId },
  returns: orderOutcome,
  handler: (ctx, args) =>
    fileCommand(ctx, "addFile", args, async (order, change) => {
      if ((await readLinks(ctx, order._id)).length >= LIMITS.files)
        return refuse("TOO_MANY_FILES");
      const saved = await finishUpload(ctx, {
        customerId: order.customerId,
        requestId: args.requestId,
        documentId: args.documentId,
        onlySales: true,
      });
      if (!saved.ok) return refuse(saved.code);
      const document = await ctx.tenantDb.get<Doc<typeof DOCUMENT>>(
        DOCUMENT,
        args.documentId,
      );
      await ctx.tenantDb.insert("salesOrderFiles", {
        orderId: order._id,
        documentId: args.documentId,
        byUserId: change.actor,
        at: change.now,
      });
      await change.log(order, "FILE_ADDED", { text: document?.title });
      return ok(null);
    }),
});

export const remove = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderCommandArgs, orderId, documentId },
  returns: orderOutcome,
  handler: (ctx, args) =>
    fileCommand(ctx, "removeFile", args, async (order, change) => {
      const found = (await readOrderFiles(ctx, order._id)).find(
        ({ link }) => link.documentId === args.documentId,
      );
      if (found === undefined) return refuse("NOT_FOUND");
      const removed = await removeDocument(ctx, {
        customerId: order.customerId,
        requestId: args.requestId,
        expectedVersion: found.document.version,
        documentId: args.documentId,
        onlySales: true,
      });
      if (!removed.ok) return refuse(removed.code);
      await ctx.tenantDb.delete("salesOrderFiles", found.link._id);
      await change.log(order, "FILE_REMOVED", { text: found.document.title });
      return ok(null);
    }),
});

/**
 * Links to open files. A mutation, so an old link never comes from a cache.
 * Somebody who may see no price gets none.
 */
export const sign = mutationWithOrg({
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: onOrder,
  args: { orderId, documentIds: v.array(documentId) },
  returns: v.array(signedDocument),
  handler: async (ctx, { orderId: id, documentIds }) => {
    if (
      !orderSeen(await orderRightsOf(ctx))?.money ||
      (await loadOrder(ctx, id)) === null
    )
      return [];
    const own = new Set(
      (await readLinks(ctx, id)).map((link) => link.documentId),
    );
    return await signDocuments(
      ctx,
      documentIds,
      (row) => own.has(row._id) && row.state === "SALES",
    );
  },
});
