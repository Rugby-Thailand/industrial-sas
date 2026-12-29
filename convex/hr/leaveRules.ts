/**
 * The company's leave days, saved and switched on in one step. Balances
 * follow by themselves (`leaveOpening`), so nothing about people is written
 * here and the number of people does not matter.
 */
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import {
  POLICY_PRESET,
  POLICY_SOURCES,
  thailandDefaults,
  validatePolicy,
  type PolicyConfig,
} from "../model/hr/policy";
import { leaveRules, type LeaveRuleRow } from "./leaveOpening";
import { policyDraft } from "./policies";
import { fail, hrCommand, orgClock } from "./shared";

/** The numbers HR sets; the rest of a policy is not about leave. */
const daysValidator = v.object({
  annualDays: v.number(),
  firstYearAnnualDays: v.number(),
  sickPaidDays: v.number(),
  personalDays: v.number(),
  maternityDays: v.number(),
  maternityPaidDays: v.number(),
  spouseDays: v.number(),
  newbornCareDays: v.number(),
  newbornCarePayPercent: v.number(),
  militaryPaidDays: v.number(),
});
type LeaveDays = typeof daysValidator.type;
const DAY_FIELDS = Object.keys(
  daysValidator.fields,
) as readonly (keyof LeaveDays)[];
const daysOf = (config: PolicyConfig) =>
  Object.fromEntries(
    DAY_FIELDS.map((field) => [field, config[field]]),
  ) as LeaveDays;

const orgWide = (ctx: TenantFunctionContext) =>
  ctx.tenant.membership.scopeMode === "ORG_WIDE";

/**
 * Whether nobody has used these rules yet: the only ones, without a request
 * or an opened year. A slip may then still be put right, downwards as well.
 */
async function untouched(
  ctx: TenantFunctionContext,
  rules: readonly LeaveRuleRow[],
) {
  if (rules.length !== 1) return false;
  const [request, account] = await Promise.all([
    ctx.tenantDb
      .byIndex("hrLeaveRequests", "by_orgId_status_submittedAt")
      .first(),
    ctx.tenantDb
      .byIndex("hrLeaveAccounts", "by_orgId_employeeId_type_periodStart")
      .first(),
  ]);
  return request === null && account === null;
}

export const current = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPolicyVersions" },
  handler: async (ctx) => {
    const clock = orgClock(ctx);
    if (!clock) return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (!orgWide(ctx))
      return { ok: false as const, code: "POLICY_ORG_SCOPE_REQUIRED" };
    const rules = await leaveRules(ctx);
    const newest = rules.at(-1);
    const draft = newest ? null : await policyDraft(ctx, "LEAVE");
    return {
      ok: true as const,
      today: clock.today,
      /** What to show: the newest rules, or the least the law allows. */
      days: daysOf(newest?.config ?? draft?.config ?? thailandDefaults()),
      /** The first day leave is on, and the first day of the newest rules. */
      start: rules[0]?.effectiveDate ?? null,
      from: newest?.effectiveDate ?? null,
      /** The next save names it, so that two people never save over each other. */
      version: newest?.activatedAt ?? 0,
      open: await untouched(ctx, rules),
      sources: POLICY_SOURCES,
    };
  },
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    /** `version` of `current`; 0 while leave is off. */
    expectedVersion: v.number(),
    from: v.string(),
    days: daysValidator,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPolicyVersions" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.leave.saveRules",
      requestId: args.requestId,
      payload: args,
      table: "hrPolicyVersions",
      replay: async (id) => {
        if (!orgWide(ctx)) return fail("POLICY_ORG_SCOPE_REQUIRED");
        const row = await ctx.tenantDb.get<LeaveRuleRow>(
          "hrPolicyVersions",
          id,
        );
        return row ? { from: row.effectiveDate } : null;
      },
      run: async () => {
        if (!orgWide(ctx)) return fail("POLICY_ORG_SCOPE_REQUIRED");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        if (!isIsoDate(args.from)) return fail("DATE_INVALID", "from");
        const rules = await leaveRules(ctx);
        const newest = rules.at(-1);
        const { from, days } = args;
        // Somebody who saves the same twice gets the same rules, not an error.
        if (
          newest?.effectiveDate === from &&
          DAY_FIELDS.every((field) => newest.config[field] === days[field])
        )
          return { documentId: newest._id, extra: { from }, changes: [] };
        if ((newest?.activatedAt ?? 0) !== args.expectedVersion)
          return fail("POLICY_STALE");
        const open = await untouched(ctx, rules);
        if (from < clock.today && !(open && newest?.effectiveDate === from))
          return fail("POLICY_EFFECTIVE_DATE_INVALID", "from");
        if (!open && newest !== undefined && from < newest.effectiveDate)
          return fail("POLICY_EFFECTIVE_DATE_CONFLICT", "from");
        const base =
          newest?.config ??
          (await policyDraft(ctx, "LEAVE"))?.config ??
          thailandDefaults();
        const config = { ...base, ...days };
        for (const previous of open || rules.length === 0
          ? [undefined]
          : rules.map((rule) => rule.config)) {
          const problem = validatePolicy(config, previous);
          if (problem === null) continue;
          const [reason, field] = problem.split(":");
          return field === undefined
            ? fail("POLICY_INVALID", reason)
            : fail("LEAVE_RULE_LOWER", field);
        }
        const fields = {
          config,
          effectiveDate: from,
          activatedAt: Math.max(clock.now, (newest?.activatedAt ?? 0) + 1),
          activatedByUserId: ctx.tenant.actor._id,
        };
        let documentId: string | undefined = newest?._id;
        if (newest !== undefined && (open || newest.effectiveDate === from))
          await ctx.tenantDb.patch("hrPolicyVersions", newest._id, fields);
        else {
          if (rules.length >= 100) return fail("POLICY_VERSION_LIMIT");
          documentId = await ctx.tenantDb.insert("hrPolicyVersions", {
            ...fields,
            capability: "LEAVE",
            version: rules.length + 1,
            draftVersion: 0,
            preset: POLICY_PRESET,
            coverageConfirmed: true,
            existingBenefitsReviewed: true,
          });
        }
        return {
          documentId: documentId!,
          extra: { from },
          changes: [
            {
              field: "effectiveDate",
              ...(newest ? { from: newest.effectiveDate } : {}),
              to: from,
            },
            ...DAY_FIELDS.filter(
              (field) => newest?.config[field] !== days[field],
            ).map((field) => ({
              field,
              ...(newest ? { from: String(newest.config[field]) } : {}),
              to: String(days[field]),
            })),
          ],
        };
      },
    }),
});
