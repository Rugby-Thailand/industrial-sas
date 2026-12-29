/** The team's day board and each employee's own monthly results. */
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import { queryWithOrg } from "../lib/tenantFunctions";
import {
  TIME_CHIPS,
  rankIssues,
  timeTotals,
  type TimeChip,
} from "../model/hr/timeStatus";
import { hrPageArgs, isHrPageSize } from "./pagination";
import { leaveReader, timeReviewQuery } from "./reach";
import { linkedEmployee, orgClock } from "./shared";
import {
  employeeLabels,
  punchReader,
  timeDayReader,
  timeFilterArgs,
  timePage,
  timeRange,
  wholeSet,
} from "./timeRows";

/** Names shown per ranking tab; the problem report lists everyone. */
const RANKING_ROWS = 20;

const chipArg = v.optional(v.array(v.string()));
const isChip = (value: string): value is TimeChip =>
  (TIME_CHIPS as readonly string[]).includes(value);

/**
 * One entry per employee with a row per date, in site and code order. A chip
 * filter keeps only matching dates and leaves out employees with none.
 */
export const board = timeReviewQuery({
  args: { ...timeFilterArgs, chips: chipArg, ...hrPageArgs },
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args, scope) => {
    const pageSize = args.pageSize ?? 20;
    if (!isHrPageSize(pageSize))
      return { ok: false as const, code: "PAGE_SIZE_INVALID" };
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const range = timeRange(args.from, args.to, clock.today);
    if (!range.ok) return range;
    const wanted = args.chips ?? [];
    if (!wanted.every(isChip))
      return { ok: false as const, code: "CHIP_INVALID" };
    const filter = { ...args, from: range.from, to: range.to };
    const reader = timeDayReader(
      ctx,
      range.from,
      range.to,
      clock,
      leaveReader(ctx, scope),
    );
    const punches = punchReader(ctx, range.from, range.to);
    const labelOf = employeeLabels(ctx);
    const page = await timePage(ctx, scope, filter, {
      surface: "time-board",
      criteria: { chips: [...wanted].sort() },
      // Without chips too: a period closed without them leaves no days.
      leavesOut: wanted.length > 0 ? "MOST" : "SOME",
      pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      rowOf: async (employee) => {
        const all = await reader.daysOf(employee);
        const days =
          wanted.length === 0
            ? all
            : all.filter((day) =>
                day.chips.some((chip) => wanted.includes(chip)),
              );
        if (days.length === 0) return null;
        const events = await punches(employee._id);
        return {
          ...(await labelOf(employee)),
          totals: timeTotals(days),
          days: days.map((day) => {
            const own = events.filter((event) => event.date === day.date);
            return {
              ...day,
              // The first way in and the last way out, where they happened.
              clockIn: own.find((event) => event.kind === "CLOCK_IN") ?? null,
              clockOut:
                own.filter((event) => event.kind === "CLOCK_OUT").at(-1) ??
                null,
            };
          }),
        };
      },
    });
    return page.ok ? { ...page, today: clock.today } : page;
  },
});

/**
 * Counts of the whole filtered team and who tops each issue (late, leave,
 * absent and the rest). Refuses, rather than undercounts, a set too large
 * for one answer.
 */
export const summary = timeReviewQuery({
  args: timeFilterArgs,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args, scope) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const range = timeRange(args.from, args.to, clock.today);
    if (!range.ok) return range;
    const filter = { ...args, from: range.from, to: range.to };
    const employees = await wholeSet(ctx, scope, filter);
    if (employees === null)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const reader = timeDayReader(
      ctx,
      range.from,
      range.to,
      clock,
      leaveReader(ctx, scope),
    );
    const labelOf = employeeLabels(ctx);
    const people = await Promise.all(
      employees.map(async (employee) => ({
        ...(await labelOf(employee)),
        days: await reader.daysOf(employee),
      })),
    );
    return {
      ok: true as const,
      today: clock.today,
      employees: people.length,
      totals: timeTotals(people.flatMap(({ days }) => days)),
      rankings: rankIssues(people).map(({ rows, ...ranking }) => ({
        ...ranking,
        rows: rows.slice(0, RANKING_ROWS).map(({ person, times, minutes }) => ({
          employeeId: person.employeeId,
          code: person.code,
          name: person.name,
          siteCode: person.siteCode,
          departmentName: person.departmentName,
          times,
          minutes,
        })),
      })),
    };
  },
});

/** My month: totals by chip, and the days behind one chip when asked. */
export const mine = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    from: v.string(),
    to: v.string(),
    chips: chipArg,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const range = timeRange(args.from, args.to, clock.today);
    if (!range.ok) return range;
    const wanted = args.chips ?? [];
    if (!wanted.every(isChip))
      return { ok: false as const, code: "CHIP_INVALID" };
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const days = await timeDayReader(
      ctx,
      range.from,
      range.to,
      clock,
      // Their own leave.
      async () => true,
    ).daysOf(employee);
    return {
      ok: true as const,
      today: clock.today,
      // Totals always describe the whole range, whatever chip is open.
      totals: timeTotals(days),
      days:
        wanted.length === 0
          ? days
          : days.filter((day) =>
              day.chips.some((chip) => wanted.includes(chip)),
            ),
    };
  },
});
