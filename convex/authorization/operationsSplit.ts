/**
 * #353 data migration: Finished Goods operations get their own code, split
 * from Building layouts editing (`masterData.storageLayout.manage`).
 *
 * Nothing has to run for access to stay the same: until a role is split,
 * its layout grant also grants Finished Goods operations
 * (`model/authorization/roleSplits.ts`). Run the backfill after the
 * deploy so every role holds the new code explicitly:
 *
 *   npx convex run --prod authorization/operationsSplit:backfill '{}'
 *
 * Pass `continueCursor` back as `cursor` until `isDone`, then confirm
 * `authorization/operationsSplit:verify` reports no bridged role before the
 * follow-up removes the bridge. Both are safe to repeat.
 */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, internalQuery } from "../_generated/server";
import { OPERATIONS_SPLIT, isBridged } from "../model/authorization/roleSplits";
import {
  ROLE_LIMIT,
  backfillPage,
  backfillResult,
  batchArgs,
  batchCursor,
  organizationPage,
} from "./splitBatches";

/** Gives each bridged layout role the operations code. Resume until isDone. */
export const backfill = internalMutation({
  args: batchArgs,
  returns: backfillResult,
  handler: async (ctx, { cursor }) =>
    await backfillPage(ctx, OPERATIONS_SPLIT, cursor),
});

/** Roles that still get Finished Goods operations only through the bridge. */
export const verify = internalQuery({
  args: batchArgs,
  returns: v.object({
    ...batchCursor,
    bridged: v.array(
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
    const bridged = [];
    for (const { _id: orgId } of page) {
      const layoutGrants = await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_permissionCode", (q) =>
          q.eq("orgId", orgId).eq("permissionCode", OPERATIONS_SPLIT.source),
        )
        .take(ROLE_LIMIT + 1);
      const roleIds: Id<"roles">[] = [];
      for (const roleId of new Set(layoutGrants.map((row) => row.roleId))) {
        const role = await ctx.db.get("roles", roleId);
        if (role !== null && isBridged(role, OPERATIONS_SPLIT))
          roleIds.push(roleId);
      }
      if (roleIds.length > 0) bridged.push({ orgId, roleIds });
    }
    return { isDone, continueCursor, bridged };
  },
});
