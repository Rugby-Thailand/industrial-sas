/**
 * Adds the jobs on pallets from before the daily stats counted them, and the
 * latest job of their customers (`convex/lib/latestPalletJob.ts`). Run once
 * per deployment and let it chain to the end:
 * `npx convex run finishedGoods/palletJobHistory:fill '{"chain":true}'`.
 *
 * A job is counted by the same rule as a change of it
 * (`convex/lib/dailyHistory.ts`), and what it counted is written down in
 * `finishedGoodsCountedJobs`. So a repeated run, one that stopped halfway, or
 * a truck that leaves meanwhile never counts a job twice. The delivery date is
 * the one the job has now; nobody wrote down an earlier one. Nights that are
 * over keep the stock that was counted then.
 *
 * `takeBack` with `{"chain":true}` takes off again what `fill` added to the
 * days, of the jobs that did not change since. A job that a change counted
 * anew, for example because a truck left with it, stays whole.
 *
 * `takeBack` with `{"chain":true,"all":true}` takes every job on pallets off
 * the days, and the latest one off their customers. It is the last thing to do
 * before this code is reverted. Whatever changes a job after it is counted
 * again: then run it again, because the older schema refuses a customer's row
 * that still has one.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { countPalletJobs, uncountPalletJobs } from "../lib/dailyHistory";
import {
  clearLatestPalletJob,
  refreshLatestPalletJobs,
} from "../lib/latestPalletJob";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";

/** Jobs per transaction, each up to seven reads and six writes. */
const PAGE = 50;
const REQUEST = "pallet-job-history";

const pageArgs = {
  cursor: v.optional(v.union(v.string(), v.null())),
  /** Schedule the next page until the table is done. */
  chain: v.optional(v.boolean()),
};
const pageResult = v.object({
  jobs: v.number(),
  /** Of these, how many are written down now, or not any more. */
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
      const db = tenantDb(ctx, orgId);
      changed += await countPalletJobs(
        db,
        organization?.settings.timezone,
        jobs,
      );
      await refreshLatestPalletJobs(
        db,
        jobs.filter(({ status }) => status === "OPEN"),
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
    else if (args.chain && all)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.palletJobHistory.takeBackLatest,
        { chain: true },
      );
    return {
      jobs: page.page.length,
      changed: rows.length,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** The second half of `takeBack` with `all`, which starts it. */
export const takeBackLatest = internalMutation({
  args: pageArgs,
  returns: pageResult,
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("customerWarehouseActivity")
      .paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    const rows = page.page.filter(
      (row: Doc<"customerWarehouseActivity">) => row.latestPalletJob,
    );
    for (const row of rows)
      await clearLatestPalletJob(tenantDb(ctx, row.orgId), row);
    if (args.chain && !page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.palletJobHistory.takeBackLatest,
        { cursor: page.continueCursor, chain: true },
      );
    return {
      jobs: page.page.length,
      changed: rows.length,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
