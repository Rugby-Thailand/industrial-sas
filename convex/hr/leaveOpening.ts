/**
 * Leave years by the rules. Nobody types a balance: a person with nothing in
 * the ledger has what the rules give from their start date. The years are
 * written down the first time they are used, so switching leave on writes
 * nothing about people and a new person needs no step of their own.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, type IsoDate } from "../model/hr/calendar";
import {
  countedFor,
  firstLeaveYear,
  isCountedType,
  leaveYears,
  mayHaveUsedBefore,
  type EarlierYear,
  type LeaveYear,
  type PersonDates,
  type UsedBefore,
} from "../model/hr/leaveStart";
import {
  accountPeriod,
  ACCOUNT_TYPES,
  type AccountType,
} from "../model/hr/policy";
import type { LeaveAccount } from "./leaveLedger";
import {
  annualRows,
  left,
  moveDays,
  settleTyped,
  typedMoves,
  type TypedMove,
} from "./leaveTyped";
import { leaveAccount, policyVersions } from "./policies";
import { employmentOf, orgClock, type Employee } from "./shared";

export type LeaveStart = Doc<"hrLeaveStarts">;
export type LeaveRuleRow = Doc<"hrPolicyVersions">;

/** The leave rules in order of their dates; empty while leave is off. */
export async function leaveRules(
  ctx: TenantFunctionContext,
): Promise<readonly LeaveRuleRow[]> {
  const rules = (await policyVersions(ctx, "LEAVE")) ?? [];
  return [...rules].sort((a, b) =>
    a.effectiveDate.localeCompare(b.effectiveDate),
  );
}

export const leaveStartOf = async (
  ctx: TenantFunctionContext,
  employeeId: string,
) =>
  await ctx.tenantDb
    .byIndex<LeaveStart>("hrLeaveStarts", "by_orgId_employeeId", [
      { field: "employeeId", value: employeeId },
    ])
    .unique();

export const personDates = (employee: Employee): PersonDates => ({
  hired: employee.employmentStartDate,
  service: employee.leaveServiceStartDate ?? employee.employmentStartDate,
  work: employmentOf(employee),
});

/** The newest year of this leave in the ledger that began by `date`. */
export const newestRow = async (
  ctx: TenantFunctionContext,
  employee: Employee,
  type: AccountType,
  date: IsoDate,
) =>
  (
    await ctx.tenantDb
      .byIndex<Doc<"hrLeaveAccounts">>(
        "hrLeaveAccounts",
        "by_orgId_employeeId_type_periodStart",
        [
          { field: "employeeId", value: employee._id },
          { field: "type", value: type },
        ],
        { field: "periodStart", upper: { value: date, inclusive: true } },
      )
      .take(1, "desc")
  )[0];

/** What several balances of one answer share. */
export interface LeaveFacts {
  readonly rules: readonly LeaveRuleRow[];
  readonly start: LeaveStart | null;
  /** What of `start` holds for the first day there is now. */
  readonly counted: UsedBefore | null;
  readonly today: IsoDate;
}
export async function leaveFacts(
  ctx: TenantFunctionContext,
  employee: Employee,
  rules?: readonly LeaveRuleRow[],
): Promise<LeaveFacts | null> {
  const today = orgClock(ctx)?.today;
  if (today === undefined) return null;
  const [known, start] = await Promise.all([
    rules ?? leaveRules(ctx),
    leaveStartOf(ctx, employee._id),
  ]);
  const counted = countedFor(
    start,
    known[0]?.effectiveDate,
    personDates(employee),
  );
  return { rules: known, start, counted, today };
}

/** Annual leave HR typed for the years before the rules began. */
interface TypedYears extends EarlierYear {
  readonly last: Doc<"hrLeaveAccounts">;
  /** Days those years still have to pass on among themselves. */
  readonly moves: readonly TypedMove[];
}
export async function typedYears(
  ctx: TenantFunctionContext,
  employee: Employee,
  rules: readonly LeaveRuleRow[],
): Promise<TypedYears | null> {
  const start = rules[0]?.effectiveDate;
  if (start === undefined) return null;
  const first = firstLeaveYear("ANNUAL", personDates(employee), start);
  const rows = await annualRows(ctx, employee, {
    value: first.start,
    inclusive: false,
  });
  const last = rows.at(-1);
  if (last === undefined) return null;
  const moves = await typedMoves(ctx, rows);
  const received = moves.at(-1);
  return {
    last,
    moves,
    left: left(last) + (received?.to._id === last._id ? received.credit : 0),
    base: last.baseGrant ?? last.granted,
  };
}

export interface YearsToOpen {
  readonly years: LeaveYear[];
  readonly facts: LeaveFacts;
  readonly typed: TypedYears | null;
}
/**
 * The years to open up to `date`, or null when the ledger has the first year
 * of the rules or a later one: those that follow are renewed from it.
 */
export async function yearsToOpen(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: AccountType,
  date: IsoDate,
  facts?: LeaveFacts | null,
): Promise<YearsToOpen | null> {
  const dates = personDates(employee);
  const wanted = accountPeriod(type, dates.service, date).start;
  const newest = await newestRow(ctx, employee, type, wanted);
  if (newest?.fromRule === true) return null;
  const known = facts ?? (await leaveFacts(ctx, employee));
  const start = known?.rules[0]?.effectiveDate;
  if (known === null || start === undefined) return null;
  if (
    newest !== undefined &&
    newest.periodEnd >= firstLeaveYear(type, dates, start).start
  )
    return null;
  const typed =
    type === "ANNUAL" && newest !== undefined
      ? await typedYears(ctx, employee, known.rules)
      : null;
  const years = leaveYears({
    type,
    dates,
    rules: known.rules,
    before: known.counted,
    earlier: typed,
    today: known.today,
    date,
  });
  return years === null ? null : { years, facts: known, typed };
}

function rowOf(
  employee: Employee,
  type: AccountType,
  year: LeaveYear,
  { rules, start }: LeaveFacts,
): LeaveAccount {
  const { carried: _carried, benefitSchedule, ...numbers } = year;
  const newest = start ?? rules.at(-1)!;
  return {
    ...numbers,
    ...(benefitSchedule === undefined ? {} : { benefitSchedule }),
    employeeId: employee._id,
    warehouseId: employee.warehouseId,
    type,
    reserved: 0,
    paidReserved: 0,
    asOf: year.periodStart,
    fromRule: true,
    sourceReference: `Leave rules from ${rules[0]!.effectiveDate}`,
    version: 1,
    reconciledByUserId:
      "updatedByUserId" in newest
        ? newest.updatedByUserId
        : newest.activatedByUserId,
    reconciledAt: "updatedAt" in newest ? newest.updatedAt : newest.activatedAt,
  };
}

/**
 * The balance of the leave year with `date`: the row of the ledger, or what
 * the rules give somebody who has none yet. Null when a year that follows an
 * earlier one still has to be opened, or without rules for that date.
 */
export async function leaveBalance(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: AccountType,
  date: IsoDate,
  facts?: LeaveFacts | null,
): Promise<LeaveAccount | null> {
  const stored = await leaveAccount(ctx, employee, type, date);
  if (stored !== null) return stored;
  const open = await yearsToOpen(ctx, employee, type, date, facts);
  return open === null
    ? null
    : rowOf(employee, type, open.years.at(-1)!, open.facts);
}

/** Write the years down; the answer is the account of the last one. */
export async function openYears(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: AccountType,
  { years, facts, typed }: YearsToOpen,
): Promise<Id<"hrLeaveAccounts">> {
  const now = Date.now();
  const actorUserId = ctx.tenant.actor._id;
  let last: Id<"hrLeaveAccounts"> | undefined;
  if (typed !== null) {
    await settleTyped(ctx, employee, typed.moves);
    await moveDays(
      ctx,
      employee,
      [{ accountId: typed.last._id, days: -typed.left }],
      `Unused annual days moved to the year from ${years[0]!.periodStart}`,
    );
  }
  for (const [index, year] of years.entries()) {
    const moved = years[index + 1]?.carried ?? 0;
    const { _id, ...row } = rowOf(employee, type, year, facts);
    last = (await ctx.tenantDb.insert("hrLeaveAccounts", {
      ...row,
      granted: year.granted - moved,
      reconciledByUserId: actorUserId,
      reconciledAt: now,
    })) as Id<"hrLeaveAccounts">;
    const entry = {
      accountId: last,
      employeeId: employee._id,
      reservedDelta: 0,
      paidReservedDelta: 0,
      at: now,
      actorUserId,
    };
    await ctx.tenantDb.insert("hrLeaveLedger", {
      ...entry,
      kind: "OPENING",
      grantedDelta: year.granted,
      usedDelta: year.used,
      paidUsedDelta: year.paidUsed,
      reason: `Year opened by the leave rules; ${year.used} days used before, ${year.carried} brought over`,
    });
    if (moved > 0)
      await ctx.tenantDb.insert("hrLeaveLedger", {
        ...entry,
        kind: "CARRYOVER",
        grantedDelta: -moved,
        usedDelta: 0,
        paidUsedDelta: 0,
        reason: `Unused annual days moved to the year from ${years[index + 1]!.periodStart}`,
      });
  }
  return last!;
}

/** The account a request is charged to, opened now when it has no row yet. */
export async function accountForRequest(
  ctx: TenantFunctionContext,
  employee: Employee,
  fields: {
    readonly type: string;
    readonly from: IsoDate;
    readonly accountId?: Id<"hrLeaveAccounts"> | undefined;
  },
): Promise<{ accountId?: Id<"hrLeaveAccounts"> }> {
  const type = ACCOUNT_TYPES.find((known) => known === fields.type);
  if (type === undefined) return {};
  if (fields.accountId !== undefined) return { accountId: fields.accountId };
  const open = await yearsToOpen(ctx, employee, type, fields.from);
  if (open === null) throw new Error("Missing leave account");
  return { accountId: await openYears(ctx, employee, type, open) };
}

/** Balances of the leave year with `date` that the ledger does not hold yet. */
export async function unopenedBalances(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<LeaveAccount[]> {
  const employee = await ctx.tenantDb.get<Employee>("hrEmployees", employeeId);
  const facts = employee === null ? null : await leaveFacts(ctx, employee);
  if (employee === null || facts === null || facts.rules.length === 0)
    return [];
  const rows = await Promise.all(
    ACCOUNT_TYPES.map(async (type) => {
      const open = await yearsToOpen(ctx, employee, type, date, facts);
      return open === null
        ? []
        : [rowOf(employee, type, open.years.at(-1)!, facts)];
    }),
  );
  return rows.flat();
}

/** Whether days used before `start` may be missing in this row. */
export const openAt = (
  account: Pick<LeaveAccount, "fromRule" | "asOf">,
  start: IsoDate,
) => account.fromRule === true || addDays(account.asOf, 1) < start;

/**
 * The day before which nobody has counted this balance, or null when it is
 * complete. Annual days that went on into the next year stay uncounted there.
 * A balance typed on the last day before the start is complete.
 */
export function uncountedBefore(
  account: LeaveAccount,
  employee: Employee,
  { rules, counted }: LeaveFacts,
): IsoDate | null {
  const from = rules[0]?.effectiveDate;
  const type = ACCOUNT_TYPES.find((known) => known === account.type);
  const dates = personDates(employee);
  if (
    from === undefined ||
    type === undefined ||
    !isCountedType(type) ||
    !openAt(account, from) ||
    !mayHaveUsedBefore(type, dates, rules) ||
    counted?.used[type] !== undefined
  )
    return null;
  const first = firstLeaveYear(type, dates, from);
  return account.periodStart <= first.start ||
    (type === "ANNUAL" && account.periodStart === addDays(first.end, 1))
    ? from
    : null;
}
