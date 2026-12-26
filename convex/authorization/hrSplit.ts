/**
 * Data migration of the HR split: `hr.admin.manage` became ten HR codes and
 * one for giving basic roles (`model/authorization/roleSplits.ts`).
 *
 * Nothing has to run for access to stay the same: until a role is split, its
 * `hr.admin.manage` grants all eleven. The new built-in HR roles need every
 * role split first. After the deploy, and once an HR administrator, a team
 * lead and a member of staff have confirmed they can still work:
 *
 *   npx convex run --prod authorization/hrSplit:backfill '{}'
 *
 * Pass `continueCursor` back as `cursor` until `isDone`, then confirm that
 * `authorization/hrSplit:verify` lists no role on any page. Both are safe to
 * repeat. Nobody should edit an HR role between the deploy and the end of the
 * backfill: undoing the split drops what a role with only some codes holds.
 *
 * `hr.admin.manage` stays stored beside the eleven until the split can no
 * longer be undone, and grants them all wherever it is stored. A role saved by
 * the version before the split has it without them; running the backfill again
 * stores them.
 */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, internalQuery } from "../_generated/server";
import { HR_SPLIT, isBridged } from "../model/authorization/roleSplits";
import {
  ROLE_LIMIT,
  backfillPage,
  backfillResult,
  batchArgs,
  batchCursor,
  organizationPage,
} from "./splitBatches";

/** Gives each unsplit HR administration role the eleven codes. */
export const backfill = internalMutation({
  args: batchArgs,
  returns: backfillResult,
  handler: async (ctx, { cursor }) => await backfillPage(ctx, HR_SPLIT, cursor),
});

/**
 * Roles that store `hr.admin.manage` and are not split yet, or lack one of
 * the eleven codes.
 */
export const verify = internalQuery({
  args: batchArgs,
  returns: v.object({
    ...batchCursor,
    unfinished: v.array(
      v.object({
        orgId: v.id("organizations"),
        roleIds: v.array(v.id("roles")),
      }),
    ),
  }),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await organizationPage(
      ctx,
      cursor,
    );
    const unfinished = [];
    for (const { _id: orgId } of page) {
      const sourceGrants = await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_permissionCode", (q) =>
          q.eq("orgId", orgId).eq("permissionCode", HR_SPLIT.source),
        )
        .take(ROLE_LIMIT + 1);
      const roleIds: Id<"roles">[] = [];
      for (const roleId of new Set(sourceGrants.map((row) => row.roleId))) {
        const role = await ctx.db.get("roles", roleId);
        if (role === null) continue;
        const rows = await ctx.db
          .query("rolePermissions")
          .withIndex("by_orgId_roleId_permissionCode", (q) =>
            q.eq("orgId", orgId).eq("roleId", roleId),
          )
          .take(ROLE_LIMIT);
        const stored = new Set(rows.map((row) => row.permissionCode));
        if (
          isBridged(role, HR_SPLIT) ||
          !HR_SPLIT.targets.every((code) => stored.has(code))
        )
          roleIds.push(roleId);
      }
      if (roleIds.length > 0) unfinished.push({ orgId, roleIds });
    }
    return { isDone, continueCursor, unfinished };
  },
});
