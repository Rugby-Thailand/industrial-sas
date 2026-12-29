/** The next leave years of somebody who has some, and higher benefits. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, type IsoDate } from "../model/hr/calendar";
import { ACCOUNT_TYPES, accountPeriod, grantFor } from "../model/hr/policy";
import { effectiveBase } from "./leaveLedger";
import { openYears, personDates, yearsToOpen } from "./leaveOpening";
import {
  activePolicy,
  annualAccountsInPeriod,
  leaveAccount,
  pendingImportedCarryover,
} from "./policies";
import { fail, isRefusal, orgClock, type Employee } from "./shared";

type Account = Doc<"hrLeaveAccounts">;

/** Years nobody opened between the last one in the ledger and `asOf`. */
async function skippedYears(
  ctx: TenantFunctionContext,
  employee: Employee,
  asOf: IsoDate,
): Promise<IsoDate[]> {
  const { service } = personDates(employee);
  const found = await Promise.all(
    ACCOUNT_TYPES.map(async (type) => {
      const wanted = accountPeriod(type, service, asOf).start;
      const [last] = await ctx.tenantDb
        .byIndex<Account>(
          "hrLeaveAccounts",
          "by_orgId_employeeId_type_periodStart",
          [
            { field: "employeeId", value: employee._id },
            { field: "type", value: type },
          ],
          { field: "periodStart", upper: { value: wanted, inclusive: true } },
        )
        .take(1, "desc");
      const starts: IsoDate[] = [];
      for (
        let next = last && addDays(last.periodEnd, 1);
        next !== undefined && next < wanted;
        next = addDays(accountPeriod(type, service, next).end, 1)
      )
        starts.push(next);
      return starts;
    }),
  );
  return [...new Set(found.flat())].sort();
}

/**
 * Open the leave year with `asOf`. Years that went by without anybody asking
 * for leave are opened on the way, so that no unused day is lost.
 */
export async function renewLeaveYears(
  ctx: TenantFunctionContext,
  employee: Employee,
  asOf: IsoDate,
) {
  for (const date of await skippedYears(ctx, employee, asOf)) {
    const opened = await renewOne(ctx, employee, date);
    if (isRefusal(opened)) return opened;
  }
  return await renewOne(ctx, employee, asOf);
}

async function renewOne(
  ctx: TenantFunctionContext,
  employee: Employee,
  asOf: IsoDate,
) {
  const clock = orgClock(ctx);
  if (!clock) return fail("TIMEZONE_UNSUPPORTED");
  if (!(await activePolicy(ctx, "LEAVE", clock.today)))
    return fail("POLICY_NOT_ACTIVE");
  const policy = await activePolicy(ctx, "LEAVE", asOf);
  if (!policy) return fail("POLICY_NOT_ACTIVE");
  const changes = [];
  let documentId: string | undefined;
  // Validate the entire renewal before mutation, including unresolved reservations.
  const plans = [];
  const openings = [];
  let settle: { previous: Account; current: Account; days: number } | undefined;
  const topups: {
    account: Doc<"hrLeaveAccounts">;
    delta: number;
    schedule: Account["benefitSchedule"];
    baseGrant: number;
  }[] = [];
  for (const type of ACCOUNT_TYPES) {
    const period = accountPeriod(
      type,
      employee.leaveServiceStartDate ?? employee.employmentStartDate,
      asOf,
    );
    const current = await leaveAccount(ctx, employee, type, asOf);
    if (current) {
      documentId = current._id;
      const baseGrant = grantFor(type, policy.config, period.eligible);
      const delta = Math.max(
        0,
        baseGrant - (current.baseGrant ?? current.granted),
      );
      if (baseGrant > effectiveBase(current, asOf)) {
        // HR must first establish how much of the signed opening is base grant.
        if (await pendingImportedCarryover(ctx, employee, current)) continue;
        const dated =
          policy.effectiveDate > clock.today || current.benefitSchedule;
        const from =
          policy.effectiveDate > period.start
            ? policy.effectiveDate
            : period.start;
        const schedule = dated
          ? [
              ...(current.benefitSchedule ?? [
                {
                  from: period.start,
                  base: current.baseGrant ?? current.granted,
                },
              ]),
              { from, base: baseGrant },
            ]
          : undefined;
        topups.push({
          account: current,
          delta,
          baseGrant: Math.max(current.baseGrant ?? current.granted, baseGrant),
          schedule,
        });
      }
      if (current.rolloverPending && current.periodStart <= clock.today) {
        const previous = await leaveAccount(
          ctx,
          employee,
          "ANNUAL",
          addDays(current.periodStart, -1),
        );
        if (!previous) return fail("OPENING_BALANCE_REQUIRED");
        if (previous.reserved > 0)
          return fail("ANNUAL_ROLLOVER_PENDING_RESERVATIONS");
        settle = {
          previous,
          current,
          days: Math.max(0, previous.granted - previous.used),
        };
      }
      continue;
    }
    const open = await yearsToOpen(ctx, employee, type, asOf);
    if (open !== null) {
      openings.push({ type, open });
      continue;
    }
    if (
      type === "ANNUAL" &&
      (await annualAccountsInPeriod(ctx, employee._id, period)).length
    )
      return fail("LEAVE_PERIOD_OVERLAP");
    if (!(await activePolicy(ctx, "LEAVE", period.start)))
      return fail("OPENING_BALANCE_REQUIRED");
    const previous = await leaveAccount(
      ctx,
      employee,
      type,
      addDays(period.start, -1),
    );
    if (previous && previous.periodStart > clock.today)
      return fail("OPENING_BALANCE_REQUIRED");
    if (!previous && employee.employmentStartDate < period.start)
      return fail("OPENING_BALANCE_REQUIRED");
    if (
      type === "ANNUAL" &&
      period.start <= clock.today &&
      previous &&
      previous.reserved > 0
    )
      return fail("ANNUAL_ROLLOVER_PENDING_RESERVATIONS");
    const carryover =
      type === "ANNUAL" && previous && period.start <= clock.today
        ? Math.max(0, previous.granted - previous.used - previous.reserved)
        : 0;
    // Preserve an imported higher annual contractual benefit conservatively.
    const baseGrant = grantFor(type, policy.config, period.eligible);
    const granted =
      (type === "ANNUAL" && previous && period.eligible
        ? Math.max(baseGrant, previous.baseGrant ?? previous.granted)
        : baseGrant) + carryover;
    const initialPolicy =
      policy.effectiveDate > period.start
        ? await activePolicy(ctx, "LEAVE", period.start)
        : policy;
    const initialBase = Math.max(
      type === "ANNUAL" && period.eligible && previous
        ? (previous.baseGrant ?? previous.granted)
        : 0,
      grantFor(type, (initialPolicy ?? policy).config, period.eligible),
    );
    plans.push({
      schedule:
        initialBase < granted - carryover && policy.effectiveDate > period.start
          ? [
              { from: period.start, base: initialBase },
              { from: policy.effectiveDate, base: granted - carryover },
            ]
          : undefined,
      pending: type === "ANNUAL" && !!previous && period.start > clock.today,
      type,
      period,
      previous,
      carryover,
      granted,
      baseGrant: granted - carryover,
    });
  }
  for (const topup of topups) {
    await ctx.tenantDb.patch("hrLeaveAccounts", topup.account._id, {
      granted: topup.account.granted + topup.delta,
      baseGrant: topup.baseGrant,
      benefitSchedule: topup.schedule,
      version: topup.account.version + 1,
    });
    await ctx.tenantDb.insert("hrLeaveLedger", {
      accountId: topup.account._id,
      employeeId: employee._id,
      kind: "POLICY_GRANT",
      grantedDelta: topup.delta,
      usedDelta: 0,
      reservedDelta: 0,
      paidUsedDelta: 0,
      paidReservedDelta: 0,
      at: clock.now,
      actorUserId: ctx.tenant.actor._id,
      reason: `Effective policy ${policy._id} benefit increase`,
    });
    changes.push({ field: topup.account.type, to: String(topup.delta) });
  }
  if (settle) {
    const { previous, current, days } = settle;
    const latest = await ctx.tenantDb.getX<Account>(
      "hrLeaveAccounts",
      current._id,
    );
    await ctx.tenantDb.patch("hrLeaveAccounts", latest._id, {
      granted: latest.granted + days,
      version: latest.version + 1,
      rolloverPending: false,
    });
    if (days) {
      await ctx.tenantDb.patch("hrLeaveAccounts", previous._id, {
        granted: previous.granted - days,
        version: previous.version + 1,
      });
      for (const [accountId, grantedDelta] of [
        [previous._id, -days],
        [current._id, days],
      ] as const) {
        await ctx.tenantDb.insert("hrLeaveLedger", {
          accountId,
          employeeId: employee._id,
          kind: "CARRYOVER",
          grantedDelta,
          usedDelta: 0,
          reservedDelta: 0,
          paidUsedDelta: 0,
          paidReservedDelta: 0,
          at: clock.now,
          actorUserId: ctx.tenant.actor._id,
          reason: `Carryover from ${previous.periodStart} to ${current.periodStart}`,
        });
      }
    }
    changes.push({ field: "annualCarryover", to: String(days) });
  }
  for (const { type, open } of openings) {
    documentId = await openYears(ctx, employee, type, open);
    changes.push({ field: type, to: open.years.at(-1)!.periodStart });
  }
  for (const plan of plans) {
    const id = await ctx.tenantDb.insert("hrLeaveAccounts", {
      employeeId: employee._id,
      warehouseId: employee.warehouseId,
      type: plan.type,
      periodStart: plan.period.start,
      periodEnd: plan.period.end,
      granted: plan.granted,
      baseGrant: plan.baseGrant,
      benefitSchedule: plan.schedule,
      ...(plan.pending ? { rolloverPending: true } : {}),
      used: 0,
      reserved: 0,
      paidUsed: 0,
      paidReserved: 0,
      asOf: plan.period.start,
      sourceReference: `Policy ${policy._id}; preserved annual carryover ${plan.carryover}`,
      version: 1,
      reconciledByUserId: ctx.tenant.actor._id,
      reconciledAt: clock.now,
    });
    documentId = id;
    await ctx.tenantDb.insert("hrLeaveLedger", {
      accountId: id,
      employeeId: employee._id,
      kind: "OPENING",
      grantedDelta: plan.granted,
      usedDelta: 0,
      reservedDelta: 0,
      paidUsedDelta: 0,
      paidReservedDelta: 0,
      at: clock.now,
      actorUserId: ctx.tenant.actor._id,
      reason: `Policy ${policy._id} period grant including preserved carryover ${plan.carryover}`,
    });
    if (plan.carryover && plan.previous) {
      await ctx.tenantDb.patch("hrLeaveAccounts", plan.previous._id, {
        granted: plan.previous.granted - plan.carryover,
        version: plan.previous.version + 1,
      });
      await ctx.tenantDb.insert("hrLeaveLedger", {
        accountId: plan.previous._id,
        employeeId: employee._id,
        kind: "CARRYOVER",
        grantedDelta: -plan.carryover,
        usedDelta: 0,
        reservedDelta: 0,
        paidUsedDelta: 0,
        paidReservedDelta: 0,
        at: clock.now,
        actorUserId: ctx.tenant.actor._id,
        reason: `Unused annual days transferred to ${id}`,
      });
    }
    changes.push({ field: plan.type, to: plan.period.start });
  }
  if (!documentId) return fail("OPENING_BALANCE_REQUIRED");
  return {
    documentId,
    warehouseId: employee.warehouseId,
    extra: { renewed: plans.length + openings.length + topups.length },
    changes,
  };
}
