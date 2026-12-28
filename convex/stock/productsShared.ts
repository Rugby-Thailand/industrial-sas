/**
 * What the shipment, delivery, return, product and lot modules share: today,
 * pages, names of products, and typed text. Registers no functions.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { TenantIndexPage, TenantOwnedDocument } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isIsoDate, type IsoDate } from "../model/hr/calendar";
import { MOST_PIECES } from "../model/stock/amounts";
import { productReader } from "./rules";
import { buildingOf, dayOf, refused, type StockRefusal } from "./shared";

/**
 * The person's day, for reads that depend on it. A page that stays open over
 * midnight sends the new day; without one the server's clock decides.
 */
export const todayArg = { today: v.optional(v.string()) };
export const todayOf = (
  ctx: TenantFunctionContext,
  args: { readonly today?: string | undefined },
): IsoDate => (isIsoDate(args.today) ? args.today : dayOf(ctx));

const PAGE = 50;
export const pageArgs = {
  cursor: v.optional(v.string()),
  limit: v.optional(v.number()),
};
export const pageOf = (args: {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}) => ({
  cursor: args.cursor,
  limit: Math.min(100, Math.max(1, Math.floor(args.limit ?? PAGE) || PAGE)),
});
export const nextOf = (page: TenantIndexPage<TenantOwnedDocument>) =>
  page.isDone ? null : page.continueCursor;

/** More rows of one part number than this is not looked at. */
const SAME_PART = 20;

/**
 * The products in use that a customer calls by this number, at most two:
 * one is a match, two are none. Archived ones are not in the way.
 */
export async function productsByPart(
  ctx: TenantFunctionContext,
  warehouseId: string,
  customerId: string,
  partKey: string,
): Promise<readonly string[]> {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"finishedGoodsProducts">>(
      "finishedGoodsProducts",
      "by_orgId_warehouseId_customerId_customerPartKey",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "customerId", value: customerId },
        { field: "customerPartKey", value: partKey },
      ],
    )
    .take(SAME_PART);
  return rows
    .filter(({ status }) => status === "ACTIVE")
    .slice(0, 2)
    .map(({ _id }) => _id as string);
}

const NO_SETTINGS = async () => null;

/** What a list shows of a product. None of it is in its stock settings. */
export function labelReader(ctx: TenantFunctionContext, warehouseId: string) {
  const read = productReader(ctx, warehouseId, NO_SETTINGS);
  return async (productId: string) => {
    const product = await read(productId);
    return {
      productId,
      sku: product?.sku ?? "",
      name: product?.name ?? "—",
      unit: product?.unit ?? "",
    };
  };
}

/** A building's name, each read once. */
export function buildingReader(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<{ id: string; name: string }>>();
  return (id: string) => {
    const read =
      known.get(id) ??
      ctx.tenantDb
        .get<Doc<"storageBuildings">>("storageBuildings", id)
        .then((row) => ({ id, name: row?.name ?? "—" }));
    known.set(id, read);
    return read;
  };
}

/** Typed text without the spaces around it; blank is the same as nothing. */
export const typed = (text: string | undefined) => text?.trim() || undefined;
export const MAX_SHORT_TEXT = 80;

/** Refuses the first text that is too long. */
export function tooLong(
  texts: Readonly<Record<string, string | undefined>>,
  max = MAX_SHORT_TEXT,
): StockRefusal | null {
  for (const [field, text] of Object.entries(texts))
    if ((text?.trim().length ?? 0) > max)
      return refused("TEXT_TOO_LONG", undefined, field);
  return null;
}

/** Pieces of one product in one line, whatever its unit (`amountOk`). */
export const MAX_PIECES = MOST_PIECES;
/** Pallets and days are whole numbers. */
export const isCount = (value: number, max = MAX_PIECES) =>
  Number.isInteger(value) && value >= 1 && value <= max;

const MAX_COST = 10_000_000;
export const costOk = (cost: number) => cost >= 0 && cost <= MAX_COST;
/** Four decimals: some goods cost less than a satang a piece. */
export const roundCost = (cost: number) => Math.round(cost * 10_000) / 10_000;

/**
 * The book is kept per building, but a product or a lot is the same in all of
 * them: its changes go into the building somebody had open, else the first.
 */
export async function bookOf(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId?: Id<"storageBuildings">,
): Promise<Id<"storageBuildings"> | null> {
  if (buildingId)
    return (await buildingOf(ctx, { warehouseId, buildingId }))?._id ?? null;
  const first = await ctx.tenantDb
    .byIndex<Doc<"storageBuildings">>(
      "storageBuildings",
      "by_orgId_warehouseId_status_code",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "status", value: "ACTIVE" },
      ],
    )
    .first();
  return first?._id ?? null;
}
