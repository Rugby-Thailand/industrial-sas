/** One page of organizations at a time: what every split's backfill shares. */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { splitRoleGrants } from "../lib/authorizationSeedConvex";
import type { RoleSplit } from "../model/authorization/roleSplits";

const ORGANIZATIONS_PER_BATCH = 20;
/** Most roles an organization holds (`roleRules.ts` MAX_ROLES). */
export const ROLE_LIMIT = 500;
export const batchArgs = { cursor: v.optional(v.string()) };
export const batchCursor = {
  isDone: v.boolean(),
  continueCursor: v.string(),
};
export const backfillResult = v.object({
  organizations: v.number(),
  rolesGranted: v.number(),
  rolesMarked: v.number(),
  incompleteOrgIds: v.array(v.id("organizations")),
  ...batchCursor,
});

export function organizationPage(ctx: QueryCtx, cursor: string | undefined) {
  return ctx.db
    .query("organizations")
    .withIndex("by_clerkOrganizationId")
    .paginate({ cursor: cursor ?? null, numItems: ORGANIZATIONS_PER_BATCH });
}

/** Gives one page's bridged roles the split's codes. Resume until isDone. */
export async function backfillPage(
  ctx: MutationCtx,
  split: RoleSplit,
  cursor: string | undefined,
) {
  const { page, isDone, continueCursor } = await organizationPage(ctx, cursor);
  let rolesGranted = 0;
  let rolesMarked = 0;
  const incompleteOrgIds: Id<"organizations">[] = [];
  for (const { _id: orgId } of page) {
    const result = await splitRoleGrants(ctx, orgId, [split]);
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
}
