/** What several reports read: lots, days and the products they are about. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import type { DayRow } from "../model/stock/reporting";
import { productReader, stockProductRow } from "./rules";
import { dayOf } from "./shared";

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

/** The first days of the months since a day, the newest first. */
function monthsBack(since: IsoDate, today: IsoDate): IsoDate[] {
  const starts: IsoDate[] = [];
  let month = today.slice(0, 7);
  while (month > since.slice(0, 7)) {
    starts.push(`${month}-01`);
    const [year, number] = month.split("-").map(Number) as [number, number];
    month =
      number === 1
        ? `${year - 1}-12`
        : `${year}-${String(number - 1).padStart(2, "0")}`;
  }
  return [...starts, since];
}

/**
 * The numbers per day of a building since a day, or of one product in it. When
 * there are too many, the oldest months are left out and `more` is set.
 */
export async function daysSince(
  ctx: TenantFunctionContext,
  at: { buildingId: string; productId?: string | undefined },
  since: IsoDate,
): Promise<{ rows: readonly DayRow[]; more: boolean }> {
  const building = { field: "buildingId", value: at.buildingId };
  const between = (from: IsoDate, until: IsoDate | undefined) => {
    const range = {
      field: "day",
      lower: { value: from, inclusive: true },
      ...(until ? { upper: { value: until, inclusive: false } } : {}),
    };
    return at.productId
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
  };
  const rows: DayRow[] = [];
  let until: IsoDate | undefined;
  for (const from of monthsBack(since, dayOf(ctx))) {
    const month = await between(from, until).upTo(MAX_DAY_ROWS - rows.length);
    // Half a month would look like a quiet one.
    if (!month.truncated || !rows.length) rows.push(...month.rows);
    if (month.truncated) return { rows, more: true };
    until = from;
  }
  return { rows, more: false };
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

const MAX_TRANSFERS = 100;
const MAX_ON_THE_WAY = 1_000;

/** Pallets another building sent here that did not arrive yet. */
export async function comingHere(
  ctx: TenantFunctionContext,
  buildingId: string,
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Doc<"stockTransfers">>(
      "stockTransfers",
      "by_orgId_toBuildingId_status_sentAt",
      [
        { field: "toBuildingId", value: buildingId },
        { field: "status", value: "ON_THE_WAY" },
      ],
    )
    .upTo(MAX_TRANSFERS);
  const ids = rows.flatMap(({ palletIds }) => palletIds);
  const pallets = await Promise.all(
    ids
      .slice(0, MAX_ON_THE_WAY)
      .map((id) =>
        ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          id,
        ),
      ),
  );
  return { pallets, more: truncated || ids.length > MAX_ON_THE_WAY };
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
