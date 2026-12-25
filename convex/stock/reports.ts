/**
 * What the stock is worth, what was lost, what comes and goes, and the
 * history for a spreadsheet.
 */
import { v } from "convex/values";

import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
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
import { exportHistory } from "./reportsExport";
import {
  daysSince,
  lotsByCode,
  productNamer,
  usualCosts,
} from "./reportsReads";
import { buildingStock } from "./reportsStock";
import { stockRules } from "./rules";
import { historyKind } from "./schema";
import { buildingArgs, buildingOf, dayOf, ofWarehouse } from "./shared";
import { maySeeCosts } from "./people";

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
    const usual = await usualCosts(
      ctx,
      stock.pallets.map(({ productId }) => productId),
    );
    const report = valueOf(
      stock.pallets.map((pallet) => ({
        ...pallet,
        since: dayOf(ctx, pallet.since),
      })),
      // As the history counts it: the lot's cost, else the product's.
      (code, id) => lots.lot(code, id)?.unitCost ?? usual.get(id),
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
        report.lots.map(async (line) => {
          const lot = lots.lot(line.lot, line.productId);
          return { ...(await named(line)), ...(lot ? { lotId: lot._id } : {}) };
        }),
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
      ...(seesCosts ? { unpriced: report.unpriced } : {}),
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

/** The history for a spreadsheet, a page at a time; the browser makes the file. */
export const historyRows = queryWithOrg({
  args: {
    ...buildingArgs,
    kinds: v.optional(v.array(historyKind)),
    byUserId: v.optional(v.id("users")),
    /** ISO days, both included. */
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockHistory" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    (await buildingOf(ctx, args)) ? exportHistory(ctx, args) : null,
});
