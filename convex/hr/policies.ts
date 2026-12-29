/** Immutable policy versions and explicit, audited opening-balance migration. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { roleGrants } from "../lib/navigationGrants";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { LEAST_HOLIDAYS } from "../model/hr/thaiHolidays";
import {
  ACCOUNT_TYPES,
  POLICY_PRESET,
  POLICY_SOURCES,
  accountPeriod,
  grantFor,
  thailandDefaults,
  validatePolicy,
  validatePolicyCapability,
  type PolicyCapability,
} from "../model/hr/policy";
import { WORK_RULES_EXECUTION } from "../model/hr/workRules";
import { capabilityValidator, policyConfigValidator } from "./schema/policy";
import { isEmployedOn, validateSchedule } from "../model/hr/schedule";
import {
  employmentOf,
  eligibleEmployees,
  fail,
  hrCommand,
  siteAllowed,
  orgClock,
  siteScope,
  type Employee,
} from "./shared";
import { siteKeepsLabourDay } from "./workWeek";
/**
 * Whether somebody lasting can review this employee, for the readiness check.
 * Leaves out stand-ins and department managers on purpose: a stand-in ends,
 * and neither counts for leave. Who may review today is `reach.ts`.
 */
async function canReviewAs(
  ctx: TenantFunctionContext,
  userId: string,
  employee: Employee,
  requireAdmin = false,
) {
  if (employee.userId === userId) return false;
  const member = await ctx.members.get(userId);
  if (!member?.active) return false;
  const membership = await ctx.tenantDb.get<Doc<"memberships">>(
    "memberships",
    member.membershipId,
  );
  if (!membership) return false;
  if (
    membership.scopeMode !== "ORG_WIDE" &&
    !(await ctx.tenantDb
      .byIndex<Doc<"membershipWarehouses">>(
        "membershipWarehouses",
        "by_orgId_membershipId_warehouseId",
        [
          { field: "membershipId", value: membership._id },
          { field: "warehouseId", value: employee.warehouseId },
        ],
      )
      .unique())
  )
    return false;
  const grants = await ctx.tenantDb
    .byIndex<Doc<"membershipRoles">>(
      "membershipRoles",
      "by_orgId_membershipId_roleId",
      [{ field: "membershipId", value: membership._id }],
    )
    .take(32);
  for (const permissionCode of [
    HR_PERMISSION.teamReview,
    ...(requireAdmin ? [HR_PERMISSION.requestsManage] : []),
  ]) {
    let held = false;
    for (const grant of grants) {
      const role = await ctx.tenantDb.get<Doc<"roles">>("roles", grant.roleId);
      if (role && (await roleGrants(ctx.tenantDb, role, permissionCode))) {
        held = true;
        break;
      }
    }
    if (!held) return false;
  }
  return true;
}
const draftOf = (ctx: TenantFunctionContext, capability: PolicyCapability) =>
  ctx.tenantDb
    .byIndex<Doc<"hrPolicyDrafts">>("hrPolicyDrafts", "by_orgId_capability", [
      { field: "capability", value: capability },
    ])
    .unique();
export async function policyVersions(
  ctx: TenantFunctionContext,
  capability: PolicyCapability,
) {
  const versions = await ctx.tenantDb
    .byIndex<Doc<"hrPolicyVersions">>(
      "hrPolicyVersions",
      "by_orgId_capability_effectiveDate",
      [{ field: "capability", value: capability }],
    )
    .all(101);
  return versions.length > 100 ? null : versions;
}
export async function activePolicy(
  ctx: TenantFunctionContext,
  capability: PolicyCapability,
  date: string,
) {
  const versions = await policyVersions(ctx, capability);
  return (
    versions
      ?.filter((version) => version.effectiveDate <= date)
      .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0] ?? null
  );
}
/** Annual accounts span at most one service year, including leap years. */
export async function annualAccountsInPeriod(
  ctx: TenantFunctionContext,
  employeeId: string,
  period: { start: string; end: string },
) {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveAccounts">>(
      "hrLeaveAccounts",
      "by_orgId_employeeId_type_periodStart",
      [
        { field: "employeeId", value: employeeId },
        { field: "type", value: "ANNUAL" },
      ],
      {
        field: "periodStart",
        lower: { value: addDays(period.start, -366), inclusive: true },
        upper: { value: period.end, inclusive: true },
      },
    )
    .all(733);
  return rows.filter((account) => account.periodEnd >= period.start);
}
export async function leaveAccount(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: (typeof ACCOUNT_TYPES)[number],
  date: string,
) {
  const period = accountPeriod(
    type,
    employee.leaveServiceStartDate ?? employee.employmentStartDate,
    date,
  );
  if (type === "ANNUAL") {
    const rows = await annualAccountsInPeriod(ctx, employee._id, period);
    return rows.length === 1 &&
      rows[0]!.periodStart === period.start &&
      rows[0]!.periodEnd === period.end
      ? rows[0]!
      : null;
  }
  return await ctx.tenantDb
    .byIndex<Doc<"hrLeaveAccounts">>(
      "hrLeaveAccounts",
      "by_orgId_employeeId_type_periodStart",
      [
        { field: "employeeId", value: employee._id },
        { field: "type", value: type },
        { field: "periodStart", value: period.start },
      ],
    )
    .unique();
}
async function readiness(
  ctx: TenantFunctionContext,
  capability: PolicyCapability,
  config: Doc<"hrPolicyDrafts">["config"],
  effectiveDate: string,
) {
  const blockers: string[] = [];
  if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
    blockers.push("POLICY_ORG_SCOPE_REQUIRED");
  if (capability === "PAYSLIPS") {
    if (process.env.HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED !== "true")
      blockers.push("PAYSLIP_PROVIDER_UNAVAILABLE");
    if (process.env.HR_PAYSLIP_PRIVATE_STORAGE_ENABLED !== "true")
      blockers.push("PAYSLIP_PRIVATE_STORAGE_UNAVAILABLE");
  }
  const employees: {
    id: string;
    code: string;
    displayName: string;
    warehouseId: string;
    employmentStartDate: string;
    accounts: Doc<"hrLeaveAccounts">[];
    annualConflicts: {
      start: string;
      end: string;
      used: number;
      reserved: number;
    }[];
  }[] = [];
  if (capability !== "LEAVE") return { blockers, employees };
  const rows = await eligibleEmployees(ctx, effectiveDate, 500);
  if (!rows)
    return { blockers: [...blockers, "EMPLOYEE_LIMIT_EXCEEDED"], employees };
  const sites = new Set<string>();
  const previousPolicy = await activePolicy(ctx, "LEAVE", effectiveDate);
  const today = orgClock(ctx)?.today;
  for (const employee of rows) {
    sites.add(employee.warehouseId);
    if (
      !employee.schedule ||
      !validateSchedule(employee.schedule).ok ||
      employee.schedule.workDays.length > 6
    )
      blockers.push(`SCHEDULE_REQUIRED:${employee.code}`);
    let reviewerReady = employee.supervisorUserId
      ? await canReviewAs(ctx, employee.supervisorUserId, employee)
      : false;
    if (!reviewerReady)
      reviewerReady = await canReviewAs(
        ctx,
        ctx.tenant.actor._id,
        employee,
        true,
      );
    if (!reviewerReady) {
      const members = await ctx.members.listActive(500);
      if (members)
        for (const member of members) {
          if (await canReviewAs(ctx, member.userId, employee, true)) {
            reviewerReady = true;
            break;
          }
        }
    }
    if (!reviewerReady) blockers.push(`REVIEWER_REQUIRED:${employee.code}`);
    const accounts = [];
    for (const type of ACCOUNT_TYPES) {
      const account = await leaveAccount(ctx, employee, type, effectiveDate);
      if (account) accounts.push(account);
      const period = accountPeriod(
        type,
        employee.leaveServiceStartDate ?? employee.employmentStartDate,
        effectiveDate,
      );
      // An established prior account supplies the next entitlement year.
      // Activation itself never creates a grant or transfers unused days.
      if (!account && previousPolicy && today && period.start > today) {
        const prior = await leaveAccount(
          ctx,
          employee,
          type,
          addDays(period.start, -1),
        );
        if (
          prior &&
          prior.periodStart <= today &&
          prior.periodEnd === addDays(period.start, -1)
        )
          continue;
      }
      if (
        !account ||
        (!previousPolicy && account.asOf !== effectiveDate) ||
        account.asOf > effectiveDate
      )
        blockers.push(`OPENING_REQUIRED:${employee.code}:${type}`);
      else if (
        !previousPolicy &&
        (account.baseGrant ?? account.granted) <
          grantFor(type, config, period.eligible)
      )
        blockers.push(`OPENING_BELOW_BENEFIT:${employee.code}:${type}`);
    }
    const annual = accountPeriod(
      "ANNUAL",
      employee.leaveServiceStartDate ?? employee.employmentStartDate,
      effectiveDate,
    );
    const annualRows = await annualAccountsInPeriod(ctx, employee._id, annual);
    const annualConflicts =
      annualRows.length > 1 ||
      annualRows.some(
        (row) =>
          row.periodStart !== annual.start || row.periodEnd !== annual.end,
      )
        ? annualRows.map((row) => ({
            start: row.periodStart,
            end: row.periodEnd,
            used: row.used,
            reserved: row.reserved,
          }))
        : [];
    if (annualConflicts.length)
      blockers.push(`LEAVE_PERIOD_OVERLAP:${employee.code}`);
    employees.push({
      annualConflicts,
      id: employee._id,
      code: employee.code,
      displayName: employee.displayName,
      warehouseId: employee.warehouseId,
      employmentStartDate: employee.employmentStartDate,
      accounts,
    });
  }
  for (const warehouseId of sites) {
    const holidays = await ctx.tenantDb
      .byIndex<Doc<"hrHolidays">>("hrHolidays", "by_orgId_warehouseId_date", [
        { field: "warehouseId", value: warehouseId },
      ])
      .all(1001);
    const year = effectiveDate.slice(0, 4);
    const current = holidays.filter((holiday) =>
      holiday.date.startsWith(`${year}-`),
    );
    if (holidays.length > 1000)
      blockers.push(`HOLIDAY_LIMIT_EXCEEDED:${warehouseId}`);
    else {
      const dates = new Set(current.map((holiday) => holiday.date));
      if (
        dates.size < LEAST_HOLIDAYS ||
        !(await siteKeepsLabourDay(
          ctx,
          warehouseId,
          dates,
          year,
          today ?? effectiveDate,
        ))
      )
        blockers.push(`HOLIDAYS_REQUIRED:${warehouseId}`);
    }
  }
  return { blockers: [...new Set(blockers)], employees };
}
export const current = queryWithOrg({
  args: {
    capability: capabilityValidator,
    readinessAsOf: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPolicyDrafts" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (!clock) return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
      return { ok: false as const, code: "POLICY_ORG_SCOPE_REQUIRED" };
    if (args.readinessAsOf !== undefined && !isIsoDate(args.readinessAsOf))
      return { ok: false as const, code: "DATE_INVALID" };
    const stored = await draftOf(ctx, args.capability);
    const draft = stored ?? {
      config: thailandDefaults(),
      effectiveDate: clock.today,
      version: 0,
      preset: POLICY_PRESET,
    };
    return {
      ok: true as const,
      draft,
      active: await activePolicy(ctx, args.capability, clock.today),
      sources: POLICY_SOURCES,
      // Stored work rules are inert; say so with every read.
      ...(args.capability === "LEAVE"
        ? { workRulesExecution: WORK_RULES_EXECUTION }
        : {}),
      ...(await readiness(
        ctx,
        args.capability,
        draft.config,
        args.readinessAsOf ?? draft.effectiveDate,
      )),
    };
  },
});
export const saveDraft = mutationWithOrg({
  args: {
    requestId: v.string(),
    capability: capabilityValidator,
    expectedVersion: v.number(),
    effectiveDate: v.string(),
    config: policyConfigValidator,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPolicyDrafts" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.policy.saveDraft",
      requestId: args.requestId,
      payload: args,
      table: "hrPolicyDrafts",
      replay: async (id) => {
        if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
          return fail("POLICY_ORG_SCOPE_REQUIRED");
        const row = await ctx.tenantDb.get<Doc<"hrPolicyDrafts">>(
          "hrPolicyDrafts",
          id,
        );
        return row ? { version: row.version } : null;
      },
      run: async () => {
        if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
          return fail("POLICY_ORG_SCOPE_REQUIRED");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        if (!isIsoDate(args.effectiveDate) || args.effectiveDate < clock.today)
          return fail("POLICY_EFFECTIVE_DATE_INVALID", "effectiveDate");
        const stored = await draftOf(ctx, args.capability);
        if ((stored?.version ?? 0) !== args.expectedVersion)
          return fail("POLICY_STALE");
        const versions = await policyVersions(ctx, args.capability);
        if (!versions) return fail("POLICY_VERSION_LIMIT");
        const capabilityError = validatePolicyCapability(
          args.capability,
          args.config,
        );
        if (capabilityError) return fail("POLICY_INVALID", capabilityError);
        for (const previous of versions.length ? versions : [undefined]) {
          const error = validatePolicy(args.config, previous?.config);
          if (error) return fail("POLICY_INVALID", error);
        }
        const fields = {
          capability: args.capability,
          config: args.config,
          effectiveDate: args.effectiveDate,
          version: args.expectedVersion + 1,
          preset: POLICY_PRESET,
          updatedAt: clock.now,
          updatedByUserId: ctx.tenant.actor._id,
        };
        const id = stored
          ? stored._id
          : await ctx.tenantDb.insert("hrPolicyDrafts", fields);
        if (stored) await ctx.tenantDb.patch("hrPolicyDrafts", id, fields);
        return {
          documentId: id,
          extra: { version: fields.version },
          changes: [
            { field: "version", to: String(fields.version) },
            { field: "capability", to: args.capability },
            {
              field: "workRules",
              to:
                args.config.workRules === undefined
                  ? "NONE"
                  : "STORED_INACTIVE",
            },
          ],
        };
      },
    }),
});
export const activate = mutationWithOrg({
  args: {
    requestId: v.string(),
    capability: capabilityValidator,
    expectedVersion: v.number(),
    coverageConfirmed: v.boolean(),
    existingBenefitsReviewed: v.boolean(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrPolicyVersions" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.policy.activate",
      requestId: args.requestId,
      payload: args,
      table: "hrPolicyVersions",
      replay: async (id) => {
        if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
          return fail("POLICY_ORG_SCOPE_REQUIRED");
        const row = await ctx.tenantDb.get<Doc<"hrPolicyVersions">>(
          "hrPolicyVersions",
          id,
        );
        return row ? { version: row.version } : null;
      },
      run: async () => {
        if (!args.coverageConfirmed || !args.existingBenefitsReviewed)
          return fail("POLICY_CONFIRMATION_REQUIRED");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        const draft = await draftOf(ctx, args.capability);
        if (!draft || draft.version !== args.expectedVersion)
          return fail("POLICY_STALE");
        if (draft.effectiveDate < clock.today)
          return fail("POLICY_EFFECTIVE_DATE_INVALID");
        const versions = await policyVersions(ctx, args.capability);
        if (!versions || versions.length >= 100)
          return fail("POLICY_VERSION_LIMIT");
        if (
          versions.some(
            (version) => version.effectiveDate >= draft.effectiveDate,
          )
        )
          return fail("POLICY_EFFECTIVE_DATE_CONFLICT");
        const capabilityError = validatePolicyCapability(
          args.capability,
          draft.config,
        );
        if (capabilityError) return fail("POLICY_INVALID", capabilityError);
        for (const previous of versions.length ? versions : [undefined]) {
          const error = validatePolicy(draft.config, previous?.config);
          if (error) return fail("POLICY_INVALID", error);
        }
        const ready = await readiness(
          ctx,
          args.capability,
          draft.config,
          draft.effectiveDate,
        );
        if (ready.blockers.length)
          return fail("POLICY_NOT_READY", undefined, ready.blockers.join(", "));
        const version = versions.length + 1;
        const documentId = await ctx.tenantDb.insert("hrPolicyVersions", {
          capability: args.capability,
          config: draft.config,
          effectiveDate: draft.effectiveDate,
          version,
          draftVersion: draft.version,
          preset: draft.preset,
          coverageConfirmed: true,
          existingBenefitsReviewed: true,
          activatedAt: clock.now,
          activatedByUserId: ctx.tenant.actor._id,
        });
        return {
          documentId,
          extra: { version },
          changes: [
            { field: "capability", to: args.capability },
            { field: "effectiveDate", to: draft.effectiveDate },
            { field: "version", to: String(version) },
          ],
        };
      },
    }),
});
// Exhaustive, so a new ledger kind cannot silently bypass the opening guard.
const LEDGER_ACTIVITY_KINDS = Object.keys({
  RESERVE: true,
  RELEASE: true,
  CONSUME: true,
  RESTORE: true,
  CARRYOVER: true,
  POLICY_GRANT: true,
} satisfies Record<Exclude<Doc<"hrLeaveLedger">["kind"], "OPENING">, true>);
export const reconcileOpening = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.string(),
    type: v.union(
      v.literal("ANNUAL"),
      v.literal("SICK"),
      v.literal("PERSONAL"),
      v.literal("MILITARY"),
    ),
    asOf: v.string(),
    granted: v.number(),
    baseGrant: v.optional(v.number()),
    used: v.number(),
    reserved: v.number(),
    paidUsed: v.number(),
    paidReserved: v.number(),
    sourceReference: v.string(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrLeaveAccounts" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.leave.reconcileOpening",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveAccounts",
      replay: async (id) => {
        const row = await ctx.tenantDb.get<Doc<"hrLeaveAccounts">>(
          "hrLeaveAccounts",
          id,
        );
        return row &&
          (await siteAllowed(ctx, await siteScope(ctx), row.warehouseId))
          ? { version: row.version }
          : fail("NOT_FOUND");
      },
      run: async () => {
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        if (!isIsoDate(args.asOf)) return fail("DATE_INVALID", "asOf");
        const employee = await ctx.tenantDb.get<Employee>(
          "hrEmployees",
          args.employeeId,
        );
        if (
          !employee ||
          !(await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
        )
          return fail("NOT_FOUND");
        if (!isEmployedOn(employmentOf(employee), args.asOf))
          return fail("HR_OUTSIDE_EMPLOYMENT");
        const source = args.sourceReference.trim();
        if (source.length < 3 || source.length > 300)
          return fail("OPENING_SOURCE_REQUIRED", "sourceReference");
        for (const value of [
          args.granted,
          args.used,
          args.reserved,
          args.paidUsed,
          args.paidReserved,
        ])
          if (!Number.isSafeInteger(value) || value < 0 || value > 10000)
            return fail("OPENING_INVALID");
        if (
          args.paidUsed > args.used ||
          args.paidReserved > args.reserved ||
          args.paidUsed + args.paidReserved > args.granted
        )
          return fail("OPENING_INVALID");
        if (
          (args.type === "ANNUAL" || args.type === "PERSONAL") &&
          args.used + args.reserved > args.granted
        )
          return fail("OPENING_INVALID");
        if (
          (args.type === "ANNUAL" || args.type === "PERSONAL") &&
          (args.paidUsed !== args.used || args.paidReserved !== args.reserved)
        )
          return fail("OPENING_INVALID");
        if (
          args.baseGrant !== undefined &&
          (!Number.isSafeInteger(args.baseGrant) ||
            args.baseGrant < 0 ||
            args.baseGrant > args.granted)
        )
          return fail("OPENING_INVALID", "baseGrant");
        const period = accountPeriod(
          args.type,
          employee.leaveServiceStartDate ?? employee.employmentStartDate,
          args.asOf,
        );
        const effectivePolicy = await activePolicy(ctx, "LEAVE", args.asOf);
        if (
          effectivePolicy &&
          (args.baseGrant ?? args.granted) <
            grantFor(args.type, effectivePolicy.config, period.eligible)
        )
          return fail("OPENING_BELOW_BENEFIT");
        const stored = await leaveAccount(ctx, employee, args.type, args.asOf);
        if (
          args.type === "ANNUAL" &&
          !stored &&
          (await annualAccountsInPeriod(ctx, employee._id, period)).length
        )
          return fail("LEAVE_PERIOD_OVERLAP", "asOf");
        if ((stored?.version ?? 0) !== args.expectedVersion)
          return fail("OPENING_STALE");
        // Once anything but an opening has touched an account, however many
        // openings precede it, a migration cannot replace it.
        if (stored)
          for (const kind of LEDGER_ACTIVITY_KINDS)
            if (
              await ctx.tenantDb
                .byIndex("hrLeaveLedger", "by_orgId_accountId_kind", [
                  { field: "accountId", value: stored._id },
                  { field: "kind", value: kind },
                ])
                .first()
            )
              return fail("OPENING_ALREADY_IN_USE");
        // Lock by the account's period, not the caller's asOf, so a backdated
        // asOf cannot reopen an account an active policy already governs.
        if (stored && (await activePolicy(ctx, "LEAVE", period.end)))
          return fail("OPENING_ACTIVE_POLICY_LOCKED");
        const fields = {
          employeeId: employee._id,
          warehouseId: employee.warehouseId,
          type: args.type,
          periodStart: period.start,
          periodEnd: period.end,
          granted: args.granted,
          baseGrant: args.baseGrant ?? args.granted,
          used: args.used,
          reserved: args.reserved,
          paidUsed: args.paidUsed,
          paidReserved: args.paidReserved,
          asOf: args.asOf,
          sourceReference: source,
          version: args.expectedVersion + 1,
          reconciledByUserId: ctx.tenant.actor._id,
          reconciledAt: clock.now,
        };
        const id = stored
          ? stored._id
          : await ctx.tenantDb.insert("hrLeaveAccounts", fields);
        if (stored) await ctx.tenantDb.patch("hrLeaveAccounts", id, fields);
        await ctx.tenantDb.insert("hrLeaveLedger", {
          accountId: id,
          employeeId: employee._id,
          kind: "OPENING",
          grantedDelta: args.granted - (stored?.granted ?? 0),
          usedDelta: args.used - (stored?.used ?? 0),
          reservedDelta: args.reserved - (stored?.reserved ?? 0),
          paidUsedDelta: args.paidUsed - (stored?.paidUsed ?? 0),
          paidReservedDelta: args.paidReserved - (stored?.paidReserved ?? 0),
          at: clock.now,
          actorUserId: ctx.tenant.actor._id,
          reason: source,
        });
        return {
          documentId: id,
          warehouseId: employee.warehouseId,
          extra: { version: fields.version },
          changes: [
            { field: "sourceReference", to: source },
            { field: "type", to: args.type },
            { field: "periodStart", to: period.start },
          ],
        };
      },
    }),
});

/** An imported opening may already include the adjacent year's unused days. */
export async function pendingImportedCarryover(
  ctx: TenantFunctionContext,
  employee: Employee,
  current: Doc<"hrLeaveAccounts">,
) {
  if (current.type !== "ANNUAL" || current.rolloverPending) return null;
  const previousEnd = addDays(current.periodStart, -1);
  const previous = await leaveAccount(ctx, employee, "ANNUAL", previousEnd);
  if (
    !previous ||
    previous.periodEnd !== previousEnd ||
    previous.granted <= previous.used
  )
    return null;
  const opening = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveLedger">>("hrLeaveLedger", "by_orgId_accountId_kind", [
      { field: "accountId", value: current._id },
      { field: "kind", value: "OPENING" },
    ])
    .page({ limit: 1, order: "desc" });
  // Manual openings retain the signed source as the ledger reason.
  return opening.page[0]?.reason === current.sourceReference ? previous : null;
}

async function carryoverAccountsAllowed(
  ctx: TenantFunctionContext,
  employee: Employee,
  current: Doc<"hrLeaveAccounts"> | null,
  previous: Doc<"hrLeaveAccounts"> | null,
) {
  if (
    !current ||
    !previous ||
    current.employeeId !== employee._id ||
    previous.employeeId !== employee._id
  )
    return false;
  const scope = await siteScope(ctx);
  return (
    (await siteAllowed(ctx, scope, current.warehouseId)) &&
    (await siteAllowed(ctx, scope, previous.warehouseId))
  );
}

async function importedCarryover(
  ctx: TenantFunctionContext,
  employee: Employee,
  today: string,
) {
  const current = await leaveAccount(ctx, employee, "ANNUAL", today);
  if (!current) return null;
  const previous = await pendingImportedCarryover(ctx, employee, current);
  if (
    !previous ||
    previous.reserved > 0 ||
    !(await carryoverAccountsAllowed(ctx, employee, current, previous))
  )
    return null;
  const unused = previous.granted - previous.used;
  const policy = await activePolicy(ctx, "LEAVE", current.periodStart);
  const floor = Math.max(
    previous.baseGrant ?? 0,
    policy ? grantFor("ANNUAL", policy.config, true) : 0,
  );
  const includedBase = Math.min(
    current.baseGrant ?? current.granted,
    current.granted - unused,
  );
  return {
    current,
    previous,
    unused,
    includedBase,
    canConfirmIncluded: includedBase >= floor,
  };
}
async function carryoverEmployee(ctx: TenantFunctionContext, id: string) {
  const employee = await ctx.tenantDb.get<Employee>("hrEmployees", id);
  return employee &&
    (await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
    ? employee
    : null;
}
export const carryoverReview = queryWithOrg({
  args: { employeeId: v.id("hrEmployees") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrEmployees", id: (args) => args.employeeId },
  handler: async (ctx, args) => {
    const employee = await carryoverEmployee(ctx, args.employeeId);
    if (!employee) return { ok: false as const, code: "NOT_FOUND" };
    const clock = orgClock(ctx);
    if (!clock) return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const carry = await importedCarryover(ctx, employee, clock.today);
    return {
      ok: true as const,
      review: carry
        ? {
            accountId: carry.current._id,
            previousId: carry.previous._id,
            version: carry.current.version,
            previousVersion: carry.previous.version,
            currentStart: carry.current.periodStart,
            previousStart: carry.previous.periodStart,
            currentGranted: carry.current.granted,
            unused: carry.unused,
            canConfirmIncluded: carry.canConfirmIncluded,
            source: carry.current.sourceReference,
          }
        : null,
    };
  },
});
export const confirmCarryover = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    accountId: v.id("hrLeaveAccounts"),
    previousId: v.id("hrLeaveAccounts"),
    expectedVersion: v.number(),
    expectedPreviousVersion: v.number(),
    included: v.boolean(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrLeaveAccounts", id: (args) => args.accountId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.leave.confirmCarryover",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveAccounts",
      replay: async (id) => {
        const employee = await carryoverEmployee(ctx, args.employeeId);
        if (!employee || id !== args.accountId) return fail("NOT_FOUND");
        const current = await ctx.tenantDb.get<Doc<"hrLeaveAccounts">>(
          "hrLeaveAccounts",
          id,
        );
        const previous = await ctx.tenantDb.get<Doc<"hrLeaveAccounts">>(
          "hrLeaveAccounts",
          args.previousId,
        );
        return (await carryoverAccountsAllowed(
          ctx,
          employee,
          current,
          previous,
        ))
          ? {}
          : fail("NOT_FOUND");
      },
      run: async () => {
        const employee = await carryoverEmployee(ctx, args.employeeId);
        if (!employee) return fail("NOT_FOUND");
        const clock = orgClock(ctx);
        if (!clock) return fail("TIMEZONE_UNSUPPORTED");
        const carry = await importedCarryover(ctx, employee, clock.today);
        if (
          !carry ||
          carry.current._id !== args.accountId ||
          carry.previous._id !== args.previousId ||
          carry.current.version !== args.expectedVersion ||
          carry.previous.version !== args.expectedPreviousVersion
        )
          return fail("OPENING_STALE");
        const { current, previous, unused } = carry;
        if (args.included && !carry.canConfirmIncluded)
          return fail("OPENING_BELOW_BENEFIT");
        const credited = args.included ? 0 : unused;
        const baseGrant = args.included
          ? carry.includedBase
          : (current.baseGrant ?? current.granted);
        if (
          baseGrant !== (current.baseGrant ?? current.granted) &&
          (await ctx.tenantDb
            .byIndex("hrLeaveLedger", "by_orgId_accountId_kind", [
              { field: "accountId", value: current._id },
              { field: "kind", value: "POLICY_GRANT" },
            ])
            .first())
        )
          return fail("OPENING_ALREADY_IN_USE");
        await ctx.tenantDb.patch("hrLeaveAccounts", previous._id, {
          granted: previous.granted - unused,
          version: previous.version + 1,
        });
        await ctx.tenantDb.patch("hrLeaveAccounts", current._id, {
          granted: current.granted + credited,
          baseGrant,
          version: current.version + 1,
        });
        const decision = args.included
          ? "already included in opening"
          : "additional to opening";
        const reason = `HR confirmed ${unused} unused days from ${previous.periodStart} are ${decision} for ${current.periodStart}. Source: ${current.sourceReference}`;
        for (const [accountId, grantedDelta] of [
          [previous._id, -unused],
          [current._id, credited],
        ] as const)
          await ctx.tenantDb.insert("hrLeaveLedger", {
            employeeId: employee._id,
            accountId,
            kind: "CARRYOVER",
            grantedDelta,
            usedDelta: 0,
            reservedDelta: 0,
            paidUsedDelta: 0,
            paidReservedDelta: 0,
            reason,
            at: clock.now,
            actorUserId: ctx.tenant.actor._id,
          });
        return {
          documentId: current._id,
          warehouseId: current.warehouseId,
          changes: [
            { field: "openingTreatment", to: decision },
            { field: "previousAccount", from: previous._id },
            { field: "carriedDays", to: String(unused) },
            { field: "newCredit", to: String(credited) },
            {
              field: "baseGrant",
              from: String(current.baseGrant ?? current.granted),
              to: String(baseGrant),
            },
          ],
        };
      },
    }),
});
