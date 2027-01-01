/**
 * What every stock module needs: its rights, its answers, today's date and
 * the numbers people read. Registers no functions.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { SafeTenantFunctionFailure } from "../lib/preflightFailure";
import {
  TENANT_INDEX_MAX_BATCH_SIZE,
  type TenantOwnedDocument,
  type TenantTableName,
} from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { businessDate } from "../model/finishedGoods/dailyHistory";

export const warehouseArgs = { warehouseId: v.id("warehouses") };
export const buildingArgs = {
  ...warehouseArgs,
  buildingId: v.id("storageBuildings"),
};
export const writeArgs = { ...warehouseArgs, requestId: v.string() };
export const ofWarehouse = (args: { warehouseId: Id<"warehouses"> }) =>
  args.warehouseId;

/**
 * Most pallets one change may touch. The dearest change is a move to another
 * area of a pallet that stands on another one: up to 75 index reads (the
 * pallet, both areas, their totals and their day) of the 4,096 a mutation may
 * do. See `stock-flows-limits.integration.test.ts`.
 */
export const MAX_PALLETS = 50;
/** Most places one change may touch. */
export const MAX_PLACES = 60;
/** Most areas of one building: what one read may bring, less the one it looks ahead. */
export const MAX_AREAS = TENANT_INDEX_MAX_BATCH_SIZE - 1;
export const MAX_NOTE = 500;

export type RefusalValues = Readonly<Record<string, string | number>>;
export interface StockRefusal {
  readonly written: false;
  readonly error: {
    readonly code: string;
    readonly field?: string;
    /** What the message for `code` has to be filled in with. */
    readonly values?: RefusalValues;
  };
}
/** Refuse a command. After a write, `recordedChange` rolls it all back. */
export const refused = (
  code: string,
  values?: RefusalValues,
  field?: string,
): StockRefusal => ({
  written: false,
  error: { code, ...(field ? { field } : {}), ...(values ? { values } : {}) },
});
/** Refuse after a write: everything the command did is rolled back. */
export function rollBack(
  code: string,
  values?: RefusalValues,
  field?: string,
): never {
  throw new SafeTenantFunctionFailure({
    code,
    ...(field ? { field } : {}),
    ...(values ? { values: { ...values } } : {}),
  });
}

/** The organisation's day (ISO) of an instant. */
export const dayOf = (ctx: TenantFunctionContext, at = Date.now()) =>
  businessDate(ctx.tenant.organization.settings.timezone, at);

/** A building of this warehouse. */
export async function buildingOf(
  ctx: TenantFunctionContext,
  args: { warehouseId: string; buildingId: string },
) {
  const building = await ctx.tenantDb.get<Doc<"storageBuildings">>(
    "storageBuildings",
    args.buildingId,
  );
  return building?.warehouseId === args.warehouseId ? building : null;
}

/** A row, if it belongs to this warehouse. */
export async function rowOf<
  T extends TenantOwnedDocument & { readonly warehouseId: string },
>(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  table: TenantTableName,
  warehouseId: string,
  id: string,
) {
  const row = await ctx.tenantDb.get<T>(table, id);
  return row?.warehouseId === warehouseId ? row : null;
}

const NUMBERED = {
  SHIPMENT: "S",
  TRANSFER: "T",
  DELIVERY: "D",
  KEPT_APART: "H",
  COUNT: "C",
  PROBLEM: "R",
} as const;
export type Numbered = keyof typeof NUMBERED;

/** The next numbers of one kind, such as S-000101. */
export async function nextNumbers(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  kind: Numbered,
  count = 1,
): Promise<string[]> {
  const row = await ctx.tenantDb
    .byIndex<Doc<"stockCounters">>(
      "stockCounters",
      "by_orgId_warehouseId_kind",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "kind", value: kind },
      ],
    )
    .unique();
  const last = row?.last ?? 0;
  if (row)
    await ctx.tenantDb.patch("stockCounters", row._id, { last: last + count });
  else
    await ctx.tenantDb.insert("stockCounters", {
      warehouseId,
      kind,
      last: count,
    });
  return Array.from(
    { length: count },
    (_, i) => `${NUMBERED[kind]}-${String(last + 1 + i).padStart(6, "0")}`,
  );
}

/** The next pallet codes, with one write for all of them. */
export async function nextPalletCodes(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  count: number,
): Promise<string[]> {
  const row = await ctx.tenantDb
    .byIndex<Doc<"finishedGoodsCounters">>(
      "finishedGoodsCounters",
      "by_orgId_warehouseId",
      [{ field: "warehouseId", value: warehouseId }],
    )
    .unique();
  const last = row?.palletSequence ?? 0;
  if (row)
    await ctx.tenantDb.patch("finishedGoodsCounters", row._id, {
      palletSequence: last + count,
    });
  else
    await ctx.tenantDb.insert("finishedGoodsCounters", {
      warehouseId,
      palletSequence: count,
      positionSequence: 0,
    });
  return Array.from(
    { length: count },
    (_, i) => `P-${String(last + 1 + i).padStart(6, "0")}`,
  );
}
