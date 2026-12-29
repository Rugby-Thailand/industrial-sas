/** The next leave years of somebody who has some, and higher benefits. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, type IsoDate } from "../model/hr/calendar";
import { workedIn } from "../model/hr/leaveStart";
import {
  ACCOUNT_TYPES,
  accountPeriod,
  grantFor,
  type AccountType,
  type PolicyConfig,
} from "../model/hr/policy";
import { effectiveBase } from "./leaveLedger";
import {
  leaveRules,
  newestRow,
  openAt,
  openYears,
  personDates,
  yearsToOpen,
} from "./leaveOpening";
import {
  annualRows,
  left,
  moveDays,
  settleTyped,
  typedMoves,
  undecided,
} from "./leaveTyped";
import { activePolicy, annualAccountsInPeriod, leaveAccount } from "./policies";
import { fail, isRefusal, orgClock, type Employee } from "./shared";

type Account = Doc<"hrLeaveAccounts">;

/**
 * The last day of every year in the ledger or skipped before the one with
 * `asOf`. Days that rose during such a year, and days the year before still
 * had to pass on, belong to it before it passes its own unused days on.
 */
async function yearsBehind(
  ctx: TenantFunctionContext,
  employee: Employee,
  asOf: IsoDate,
): Promise<[IsoDate, AccountType[]][]> {
  const { service } = personDates(employee);
  const [rule] = await leaveRules(ctx);
  const behind = new Map<IsoDate, AccountType[]>();
  for (const type of ACCOUNT_TYPES) {
    const wanted = accountPeriod(type, service, asOf).start;
    const last = await newestRow(ctx, employee, type, wanted);
    // Years before the rules began are never opened, only read.
    if (!last || !rule || last.periodEnd < rule.effectiveDate) continue;
    for (
      let end = last.periodEnd;
      end < wanted;
      end = accountPeriod(type, service, addDays(end, 1)).end
    )
      behind.set(end, [...(behind.get(end) ?? []), type]);
  }
  return [...behind].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * Open the leave year with `asOf`. Years that went by without anybody asking
 * for leave are opened on the way, so that no unused day is lost. A year
 * without any work gives no days and only passes on what was left.
 */
export async function renewLeaveYears(
  ctx: TenantFunctionContext,
  employee: Employee,
  asOf: IsoDate,
) {
  const clock = orgClock(ctx);
  if (!clock) return fail("TIMEZONE_UNSUPPORTED");
  if (!(await activePolicy(ctx, "LEAVE", clock.today)))
    return fail("POLICY_NOT_ACTIVE");
  const rows = await annualRows(ctx, employee, {
    value: asOf < clock.today ? asOf : clock.today,
    inclusive: true,
  });
  await settleTyped(ctx, employee, await typedMoves(ctx, rows));
  for (const [end, types] of await yearsBehind(ctx, employee, asOf)) {
    const opened = await renewOne(ctx, employee, end, clock, types);
    if (isRefusal(opened)) return opened;
  }
  return await renewOne(ctx, employee, asOf, clock);
}

async function renewOne(
  ctx: TenantFunctionContext,
  employee: Employee,
  asOf: IsoDate,
  clock: NonNullable<ReturnType<typeof orgClock>>,
  types: readonly AccountType[] = ACCOUNT_TYPES,
) {
  const policy = await activePolicy(ctx, "LEAVE", asOf);
  if (!policy) return fail("POLICY_NOT_ACTIVE");
  const start = (await leaveRules(ctx))[0]!.effectiveDate;
  const dates = personDates(employee);
  const changes = [];
  let documentId: string | undefined;
  // Validate the entire renewal before mutation, including unresolved reservations.
  const plans = [];
  const openings = [];
  let settle:
    | { previous: Account; current: Account; days: number; unearned: number }
    | undefined;
  const topups: {
    account: Doc<"hrLeaveAccounts">;
    delta: number;
    schedule: Account["benefitSchedule"];
    baseGrant: number;
  }[] = [];
  for (const type of types) {
    const period = accountPeriod(type, dates.service, asOf);
    const worked = workedIn(dates, period);
    const given = (config: PolicyConfig) =>
      worked ? grantFor(type, config, period.eligible) : 0;
    const current = await leaveAccount(ctx, employee, type, asOf);
    if (current) {
      documentId = current._id;
      const baseGrant = given(policy.config);
      const delta = Math.max(
        0,
        baseGrant - (current.baseGrant ?? current.granted),
      );
      if (baseGrant > effectiveBase(current, asOf)) {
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
        if (await undecided(ctx, previous))
          return fail("ANNUAL_ROLLOVER_PENDING_RESERVATIONS");
        settle = {
          previous,
          current,
          days: left(previous),
          // Opened ahead, and then the person left before it began.
          unearned: worked
            ? 0
            : Math.min(current.baseGrant ?? current.granted, left(current)),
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
      (await undecided(ctx, previous))
    )
      return fail("ANNUAL_ROLLOVER_PENDING_RESERVATIONS");
    const carryover =
      type === "ANNUAL" && previous && period.start <= clock.today
        ? left(previous)
        : 0;
    // Preserve an imported higher annual contractual benefit conservatively.
    const least =
      type === "ANNUAL" && previous && period.eligible && worked
        ? (previous.baseGrant ?? previous.granted)
        : 0;
    const granted = Math.max(least, given(policy.config)) + carryover;
    const initialPolicy =
      policy.effectiveDate > period.start
        ? await activePolicy(ctx, "LEAVE", period.start)
        : policy;
    const initialBase = Math.max(
      least,
      given((initialPolicy ?? policy).config),
    );
    plans.push({
      schedule:
        initialBase < granted - carryover && policy.effectiveDate > period.start
          ? [
              { from: period.start, base: initialBase },
              { from: policy.effectiveDate, base: granted - carryover },
            ]
          : undefined,
      // Days that nobody counted in the year before are not counted here.
      fromRule: !previous || openAt(previous, start),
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
    const { previous, current, days, unearned } = settle;
    const latest = await ctx.tenantDb.getX<Account>(
      "hrLeaveAccounts",
      current._id,
    );
    await ctx.tenantDb.patch("hrLeaveAccounts", latest._id, {
      granted: latest.granted - unearned,
      ...(unearned > 0
        ? {
            baseGrant: (latest.baseGrant ?? latest.granted) - unearned,
            benefitSchedule: undefined,
          }
        : {}),
      version: latest.version + 1,
      rolloverPending: false,
    });
    if (unearned > 0)
      await ctx.tenantDb.insert("hrLeaveLedger", {
        accountId: latest._id,
        employeeId: employee._id,
        kind: "POLICY_GRANT",
        grantedDelta: -unearned,
        usedDelta: 0,
        reservedDelta: 0,
        paidUsedDelta: 0,
        paidReservedDelta: 0,
        at: clock.now,
        actorUserId: ctx.tenant.actor._id,
        reason: `No work in the year from ${current.periodStart}`,
      });
    await moveDays(
      ctx,
      employee,
      [
        { accountId: previous._id, days: -days },
        { accountId: current._id, days },
      ],
      `Carryover from ${previous.periodStart} to ${current.periodStart}`,
    );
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
      ...(plan.fromRule ? { fromRule: true as const } : {}),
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
