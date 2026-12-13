import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { grantModuleToOrgAdmin } from "../lib/authorizationSeedConvex";
import { STAFF_LINE_ENTITLEMENT as key } from "../model/authorization/navigationPermissions";
import { tenantWriter, connectionOf } from "../lib/staffLineBindings";
import { scheduleFirstRate, seedAgents } from "../chat";

const args = { orgId: v.id("organizations") };
export const enableForOrganization = internalMutation({
  args,
  returns: v.object({
    orgAdmin: v.union(
      v.literal("missing"),
      v.literal("customized"),
      v.literal("current"),
      v.literal("upgraded"),
    ),
    added: v.number(),
  }),
  handler: async (ctx, { orgId }) => {
    const row = await ctx.db
      .query("entitlements")
      .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId).eq("key", key))
      .unique();
    if (!row)
      await ctx.db.insert("entitlements", { orgId, key, enabled: true });
    else if (!row.enabled)
      await ctx.db.patch("entitlements", row._id, { enabled: true });
    await seedAgents(tenantWriter(ctx.db, orgId));
    await scheduleFirstRate(ctx);
    return grantModuleToOrgAdmin(ctx, orgId, key);
  },
});
export const disableForOrganization = internalMutation({
  args,
  returns: v.object({ disabled: v.boolean() }),
  handler: async (ctx, { orgId }) => {
    const row = await ctx.db
      .query("entitlements")
      .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId).eq("key", key))
      .unique();
    if (!row?.enabled) return { disabled: false };
    await ctx.db.patch("entitlements", row._id, { enabled: false });
    const connection = await connectionOf(tenantWriter(ctx.db, orgId));
    if (connection)
      await ctx.db.patch("staffLineConnections", connection._id, {
        enabled: false,
        revision: connection.revision + 1,
      });
    return { disabled: true };
  },
});
