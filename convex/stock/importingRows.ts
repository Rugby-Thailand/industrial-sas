/** Checks imported rows against what the warehouse knows, and stores them. */
import type { Doc, Id } from "../_generated/dataModel";
import { compact, created } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { palletStatusPatch } from "../model/finishedGoods/palletLifecycle";
import { amountOk } from "../model/stock/amounts";
import type { BoardProduct } from "../model/stock/board";
import { roomIn, type Refusal } from "../model/stock/fit";
import {
  lotFor,
  lotNames,
  lotProblem,
  MAX_PIECES,
  rowProblem,
  sameGoods,
  type ImportRow,
  type KnownLot,
  type RowProblem,
} from "../model/stock/importRows";
import { lotKey } from "../model/stock/receiving";
import type { OpenPlace, Places } from "./places";
import { boardProduct, stockProductRow } from "./rules";
import { dayOf, nextPalletCodes } from "./shared";
import type { Building } from "./reportsStock";

type Product = Doc<"finishedGoodsProducts">;
type Lot = Doc<"stockLots">;
const MAX_PRODUCTS = 5_000;

/** A row that can be stored. */
export interface ReadyRow {
  readonly line: number;
  readonly product: BoardProduct;
  readonly pieces: number;
  readonly pallets: number;
  readonly lot: string;
  readonly known: Lot | null;
  readonly expiresOn?: string | undefined;
  /** Where they go. */
  readonly open?: OpenPlace;
  /** Why they wait for a place instead of going where the row says. */
  readonly waits?: RowProblem;
}
type CheckedRow =
  ReadyRow | { readonly line: number; readonly problem: RowProblem };

/** Finds products by their code, else by their name. */
function productFinder(ctx: TenantFunctionContext, warehouseId: string) {
  const db = ctx.tenantDb;
  let names: Promise<ReadonlyMap<string, readonly Product[]>> | undefined;
  const known = new Map<string, Promise<BoardProduct | RowProblem>>();
  const byName = async () => {
    const { rows } = await db
      .byIndex<Product>("finishedGoodsProducts", "by_orgId_warehouseId_sku", [
        { field: "warehouseId", value: warehouseId },
      ])
      .upTo(MAX_PRODUCTS);
    const found = new Map<string, Product[]>();
    for (const row of rows) {
      if (row.status !== "ACTIVE") continue;
      const key = row.name.toLowerCase();
      found.set(key, [...(found.get(key) ?? []), row]);
    }
    return found;
  };
  const find = async (text: string): Promise<BoardProduct | RowProblem> => {
    const bySku = await db
      .byIndex<Product>("finishedGoodsProducts", "by_orgId_warehouseId_sku", [
        { field: "warehouseId", value: warehouseId },
        { field: "sku", value: text.toUpperCase() },
      ])
      .first();
    let product = bySku?.status === "ACTIVE" ? bySku : undefined;
    if (!product) {
      const same = (await (names ??= byName())).get(text.toLowerCase()) ?? [];
      if (same.length > 1)
        return { code: "ROW_PRODUCT_TWICE", values: { product: text } };
      product = same[0];
    }
    return product
      ? boardProduct(product, await stockProductRow(ctx, product._id))
      : { code: "ROW_PRODUCT_UNKNOWN", values: { product: text } };
  };
  return (text: string) => {
    const key = text.toLowerCase();
    const product = known.get(key) ?? find(text);
    known.set(key, product);
    return product;
  };
}

const waitReason = (
  refusal: Refusal,
  product: BoardProduct,
  place: string,
): RowProblem => {
  switch (refusal.code) {
    case "CLOSED":
      return {
        code: "PLACE_CLOSED",
        values: { place, reason: refusal.reason },
      };
    case "COUNTING":
      return { code: "PLACE_BEING_COUNTED", values: { place } };
    case "STAGING_ONLY":
      return { code: "PLACE_FOR_BOOKED", values: { place } };
    case "CONDITION":
      return {
        code: "PLACE_CONDITION",
        values: { place, needs: refusal.needs, has: refusal.has },
      };
    case "NOT_MEASURED":
      return {
        code: "ROW_WITHOUT_SIZE",
        values: { product: product.name },
      };
    case "FULL":
      return { code: "ROW_NO_ROOM", values: { place } };
    default:
      return {
        code: "ROW_DOES_NOT_FIT",
        values: { product: product.name, place },
      };
  }
};

/**
 * Checks rows one after the other: a lot or a place a row used counts for the
 * rows below it.
 */
export function rowChecker(
  ctx: TenantFunctionContext,
  { warehouseId, buildingId }: Building,
  buildingName: string,
  places: Places,
) {
  const productOf = productFinder(ctx, warehouseId);
  const said = new Map<string, KnownLot>();
  const used = new Map<string, number>();
  const today = dayOf(ctx);

  // Rows of many products try the same names, so each is read once.
  const lots = new Map<string, Promise<Lot | null>>();
  const knownLot = (code: string) => {
    const lot =
      lots.get(code) ??
      ctx.tenantDb
        .byIndex<Lot>("stockLots", "by_orgId_warehouseId_codeKey", [
          { field: "warehouseId", value: warehouseId },
          { field: "codeKey", value: code },
        ])
        .unique();
    lots.set(code, lot);
    return lot;
  };

  type RowLot = Pick<ReadyRow, "lot" | "known" | "expiresOn">;
  const checkLot = async (
    product: BoardProduct,
    code: string,
    expiresOn: string | undefined,
  ): Promise<RowProblem | RowLot> => {
    const known = await knownLot(code);
    const before = known ?? said.get(code);
    if (before) {
      const { productId, expiresOn: date } = before;
      const other =
        productId === product.id
          ? null
          : await ctx.tenantDb.get<Product>("finishedGoodsProducts", productId);
      const problem = lotProblem(
        code,
        { productId, product: other?.name, expiresOn: date },
        { productId: product.id, expiresOn },
      );
      if (problem) return problem;
    }
    const best = before?.expiresOn ?? expiresOn;
    if (product.shelfLifeDays !== undefined && !best)
      return { code: "LOT_DATE_NEEDED" };
    return { lot: code, known, ...(best ? { expiresOn: best } : {}) };
  };
  /** Names that were made up for the same goods in rows above. */
  const madeUp = new Map<string, RowLot>();
  /** A lot for a row without one: its goods' own, or a name nobody uses. */
  const newLot = async (
    product: BoardProduct,
    expiresOn: string | undefined,
  ): Promise<RowProblem | RowLot> => {
    if (product.shelfLifeDays !== undefined && !expiresOn)
      return { code: "LOT_DATE_NEEDED" };
    const goods = { productId: product.id, expiresOn };
    const key = `${product.id}|${expiresOn ?? ""}`;
    const made = madeUp.get(key);
    if (made) return made;
    const first = lotFor(product.name, today);
    for (const lot of lotNames(first)) {
      const known = await knownLot(lot);
      const before = known ?? said.get(lot);
      if (before && !sameGoods(before, goods)) continue;
      const found = { lot, known, ...(expiresOn ? { expiresOn } : {}) };
      madeUp.set(key, found);
      // Also when the row is refused after all: the next one may want it.
      said.set(lot, goods);
      return found;
    }
    return checkLot(product, first, expiresOn);
  };

  const checkPlace = async (
    product: BoardProduct,
    row: ImportRow,
  ): Promise<RowProblem | Pick<ReadyRow, "open" | "waits">> => {
    const code = row.place;
    const locations = await ctx.tenantDb
      .byIndex<Doc<"locations">>("locations", "by_orgId_warehouseId_code", [
        { field: "warehouseId", value: warehouseId },
        { field: "code", value: code },
      ])
      .take(5);
    const opened = await Promise.all(
      locations.map(({ _id }) => places.open(_id)),
    );
    const open = opened.find(
      (item) => item?.active && item.zone.buildingId === buildingId,
    );
    if (!open)
      return {
        code: "ROW_PLACE_UNKNOWN",
        values: { place: code, building: buildingName },
      };
    const [w, d, h] = product.size ?? [null, null, null];
    const { free, refusal } = roomIn(
      open,
      [{ id: "", code: "", productId: product.id, w, d, h }],
      () => product.condition,
    );
    if (refusal) return { waits: waitReason(refusal, product, code) };
    const left = free - (used.get(code) ?? 0);
    if (left < row.pallets)
      return {
        waits:
          left > 0
            ? { code: "ROW_ONLY_FIT", values: { place: code, free: left } }
            : { code: "ROW_NO_ROOM", values: { place: code } },
      };
    used.set(code, (used.get(code) ?? 0) + row.pallets);
    return { open };
  };

  return async (input: ImportRow): Promise<CheckedRow> => {
    const { line } = input;
    const row = {
      ...input,
      product: input.product.trim(),
      lot: lotKey(input.lot),
      place: input.place.trim().toUpperCase(),
    };
    const problem = rowProblem(row);
    if (problem) return { line, problem };
    const product = await productOf(row.product);
    if (!("sku" in product)) return { line, problem: product };
    if (!amountOk(row.pieces, product.unit, MAX_PIECES))
      return {
        line,
        problem: { code: "ROW_PIECES", values: { most: MAX_PIECES } },
      };
    const lot = await (row.lot
      ? checkLot(product, row.lot, row.expiresOn)
      : newLot(product, row.expiresOn));
    if ("code" in lot) return { line, problem: lot };
    const place = row.place ? await checkPlace(product, row) : {};
    if ("code" in place) return { line, problem: place };
    said.set(lot.lot, {
      productId: product.id,
      ...(lot.expiresOn ? { expiresOn: lot.expiresOn } : {}),
    });
    return {
      line,
      product,
      pieces: row.pieces,
      pallets: row.pallets,
      ...lot,
      ...place,
    };
  };
}

/** The pallets of checked rows; they wait until somebody places them. */
export async function makePallets(
  ctx: TenantFunctionContext,
  { warehouseId, buildingId }: Building,
  rows: readonly ReadyRow[],
) {
  const db = ctx.tenantDb;
  const codes = await nextPalletCodes(
    ctx,
    warehouseId,
    rows.reduce((sum, { pallets }) => sum + pallets, 0),
  );
  const lots = new Map<string, Id<"stockLots">>();
  const lotOf = async (row: ReadyRow) => {
    const id = row.known?._id ?? lots.get(row.lot);
    if (id) return id;
    const productId = row.product.id as Id<"finishedGoodsProducts">;
    const usual = await stockProductRow(ctx, productId);
    const made = (await db.insert("stockLots", {
      warehouseId,
      productId,
      code: row.lot,
      codeKey: row.lot,
      receivedOn: dayOf(ctx),
      ...compact({
        expiresOn: row.expiresOn,
        unitCost: usual?.unitCost,
        supplierName: usual?.supplierName,
        supplierId: usual?.supplierId,
      }),
      ...created(ctx),
    })) as Id<"stockLots">;
    lots.set(row.lot, made);
    return made;
  };
  const made = [];
  let next = 0;
  for (const row of rows) {
    const lotId = await lotOf(row);
    const pallets: Doc<"finishedGoodsPallets">[] = [];
    for (let i = 0; i < row.pallets; i++) {
      const now = Date.now();
      const { size } = row.product;
      const id = await db.insert("finishedGoodsPallets", {
        warehouseId,
        productId: row.product.id as Id<"finishedGoodsProducts">,
        code: codes[next++]!,
        quantity: row.pieces,
        storageFormat: "PALLET" as const,
        lot: row.lot,
        lotId,
        ...compact({
          expiresOn: row.expiresOn,
          widthMm: size?.[0],
          lengthMm: size?.[1],
          heightMm: size?.[2],
        }),
        waitingBuildingId: buildingId,
        arrivedAt: now,
        ...palletStatusPatch(
          size ? "AWAITING_PLACEMENT" : "AWAITING_MEASUREMENT",
          now,
        ),
        ...created(ctx),
      });
      pallets.push(
        await db.getX<Doc<"finishedGoodsPallets">>("finishedGoodsPallets", id),
      );
    }
    made.push({ row, pallets });
  }
  return made;
}
