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
import { addDays } from "../model/hr/calendar";
import { amountOk } from "../model/stock/amounts";
import { CAME_BACK_HOLD, RETURN_REASONS } from "../model/stock/reasons";
import { roundPieces } from "../model/stock/shipping";
import { stockCommand, type StockChange } from "./command";
import { makePallets, type NewPallet } from "./lotsShared";
import {
  instantsOf,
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
type Left = Dispatch["pallets"][number];

/** How long after it left something can still be taken back here. */
const RETURN_DAYS = 183;
const outOf = ({ pieces, returned }: Left) => roundPieces(pieces - returned);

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
    const page = await ctx.tenantDb
      .byIndex<Dispatch>(
        "stockDispatches",
        "by_orgId_buildingId_sentAt",
        [{ field: "buildingId", value: args.buildingId }],
        {
          field: "sentAt",
          lower: { value: instantsOf(ctx, { from }).lower!, inclusive: true },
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
): Promise<
  | StockRefusal
  | { change: StockChange; palletIds: Id<"finishedGoodsPallets">[] }
> {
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

  const wanted: NewPallet[] = [];
  for (const { palletId, productId, lot } of dispatch.pallets) {
    const pieces = back.get(palletId);
    if (!pieces) continue;
    const old = await ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
      "finishedGoodsPallets",
      palletId,
    );
    const known = old?.lotId
      ? await ctx.tenantDb.get<Doc<"stockLots">>("stockLots", old.lotId)
      : null;
    wanted.push({
      productId,
      pieces,
      lot,
      lotId: known?._id,
      // The lot's date may have been corrected since.
      expiresOn: known ? known.expiresOn : old?.expiresOn,
      ...(input.hold ? { holdReason: CAME_BACK_HOLD } : {}),
    });
  }
  const palletIds = await makePallets(ctx, dispatch, wanted);
  await ctx.tenantDb.patch("stockDispatches", dispatch._id, {
    pallets: dispatch.pallets.map((pallet) => ({
      ...pallet,
      returned: roundPieces(pallet.returned + (back.get(pallet.palletId) ?? 0)),
    })),
  });
  const from = dispatch.to?.name;
  return {
    palletIds,
    change: {
      documentId: dispatch._id,
      event: {
        buildingId: dispatch.buildingId,
        kind: "CUSTOMER_RETURN",
        key: from ? "flows.cameBack" : "flows.cameBackOpen",
        values: {
          pieces: roundPieces(wanted.reduce((sum, p) => sum + p.pieces, 0)),
          unit: await unitOf(
            ctx,
            warehouseId,
            wanted.map(({ productId }) => productId),
          ),
          pallets: palletIds.length,
          ...(from ? { from } : {}),
          reference: dispatch.reference ?? dispatch.number,
        },
        reason: input.reason,
        ...(from ? { party: from } : {}),
      },
    },
  };
}

/**
 * Takes goods back. They become new pallets that wait for a place, on hold
 * unless somebody checked them already.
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
  handler: async (ctx, args) => {
    let palletIds: string[] | undefined;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.returns.comeBack",
      "stockDispatches",
      async (inner) => {
        const result = await takeBack(inner, args);
        if ("written" in result) return result;
        palletIds = result.palletIds;
        return result.change;
      },
    );
    return palletIds ? { ...outcome, palletIds } : outcome;
  },
});
