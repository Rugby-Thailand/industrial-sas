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
import {
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { splitRoleGrants } from "../lib/authorizationSeedConvex";
import { OPERATIONS_SPLIT, isBridged } from "../model/authorization/roleSplits";

const ORGANIZATIONS_PER_BATCH = 20;
/** Most roles an organization holds (`roleRules.ts` MAX_ROLES). */
const ROLE_LIMIT = 500;
const batchArgs = { cursor: v.optional(v.string()) };
const batchCursor = { isDone: v.boolean(), continueCursor: v.string() };

function organizationPage(ctx: QueryCtx, cursor: string | undefined) {
  return ctx.db
    .query("organizations")
    .withIndex("by_clerkOrganizationId")
    .paginate({ cursor: cursor ?? null, numItems: ORGANIZATIONS_PER_BATCH });
}

/** Gives each bridged layout role the operations code. Resume until isDone. */
export const backfill = internalMutation({
  args: batchArgs,
  returns: v.object({
    organizations: v.number(),
    rolesGranted: v.number(),
    rolesMarked: v.number(),
    incompleteOrgIds: v.array(v.id("organizations")),
    ...batchCursor,
  }),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await organizationPage(
      ctx,
      cursor,
    );
    let rolesGranted = 0;
    let rolesMarked = 0;
    const incompleteOrgIds: Id<"organizations">[] = [];
    for (const { _id: orgId } of page) {
      const result = await splitRoleGrants(ctx, orgId, [OPERATIONS_SPLIT]);
      rolesGranted += result.granted;
      rolesMarked += result.marked;
      if (!result.complete) incompleteOrgIds.push(orgId);
    }
    return {
      organizations: page.length,
      rolesGranted,
      rolesMarked,
      incompleteOrgIds,
      isDone,
      continueCursor,
    };
  },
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
