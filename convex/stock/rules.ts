/** The settings and product facts the stock commands decide with. */
import type { Doc, Id } from "../_generated/dataModel";
import { dashboardSettingsRow, settingsValues } from "../dashboard";
import { sheetsOn } from "../lib/sheetsSwitch";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { sharedUnit } from "../model/stock/amounts";
import { DEFAULT_POLE, type AreaOf } from "../model/stock/areas";
import { conditionKey, type BoardProduct } from "../model/stock/board";
import {
  DEFAULT_STOCK_SETTINGS,
  STOCK_SETTING_FIELDS,
  type StockRules,
  type StockSettingsValues,
} from "../model/stock/settings";
import { DEFAULT_WAIT_PLACES } from "../model/stock/fetch";
import { flowRules } from "../model/stock/flow";
import { languagesOn } from "../model/stock/languages";
import { signsInUse } from "../model/stock/nextSigns";

export async function stockSettingsRow(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  warehouseId: Id<"warehouses">,
) {
  return ctx.tenantDb
    .byIndex<Doc<"stockSettings">>("stockSettings", "by_orgId_warehouseId", [
      { field: "warehouseId", value: warehouseId },
    ])
    .unique();
}

export async function stockRules(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  /** The settings, where they are read already. */
  known?: Doc<"stockSettings"> | null,
): Promise<StockRules> {
  const [row, dashboard] = await Promise.all([
    known === undefined ? stockSettingsRow(ctx, warehouseId) : known,
    dashboardSettingsRow(ctx, warehouseId),
  ]);
  const { zoneFullPct, oldStockDays } = settingsValues(dashboard);
  const own = row
    ? (Object.fromEntries(
        STOCK_SETTING_FIELDS.map((field) => [field, row[field]]),
      ) as unknown as StockSettingsValues)
    : DEFAULT_STOCK_SETTINGS;
  // Not one of the fields above: a row without it gets the defaults.
  const flow = flowRules(row);
  const signs = row?.signs ?? {};
  return {
    ...own,
    flow,
    signs,
    nextSigns: signsInUse(flow.next, signs),
    floorLanguages: languagesOn(row?.languages),
    sheets: sheetsOn(row),
    waitPlaces: row?.waitPlaces ?? DEFAULT_WAIT_PLACES,
    fullPercent: zoneFullPct,
    oldDays: oldStockDays,
  };
}

export const poleOf = (row: Doc<"stockSettings"> | null) =>
  row?.pole ?? DEFAULT_POLE;

/**
 * Whose each row of a building is, empty where none is anybody's. A height
 * counts while its step is on.
 */
export function areasOf(
  row: Doc<"stockSettings"> | null,
  buildingId: Id<"storageBuildings">,
): ReadonlyMap<string | undefined, AreaOf<Id<"customers">>> {
  const heights = flowRules(row).height !== "off";
  return new Map(
    (row?.areas ?? [])
      .filter(
        ({ buildingId: its, customerId, height }) =>
          its === buildingId && (customerId || (heights && height)),
      )
      .map(({ row, customerId, height }) => [
        row,
        { customerId, ...(heights ? { height } : {}) },
      ]),
  );
}

export async function stockProductRow(
  ctx: TenantFunctionContext,
  productId: string,
) {
  return ctx.tenantDb
    .byIndex<Doc<"stockProducts">>("stockProducts", "by_orgId_productId", [
      { field: "productId", value: productId },
    ])
    .unique();
}

const MAX_PRODUCT_ROWS = 5_000;

/** The same for a whole warehouse, for a report about most of its products. */
export async function stockProductRows(
  ctx: TenantFunctionContext,
  warehouseId: string,
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Doc<"stockProducts">>("stockProducts", "by_orgId_warehouseId", [
      { field: "warehouseId", value: warehouseId },
    ])
    .upTo(MAX_PRODUCT_ROWS);
  const known = new Map<string, Doc<"stockProducts">>(
    rows.map((row) => [row.productId, row]),
  );
  return async (productId: string) =>
    known.get(productId) ??
    (truncated ? stockProductRow(ctx, productId) : null);
}
export type StockProductRows = Awaited<ReturnType<typeof stockProductRows>>;

export function boardProduct(
  product: Doc<"finishedGoodsProducts">,
  more: Doc<"stockProducts"> | null,
): BoardProduct {
  const perPallet = more?.piecesPerPallet ?? product.defaultQuantity;
  const size =
    more?.palletWidthMm && more.palletDepthMm && more.palletHeightMm
      ? ([more.palletWidthMm, more.palletDepthMm, more.palletHeightMm] as const)
      : undefined;
  return {
    id: product._id,
    sku: product.sku,
    name: product.name,
    unit: product.unit,
    condition: conditionKey(product.storageCondition),
    ...(perPallet === undefined ? {} : { perPallet }),
    ...(more?.shelfLifeDays === undefined
      ? {}
      : { shelfLifeDays: more.shelfLifeDays }),
    ...(size ? { size } : {}),
    ...(more?.supplierName === undefined
      ? {}
      : { supplier: more.supplierName }),
    ...(product.status === "ACTIVE" ? {} : { inactive: true as const }),
  };
}

/** Products by id, each read once per command. */
export function productReader(
  ctx: TenantFunctionContext,
  warehouseId: string,
  rowOf: StockProductRows = (productId) => stockProductRow(ctx, productId),
) {
  const known = new Map<string, Promise<BoardProduct | null>>();
  return (productId: string) => {
    const read =
      known.get(productId) ??
      Promise.all([
        ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
          "finishedGoodsProducts",
          productId,
        ),
        rowOf(productId),
      ]).then(([product, more]) =>
        product?.warehouseId === warehouseId
          ? boardProduct(product, more)
          : null,
      );
    known.set(productId, read);
    return read;
  };
}

/** The unit of all these products, for a sentence about their amount. */
export async function unitOf(
  ctx: TenantFunctionContext,
  warehouseId: string,
  productIds: Iterable<string>,
) {
  const products = await Promise.all(
    [...new Set(productIds)].map(productReader(ctx, warehouseId)),
  );
  return sharedUnit(products.map((product) => product?.unit ?? ""));
}
