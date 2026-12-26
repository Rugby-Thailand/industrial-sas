/**
 * Everything one employee's pay is made from, read under a fixed bound and
 * reduced to the pure calculator's arguments. The same function serves the
 * calculation and the confirm, so a confirm compares like with like.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { sha256Hex } from "../lib/idempotency";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, datesInRange, MS_PER_MINUTE } from "../model/hr/calendar";
import type { LeaveFact } from "../model/hr/dayResult";
import { sumSatang } from "../model/hr/money";
import {
  calculatePay,
  salaryOn,
  type PayDay,
  type PayIssue,
  type PayMonthItems,
} from "../model/hr/payrollCalc";
import { DEFAULT_ALLOWANCES } from "../model/hr/payrollStatutory";
import { isEmployedOn } from "../model/hr/schedule";
import { leaveFacts } from "./dayResults";
import { manualLeavePay } from "./leavePay";
import { itemsFor, itemsOfMonth } from "./payItems";
import { monthRuns, type MonthRuns } from "./payrollDates";
import { published } from "./periodData";
import {
  salariesOf,
  settingsOf,
  type Row,
  type Run,
  type Settings,
} from "./payrollShared";
import {
  daysBefore,
  earlierPays,
  firstPaidDay,
  type Before,
  type EarlierPay,
} from "./payrollUnpaidDays";
import { profileOf, providentOf } from "./salary";
import {
  employedInRange,
  employmentOf,
  orgClock,
  type Employee,
} from "./shared";

type PeriodRow = Doc<"hrPeriodRows">;

/** Closings one day may have been in: each one keeps its own row. */
const MAX_VERSIONS = 32;
const MAX_OVERTIME = 500;
const MAX_ADJUSTMENTS = 300;
/** Posted pays in one year or month, supplementary runs included. */
const MAX_POSTED = 200;

/** Reads every employee of a step shares. */
export interface StepReads {
  readonly offset: number;
  readonly settings: Settings;
  readonly items: readonly Doc<"hrPayItems">[];
  /** The first day this payroll covers; see `firstPaidDay`. */
  readonly since: string | null;
  readonly runsOf: MonthRuns;
  readonly versions: Map<string, Promise<Doc<"hrPeriodVersions"> | null>>;
}
export const stepReads = async (
  ctx: TenantFunctionContext,
  run: Run,
): Promise<StepReads> => {
  const settings = await settingsOf(ctx);
  // Every stage starts behind the same check, and settings are never deleted.
  if (settings === null) throw new Error("Payroll settings are missing");
  return {
    offset: orgClock(ctx)?.offset ?? 0,
    settings,
    items: await itemsOfMonth(ctx, run.payMonth),
    since: run.kind === "REGULAR" ? await firstPaidDay(ctx, run.payType) : null,
    runsOf: monthRuns(ctx),
    versions: new Map(),
  };
};

/** The version when it is its period's current closed one, else null. */
function currentVersion(
  ctx: TenantFunctionContext,
  reads: StepReads,
  versionId: string,
) {
  let entry = reads.versions.get(versionId);
  if (entry === undefined) {
    entry = (async () => {
      const version = await ctx.tenantDb.get<Doc<"hrPeriodVersions">>(
        "hrPeriodVersions",
        versionId,
      );
      if (!published(version)) return null;
      const period = await ctx.tenantDb.get<Doc<"hrPeriods">>(
        "hrPeriods",
        version.periodId,
      );
      return period?.status === "CLOSED" &&
        period.latestClosedVersion === version.version
        ? version
        : null;
    })();
    reads.versions.set(versionId, entry);
  }
  return entry;
}

/** One frozen row per date, from current closed versions only. */
export async function frozenRows(
  ctx: TenantFunctionContext,
  reads: StepReads,
  range: { readonly from: string; readonly to: string },
  employeeId: string,
) {
  const rows = await ctx.tenantDb
    .byIndex<PeriodRow>(
      "hrPeriodRows",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: range.from, inclusive: true },
        upper: { value: range.to, inclusive: true },
      },
    )
    .all(MAX_VERSIONS * datesInRange(range.from, range.to).length);
  const days = new Map<string, { row: PeriodRow; closedAt: number }>();
  for (const row of rows) {
    const version = await currentVersion(ctx, reads, row.versionId);
    if (version === null) continue;
    // After a site move both sites may have closed the date: the later
    // close read the same attendance with more of it decided.
    const known = days.get(row.businessDate);
    if (known === undefined || known.closedAt < version.closedAt)
      days.set(row.businessDate, { row, closedAt: version.closedAt });
  }
  return [...days.values()].map(({ row }) => row);
}

export function payDay(
  row: PeriodRow,
  leave: LeaveFact | undefined,
): { day: PayDay; unknownLeave: boolean } {
  const { plan, disposition, result } = row;
  const scheduled = plan.kind === "SCHEDULED";
  const plannedMinutes =
    plan.options?.mode === "HOURS" && plan.options.requiredMinutes !== undefined
      ? plan.options.requiredMinutes
      : scheduled && plan.startAt !== undefined && plan.endAt !== undefined
        ? Math.max(
            0,
            Math.floor((plan.endAt - plan.startAt) / MS_PER_MINUTE) -
              plan.breakMinutes,
          )
        : 0;
  const onLeave = disposition === "LEAVE";
  const percent = result?.leavePayPercent ?? leave?.payPercent;
  const minutes =
    result?.leaveMinutes ??
    leave?.partial?.minutes ??
    (onLeave ? plannedMinutes : 0);
  return {
    day: {
      date: row.businessDate,
      scheduled,
      holiday: plan.reason === "HOLIDAY",
      disposition,
      plannedMinutes,
      leaveMinutes: percent === undefined ? 0 : minutes,
      leavePayPercent: percent ?? 100,
      late:
        disposition !== "WORKED"
          ? false
          : result === undefined
            ? null
            : result.classification === "LATE" ||
              result.classification === "VERY_LATE" ||
              // So late that the rules score the worked day as absent.
              result.classification === "ABSENT",
    },
    unknownLeave: scheduled && onLeave && percent === undefined,
  };
}

const postedRows = async (
  ctx: TenantFunctionContext,
  run: Run,
  employeeId: string,
  index:
    | "by_orgId_employeeId_posted_taxYear"
    | "by_orgId_employeeId_posted_payMonth",
  field: string,
  value: string,
) =>
  (
    await ctx.tenantDb
      .byIndex<Row>("hrPayrollRows", index, [
        { field: "employeeId", value: employeeId },
        { field: "posted", value: true },
        { field, value },
      ])
      .all(MAX_POSTED)
  ).filter((row) => row.runId !== run._id);

/**
 * What an earlier half of the month already settled. Whoever leaves in the
 * first half gets the whole month with it; if that is entered late, or taken
 * back, the second half pays what is left and nothing twice.
 */
function monthSoFar(
  rows: readonly Row[],
  { parts }: { readonly parts: number },
) {
  const halves =
    parts === 1 ? [] : rows.filter((row) => row.kind === "REGULAR");
  const final = halves.find((row) => row.final === true);
  return {
    paidBefore: halves.length > 0,
    final,
    tax: sumSatang(halves.map((row) => row.tax)),
    itemIds: new Set(final?.lines.map((line) => line.sourceId)),
  };
}

/** Repayments a final pay may bring forward from later months. */
const DEBT_KINDS: readonly string[] = ["ADVANCE_REPAYMENT", "INSTALLMENT"];

/** Someone the run does not pay, who still owes one-off deductions. */
export interface PayNotice {
  readonly employeeId: Id<"hrEmployees">;
  readonly employeeCode: string;
  readonly code: "UNRECOVERED_BALANCE";
  readonly amountSatang: number;
}

/**
 * Items of the earlier months that this pay takes along: those whose last pay
 * the person missed. Their first half may have been paid already.
 */
async function earlierItems(
  ctx: TenantFunctionContext,
  run: Run,
  employee: Employee,
  pays: readonly EarlierPay[],
  waived: (date: string) => boolean,
): Promise<readonly PayMonthItems[]> {
  const found: PayMonthItems[] = [];
  const employment = employmentOf(employee);
  const { employmentEndDate: end } = employee;
  for (const pay of pays) {
    if (pay.payMonth === run.payMonth) continue;
    if (pay.part < pay.parts && !(end !== undefined && end <= pay.to)) continue;
    const soFar = monthSoFar(
      await postedRows(
        ctx,
        run,
        employee._id,
        "by_orgId_employeeId_posted_payMonth",
        "payMonth",
        pay.payMonth,
      ),
      pay,
    );
    found.push({
      month: pay.month,
      items: (
        await itemsFor(ctx, await itemsOfMonth(ctx, pay.payMonth), employee._id)
      ).filter((item) => !(item.fullMonth && soFar.itemIds.has(item.id))),
      dates: datesInRange(
        soFar.final === undefined ? pay.month.from : addDays(soFar.final.to, 1),
        pay.month.to,
      ).filter((date) => isEmployedOn(employment, date) && !waived(date)),
    });
  }
  return found;
}

/** What a run finds out about one employee. */
export interface Evaluated {
  readonly row?: Omit<
    Row,
    | "_id"
    | "_creationTime"
    | "orgId"
    | "attention"
    | "change"
    | "calculation"
    | "posted"
    | "payment"
    | "releasedAt"
  >;
  readonly notice?: PayNotice;
  readonly before: Before | null;
}

/**
 * The employee's row for this run, a notice when the run cannot pay them
 * but they still owe deductions, and earlier days nobody paid. Null when the
 * run does not concern them.
 */
export async function evaluateEmployee(
  ctx: TenantFunctionContext,
  run: Run,
  reads: StepReads,
  employee: Employee,
): Promise<Evaluated | null> {
  const { settings } = reads;
  if (
    run.excludedEmployeeIds.includes(employee._id) ||
    (run.employeeIds !== undefined && !run.employeeIds.includes(employee._id))
  )
    return null;
  const regular = run.kind === "REGULAR";
  const inEmployment = employedInRange(employee, run.from, run.to);
  const ready = [
    { field: "employeeId", value: employee._id },
    { field: "status", value: "READY" },
  ];
  // Employment ends by the end of the range: this is the final pay.
  const leaves =
    employee.employmentEndDate !== undefined &&
    employee.employmentEndDate <= run.to;
  const lastPart = !regular || run.part === run.parts || leaves;
  const wholeMonth = run.month ?? { from: run.from, to: run.to };
  const month = await postedRows(
    ctx,
    run,
    employee._id,
    "by_orgId_employeeId_posted_payMonth",
    "payMonth",
    run.payMonth,
  );
  const soFar = monthSoFar(month, run);
  /* Left in the first half, which was paid as if more would follow. */
  const closing =
    lastPart &&
    !inEmployment &&
    soFar.paidBefore &&
    soFar.final === undefined &&
    employedInRange(employee, wholeMonth.from, run.from);
  const before = regular
    ? await daysBefore(ctx, run, reads.since, employee)
    : null;
  const taken = before?.here ? before.dates : [];
  const employed = regular && (inEmployment || closing || taken.length > 0);
  const readyAdjustments = (range: "DUE" | "LATER" | "ALL") =>
    ctx.tenantDb
      .byIndex<Doc<"hrPayAdjustments">>(
        "hrPayAdjustments",
        "by_orgId_employeeId_status_payMonth",
        ready,
        range === "ALL"
          ? undefined
          : {
              field: "payMonth",
              ...(range === "DUE"
                ? { upper: { value: run.payMonth, inclusive: true } }
                : { lower: { value: run.payMonth, inclusive: false } }),
            },
      )
      .all(MAX_ADJUSTMENTS);
  const adjustments = lastPart ? await readyAdjustments("DUE") : [];
  const overtime = regular
    ? await ctx.tenantDb
        .byIndex<Doc<"hrOvertimeEntries">>(
          "hrOvertimeEntries",
          "by_orgId_employeeId_status_businessDate",
          ready,
          {
            field: "businessDate",
            upper: { value: run.to, inclusive: true },
          },
        )
        .all(MAX_OVERTIME)
    : [];
  // Nobody gets a row that would only carry deductions: someone outside
  // employment who owes some is a notice, never a blocked row.
  const earns =
    overtime.length > 0 ||
    adjustments.some((row) => row.direction === "EARNING");
  const nothing =
    !employed && !earns && (adjustments.length === 0 || inEmployment);
  if (nothing && (before === null || before.dates.length === 0)) return null;
  const salaries = await salariesOf(ctx, employee._id);
  const payType = (salaryOn(salaries, run.to) ?? salaries.at(-1))?.payType;
  if (run.payType !== "ALL" && payType !== undefined && payType !== run.payType)
    return null;
  if (nothing) return { before };
  if (!employed && !earns) {
    const owed = await readyAdjustments("ALL");
    return {
      notice: {
        employeeId: employee._id,
        employeeCode: employee.code,
        code: "UNRECOVERED_BALANCE",
        amountSatang: sumSatang(
          owed
            .filter((row) => row.direction === "DEDUCTION")
            .map((row) => row.amountSatang),
        ),
      } satisfies PayNotice,
      before,
    };
  }
  const later =
    lastPart && leaves
      ? (await readyAdjustments("LATER")).filter(
          (row) =>
            row.direction === "DEDUCTION" && DEBT_KINDS.includes(row.kind),
        )
      : [];

  const items =
    employed && lastPart
      ? (await itemsFor(ctx, reads.items, employee._id)).filter(
          // Paid whole with the final pay of an earlier half.
          (item) => !(item.fullMonth && soFar.itemIds.has(item.id)),
        )
      : [];
  const pays =
    taken.length === 0
      ? []
      : await earlierPays(reads.runsOf, settings, run.payType, taken);
  const missed = await earlierItems(
    ctx,
    run,
    employee,
    pays,
    before?.waived ?? (() => false),
  );
  /** The first day this row pays. */
  const from = taken[0] ?? run.from;
  // The promise of no absence or lateness is for the month, not for a half.
  const promised = (list: readonly { perfectAttendance: boolean }[]) =>
    list.some((item) => item.perfectAttendance);
  const daysFrom = [
    from,
    ...(promised(items) ? [wholeMonth.from] : []),
    ...missed.flatMap((one) => (promised(one.items) ? [one.month.from] : [])),
  ].sort()[0]!;
  const [frozen, leave, profile, provident, bank] = await Promise.all([
    employed
      ? frozenRows(ctx, reads, { from: daysFrom, to: run.to }, employee._id)
      : [],
    employed
      ? leaveFacts(ctx, employee._id, from, run.to, reads.offset)
      : new Map<string, LeaveFact>(),
    profileOf(ctx, employee._id),
    providentOf(ctx, employee._id),
    ctx.tenantDb
      .byIndex<Doc<"hrEmployeePayments">>(
        "hrEmployeePayments",
        "by_orgId_employeeId",
        [{ field: "employeeId", value: employee._id }],
      )
      .unique(),
  ]);
  const taxYear = run.payDate.slice(0, 4);
  const [year, overlap] = await Promise.all([
    postedRows(
      ctx,
      run,
      employee._id,
      "by_orgId_employeeId_posted_taxYear",
      "taxYear",
      taxYear,
    ),
    regular
      ? ctx.tenantDb
          .byIndex<Row>(
            "hrPayrollRows",
            "by_orgId_employeeId_posted_to",
            [
              { field: "employeeId", value: employee._id },
              { field: "posted", value: true },
            ],
            { field: "to", lower: { value: run.from, inclusive: true } },
          )
          .all(MAX_POSTED)
      : [],
  ]);
  const opening =
    profile?.opening?.taxYear === taxYear ? profile.opening : undefined;
  const total = (
    rows: readonly Row[],
    key: "taxableIncome" | "tax" | "ssoEmployee" | "pvdEmployee" | "ssoWage",
  ) => sumSatang(rows.map((row) => row[key]));

  const days = new Map<string, PayDay>();
  const issues = new Set<PayIssue | "ALREADY_PAID" | "LEAVE_PAY_UNKNOWN">();
  for (const row of frozen) {
    const stated =
      leave.get(row.businessDate) ??
      (row.disposition === "LEAVE" && row.businessDate >= from
        ? await manualLeavePay(ctx, employee._id, row.businessDate)
        : undefined);
    const { day, unknownLeave } = payDay(row, stated);
    days.set(day.date, day);
    // An earlier day this row does not pay was settled with its own pay.
    if (unknownLeave && day.date >= from) issues.add("LEAVE_PAY_UNKNOWN");
  }
  if (
    overlap.some(
      (row) =>
        row.runId !== run._id && row.kind === "REGULAR" && row.from <= run.to,
    )
  )
    issues.add("ALREADY_PAID");

  // A member on any day of the range; the calculator takes each day.
  const member =
    provident !== null &&
    provident.joinDate <= run.to &&
    (provident.leaveDate === undefined || provident.leaveDate >= from);
  const pvd = member
    ? {
        employeeBasisPoints:
          provident.employeeBasisPoints ?? settings.pvdEmployeeBasisPoints,
        employerBasisPoints:
          provident.employerBasisPoints ?? settings.pvdEmployerBasisPoints,
        joinDate: provident.joinDate,
        leaveDate: provident.leaveDate,
      }
    : null;
  // No profile yet: the legal default, an insured employee with the
  // standard allowances (the row still warns PAYROLL_PROFILE_MISSING).
  const tax = profile?.tax ?? { mode: "AUTOMATIC" as const };
  const employment = employmentOf(employee);
  const adjustment = (row: Doc<"hrPayAdjustments">) => ({
    id: row._id,
    kind: row.kind,
    label: row.label,
    direction: row.direction,
    amountSatang: row.amountSatang,
    taxable: row.taxable,
    ssoWage: row.ssoWage,
  });
  const pay = calculatePay({
    kind: run.kind,
    payMonth: run.payMonth,
    payDate: run.payDate,
    from: run.from,
    to: run.to,
    usualFrom: run.usualFrom,
    part: run.part,
    parts: run.parts,
    month: run.month,
    leaves,
    // What the final pay of an earlier half already gave is not given again,
    // and nothing is given for days somebody said are owed no pay.
    itemDates: datesInRange(
      soFar.final === undefined ? wholeMonth.from : addDays(soFar.final.to, 1),
      wholeMonth.to,
    ).filter((date) => isEmployedOn(employment, date) && !before?.waived(date)),
    earlier: pays,
    earlierItems: missed,
    monthDays: settings.monthDays,
    hoursPerDay: settings.hoursPerDay,
    salaries,
    employedOn: (date) => isEmployedOn(employment, date),
    days,
    overtime: overtime.map((entry) => ({
      id: entry._id,
      date: entry.businessDate,
      rateClass: entry.rateClass,
      // Day-off work is priced by the salary in force on the date, which a
      // back-dated change may have made daily or monthly since: a daily
      // wage does not cover a weekly day off, a monthly salary does.
      multiplierBasisPoints:
        (salaryOn(salaries, entry.businessDate)?.payType === "DAILY"
          ? entry.unpaidDayMultiplierBasisPoints
          : entry.paidDayMultiplierBasisPoints) ?? entry.multiplierBasisPoints,
      minutes: entry.payableMinutes,
    })),
    items,
    adjustments: adjustments.map(adjustment),
    laterDeductions: later.map(adjustment),
    tax:
      tax.mode === "AUTOMATIC"
        ? {
            mode: tax.mode,
            allowances: tax.allowancesSatang ?? DEFAULT_ALLOWANCES,
          }
        : tax.mode === "FIXED"
          ? { ...tax, taken: soFar.tax }
          : tax,
    ssoMember: profile?.ssoMember ?? true,
    ssoMonth: {
      wage: total(month, "ssoWage"),
      contribution: total(month, "ssoEmployee"),
    },
    pvd,
    yearToDate: {
      income: total(year, "taxableIncome") + (opening?.incomeSatang ?? 0),
      tax: total(year, "tax") + (opening?.taxSatang ?? 0),
      sso: total(year, "ssoEmployee") + (opening?.ssoSatang ?? 0),
      pvd: total(year, "pvdEmployee") + (opening?.pvdSatang ?? 0),
    },
  });
  for (const issue of pay.issues) issues.add(issue);
  const warnings = [
    ...(profile === null ? ["PAYROLL_PROFILE_MISSING"] : []),
    ...(pay.unrecovered > 0 ? ["UNRECOVERED_BALANCE"] : []),
    ...(bank === null || (bank.method === "BANK" && !bank.accountNumber)
      ? ["PAYMENT_DETAILS_MISSING"]
      : []),
    // Starting mid-year without the earlier months would withhold too little.
    ...(tax.mode === "AUTOMATIC" &&
    year.length === 0 &&
    opening === undefined &&
    run.payDate.slice(5, 7) !== "01" &&
    isEmployedOn(employment, `${taxYear}-01-31`)
      ? ["TAX_OPENING_MISSING"]
      : []),
  ];
  const inputs = {
    periodVersionIds: [
      ...new Set(frozen.map((row) => row.versionId)),
    ] as Id<"hrPeriodVersions">[],
    overtimeIds: overtime.map((entry) => entry._id),
    adjustmentIds: pay.takenAdjustmentIds as Id<"hrPayAdjustments">[],
  };
  // Only the salaries that could matter to this range are kept.
  const opened = salaryOn(salaries, from)?.effectiveDate ?? "";
  const {
    issues: _issues,
    lines,
    takenAdjustmentIds: _taken,
    unrecovered,
    ...figures
  } = pay;
  const frozenPay = {
    from,
    to: run.to,
    payDate: run.payDate,
    salaries: salaries
      .filter(
        (salary) =>
          salary.effectiveDate >= opened && salary.effectiveDate <= run.to,
      )
      .map(({ effectiveDate, payType: type, amountSatang }) => ({
        effectiveDate,
        payType: type,
        amountSatang,
      })),
    ...inputs,
    lines: [...lines],
    issues: [...issues],
    ...figures,
    ...(unrecovered > 0 ? { unrecoveredSatang: unrecovered } : {}),
  };
  const row = {
    runId: run._id,
    kind: run.kind,
    ...(regular && leaves && run.part < run.parts ? { final: true } : {}),
    employeeId: employee._id,
    employeeCode: employee.code,
    employeeName: employee.displayName,
    warehouseId: employee.warehouseId,
    ...(employee.departmentId === undefined
      ? {}
      : { departmentId: employee.departmentId }),
    ...(regular
      ? { paidTo: leaves ? employee.employmentEndDate : run.to }
      : {}),
    payMonth: run.payMonth,
    payDateMonth: run.payDate.slice(0, 7),
    taxYear,
    ...frozenPay,
    warnings,
    // Late edits to a waiting row that keep its ID still change its stamp.
    fingerprint: await sha256Hex(
      JSON.stringify([
        frozenPay,
        overtime.map((entry) => entry.updatedAt),
        [...adjustments, ...later].map((row) => row.updatedAt),
      ]),
    ),
  };
  return { row, before };
}
