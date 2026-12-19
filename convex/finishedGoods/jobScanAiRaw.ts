/**
 * The AI provider's raw ticket reading, stored beside its job scan instead of
 * on it, so list, search and dashboard reads of many scans do not carry it.
 *
 * `migrateLegacyAiRaw` moves the deprecated `finishedGoodsJobScans.aiRaw`
 * field here. Run it once per deployment and let it chain to the end:
 * `npx convex run finishedGoods/jobScanAiRaw:migrateLegacyAiRaw '{"chain":true}'`.
 * Re-running is safe; scans already moved are skipped.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import type { TenantDocumentAccess } from "../lib/tenantDb";

const TABLE = "finishedGoodsJobScanAiRaw";
const INDEX = "by_orgId_jobScanId";
/** Scans read per migration transaction. */
const MIGRATION_PAGE = 100;

export async function saveJobScanAiRaw(
  db: TenantDocumentAccess,
  jobScanId: Id<"finishedGoodsJobScans">,
  aiRaw: string,
) {
  await db.insert(TABLE, { jobScanId, aiRaw });
}

export async function deleteJobScanAiRaw(
  db: TenantDocumentAccess,
  jobScanId: Id<"finishedGoodsJobScans">,
) {
  const row = await db
    .byIndex<Doc<typeof TABLE>>(TABLE, INDEX, [
      { field: "jobScanId", value: jobScanId },
    ])
    .unique();
  if (row) await db.delete(TABLE, row._id);
}

export const migrateLegacyAiRaw = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
    /** Schedule the next page until the table is done. */
    chain: v.optional(v.boolean()),
  },
  returns: v.object({
    scanned: v.number(),
    moved: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? MIGRATION_PAGE;
    if (
      !Number.isInteger(batchSize) ||
      batchSize < 1 ||
      batchSize > MIGRATION_PAGE
    )
      throw new Error(
        `batchSize must be an integer from 1 to ${MIGRATION_PAGE}`,
      );
    const page = await ctx.db
      .query("finishedGoodsJobScans")
      .paginate({ cursor: args.cursor ?? null, numItems: batchSize });
    let moved = 0;
    for (const scan of page.page) {
      if (scan.aiRaw === undefined) continue;
      // Each row stays in its scan's tenant; an earlier partial run's row wins.
      const existing = await ctx.db
        .query(TABLE)
        .withIndex(INDEX, (q) =>
          q.eq("orgId", scan.orgId).eq("jobScanId", scan._id),
        )
        .unique();
      if (!existing)
        await ctx.db.insert(TABLE, {
          orgId: scan.orgId,
          jobScanId: scan._id,
          aiRaw: scan.aiRaw,
        });
      await ctx.db.patch("finishedGoodsJobScans", scan._id, {
        aiRaw: undefined,
      });
      moved += 1;
    }
    if (args.chain && !page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.jobScanAiRaw.migrateLegacyAiRaw,
        { cursor: page.continueCursor, batchSize, chain: true },
      );
    return {
      scanned: page.page.length,
      moved,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
