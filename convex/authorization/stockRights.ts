/**
 * Data migration: the storage map's stock rights reach roles that were saved
 * before the map had any. Run it once after the deploy, and pass
 * `continueCursor` back as `cursor` until `isDone`:
 *
 *   npx convex run --prod authorization/stockRights:grant '{}'
 *
 * Whoever does the daily work with finished goods gets the daily rights.
 * Who may also change the layout gets those of a stock lead. A role that has
 * one of the rights was set by an administrator and is left alone, so the
 * migration can be repeated.
 */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { seedPermissionDefinitions } from "../lib/authorizationSeedConvex";
import {
  PERMISSIONS_BY_CODE,
  STOCK_PERMISSION_CODES,
} from "../lib/permissions";
import { CODE } from "../model/authorization/featureRegistry";

const ORGANIZATIONS_PER_BATCH = 20;
/** Most roles an organization holds (`roleRules.ts` MAX_ROLES). */
const ROLE_LIMIT = 500;
const DAILY_CODES: readonly string[] = [
  CODE.stock.movePallets,
  CODE.stock.handleGoods,
  CODE.stock.countStock,
  CODE.stock.planWork,
];

export const grant = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({
    organizations: v.number(),
    rolesGranted: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, { cursor }) => {
    await seedPermissionDefinitions(
      ctx,
      STOCK_PERMISSION_CODES.map((code) => PERMISSIONS_BY_CODE.get(code)!),
    );
    const { page, isDone, continueCursor } = await ctx.db
      .query("organizations")
      .withIndex("by_clerkOrganizationId")
      .paginate({ cursor: cursor ?? null, numItems: ORGANIZATIONS_PER_BATCH });
    let rolesGranted = 0;
    for (const { _id: orgId } of page) {
      const rolesWith = async (permissionCode: string) => {
        const grants = await ctx.db
          .query("rolePermissions")
          .withIndex("by_orgId_permissionCode", (q) =>
            q.eq("orgId", orgId).eq("permissionCode", permissionCode),
          )
          .take(ROLE_LIMIT);
        return new Set<Id<"roles">>(grants.map(({ roleId }) => roleId));
      };
      const [daily, leads, ...known] = await Promise.all([
        rolesWith(CODE.finishedGoodsOperations.update),
        rolesWith(CODE.buildingLayouts.update),
        ...STOCK_PERMISSION_CODES.map(rolesWith),
      ]);
      for (const roleId of new Set([...daily, ...leads])) {
        if (known.some((roles) => roles.has(roleId))) continue;
        const codes = leads.has(roleId) ? STOCK_PERMISSION_CODES : DAILY_CODES;
        for (const permissionCode of codes)
          await ctx.db.insert("rolePermissions", {
            orgId,
            roleId,
            permissionCode,
          });
        rolesGranted += 1;
      }
    }
    return { organizations: page.length, rolesGranted, isDone, continueCursor };
  },
});
