/** What several reports read: lots, days and the products they are about. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import type { DayRow } from "../model/stock/reporting";
import { productReader, stockProductRow } from "./rules";

const MAX_LOTS = 5_000;
/** Products, days, kinds and reasons one report reads. */
const MAX_DAY_ROWS = 9_000;

/** Every lot of the warehouse by its code; pallets carry only the code. */
export async function lotsByCode(
  ctx: TenantFunctionContext,
  warehouseId: string,
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Doc<"stockLots">>("stockLots", "by_orgId_warehouseId_codeKey", [
      { field: "warehouseId", value: warehouseId },
    ])
    .upTo(MAX_LOTS);
  const lots = new Map(rows.map((row) => [row.codeKey, row]));
  return {
    /** An old pallet can carry the code of another product's lot. */
    lot: (code: string, productId: string) => {
      const lot = lots.get(code.toUpperCase());
      return lot?.productId === productId ? lot : undefined;
    },
    more: truncated,
  };
}

/** The numbers per day of a building since a day, or of one product in it. */
export async function daysSince(
  ctx: TenantFunctionContext,
  at: { buildingId: string; productId?: string | undefined },
  since: IsoDate,
): Promise<{ rows: readonly DayRow[]; more: boolean }> {
  const building = { field: "buildingId", value: at.buildingId };
  const range = {
    field: "day",
    lower: { value: since, inclusive: true },
  };
  const days = at.productId
    ? ctx.tenantDb.byIndex<Doc<"stockDailyFlow">>(
        "stockDailyFlow",
        "by_orgId_buildingId_productId_day_kind_reason",
        [building, { field: "productId", value: at.productId }],
        range,
      )
    : ctx.tenantDb.byIndex<Doc<"stockDailyFlow">>(
        "stockDailyFlow",
        "by_orgId_buildingId_day",
        [building],
        range,
      );
  const { rows, truncated } = await days.upTo(MAX_DAY_ROWS);
  return { rows, more: truncated };
}

/** Adds the name and unit of its product to a line of a report. */
export function productNamer(ctx: TenantFunctionContext, warehouseId: string) {
  const read = productReader(ctx, warehouseId);
  return async <T extends { readonly productId: string }>(line: T) => {
    const product = await read(line.productId);
    return {
      ...line,
      product: product?.name ?? "",
      sku: product?.sku ?? "",
      unit: product?.unit ?? "",
    };
  };
}

/** What a piece of these products usually costs, where that is known. */
export async function usualCosts(
  ctx: TenantFunctionContext,
  productIds: Iterable<string>,
): Promise<ReadonlyMap<string, number>> {
  const rows = await Promise.all(
    [...new Set(productIds)].map((id) => stockProductRow(ctx, id)),
  );
  const costs = new Map<string, number>();
  for (const row of rows)
    if (row?.unitCost !== undefined) costs.set(row.productId, row.unitCost);
  return costs;
}
