/**
 * What the shipment, delivery, return, product and lot modules share: today,
 * pages, names of people and products, and typed text. Registers no functions.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantIndexPage, TenantOwnedDocument } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import { addDays, isIsoDate, type IsoDate } from "../model/hr/calendar";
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

/** Instants from the start of one day to the end of another. */
export const instantsOf = (
  ctx: TenantFunctionContext,
  { from, to }: { readonly from?: IsoDate; readonly to?: IsoDate },
) => {
  const { timezone } = ctx.tenant.organization.settings;
  return {
    ...(from ? { lower: businessDayStart(timezone, from) } : {}),
    ...(to ? { upper: businessDayStart(timezone, addDays(to, 1)) } : {}),
  };
};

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

export interface Person {
  readonly id: string;
  readonly name: string;
}
export function peopleReader(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<Person>>();
  return (id: string) => {
    const read =
      known.get(id) ??
      ctx.members.displayName(id).then((name) => ({ id, name: name ?? "—" }));
    known.set(id, read);
    return read;
  };
}

/** What a list shows of a product. */
export function labelReader(ctx: TenantFunctionContext, warehouseId: string) {
  const read = productReader(ctx, warehouseId);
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

export const maySeeCosts = async (ctx: TenantFunctionContext) =>
  (await grantedPermissionsAmong(ctx, [CODE.stock.seeCosts])).length > 0;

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
export const MAX_PIECES = 9_999_999;
/** Pallets and days are whole numbers. */
export const isCount = (value: number, max = MAX_PIECES) =>
  Number.isInteger(value) && value >= 1 && value <= max;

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
