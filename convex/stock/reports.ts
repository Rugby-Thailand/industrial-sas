/** What the stock is worth, what was lost, what comes and goes, and exports. */
import { v } from "convex/values";

import { AGE_BUCKET_EDGES } from "../dashboard";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  agesOf,
  flowSince,
  lastingOf,
  lossesOf,
  lossMonths,
  piecesHere,
  dailyUse,
  valueOf,
  weeksOf,
} from "../model/stock/reporting";
import { splitReasons } from "../model/stock/counting";
import { exportPage } from "./reportsExport";
import {
  daysSince,
  lotsByCode,
  maySeeCosts,
  productNamer,
} from "./reportsReads";
import { buildingStock } from "./reportsStock";
import { stockRules } from "./rules";
import { historyKind } from "./schema";
import { buildingArgs, buildingOf, dayOf, ofWarehouse } from "./shared";

export const value = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.stock.seeCosts,
  target: { table: "stockLots" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const [stock, lots, { oldDays }] = await Promise.all([
      buildingStock(ctx, args),
      lotsByCode(ctx, args.warehouseId),
      stockRules(ctx, args.warehouseId),
    ]);
    const report = valueOf(
      stock.pallets.map((pallet) => ({
        ...pallet,
        since: dayOf(ctx, pallet.since),
      })),
      (code) => lots.lot(code)?.unitCost,
      dayOf(ctx),
      oldDays,
    );
    const named = productNamer(ctx, args.warehouseId);
    return {
      ...report,
      oldDays,
      products: await Promise.all(report.products.map(named)),
      /** Every lot here, for the export; one without a cost says so. */
      lots: await Promise.all(
        report.lots.map(async (line) => ({
          ...(await named(line)),
          ...(lots.lot(line.lot) ? { lotId: lots.lot(line.lot)!._id } : {}),
        })),
      ),
      more: stock.more || lots.more,
    };
  },
});

export const losses = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockDailyFlow" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const today = dayOf(ctx);
    const { rows, more } = await daysSince(
      ctx,
      args,
      `${lossMonths(today)[0]!}-01`,
    );
    const report = lossesOf(rows, today);
    const seesCosts = await maySeeCosts(ctx);
    const shown = <T extends { readonly value: number }>({
      value,
      ...line
    }: T) => (seesCosts ? { ...line, value } : line);
    const named = productNamer(ctx, args.warehouseId);
    return {
      since: report.since,
      lost: shown(report.lost),
      foundAgain: shown(report.foundAgain),
      months: report.months.map(shown),
      /** An approved count may have several reasons in one entry. */
      reasons: report.reasons.map(({ key, ...line }) => ({
        reasons: splitReasons(key),
        ...shown(line),
      })),
      products: await Promise.all(
        report.products.map(({ key, ...line }) =>
          named({ productId: key, ...shown(line) }),
        ),
      ),
      more,
    };
  },
});

export const flow = queryWithOrg({
  args: {
    ...buildingArgs,
    productId: v.optional(v.id("finishedGoodsProducts")),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockDailyFlow" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const today = dayOf(ctx);
    const [days, stock] = await Promise.all([
      daysSince(ctx, args, flowSince(today)),
      buildingStock(ctx, args),
    ]);
    const here = piecesHere(
      stock.pallets.filter(
        ({ productId }) => !args.productId || productId === args.productId,
      ),
    );
    return {
      weeks: weeksOf(days.rows, today),
      /** What runs out first is on top. */
      lasting: await Promise.all(
        lastingOf(here, dailyUse(days.rows, today)).map(
          productNamer(ctx, args.warehouseId),
        ),
      ),
      more: days.more || stock.more,
    };
  },
});

export const age = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageZones" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const [stock, { oldDays }] = await Promise.all([
      buildingStock(ctx, args),
      stockRules(ctx, args.warehouseId),
    ]);
    const report = agesOf(
      stock.pallets.map(({ productId, pieces, since }) => ({
        productId,
        pieces,
        since: dayOf(ctx, since),
      })),
      dayOf(ctx),
      oldDays,
      AGE_BUCKET_EDGES,
    );
    return {
      ...report,
      oldDays,
      products: await Promise.all(
        report.products.map(productNamer(ctx, args.warehouseId)),
      ),
      more: stock.more,
    };
  },
});

/** Rows for a spreadsheet, a page at a time; the browser makes the file. */
const rows = queryWithOrg({
  args: {
    ...buildingArgs,
    what: v.union(
      v.literal("PALLETS"),
      v.literal("PRODUCTS"),
      v.literal("LOTS"),
      v.literal("HISTORY"),
    ),
    /** History only: these kinds, and from and to these days. */
    kinds: v.optional(v.array(historyKind)),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    (await buildingOf(ctx, args)) ? exportPage(ctx, args) : null,
});
export { rows as export };
