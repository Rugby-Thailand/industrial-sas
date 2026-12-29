/**
 * Time reports on screen. Per-employee reports come a page at a time; the
 * department and problem reports need everyone at once and refuse a set too
 * large for one answer instead of showing a partial total.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, type IsoDate } from "../model/hr/calendar";
import { rankIssues, timeTotals } from "../model/hr/timeStatus";
import { grantedOn, type LeaveAccount } from "./leaveLedger";
import { unopenedBalances } from "./leaveOpening";
import type { HrRequest } from "./requestKinds/types";
import {
  derivedOvertime,
  overtimeRequests,
  requestSpans,
  type OvertimeEntry,
} from "./overtimeEntries";
import { hrPageArgs, isHrPageSize } from "./pagination";
import { leaveReader, timeReviewQuery, type TimeScope } from "./reach";
import {
  dayOf,
  livePlan,
  orgClock,
  recordedDay,
  reviewScope,
  type Employee,
  type OrgClock,
  type ReviewScope,
} from "./shared";
import {
  employeeLabels,
  overtimeInRange,
  punchReader,
  timeDayReader,
  timeFilterArgs,
  timePage,
  timeRange,
  wholeSet,
  type TimeFilter,
} from "./timeRows";

const refused = (code: string) => ({ ok: false as const, code });

/* Whole-set reports -------------------------------------------------------- */

/** Everyone the filter names with their days, or null when too many. */
export async function reportPeople(
  ctx: TenantFunctionContext,
  scope: ReviewScope | TimeScope,
  filter: TimeFilter,
  clock: OrgClock,
) {
  const employees = await wholeSet(ctx, scope, filter);
  if (employees === null) return null;
  const reader = timeDayReader(
    ctx,
    filter.from,
    filter.to,
    clock,
    leaveReader(ctx, scope),
  );
  const labelOf = employeeLabels(ctx);
  return await Promise.all(
    employees.map(async (employee) => ({
      ...(await labelOf(employee)),
      days: await reader.daysOf(employee),
    })),
  );
}
type People = NonNullable<Awaited<ReturnType<typeof reportPeople>>>;

export function departmentRows(people: People) {
  const groups = new Map<string | null, People[number][]>();
  for (const person of people)
    groups.set(person.departmentId, [
      ...(groups.get(person.departmentId) ?? []),
      person,
    ]);
  return [...groups]
    .map(([departmentId, members]) => ({
      departmentId,
      departmentName: members[0]!.departmentName,
      employees: members.length,
      totals: timeTotals(members.flatMap(({ days }) => days)),
    }))
    .sort((a, b) =>
      (a.departmentName ?? "\uFFFF").localeCompare(
        b.departmentName ?? "\uFFFF",
      ),
    );
}

async function wholeReport(
  ctx: TenantFunctionContext,
  scope: TimeScope,
  args: TimeFilter,
): Promise<
  ReturnType<typeof refused> | { readonly ok: true; readonly people: People }
> {
  const clock = orgClock(ctx);
  if (clock === null) return refused("TIMEZONE_UNSUPPORTED");
  const range = timeRange(args.from, args.to, clock.today);
  if (!range.ok) return refused(range.code);
  const people = await reportPeople(
    ctx,
    scope,
    { ...args, from: range.from, to: range.to },
    clock,
  );
  return people === null ? refused("LIMIT_EXCEEDED") : { ok: true, people };
}

export const departments = timeReviewQuery({
  args: timeFilterArgs,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args, scope) => {
    const report = await wholeReport(ctx, scope, args);
    if (!report.ok) return report;
    return {
      ok: true as const,
      employees: report.people.length,
      totals: timeTotals(report.people.flatMap(({ days }) => days)),
      items: departmentRows(report.people),
    };
  },
});

/** Every issue with everyone who has it, worst first. */
export const problems = timeReviewQuery({
  args: timeFilterArgs,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args, scope) => {
    const report = await wholeReport(ctx, scope, args);
    if (!report.ok) return report;
    return {
      ok: true as const,
      employees: report.people.length,
      issues: rankIssues(report.people).map(({ rows, ...issue }) => ({
        ...issue,
        rows: rows.map(({ person: { days: _days, ...person }, ...row }) => ({
          ...person,
          ...row,
        })),
      })),
    };
  },
});

/* Overtime ----------------------------------------------------------------- */

/** Overtime approved late is paid in a later run, at most a year on. */
const LATE_RUN_DAYS = 366;

export interface OvertimeBasis {
  /** WORK_DATE keeps the range; RUN takes what one payroll run paid. */
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly runId?: string;
}

/** The dates to read for a report by work date or by payroll run. */
export async function overtimeBasis(
  ctx: TenantFunctionContext,
  args: TimeFilter & { readonly runId?: string | undefined },
): Promise<ReturnType<typeof refused> | (OvertimeBasis & { ok: true })> {
  const clock = orgClock(ctx);
  if (clock === null) return refused("TIMEZONE_UNSUPPORTED");
  if (args.runId === undefined) {
    const range = timeRange(args.from, args.to, clock.today);
    // Requests may be for days still to come.
    return range.ok
      ? { ok: true, from: args.from, to: args.to }
      : refused(range.code);
  }
  const run = await ctx.tenantDb.get<Doc<"hrPayrollRuns">>(
    "hrPayrollRuns",
    args.runId,
  );
  return run === null
    ? refused("NOT_FOUND")
    : {
        ok: true,
        from: addDays(run.from, -LATE_RUN_DAYS),
        to: run.to,
        runId: run._id,
      };
}

/** Requests a report row may name; others leave their entries on their own. */
const REPORTED: readonly HrRequest["status"][] = [
  "PENDING",
  "APPROVED",
  "CANCELLATION_REQUESTED",
];
/** Most overtime entries one run pays one employee. */
const MAX_ENTRIES = 2000;

/**
 * Overtime one payroll run paid one employee, and the requests behind it,
 * read by run instead of the year of work dates it may reach back to.
 */
async function runOvertime(
  ctx: TenantFunctionContext,
  employeeId: string,
  runId: string,
) {
  const entries = (
    await ctx.tenantDb
      .byIndex<OvertimeEntry>(
        "hrOvertimeEntries",
        "by_orgId_runId_employeeId",
        [
          { field: "runId", value: runId },
          { field: "employeeId", value: employeeId },
        ],
      )
      .all(MAX_ENTRIES)
  ).filter((entry) => entry.status !== "VOID");
  const ids = [...new Set(entries.flatMap((entry) => entry.requestId ?? []))];
  const requests = (
    await Promise.all(
      ids.map((id) => ctx.tenantDb.get<HrRequest>("hrRequests", id)),
    )
  ).filter(
    (request): request is HrRequest =>
      request?.employeeId === employeeId &&
      request.kind === "OVERTIME" &&
      REPORTED.includes(request.status),
  );
  return { entries, requests };
}

const minutesOf = (spans: readonly { startAt: number; endAt: number }[]) =>
  Math.floor(
    spans.reduce((sum, span) => sum + (span.endAt - span.startAt), 0) / 60_000,
  );

/**
 * One employee's overtime by request, with automatic overtime separate.
 * `mismatch` marks approved time that was not worked, or not paid, in full.
 */
export async function overtimeRows(
  ctx: TenantFunctionContext,
  employee: Employee,
  basis: OvertimeBasis,
  clock: OrgClock,
) {
  const { from, to, runId } = basis;
  const { entries, requests } =
    runId === undefined
      ? {
          entries: (await overtimeInRange(ctx, employee._id, from, to)).filter(
            (entry) => entry.status !== "VOID",
          ),
          requests: await overtimeRequests(
            ctx,
            employee._id,
            from,
            to,
            REPORTED,
          ),
        }
      : await runOvertime(ctx, employee._id, runId);
  const byRequest = new Map<string, OvertimeEntry[]>();
  for (const entry of entries) {
    const key = entry.requestId ?? `AUTOMATIC:${entry.businessDate}`;
    byRequest.set(key, [...(byRequest.get(key) ?? []), entry]);
  }
  const classes = (
    group: readonly Pick<
      OvertimeEntry,
      "rateClass" | "multiplierBasisPoints" | "payableMinutes"
    >[],
  ) =>
    group.map(({ rateClass, multiplierBasisPoints, payableMinutes }) => ({
      rateClass,
      multiplierBasisPoints,
      payableMinutes,
    }));
  const sum = (
    group: readonly Pick<OvertimeEntry, "actualMinutes" | "payableMinutes">[],
    field: "actualMinutes" | "payableMinutes",
  ) => group.reduce((total, entry) => total + entry[field], 0);
  const rows = [];
  for (const request of requests) {
    const group = byRequest.get(request._id);
    byRequest.delete(request._id);
    if (group === undefined && runId !== undefined) continue;
    const date = request.fromDate;
    // Nothing payable is stored; work out what was done to show why.
    let shown: readonly Pick<
      OvertimeEntry,
      "rateClass" | "multiplierBasisPoints" | "actualMinutes" | "payableMinutes"
    >[] = group ?? [];
    if (
      group === undefined &&
      request.status !== "PENDING" &&
      date <= clock.today
    ) {
      const saved = await dayOf(ctx, employee._id, date);
      const day = saved === null ? undefined : recordedDay(saved, clock.offset);
      shown = (
        await derivedOvertime(
          ctx,
          employee,
          date,
          clock,
          day?.plan ?? (await livePlan(ctx, employee, date, clock.offset)),
          day,
          [request],
        )
      )
        .filter((entry) => entry.requestId === request._id)
        .map((entry) => ({ ...entry, payableMinutes: 0 }));
    }
    const requestedMinutes = minutesOf(requestSpans(request, clock.offset));
    const payableMinutes = sum(shown, "payableMinutes");
    const actualMinutes = sum(shown, "actualMinutes");
    rows.push({
      date,
      requestId: request._id as string | null,
      requestNumber: request.number as string | null,
      requestStatus: request.status as string | null,
      source: "REQUEST" as "REQUEST" | "AUTOMATIC",
      requestedMinutes,
      actualMinutes,
      payableMinutes,
      classes: classes(shown),
      mismatch:
        request.status !== "PENDING" &&
        date <= clock.today &&
        (requestedMinutes !== actualMinutes ||
          actualMinutes !== payableMinutes),
      paid: shown === group && group.every((row) => row.status === "CONSUMED"),
    });
  }
  // What is left came from the automatic rule, or from a closed request.
  for (const group of byRequest.values()) {
    const first = group[0]!;
    rows.push({
      date: first.businessDate,
      requestId: first.requestId ?? null,
      requestNumber: null,
      requestStatus: null,
      source: first.source,
      requestedMinutes: group.reduce(
        (n, entry) => n + entry.requestedMinutes,
        0,
      ),
      actualMinutes: sum(group, "actualMinutes"),
      payableMinutes: sum(group, "payableMinutes"),
      classes: classes(group),
      mismatch: false,
      paid: group.every((row) => row.status === "CONSUMED"),
    });
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Requested, worked and payable overtime, a page of employees at a time. */
export const overtime = timeReviewQuery({
  args: {
    ...timeFilterArgs,
    /** Report what this payroll run paid instead of a range of work dates. */
    runId: v.optional(v.string()),
    mismatchOnly: v.optional(v.boolean()),
    ...hrPageArgs,
  },
  target: { table: "hrOvertimeEntries" },
  handler: async (ctx, args, scope) => {
    const pageSize = args.pageSize ?? 20;
    if (!isHrPageSize(pageSize)) return refused("PAGE_SIZE_INVALID");
    const clock = orgClock(ctx);
    if (clock === null) return refused("TIMEZONE_UNSUPPORTED");
    const basis = await overtimeBasis(ctx, args);
    if (!basis.ok) return basis;
    const labelOf = employeeLabels(ctx);
    return await timePage(
      ctx,
      scope,
      { ...args, from: basis.from, to: basis.to },
      {
        surface: "time-overtime",
        // Every request without a stored entry is worked out from its day.
        atMost: pageSize,
        criteria: {
          run: args.runId ?? null,
          mismatch: args.mismatchOnly ?? false,
        },
        pageSize,
        cursor: args.cursor,
        scanCursor: args.scanCursor,
        rowOf: async (employee) => {
          const rows = (await overtimeRows(ctx, employee, basis, clock)).filter(
            (row) => !args.mismatchOnly || row.mismatch,
          );
          return rows.length === 0
            ? null
            : {
                ...(await labelOf(employee)),
                rows,
                totals: {
                  requestedMinutes: rows.reduce(
                    (n, row) => n + row.requestedMinutes,
                    0,
                  ),
                  actualMinutes: rows.reduce(
                    (n, row) => n + row.actualMinutes,
                    0,
                  ),
                  payableMinutes: rows.reduce(
                    (n, row) => n + row.payableMinutes,
                    0,
                  ),
                },
              };
        },
      },
    );
  },
});

/* Leave -------------------------------------------------------------------- */

const MAX_ACCOUNTS = 500;

/** Approved dates of leave: whole days, and days with leave by the hour. */
export interface LeaveInRange {
  readonly datesInRange: number;
  readonly wholeDays: number;
  readonly partDays: number;
  readonly partMinutes: number;
}
export function sumLeave(rows: readonly LeaveInRange[]): LeaveInRange {
  const sum = (key: keyof LeaveInRange) =>
    rows.reduce((total, row) => total + row[key], 0);
  return {
    datesInRange: sum("datesInRange"),
    wholeDays: sum("wholeDays"),
    partDays: sum("partDays"),
    partMinutes: sum("partMinutes"),
  };
}

/**
 * Days used and entitled by leave type, and approved dates in the range.
 * `settled` are dates HR decided to be leave: one that nobody asked for has no
 * type, and is a row of its own.
 */
export async function leaveRows(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
  settled: readonly IsoDate[] = [],
) {
  const opened = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveAccounts">>(
      "hrLeaveAccounts",
      "by_orgId_employeeId_type_periodStart",
      [{ field: "employeeId", value: employeeId }],
    )
    .all(MAX_ACCOUNTS);
  const accounts: LeaveAccount[] = [
    ...opened,
    ...(await unopenedBalances(ctx, employeeId, to)),
  ];
  const claims = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveDayClaims">>(
      "hrLeaveDayClaims",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(100);
  const requests = new Map<string, Doc<"hrLeaveRequests"> | null>();
  const dates = new Map<string | null, LeaveInRange[]>();
  const requested = new Set<string>();
  for (const { leaveRequestId, businessDate } of claims) {
    if (!requests.has(leaveRequestId))
      requests.set(
        leaveRequestId,
        await ctx.tenantDb.get<Doc<"hrLeaveRequests">>(
          "hrLeaveRequests",
          leaveRequestId,
        ),
      );
    const request = requests.get(leaveRequestId);
    if (
      request?.status === "APPROVED" ||
      request?.status === "CANCELLATION_REQUESTED"
    ) {
      requested.add(businessDate);
      dates.set(request.type, [
        ...(dates.get(request.type) ?? []),
        {
          datesInRange: 1,
          wholeDays: request.partial === undefined ? 1 : 0,
          partDays: request.partial === undefined ? 0 : 1,
          partMinutes: request.partial?.minutes ?? 0,
        },
      ]);
    }
  }
  const others = settled.filter((date) => !requested.has(date)).length;
  if (others > 0)
    dates.set(null, [
      { datesInRange: others, wholeDays: others, partDays: 0, partMinutes: 0 },
    ]);
  // The balance of the leave year the range ends in.
  const current = accounts.filter(
    (account) => account.periodStart <= to && to <= account.periodEnd,
  );
  const types = new Set<string | null>([
    ...current.map((account) => account.type),
    ...dates.keys(),
  ]);
  const order = (type: string | null) => type ?? "~";
  return [...types]
    .sort((a, b) => (order(a) < order(b) ? -1 : 1))
    .map((type) => {
      const account = current.find((row) => row.type === type);
      const granted = account === undefined ? null : grantedOn(account, to);
      return {
        type,
        granted,
        used: account?.used ?? null,
        reserved: account?.reserved ?? null,
        left:
          account === undefined || granted === null
            ? null
            : granted - account.used - account.reserved,
        ...sumLeave(dates.get(type) ?? []),
      };
    });
}

/**
 * Sick and maternity days per person: only for Team review itself, over the
 * own team. A stand-in for time or a department manager stays out.
 */
export const leave = queryWithOrg({
  args: { ...timeFilterArgs, ...hrPageArgs },
  returns: v.any(),
  permissionCode: HR_PERMISSION.teamReview,
  target: { table: "hrLeaveAccounts" },
  handler: async (ctx, args) => {
    const pageSize = args.pageSize ?? 20;
    if (!isHrPageSize(pageSize)) return refused("PAGE_SIZE_INVALID");
    const clock = orgClock(ctx);
    if (clock === null) return refused("TIMEZONE_UNSUPPORTED");
    const range = timeRange(args.from, args.to, clock.today);
    if (!range.ok) return range;
    const labelOf = employeeLabels(ctx);
    return await timePage(ctx, await reviewScope(ctx), args, {
      surface: "time-leave",
      leavesOut: "NOBODY",
      pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      rowOf: async (employee) => ({
        ...(await labelOf(employee)),
        types: await leaveRows(ctx, employee._id, args.from, args.to),
      }),
    });
  },
});

/* Punch history ------------------------------------------------------------ */

export const history = timeReviewQuery({
  args: { ...timeFilterArgs, ...hrPageArgs },
  target: { table: "hrAttendanceEvents" },
  handler: async (ctx, args, scope) => {
    const pageSize = args.pageSize ?? 20;
    if (!isHrPageSize(pageSize)) return refused("PAGE_SIZE_INVALID");
    const clock = orgClock(ctx);
    if (clock === null) return refused("TIMEZONE_UNSUPPORTED");
    const range = timeRange(args.from, args.to, clock.today);
    if (!range.ok) return range;
    const labelOf = employeeLabels(ctx);
    const punchesOf = punchReader(ctx, range.from, range.to);
    return await timePage(
      ctx,
      scope,
      { ...args, from: range.from, to: range.to },
      {
        surface: "time-history",
        leavesOut: "MOST",
        pageSize,
        cursor: args.cursor,
        scanCursor: args.scanCursor,
        rowOf: async (employee) => {
          const punches = await punchesOf(employee._id);
          return punches.length === 0
            ? null
            : { ...(await labelOf(employee)), punches };
        },
      },
    );
  },
});
