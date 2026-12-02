import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { queryWithOrg } from "../lib/tenantFunctions";
import { reachable } from "./destinations";
import {
  describeReceiving,
  issuedOrders,
  loadIssuedRevision,
  receivingDetail,
} from "./receiving";
import { receivingStatus } from "./schema";
import { FINANCE } from "./shared";

/*
 * Finance's read-only view (`procurement.finance.read`): issued orders at
 * destinations the reader's warehouse scope reaches, with the revision the
 * supplier holds and its verified and corrected receipt evidence. Nothing
 * here writes.
 */

const LIST_LIMIT = 25;

export const list = queryWithOrg({
  ...FINANCE,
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
        issuedRevision: v.number(),
        currency: v.string(),
        totalMinor: v.number(),
        receivingStatus,
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.optional(v.string()),
  }),
  handler: async (ctx, { cursor, limit }) => {
    const { rows, isDone, continueCursor } = await issuedOrders(
      ctx,
      ["AWAITING", "PARTIAL", "CLOSED"],
      limit ?? LIST_LIMIT,
      cursor,
    );
    const items = await Promise.all(
      rows.map(async (row) => {
        const revision = await loadIssuedRevision(ctx, row);
        if (revision === null) return null;
        return {
          orderId: row._id,
          number: row.number,
          supplierName: revision.supplier.name,
          issuedRevision: revision.revision,
          currency: revision.currency,
          totalMinor: revision.totalMinor,
          receivingStatus: row.receivingStatus ?? ("AWAITING" as const),
        };
      }),
    );
    return {
      items: items.flatMap((item) => (item === null ? [] : [item])),
      isDone,
      ...(continueCursor === undefined ? {} : { continueCursor }),
    };
  },
});

export const get = queryWithOrg({
  ...FINANCE,
  target: {
    table: "procurementOrders",
    id: ({ orderId }: { orderId: string }) => orderId,
  },
  args: { orderId: v.string() },
  returns: v.union(v.null(), receivingDetail),
  handler: async (ctx, { orderId }) => {
    const order = await reachable(
      ctx,
      await ctx.tenantDb.get<Doc<"procurementOrders">>(
        "procurementOrders",
        orderId,
      ),
    );
    return order === null ? null : await describeReceiving(ctx, order);
  },
});
