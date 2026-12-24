/** The book of changes, what a change touched, and undoing one. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { command } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import { addDays, isIsoDate } from "../model/hr/calendar";
import type { StockOutcome } from "./command";
import { entryViews, historyPage, pageAbout } from "./historyEntries";
import { whyNotUndo } from "./historyUndo";
import { historyKind } from "./schema";
import {
  buildingArgs,
  buildingOf,
  ofWarehouse,
  refused,
  rowOf,
  warehouseArgs,
  writeArgs,
} from "./shared";
import { undoChange } from "./undoing";

const TABLE = "stockHistory";
const pageArgs = {
  cursor: v.optional(v.string()),
  limit: v.optional(v.number()),
};
const NONE = { items: [], cursor: null };

export const entries = queryWithOrg({
  args: {
    ...buildingArgs,
    ...pageArgs,
    kinds: v.optional(v.array(historyKind)),
    byUserId: v.optional(v.id("users")),
    /** ISO days, both included. */
    from: v.optional(v.string()),
    to: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { from, to } = args;
    if (!(await buildingOf(ctx, args))) return NONE;
    const { timezone } = ctx.tenant.organization.settings;
    const { items, cursor } = await historyPage(
      ctx,
      {
        buildingId: args.buildingId,
        kinds: args.kinds,
        byUserId: args.byUserId,
        from:
          from !== undefined && isIsoDate(from)
            ? businessDayStart(timezone, from)
            : undefined,
        until:
          to !== undefined && isIsoDate(to)
            ? businessDayStart(timezone, addDays(to, 1))
            : undefined,
      },
      args,
    );
    return { items: await entryViews(ctx, args.warehouseId, items), cursor };
  },
});

export const about = queryWithOrg({
  args: { ...warehouseArgs, ...pageArgs, subject: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { items, cursor } = await pageAbout(
      ctx,
      args.warehouseId,
      args.subject,
      args,
    );
    return { items: await entryViews(ctx, args.warehouseId, items), cursor };
  },
});

export const entry = queryWithOrg({
  args: { ...warehouseArgs, historyId: v.id("stockHistory") },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE, id: (args) => args.historyId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const row = await rowOf<Doc<"stockHistory">>(
      ctx,
      TABLE,
      args.warehouseId,
      args.historyId,
    );
    if (!row) return null;
    const [views, pallets, places, problem] = await Promise.all([
      entryViews(ctx, args.warehouseId, [row]),
      Promise.all(
        row.palletIds.map((id) =>
          ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
            "finishedGoodsPallets",
            id,
          ),
        ),
      ),
      Promise.all(
        row.locationIds.map((id) =>
          ctx.tenantDb.get<Doc<"locations">>("locations", id),
        ),
      ),
      whyNotUndo(ctx, row),
    ]);
    const named = (rows: readonly ({ _id: string; code: string } | null)[]) =>
      rows.flatMap((item) => (item ? [{ id: item._id, code: item.code }] : []));
    const later = problem && "later" in problem ? problem.later : undefined;
    return {
      ...views[0]!,
      pallets: named(pallets),
      places: named(places),
      undo: problem && {
        code: problem.code,
        ...(later
          ? {
              later: {
                id: later._id,
                at: later.at,
                text: later.text,
                buildingId: later.buildingId,
              },
            }
          : {}),
      },
    };
  },
});

/** Takes one change back. Needs the right that the change itself needed. */
export const undo = mutationWithOrg({
  args: { ...writeArgs, historyId: v.id("stockHistory") },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE, id: (args) => args.historyId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args): Promise<StockOutcome> =>
    command(ctx, args, "stock.history.undo", TABLE, async () => {
      const row = await rowOf<Doc<"stockHistory">>(
        ctx,
        TABLE,
        args.warehouseId,
        args.historyId,
      );
      if (!row) return refused("ENTRY_NOT_FOUND");
      const problem = await whyNotUndo(ctx, row);
      if (problem) return refused(problem.code);
      await undoChange(ctx, row);
      return { documentId: row._id };
    }),
});
