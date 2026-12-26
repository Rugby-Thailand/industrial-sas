/**
 * Gives every organization the built-in roles it does not have yet: HR
 * officer, Payroll officer and Pay approver. A new organization gets them
 * when it is made, an older one with its next identity sync or here, whichever
 * is first. Nobody receives a role by this, and a role that exists is not
 * changed.
 *
 * Run it after `authorization/hrSplit:backfill` is done and its `verify` lists
 * nothing:
 *
 *   npx convex run --prod authorization/builtinRoles:seed '{}'
 *
 * Pass `continueCursor` back as `cursor` until `isDone`. Safe to repeat.
 */
import { v } from "convex/values";

import { internalMutation } from "../_generated/server";
import { seedAuthorizationForOrganization } from "../lib/authorizationSeedConvex";
import { batchArgs, batchCursor, organizationPage } from "./splitBatches";

export const seed = internalMutation({
  args: batchArgs,
  returns: v.object({
    organizations: v.number(),
    rolesInserted: v.number(),
    ...batchCursor,
  }),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await organizationPage(
      ctx,
      cursor,
    );
    let rolesInserted = 0;
    for (const { _id: orgId } of page)
      rolesInserted += (await seedAuthorizationForOrganization(ctx, orgId))
        .rolesInserted;
    return {
      organizations: page.length,
      rolesInserted,
      isDone,
      continueCursor,
    };
  },
});
