/**
 * Effective-dated work rules: lateness, points, reminders and overtime.
 *
 * One version per start date. Rules classify live days as they are read, so
 * a version that starts in the past changes open days at once and has to be
 * confirmed; results frozen with a closed period never change. Overtime
 * already calculated follows a rule change through `recalculate.apply`.
 */
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { compareDates, isIsoDate } from "../model/hr/calendar";
import { normalizeReason } from "../model/hr/employee";
import {
  MINIMUM_OVERTIME_RATES,
  rulesOn,
  workRuleConfigError,
} from "../model/hr/workRuleConfig";
import {
  MAX_RULE_VERSIONS,
  ruleVersions,
  type RuleVersion,
} from "./dayResults";
import { workRuleConfig } from "./schema/workRules";
import { diff, fail, hrCommand, orgClock } from "./shared";

const versionView = (row: RuleVersion) => ({
  id: row._id,
  effectiveFrom: row.effectiveFrom,
  status: row.status,
  rules: row.rules,
  ...(row.reason === undefined ? {} : { reason: row.reason }),
  version: row.version,
  updatedAt: row.updatedAt,
});

/** Every version, newest first, with the one in force today. */
export const list = queryWithOrg({
  args: { clockRefresh: v.optional(v.number()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrWorkRuleVersions" },
  handler: async (ctx) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const versions = await ruleVersions(ctx);
    const current = rulesOn(versions, clock.today);
    return {
      ok: true as const,
      today: clock.today,
      currentId: versions.find((row) => row.rules === current)?._id ?? null,
      minimumRates: MINIMUM_OVERTIME_RATES,
      items: [...versions].reverse().map(versionView),
    };
  },
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    effectiveFrom: v.string(),
    /** 0 for a new date; the loaded version when changing a saved one. */
    expectedVersion: v.number(),
    rules: workRuleConfig,
    reason: v.optional(v.string()),
    confirmRetroactive: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrWorkRuleVersions" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.workRules.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrWorkRuleVersions",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        if (!isIsoDate(args.effectiveFrom))
          return fail("DATE_INVALID", "effectiveFrom");
        const invalid = workRuleConfigError(args.rules);
        if (invalid !== null) return fail("WORK_RULES_INVALID", invalid);
        const reason =
          args.reason === undefined ? undefined : normalizeReason(args.reason);
        if (reason === null) return fail("REASON_INVALID", "reason");
        if (
          compareDates(args.effectiveFrom, clock.today) < 0 &&
          args.confirmRetroactive !== true
        )
          return fail("RETROACTIVE_CONFIRMATION_REQUIRED", "effectiveFrom");
        const versions = await ruleVersions(ctx);
        const before =
          versions.find((row) => row.effectiveFrom === args.effectiveFrom) ??
          null;
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("WORK_RULES_STALE");
        if (before === null && versions.length >= MAX_RULE_VERSIONS)
          return fail("LIMIT_EXCEEDED");
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = {
          effectiveFrom: args.effectiveFrom,
          status: "ACTIVE" as const,
          rules: args.rules,
          reason,
        };
        const id =
          before?._id ??
          (await ctx.tenantDb.insert("hrWorkRuleVersions", {
            ...fields,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            updatedAt: now,
            updatedByUserId: actor,
          }));
        if (before !== null)
          await ctx.tenantDb.patch("hrWorkRuleVersions", before._id, {
            ...fields,
            version: before.version + 1,
            updatedAt: now,
            updatedByUserId: actor,
          });
        return {
          documentId: id,
          changes: diff(before as Record<string, unknown> | null, fields),
        };
      },
    }),
});

/** Stop using a version; the one before it applies again from its date. */
export const voidVersion = mutationWithOrg({
  args: {
    requestId: v.string(),
    versionId: v.id("hrWorkRuleVersions"),
    expectedVersion: v.number(),
    confirmRetroactive: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrWorkRuleVersions", id: (args) => args.versionId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.workRules.void",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrWorkRuleVersions",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const row = await ctx.tenantDb.get<RuleVersion>(
          "hrWorkRuleVersions",
          args.versionId,
        );
        if (row === null) return fail("NOT_FOUND", "versionId");
        if (row.version !== args.expectedVersion || row.status === "VOID")
          return fail("WORK_RULES_STALE");
        if (
          compareDates(row.effectiveFrom, clock.today) < 0 &&
          args.confirmRetroactive !== true
        )
          return fail("RETROACTIVE_CONFIRMATION_REQUIRED", "versionId");
        await ctx.tenantDb.patch("hrWorkRuleVersions", row._id, {
          status: "VOID",
          version: row.version + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        });
        return {
          documentId: row._id,
          changes: [{ field: "status", from: "ACTIVE", to: "VOID" }],
        };
      },
    }),
});
