import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { PAYROLL_PAYMENTS_ENTITLEMENT as key } from "../model/authorization/navigationPermissions";

/**
 * Turn paying from here on or off for one organization, run by an operator
 * once its two compared months are accepted. Every organization starts off,
 * and no screen can change it. Runs, payments and payslips stay either way.
 */
export const setPayments = internalMutation({
  args: { orgId: v.id("organizations"), enabled: v.boolean() },
  returns: v.object({ enabled: v.boolean(), changed: v.boolean() }),
  handler: async (ctx, { orgId, enabled }) => {
    if ((await ctx.db.get("organizations", orgId)) === null)
      throw new Error("There is no such organization.");
    const row = await ctx.db
      .query("entitlements")
      .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId).eq("key", key))
      .unique();
    if ((row?.enabled ?? false) === enabled) return { enabled, changed: false };
    if (row === null)
      await ctx.db.insert("entitlements", { orgId, key, enabled });
    else await ctx.db.patch("entitlements", row._id, { enabled });
    const now = Date.now();
    const action = enabled
      ? "hr.payroll.payments.on"
      : "hr.payroll.payments.off";
    await ctx.db.insert("auditEvents", {
      orgId,
      occurredAt: now,
      actorKind: "SYSTEM",
      actorPlatformRef: "payroll-provisioning",
      action,
      entityTable: "entitlements",
      outcome: "ALLOWED",
      requestId: `${action}-${now}`,
    });
    return { enabled, changed: true };
  },
});
