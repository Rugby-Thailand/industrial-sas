/**
 * CSV downloads of the time reports, for holders of the export permission.
 * A file comes in parts: send `nextCursor` back until it is null and join
 * the parts. Each part is audited and reads current data.
 */
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { compareDates, toLocal } from "../model/hr/calendar";
import {
  duration,
  timeCsv,
  type TimeCsvReport,
  type TimeUnit,
} from "../model/hr/timeCsv";
import {
  TIME_CHIPS,
  TIME_ISSUES,
  hasChip,
  inSheetGroup,
  issueMinutes,
  leaveTotals,
  rankIssues,
  timeTotals,
  type SheetGroup,
} from "../model/hr/timeStatus";
import { exportScope, leaveReader } from "./reach";
import {
  fail,
  hrCommand,
  isRefusal,
  orgClock,
  reviewAccess,
  type Employee,
  type Refusal,
  type ReviewScope,
} from "./shared";
import {
  departmentRows,
  leaveRows,
  overtimeBasis,
  overtimeRows,
  reportPeople,
  sumLeave,
  type LeaveInRange,
} from "./timeReports";
import {
  employeeLabels,
  punchReader,
  timeDayReader,
  timeFilterArgs,
  timePage,
  timeRange,
  wholeSet,
  type TimeFilter,
} from "./timeRows";

type Cells = readonly (string | number | null)[];
interface Options extends TimeFilter {
  readonly report: TimeCsvReport;
  readonly unit: TimeUnit;
  readonly runId?: string | undefined;
  readonly cursor?: string | undefined;
}
interface Part extends Record<string, unknown> {
  readonly csv: string;
  readonly rows: number;
  readonly nextCursor: string | null;
}

/** Dates one page of employees may hold in one part. */
const PART_EMPLOYEES = 20;

const clockText = (at: number | null, offset: number) => {
  if (at === null) return "";
  const { date, minute } = toLocal(at, offset);
  return `${date} ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
};

type Label = Awaited<ReturnType<ReturnType<typeof employeeLabels>>>;
const who = (label: Label) =>
  [label.siteCode, label.departmentName, label.code, label.name] as const;

/**
 * Whether the export right alone covers somebody, as it did before a file
 * held everybody of the page: then their leave is in it with its kind.
 */
const exportCovers = async (
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  employee: Employee,
) => scope.admin || (await reviewAccess(ctx, scope, employee)) === null;

async function wholePart(
  ctx: TenantFunctionContext,
  options: Options,
): Promise<Refusal | Part> {
  const clock = orgClock(ctx);
  if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
  const people = await reportPeople(
    ctx,
    await exportScope(ctx),
    options,
    clock,
  );
  if (people === null) return fail("LIMIT_EXCEEDED");
  const time = (minutes: number) => duration(minutes, options.unit);
  const rows: Cells[] =
    options.report === "DEPARTMENTS"
      ? departmentRows(people).map(({ departmentName, employees, totals }) => [
          departmentName,
          employees,
          totals.days,
          time(totals.workedMinutes),
          time(totals.overtimeMinutes),
          time(totals.lateMinutes),
          time(totals.earlyLeaveMinutes),
          totals.penaltyPoints,
          ...(
            [
              "ON_TIME",
              "LATE",
              "VERY_LATE",
              "ABSENT",
              "LEAVE",
              "MISSING_RECORD",
              "MISSING_END",
            ] as const
          ).map((chip) => totals.chips[chip] ?? 0),
        ])
      : options.report === "PROBLEMS"
        ? rankIssues(people).flatMap(({ issue, rows: ranked }) =>
            ranked.map(({ person, times, minutes }, index) => [
              issue,
              index + 1,
              ...who(person),
              times,
              time(minutes),
            ]),
          )
        : people.flatMap((person) => {
            const found = TIME_ISSUES.map((issue) =>
              person.days.flatMap((day) => issueMinutes(day, issue) ?? []),
            );
            return found.every((days) => days.length === 0)
              ? []
              : [
                  [
                    ...who(person),
                    ...found.map((days) => days.length),
                    ...found.map((days) =>
                      time(days.reduce((sum, minutes) => sum + minutes, 0)),
                    ),
                  ],
                ];
          });
  return {
    csv: timeCsv(options.report, rows, true),
    rows: rows.length,
    nextCursor: null,
  };
}

async function pagedPart(
  ctx: TenantFunctionContext,
  options: Options,
): Promise<Refusal | Part> {
  const clock = orgClock(ctx);
  if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
  const { report, unit } = options;
  let filter: TimeFilter = options;
  const time = (minutes: number) => duration(minutes, unit);
  const labelOf = employeeLabels(ctx);
  const scope = await exportScope(ctx);
  let cellsOf: (employee: Employee, label: Label) => Promise<readonly Cells[]>;
  if (report === "OVERTIME") {
    const basis = await overtimeBasis(ctx, options);
    if (!basis.ok) return fail(basis.code);
    filter = { ...options, from: basis.from, to: basis.to };
    cellsOf = async (employee, label) =>
      (await overtimeRows(ctx, employee, basis, clock)).map((row) => [
        ...who(label),
        row.date,
        row.requestNumber,
        row.requestStatus,
        row.source,
        time(row.requestedMinutes),
        time(row.actualMinutes),
        time(row.payableMinutes),
        row.classes.map((item) => item.rateClass).join(" "),
        row.classes
          .map((item) => String(item.multiplierBasisPoints / 10_000))
          .join(" "),
        row.mismatch ? "yes" : "no",
        row.paid ? "yes" : "no",
      ]);
  } else if (report === "LEAVE") {
    const mayRead = leaveReader(ctx, scope);
    const inRange = (row: LeaveInRange) => [
      row.datesInRange,
      row.wholeDays,
      row.partDays,
      time(row.partMinutes),
    ];
    const today =
      compareDates(filter.to, clock.today) > 0 ? clock.today : filter.to;
    const reader = timeDayReader(ctx, filter.from, today, clock, mayRead);
    cellsOf = async (employee, label) => {
      // Leave on paper: HR settled the day and nobody asked for it here.
      const past = compareDates(filter.from, today) <= 0;
      const settled = (past ? await reader.daysOf(employee) : [])
        .filter((day) => day.disposition === "LEAVE")
        .map((day) => day.date);
      const rowsTo = async (to: string) =>
        await leaveRows(ctx, employee._id, filter.from, to, settled);
      if (
        (await exportCovers(ctx, scope, employee)) ||
        (await mayRead(employee))
      )
        return (await rowsTo(filter.to)).map((row) => [
          ...who(label),
          row.type,
          row.granted,
          row.used,
          row.reserved,
          row.left,
          ...inRange(row),
        ]);
      // The page tells them that a day was leave and how long, and no more.
      const all = sumLeave(past ? await rowsTo(today) : []);
      return all.datesInRange === 0
        ? []
        : [[...who(label), null, null, null, null, null, ...inRange(all)]];
    };
  } else if (report === "HISTORY") {
    const punchesOf = punchReader(ctx, filter.from, filter.to);
    cellsOf = async (employee, label) =>
      (await punchesOf(employee._id)).map((punch) => [
        ...who(label),
        punch.date,
        clockText(punch.occurredAt, clock.offset),
        punch.kind,
        punch.method,
        punch.source,
        punch.placeName,
        punch.distanceMeters,
        punch.deviceName,
        punch.hasSelfie ? "yes" : "no",
      ]);
  } else {
    const reader = timeDayReader(
      ctx,
      filter.from,
      filter.to,
      clock,
      leaveReader(ctx, scope),
    );
    const summaryOf = async (employee: Employee, label: Label) => {
      const days = await reader.daysOf(employee);
      const totals = timeTotals(days);
      const leave = leaveTotals(days);
      const count = (group: SheetGroup) =>
        days.filter((day) => inSheetGroup(day, group)).length;
      return [
        [
          ...who(label),
          days.filter((day) => day.workedMinutes > 0).length,
          time(totals.workedMinutes),
          time(totals.overtimeMinutes),
          count("LATE"),
          time(totals.lateMinutes),
          totals.chips.EARLY_LEAVE ?? 0,
          time(totals.earlyLeaveMinutes),
          count("ABSENT"),
          leave.wholeDays,
          leave.partDays,
          time(leave.partMinutes),
          count("FIX"),
          totals.penaltyPoints,
        ],
      ];
    };
    const daysOf = async (employee: Employee, label: Label) =>
      (await reader.daysOf(employee)).map((day) => [
        ...who(label),
        day.date,
        day.weekday,
        day.plan.kind === "SCHEDULED" ? day.plan.startTime : null,
        day.plan.kind === "SCHEDULED" ? day.plan.endTime : null,
        day.plan.kind === "SCHEDULED" ? null : day.plan.reason,
        clockText(day.clockInAt, clock.offset),
        clockText(day.clockOutAt, clock.offset),
        clockText(day.startAt, clock.offset),
        clockText(day.endAt, clock.offset),
        time(day.workedMinutes),
        time(day.lateMinutes),
        time(day.earlyLeaveMinutes),
        time(day.overtimeMinutes),
        time(day.leaveMinutes),
        day.leavePayPercent ?? null,
        day.penaltyPoints,
        TIME_CHIPS.filter((chip) => hasChip(day, chip)).join(" "),
      ]);
    cellsOf = report === "SUMMARY" ? summaryOf : daysOf;
  }
  const [kind, value] =
    options.cursor === undefined
      ? ["", undefined]
      : [options.cursor.slice(0, 2), options.cursor.slice(2)];
  const page = await timePage(ctx, scope, filter, {
    surface: "time-export",
    criteria: { report, run: options.runId ?? null },
    pageSize: PART_EMPLOYEES,
    atMost: PART_EMPLOYEES,
    ...(kind === "c:" ? { cursor: value } : {}),
    ...(kind === "s:" ? { scanCursor: value } : {}),
    rowOf: async (employee) => await cellsOf(employee, await labelOf(employee)),
  });
  if (!page.ok) return fail(page.code);
  if (page.status === "reset") return fail("EXPORT_CURSOR_INVALID", "cursor");
  const rows = page.page.flat();
  return {
    csv: timeCsv(report, rows, options.cursor === undefined),
    rows: rows.length,
    nextCursor:
      page.status === "scanning"
        ? `s:${page.scanCursor ?? ""}`
        : page.isDone
          ? null
          : `c:${page.continueCursor}`,
  };
}

async function part(
  ctx: TenantFunctionContext,
  options: Options,
): Promise<Refusal | Part> {
  if (options.runId === undefined || options.report !== "OVERTIME") {
    const clock = orgClock(ctx);
    if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
    const range = timeRange(options.from, options.to, clock.today);
    if (!range.ok) return fail(range.code, "from");
    // Leave and overtime may be planned ahead; attendance may not.
    if (options.report !== "OVERTIME" && options.report !== "LEAVE")
      options = { ...options, from: range.from, to: range.to };
  }
  return options.report === "DEPARTMENTS" ||
    options.report === "PROBLEMS" ||
    options.report === "PROBLEMS_BY_EMPLOYEE"
    ? await wholePart(ctx, options)
    : await pagedPart(ctx, options);
}

/** The most people counted for the download window. */
const MAX_COVERED = 1000;

/**
 * How many people a file for this filter covers, which may be more than the
 * member's page shows; null when they are too many to count.
 */
export const covers = queryWithOrg({
  args: timeFilterArgs,
  returns: v.any(),
  permissionCode: HR_PERMISSION.periodExport,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const range = timeRange(args.from, args.to, clock.today);
    if (!range.ok) return range;
    const scope = await exportScope(ctx);
    const people = await wholeSet(
      ctx,
      scope,
      { ...args, from: range.from, to: range.to },
      MAX_COVERED,
    );
    return {
      ok: true as const,
      people: people === null ? null : people.length,
      wider: scope.wider,
    };
  },
});

export const download = mutationWithOrg({
  args: {
    ...timeFilterArgs,
    requestId: v.string(),
    report: v.union(
      v.literal("TIME"),
      v.literal("SUMMARY"),
      v.literal("DEPARTMENTS"),
      v.literal("PROBLEMS"),
      v.literal("PROBLEMS_BY_EMPLOYEE"),
      v.literal("HISTORY"),
      v.literal("OVERTIME"),
      v.literal("LEAVE"),
    ),
    unit: v.union(v.literal("MINUTES"), v.literal("HOURS")),
    runId: v.optional(v.string()),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.periodExport,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, { requestId, clockRefresh: _refresh, ...options }) =>
    await hrCommand(ctx, {
      operation: "hr.time.export",
      requestId,
      payload: options,
      table: "hrAttendanceDays",
      replay: async () => await part(ctx, options),
      run: async () => {
        const extra = await part(ctx, options);
        return isRefusal(extra)
          ? extra
          : {
              documentId: options.report,
              extra,
              changes: [
                { field: "report", to: options.report },
                { field: "range", to: `${options.from}/${options.to}` },
                { field: "rows", to: String(extra.rows) },
              ],
            };
      },
    }),
});
