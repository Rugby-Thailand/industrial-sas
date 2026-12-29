/** News on or off, who it may go to and whether people confirm reading. */
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { POLICY_PRESET, thailandDefaults } from "../model/hr/policy";
import { policyVersions } from "./policies";
import { fail, hrCommand, orgClock } from "./shared";

const audienceValidator = v.union(v.literal("ORGANIZATION"), v.literal("SITE"));

/** A notice keeps its own audience, so only the newest setting matters. */
async function newestSetting(ctx: TenantFunctionContext) {
  const rows = (await policyVersions(ctx, "ANNOUNCEMENTS")) ?? [];
  return [...rows]
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
    .at(-1);
}

export const current = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPolicyVersions" },
  handler: async (ctx) => {
    if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
      return { ok: false as const, code: "POLICY_ORG_SCOPE_REQUIRED" };
    const row = await newestSetting(ctx);
    const config = row?.config ?? thailandDefaults();
    return {
      ok: true as const,
      on: row !== undefined && row.off !== true,
      audience: config.announcementAudience,
      confirm: config.announcementAcknowledgment,
      version: row?.activatedAt ?? 0,
    };
  },
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    expectedVersion: v.number(),
    on: v.boolean(),
    audience: audienceValidator,
    confirm: v.boolean(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPolicyVersions" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.news.saveSwitch",
      requestId: args.requestId,
      payload: args,
      table: "hrPolicyVersions",
      replay: async () =>
        ctx.tenant.membership.scopeMode === "ORG_WIDE"
          ? { on: args.on }
          : fail("POLICY_ORG_SCOPE_REQUIRED"),
      run: async () => {
        if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
          return fail("POLICY_ORG_SCOPE_REQUIRED");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        const row = await newestSetting(ctx);
        if ((row?.activatedAt ?? 0) !== args.expectedVersion)
          return fail("POLICY_STALE");
        const wasOn = row !== undefined && row.off !== true;
        const fields = {
          config: {
            ...(row?.config ?? thailandDefaults()),
            announcementAudience: args.audience,
            announcementAcknowledgment: args.confirm,
          },
          effectiveDate:
            wasOn && args.on && row.effectiveDate < clock.today
              ? row.effectiveDate
              : clock.today,
          off: args.on ? undefined : (true as const),
          activatedAt: Math.max(clock.now, (row?.activatedAt ?? 0) + 1),
          activatedByUserId: ctx.tenant.actor._id,
        };
        const documentId =
          row?._id ??
          (await ctx.tenantDb.insert("hrPolicyVersions", {
            ...fields,
            capability: "ANNOUNCEMENTS",
            version: 1,
            draftVersion: 0,
            preset: POLICY_PRESET,
            coverageConfirmed: true,
            existingBenefitsReviewed: true,
          }));
        if (row !== undefined)
          await ctx.tenantDb.patch("hrPolicyVersions", row._id, fields);
        return {
          documentId,
          extra: { on: args.on },
          changes: [
            { field: "on", from: String(wasOn), to: String(args.on) },
            { field: "audience", to: args.audience },
            { field: "confirm", to: String(args.confirm) },
          ],
        };
      },
    }),
});
