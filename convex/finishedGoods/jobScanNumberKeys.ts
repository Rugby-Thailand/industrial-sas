/**
 * Gives every sheet saved before `numberKey` existed the number of its job as
 * numbers are compared. Run once per deployment and let it chain to the end:
 * `npx convex run finishedGoods/jobScanNumberKeys:fill '{"chain":true}'`.
 * Re-running is safe: a sheet that has its key is left alone. Until it has
 * run, `sheetsInStock` (`convex/lib/palletJobs.ts`) compares these sheets
 * itself.
 *
 * It is no correction of the sheet: `updatedAt` stays, and no search row,
 * total or daily number is made from the key.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { numberKey } from "../model/stock/packJobs";

/** Sheets read per transaction. */
const PAGE = 100;

export const fill = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    /** Schedule the next page until the table is done. */
    chain: v.optional(v.boolean()),
  },
  returns: v.object({
    sheets: v.number(),
    filled: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("finishedGoodsJobScans")
      .paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    let filled = 0;
    for (const sheet of page.page) {
      const key = numberKey(sheet.factoryOrder);
      if (sheet.numberKey === key) continue;
      await ctx.db.patch("finishedGoodsJobScans", sheet._id, {
        numberKey: key,
      });
      filled += 1;
    }
    if (args.chain && !page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.jobScanNumberKeys.fill,
        { cursor: page.continueCursor, chain: true },
      );
    return {
      sheets: page.page.length,
      filled,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
