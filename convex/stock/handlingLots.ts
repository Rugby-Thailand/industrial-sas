/** The lot of goods in stock: checked, known once, and given to pallets. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isIsoDate, type IsoDate } from "../model/hr/calendar";
import type { BoardProduct } from "../model/stock/board";
import { MAX_LOT } from "../model/stock/receiving";
import type { StockChange } from "./command";
import { isRefusal, onlyPallets, palletsHere, typed } from "./handlingPallets";
import { productReader, stockProductRow } from "./rules";
import { seating } from "./seating";
import { dayOf, refused, type StockRefusal } from "./shared";

type Lot = Doc<"stockLots">;

export const lotArgs = v.object({
  code: v.string(),
  /** ISO day, as printed on the label. */
  expiresOn: v.optional(v.string()),
  unitCost: v.optional(v.number()),
  supplierName: v.optional(v.string()),
});
export interface LotInput {
  readonly code: string;
  readonly expiresOn?: string | undefined;
  readonly unitCost?: number | undefined;
  readonly supplierName?: string | undefined;
}

/** A lot that can be used: a known one, or what a new one will be. */
export interface LotToUse {
  readonly known: Lot | null;
  readonly code: string;
  readonly expiresOn?: string | undefined;
  readonly unitCost?: number | undefined;
  readonly supplierName?: string | undefined;
}

const MAX_SUPPLIER = 80;

export async function lotByCode(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  code: string,
) {
  return ctx.tenantDb
    .byIndex<Lot>("stockLots", "by_orgId_warehouseId_codeKey", [
      { field: "warehouseId", value: warehouseId },
      { field: "codeKey", value: code.toUpperCase() },
    ])
    .unique();
}

/** Checks a lot against what is known. Null: the goods have no lot. */
export async function checkLot(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  product: BoardProduct,
  input: LotInput | undefined,
  otherProduct: (id: string) => Promise<BoardProduct | null>,
  /** The goods are in stock already, so they may have expired there. */
  inStock = false,
): Promise<LotToUse | StockRefusal | null> {
  const dated = product.shelfLifeDays !== undefined;
  if (!input?.code.trim())
    return dated ? refused("LOT_NEEDED", undefined, "lot") : null;
  const code = typed(input.code, MAX_LOT);
  if (!code) return refused("LOT_TOO_LONG", { most: MAX_LOT }, "lot");
  const { expiresOn, unitCost } = input;
  if (expiresOn !== undefined && !isIsoDate(expiresOn))
    return refused("DATE_INVALID", undefined, "expiresOn");
  if (unitCost !== undefined && !(unitCost > 0 && unitCost <= 999_999))
    return refused("COST_INVALID", undefined, "unitCost");
  const known = await lotByCode(ctx, warehouseId, code);
  if (known && known.productId !== product.id) {
    const other = await otherProduct(known.productId);
    return refused(
      "LOT_OTHER_PRODUCT",
      { lot: known.code, product: other?.name ?? "" },
      "lot",
    );
  }
  if (known && expiresOn !== undefined && known.expiresOn !== expiresOn)
    return known.expiresOn === undefined
      ? refused("LOT_WITHOUT_DATE", { lot: known.code }, "expiresOn")
      : refused(
          "LOT_OTHER_DATE",
          { lot: known.code, date: known.expiresOn },
          "expiresOn",
        );
  const best = known ? known.expiresOn : expiresOn;
  if (dated && best === undefined)
    return refused("LOT_DATE_NEEDED", undefined, "expiresOn");
  if (!inStock && best !== undefined && best < dayOf(ctx))
    return refused("LOT_EXPIRED", { date: best }, "expiresOn");
  if (known) return { known, code: known.code, expiresOn: best };
  return {
    known: null,
    code,
    expiresOn,
    unitCost,
    supplierName: typed(input.supplierName, MAX_SUPPLIER) ?? undefined,
  };
}

/** The lot's row; a new lot starts with the product's usual cost and supplier. */
export async function lotRow(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  productId: Id<"finishedGoodsProducts">,
  lot: LotToUse,
  receivedOn: IsoDate = dayOf(ctx),
): Promise<Id<"stockLots">> {
  if (lot.known) return lot.known._id;
  const usual = await stockProductRow(ctx, productId);
  const unitCost = lot.unitCost ?? usual?.unitCost;
  const supplierName = lot.supplierName ?? usual?.supplierName;
  const id = await ctx.tenantDb.insert("stockLots", {
    warehouseId,
    productId,
    code: lot.code,
    codeKey: lot.code.toUpperCase(),
    receivedOn,
    ...(lot.expiresOn === undefined ? {} : { expiresOn: lot.expiresOn }),
    ...(unitCost === undefined ? {} : { unitCost }),
    ...(supplierName === undefined ? {} : { supplierName }),
    ...(lot.supplierName === undefined && usual?.supplierId
      ? { supplierId: usual.supplierId }
      : {}),
    ...created(ctx),
  });
  return id as Id<"stockLots">;
}

/**
 * Pallets that came before lots were kept, or got the wrong one, get this lot
 * and its date. More than one change can hold are given it in several.
 */
export async function giveLot(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
    readonly palletIds: readonly Id<"finishedGoodsPallets">[];
    readonly lot: Pick<LotInput, "code" | "expiresOn">;
  },
): Promise<StockRefusal | StockChange> {
  const { warehouseId, buildingId } = args;
  const { places } = seating(ctx, warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, places);
  if (isRefusal(here)) return here;
  const pallets = onlyPallets(here);
  const { productId } = pallets[0]!;
  if (pallets.some((pallet) => pallet.productId !== productId))
    return refused("LOT_ONE_PRODUCT", undefined, "lot");
  const products = productReader(ctx, warehouseId);
  const product = await products(productId);
  if (!product) return refused("PRODUCT_NOT_FOUND");
  if (!args.lot.code.trim()) return refused("LOT_MISSING", undefined, "lot");
  if (args.lot.expiresOn !== undefined && product.shelfLifeDays === undefined)
    return refused("PRODUCT_WITHOUT_DATES", undefined, "expiresOn");
  const { code, expiresOn } = args.lot;
  const lot = await checkLot(
    ctx,
    warehouseId,
    product,
    { code, expiresOn },
    products,
    true,
  );
  if (!lot) return refused("LOT_MISSING", undefined, "lot");
  if (isRefusal(lot)) return lot;
  const arrived = Math.min(
    ...pallets.map((pallet) => pallet.arrivedAt ?? pallet.createdAt),
  );
  // They may have been entered long after they came: a lot never expires
  // before it arrived.
  const received = [dayOf(ctx, arrived), lot.expiresOn ?? "9999"].sort()[0]!;
  const lotId = await lotRow(ctx, warehouseId, productId, lot, received);
  const changing = pallets.filter(
    (pallet) =>
      pallet.lotId !== lotId ||
      pallet.lot !== lot.code ||
      pallet.expiresOn !== lot.expiresOn,
  );
  if (!changing.length) return refused("NOTHING_CHANGED");
  for (const { _id } of changing)
    await ctx.tenantDb.patch("finishedGoodsPallets", _id, {
      lot: lot.code,
      lotId,
      expiresOn: lot.expiresOn,
      ...stamp(ctx),
    });
  return {
    documentId: lotId,
    event: {
      buildingId,
      kind: "CORRECTED",
      key: "pallets.lotSet",
      values: {
        pallets: changing.length,
        product: product.name,
        lot: lot.code,
      },
    },
  };
}
