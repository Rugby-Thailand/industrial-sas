/** Goods that come back from a customer. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import { addDays } from "../model/hr/calendar";
import { amountOk } from "../model/stock/amounts";
import { missingOf } from "../model/stock/arrivals";
import { RETURN_REASONS } from "../model/stock/reasons";
import { roundPieces } from "../model/stock/shipping";
import { bringBack, outOf } from "./comingBack";
import { stockCommand, type StockChange } from "./command";
import {
  labelReader,
  MAX_PIECES,
  nextOf,
  pageArgs,
  pageOf,
  todayArg,
  todayOf,
} from "./productsShared";
import { productReader, unitOf } from "./rules";
import {
  buildingArgs,
  buildingOf,
  MAX_PALLETS,
  ofWarehouse,
  refused,
  rowOf,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { peopleReader } from "./people";

type Dispatch = Doc<"stockDispatches">;

/** How long after it left something can still be taken back here. */
const RETURN_DAYS = 183;

/**
 * What left for customers in the last months and has not all come back. With
 * `text` a page can hold fewer than `limit`; go on while there is a cursor.
 */
export const returnable = queryWithOrg({
  args: {
    ...buildingArgs,
    /** In the number, the reference, the customer, a pallet or a lot. */
    text: v.optional(v.string()),
    ...pageArgs,
    ...todayArg,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const text = args.text?.trim().toLowerCase();
    const from = addDays(todayOf(ctx, args), -RETURN_DAYS);
    const { timezone } = ctx.tenant.organization.settings;
    const page = await ctx.tenantDb
      .byIndex<Dispatch>(
        "stockDispatches",
        "by_orgId_buildingId_sentAt",
        [{ field: "buildingId", value: args.buildingId }],
        {
          field: "sentAt",
          lower: { value: businessDayStart(timezone, from), inclusive: true },
        },
      )
      .page({
        ...pageOf(text ? { ...args, limit: 100 } : args),
        order: "desc",
      });
    const matches = (row: Dispatch) =>
      !text ||
      [
        row.number,
        row.reference,
        row.to?.name,
        ...row.pallets.flatMap(({ code, lot }) => [code, lot]),
      ].some((value) => value?.toLowerCase().includes(text));
    const label = labelReader(ctx, args.warehouseId);
    const person = peopleReader(ctx);
    return {
      items: await Promise.all(
        page.page
          .filter(
            (row) =>
              row.undoneAt === undefined &&
              row.to?.kind !== "BUILDING" &&
              row.pallets.some((pallet) => outOf(pallet) > 0) &&
              matches(row),
          )
          .map(async (row) => ({
            id: row._id,
            number: row.number,
            to: row.to ?? null,
            reference: row.reference ?? null,
            sentAt: row.sentAt,
            by: await person(row.sentByUserId),
            pallets: await Promise.all(
              row.pallets.map(async (pallet) => ({
                id: pallet.palletId,
                code: pallet.code,
                product: await label(pallet.productId),
                lot: pallet.lot ?? "",
                pieces: pallet.pieces,
                returned: pallet.returned,
                /** Of them these never arrived, as somebody said. */
                missing: missingOf(pallet),
              })),
            ),
          })),
      ),
      cursor: nextOf(page),
    };
  },
});

interface ReturnInput {
  readonly warehouseId: Id<"warehouses">;
  readonly dispatchId: Id<"stockDispatches">;
  readonly lines: readonly {
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces: number;
  }[];
  readonly reason: string;
  readonly hold: boolean;
}

async function takeBack(
  ctx: TenantFunctionContext,
  input: ReturnInput,
): Promise<StockRefusal | StockChange> {
  const { warehouseId } = input;
  const dispatch = await rowOf<Dispatch>(
    ctx,
    "stockDispatches",
    warehouseId,
    input.dispatchId,
  );
  if (
    !dispatch ||
    dispatch.undoneAt !== undefined ||
    dispatch.to?.kind === "BUILDING"
  )
    return refused("DISPATCH_NOT_FOUND");
  if (!RETURN_REASONS.some((code) => code === input.reason))
    return refused("REASON_NEEDED", undefined, "reason");
  const product = productReader(ctx, warehouseId);
  const back = new Map<string, number>();
  for (const { palletId, pieces } of input.lines) {
    if (pieces === 0) continue;
    const left = dispatch.pallets.find((p) => p.palletId === palletId);
    if (!left)
      return refused("PALLET_NOT_IN_SHIPMENT", { pallet: "" }, "lines");
    const unit = (await product(left.productId))?.unit ?? "";
    const values = { pallet: left.code, pieces: outOf(left), unit };
    if (!amountOk(pieces, unit, MAX_PIECES) || back.has(palletId))
      return refused("QUANTITY_INVALID", { product: left.code }, "lines");
    if (pieces > outOf(left)) return refused("MORE_THAN_SENT", values, "lines");
    back.set(palletId, pieces);
  }
  if (!back.size) return refused("NOTHING_CHOSEN", undefined, "lines");
  if (back.size > MAX_PALLETS)
    return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS }, "lines");

  // The job is done with them, so they come back without one.
  const coming = dispatch.pallets.flatMap((left) => {
    const pieces = back.get(left.palletId);
    return pieces ? [{ left, pieces }] : [];
  });
  const palletIds = await bringBack(ctx, dispatch, coming, input.hold);
  await ctx.tenantDb.patch("stockDispatches", dispatch._id, {
    pallets: dispatch.pallets.map((pallet) => ({
      ...pallet,
      returned: roundPieces(pallet.returned + (back.get(pallet.palletId) ?? 0)),
    })),
  });
  const from = dispatch.to?.name;
  return {
    documentId: dispatch._id,
    event: {
      buildingId: dispatch.buildingId,
      kind: "CUSTOMER_RETURN",
      key: from ? "flows.cameBack" : "flows.cameBackOpen",
      values: {
        pieces: roundPieces(coming.reduce((sum, p) => sum + p.pieces, 0)),
        unit: await unitOf(
          ctx,
          warehouseId,
          coming.map(({ left }) => left.productId),
        ),
        pallets: palletIds.length,
        ...(from ? { from } : {}),
        reference: dispatch.reference ?? dispatch.number,
      },
      reason: input.reason,
      ...(from ? { party: from } : {}),
      // Of a part of one a new pallet is made: the book of the old one says it.
      about: coming.map(({ left }) => left.palletId),
    },
    answer: { palletIds },
  };
}

/**
 * Takes goods back. A pallet that comes back whole keeps its number, a part of
 * one becomes a new pallet. They wait for a place, on hold unless somebody
 * checked them already.
 */
export const comeBack = mutationWithOrg({
  args: {
    ...writeArgs,
    dispatchId: v.id("stockDispatches"),
    /** The pallets as they left, and how many pieces of each came back. */
    lines: v.array(
      v.object({ palletId: v.id("finishedGoodsPallets"), pieces: v.number() }),
    ),
    reason: v.string(),
    hold: v.boolean(),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockDispatches", id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.returns.comeBack",
      "stockDispatches",
      (inner) => takeBack(inner, args),
    ),
});
