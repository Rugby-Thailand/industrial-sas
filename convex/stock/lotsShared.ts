/** Lots as they come in, and the pallets made for goods that came. */
import type { Doc, Id } from "../_generated/dataModel";
import { compact, created } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { palletStatusPatch } from "../model/finishedGoods/palletLifecycle";
import {
  lotKey,
  lotProblem,
  type KnownLot,
  type LotProblem,
} from "../model/stock/receiving";
import { stockProductRow } from "./rules";
import { dayOf, nextPalletCodes } from "./shared";

type Lot = Doc<"stockLots">;

/** A lot by its code, in upper or lower case. */
export async function lotByCode(
  ctx: TenantFunctionContext,
  warehouseId: string,
  code: string,
) {
  const codeKey = lotKey(code);
  return codeKey
    ? ctx.tenantDb
        .byIndex<Lot>("stockLots", "by_orgId_warehouseId_codeKey", [
          { field: "warehouseId", value: warehouseId },
          { field: "codeKey", value: codeKey },
        ])
        .first()
    : null;
}

interface LotInput {
  readonly productId: Id<"finishedGoodsProducts">;
  readonly code: string;
  readonly expiresOn?: string | undefined;
}

/**
 * Checks the lots of one command. Two lines may bring the same new lot, so
 * what an earlier line said about it counts for the later ones.
 */
export function lotChecker(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  today: string,
) {
  const said = new Map<string, KnownLot>();
  return async (input: LotInput): Promise<LotProblem | null> => {
    const key = lotKey(input.code);
    const row = await lotByCode(ctx, warehouseId, key);
    const owner = row?.productId ?? said.get(key)?.productId;
    const [more, product] = await Promise.all([
      stockProductRow(ctx, input.productId),
      ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        owner ?? input.productId,
      ),
    ]);
    const known: KnownLot | null = row
      ? {
          productId: row.productId,
          productName: product?.name ?? "—",
          expiresOn: row.expiresOn,
        }
      : (said.get(key) ?? null);
    const problem = lotProblem({
      productId: input.productId,
      code: key,
      expiresOn: input.expiresOn,
      dated: more?.shelfLifeDays !== undefined,
      known,
      today,
    });
    if (!problem && !known)
      said.set(key, {
        productId: input.productId,
        productName: product?.name ?? "—",
        expiresOn: input.expiresOn,
      });
    return problem;
  };
}

/** The lot, made now when it is new: with its date, supplier and usual cost. */
export async function lotFor(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  input: LotInput,
  supplier: {
    readonly supplierName: string;
    readonly supplierId?: Id<"procurementSuppliers"> | undefined;
  },
): Promise<Pick<Lot, "_id" | "code" | "expiresOn">> {
  const known = await lotByCode(ctx, warehouseId, input.code);
  if (known) return known;
  const code = lotKey(input.code);
  const more = await stockProductRow(ctx, input.productId);
  const { expiresOn } = input;
  const { supplierName, supplierId } = supplier;
  const id = (await ctx.tenantDb.insert("stockLots", {
    warehouseId,
    productId: input.productId,
    code,
    codeKey: code,
    receivedOn: dayOf(ctx),
    ...(expiresOn ? { expiresOn } : {}),
    ...(more?.unitCost === undefined ? {} : { unitCost: more.unitCost }),
    ...(supplierName ? { supplierName } : {}),
    ...(supplierId ? { supplierId } : {}),
    ...created(ctx),
  })) as Id<"stockLots">;
  return { _id: id, code, ...(expiresOn ? { expiresOn } : {}) };
}

export interface NewPallet {
  readonly productId: Id<"finishedGoodsProducts">;
  readonly pieces: number;
  readonly lot?: string | undefined;
  readonly lotId?: Id<"stockLots"> | undefined;
  readonly expiresOn?: string | undefined;
  readonly holdReason?: string | undefined;
}

/**
 * Pallets that wait for a place in a building. They have the product's usual
 * size at once, so only odd ones have to be measured.
 */
export async function makePallets(
  ctx: TenantFunctionContext,
  at: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
  },
  wanted: readonly NewPallet[],
): Promise<Id<"finishedGoodsPallets">[]> {
  if (!wanted.length) return [];
  const now = Date.now();
  const codes = await nextPalletCodes(ctx, at.warehouseId, wanted.length);
  const products = new Map<string, Doc<"stockProducts"> | null>();
  const ids: Id<"finishedGoodsPallets">[] = [];
  for (const [i, pallet] of wanted.entries()) {
    const { productId } = pallet;
    if (!products.has(productId))
      products.set(productId, await stockProductRow(ctx, productId));
    const usual = products.get(productId);
    const size =
      usual?.palletWidthMm && usual.palletDepthMm && usual.palletHeightMm
        ? {
            widthMm: usual.palletWidthMm,
            lengthMm: usual.palletDepthMm,
            heightMm: usual.palletHeightMm,
          }
        : {};
    const id = await ctx.tenantDb.insert("finishedGoodsPallets", {
      warehouseId: at.warehouseId,
      productId,
      code: codes[i]!,
      quantity: pallet.pieces,
      storageFormat: "PALLET" as const,
      ...compact({
        lot: pallet.lot,
        lotId: pallet.lotId,
        expiresOn: pallet.expiresOn,
        holdReason: pallet.holdReason,
      }),
      ...size,
      waitingBuildingId: at.buildingId,
      arrivedAt: now,
      ...palletStatusPatch(
        "widthMm" in size ? "AWAITING_PLACEMENT" : "AWAITING_MEASUREMENT",
        now,
      ),
      ...created(ctx),
    });
    ids.push(id as Id<"finishedGoodsPallets">);
  }
  return ids;
}
