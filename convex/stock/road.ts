/**
 * Trucks on the road. A company drives them and the business does not follow
 * them: somebody looks on the company's page, and says here when a sending was
 * delivered. What the customer got of it is said apart, in `arrivals`.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { CARRIER_LIMITS } from "../model/stock/carriers";
import { EXPECTED_WITHIN_MS } from "../model/stock/road";
import { saidAlready, sentTo } from "./arrivalsWriting";
import { stockCommand, type StockChange } from "./command";
import { floorReader } from "./customerFloor";
import { trucksOf } from "./dayChecksRules";
import { todayArg, todayOf, tooLong, typed } from "./productsShared";
import { dueToday, onTheRoad } from "./roadReading";
import {
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";

const TABLE = "stockDispatches";
type Dispatch = Doc<typeof TABLE>;
const dispatchArgs = { ...writeArgs, dispatchId: v.id(TABLE) };

/** What is late, on its way, or delivered and not confirmed. */
export const list = queryWithOrg({
  args: { ...warehouseArgs, ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => onTheRoad(ctx, args, todayOf(ctx, args)),
});

/** When those of today and before should have been there. */
export const due = queryWithOrg({
  args: { ...warehouseArgs, ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => dueToday(ctx, args, todayOf(ctx, args)),
});

/** A sending of which nobody said yet what arrived. */
async function stillOut(
  ctx: TenantFunctionContext,
  args: Parameters<typeof sentTo>[1],
): Promise<Dispatch | StockRefusal> {
  const row = await sentTo(ctx, args);
  if (!row) return refused("DISPATCH_NOT_FOUND");
  if (row.arrival) return saidAlready(ctx, row, row.arrival);
  return (await floorReader(ctx, row.warehouseId).arrival(row.to)) === "off"
    ? refused("ARRIVAL_NOT_ASKED")
    : row;
}

/** What is said of a sending that is out. Undefined: it is not any more. */
type OnItsWay = {
  readonly [
    Field in
      | "carrier"
      | "trackingNumber"
      | "expectedAt"
      | "deliveredAt"
      | "deliveredByUserId"
  ]?: Dispatch[Field] | undefined;
};

const isRefusal = (answer: object): answer is StockRefusal =>
  "written" in answer;

/** Writes to a sending that is out. In no book: its page shows it. */
async function onSending(
  ctx: TenantFunctionContext,
  args: Parameters<typeof sentTo>[1],
  fieldsOf: (row: Dispatch) => OnItsWay | Promise<OnItsWay | StockRefusal>,
): Promise<StockRefusal | StockChange> {
  const row = await stillOut(ctx, args);
  if (isRefusal(row)) return row;
  const fields = await fieldsOf(row);
  if (isRefusal(fields)) return fields;
  if (Object.keys(fields).length)
    await ctx.tenantDb.patch(TABLE, row._id, fields);
  return { documentId: row._id };
}

/** Who drives it, its number there, and when it should arrive. */
export const change = mutationWithOrg({
  args: {
    ...dispatchArgs,
    /** Only what changes. Null: nobody knows it any more. */
    set: v.object({
      carrierId: v.optional(v.union(v.string(), v.null())),
      trackingNumber: v.optional(v.union(v.string(), v.null())),
      expectedAt: v.optional(v.union(v.number(), v.null())),
    }),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.road.change", TABLE, (inner) =>
      onSending(inner, args, async (row) => {
        const { carrierId, trackingNumber, expectedAt } = args.set;
        const number = typed(trackingNumber ?? undefined);
        const long = tooLong({ trackingNumber: number }, CARRIER_LIMITS.number);
        if (long) return long;
        if (
          typeof expectedAt === "number" &&
          !(
            Number.isSafeInteger(expectedAt) &&
            expectedAt > row.sentAt &&
            expectedAt <= row.sentAt + EXPECTED_WITHIN_MS
          )
        )
          return refused("EXPECTED_TIME", undefined, "expectedAt");
        const { carriers } = await trucksOf(inner, row.warehouseId);
        const carrier =
          carrierId === row.carrier?.id
            ? row.carrier
            : carriers.find(({ id }) => id === carrierId);
        if (carrierId && !carrier)
          return refused("CARRIER_GONE", undefined, "carrierId");
        return {
          ...(carrierId === undefined
            ? {}
            : {
                carrier: carrier && { id: carrier.id, name: carrier.name },
              }),
          ...(trackingNumber === undefined ? {} : { trackingNumber: number }),
          ...(expectedAt === undefined
            ? {}
            : { expectedAt: expectedAt ?? undefined }),
        };
      }),
    ),
});

/** Somebody saw that it was delivered. That is not "all arrived". */
export const delivered = mutationWithOrg({
  args: dispatchArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.road.delivered", TABLE, (inner) =>
      onSending(inner, args, ({ deliveredAt }) =>
        // Two people looked at the same time: the first one said it.
        deliveredAt === undefined
          ? {
              deliveredAt: Date.now(),
              deliveredByUserId: inner.tenant.actor._id,
            }
          : {},
      ),
    ),
});

/** It was not delivered after all. */
export const notDelivered = mutationWithOrg({
  args: dispatchArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.road.notDelivered", TABLE, (inner) =>
      onSending(inner, args, ({ deliveredAt }) =>
        deliveredAt === undefined
          ? {}
          : { deliveredAt: undefined, deliveredByUserId: undefined },
      ),
    ),
});
