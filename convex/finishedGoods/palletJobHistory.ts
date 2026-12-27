/**
 * Adds the jobs on pallets that were packed or finished before the daily stats
 * counted them. Run once per deployment and let it chain to the end:
 * `npx convex run finishedGoods/palletJobHistory:fill '{"chain":true}'`.
 *
 * A job is counted by the same rule as a change of it
 * (`convex/lib/dailyHistory.ts`), and what it counted is written down in
 * `finishedGoodsCountedJobs`. So a repeated run, one that stopped halfway, or
 * a truck that leaves meanwhile never counts a job twice. The delivery date is
 * the one the job has now; nobody wrote down an earlier one. Nights that are
 * over keep the stock that was counted then.
 *
 * `takeBack` is the way back: it takes those jobs off their days, exactly as
 * they were added, or with `{"all":true}` every job on pallets.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { countPalletJobs, uncountPalletJobs } from "../lib/dailyHistory";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";

/** Jobs per transaction, each up to five reads and five writes. */
const PAGE = 50;
const REQUEST = "pallet-job-history";

const pageArgs = {
  cursor: v.optional(v.union(v.string(), v.null())),
  /** Schedule the next page until the table is done. */
  chain: v.optional(v.boolean()),
};
const pageResult = v.object({
  jobs: v.number(),
  /** Of these, how many changed what the days say. */
  changed: v.number(),
  isDone: v.boolean(),
  continueCursor: v.string(),
});

const tenantDb = (ctx: MutationCtx, orgId: Id<"organizations">) =>
  createTenantDocumentAccess(
    { orgId, requestId: REQUEST },
    createMutationTenantStorage(ctx, REQUEST),
  );

/** The rows of a page by their organisation: each has its own days. */
function byOrganisation<Row extends { readonly orgId: Id<"organizations"> }>(
  rows: readonly Row[],
) {
  const groups = new Map<Id<"organizations">, Row[]>();
  for (const row of rows)
    groups.set(row.orgId, [...(groups.get(row.orgId) ?? []), row]);
  return [...groups];
}

export const fill = internalMutation({
  args: pageArgs,
  returns: pageResult,
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("stockPackJobs")
      .paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    let changed = 0;
    for (const [orgId, jobs] of byOrganisation(page.page)) {
      const organization = await ctx.db.get("organizations", orgId);
      changed += await countPalletJobs(
        tenantDb(ctx, orgId),
        organization?.settings.timezone,
        jobs,
      );
    }
    if (args.chain && !page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.palletJobHistory.fill,
        { cursor: page.continueCursor, chain: true },
      );
    return {
      jobs: page.page.length,
      changed,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const takeBack = internalMutation({
  args: {
    ...pageArgs,
    /** Also the jobs that a change counted, not only those of `fill`. */
    all: v.optional(v.boolean()),
  },
  returns: pageResult,
  handler: async (ctx, args) => {
    const { all = false } = args;
    const page = await ctx.db
      .query("finishedGoodsCountedJobs")
      .paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    const rows = page.page.filter(
      (row: Doc<"finishedGoodsCountedJobs">) => all || row.backfilled === true,
    );
    for (const [orgId, theirs] of byOrganisation(rows))
      await uncountPalletJobs(tenantDb(ctx, orgId), theirs);
    if (args.chain && !page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.palletJobHistory.takeBack,
        { cursor: page.continueCursor, chain: true, all },
      );
    return {
      jobs: page.page.length,
      changed: rows.length,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
