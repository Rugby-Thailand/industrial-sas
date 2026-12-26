/** Overtime an employee may ask for, and what their approved time became. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { inclusiveDayCount, isIsoDate } from "../model/hr/calendar";
import {
  WEEKLY_OVERTIME_LIMIT_MINUTES,
  resolveIntervals,
  weekOf,
} from "../model/hr/overtime";
import {
  overtimeRequests,
  requestSpans,
  type OvertimeEntry,
} from "./overtimeEntries";
import { checkOvertime } from "./requestKinds/overtime";
import {
  holds,
  isRefusal,
  linkedEmployee,
  orgClock,
  siteAllowed,
  siteScope,
  type Employee,
} from "./shared";

const SELF = HR_PERMISSION.selfAccess;
const MAX_LIST_DAYS = 92;

export const entryView = (entry: OvertimeEntry) => ({
  id: entry._id,
  businessDate: entry.businessDate,
  rateClass: entry.rateClass,
  multiplierBasisPoints: entry.multiplierBasisPoints,
  requestedMinutes: entry.requestedMinutes,
  actualMinutes: entry.actualMinutes,
  payableMinutes: entry.payableMinutes,
  source: entry.source,
  status: entry.status,
  ...(entry.requestId === undefined ? {} : { requestId: entry.requestId }),
});

/**
 * Would this request be accepted, and how much overtime does the week then
 * hold? Passing the weekly limit is a warning, never a refusal.
 */
export const check = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    /** HR only: the employee the request is for. */
    employeeId: v.optional(v.string()),
    date: v.string(),
    intervals: v.array(
      v.object({
        startTime: v.string(),
        endTime: v.string(),
        endsNextDay: v.boolean(),
      }),
    ),
    currentRequestId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const own = await linkedEmployee(ctx);
    let employee: Employee | null = own;
    if (args.employeeId !== undefined && args.employeeId !== own?._id) {
      const found = await ctx.tenantDb.get<Employee>(
        "hrEmployees",
        args.employeeId,
      );
      employee =
        found !== null &&
        (await holds(ctx, HR_PERMISSION.requestsManage)) &&
        (await siteAllowed(ctx, await siteScope(ctx), found.warehouseId))
          ? found
          : null;
      if (employee === null) return { ok: false as const, code: "NOT_FOUND" };
    }
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const checked = await checkOvertime(
      ctx,
      employee,
      { kind: "OVERTIME", date: args.date, intervals: args.intervals },
      clock,
      args.currentRequestId,
    );
    if (isRefusal(checked))
      return { ok: false as const, ...checked.error, code: checked.error.code };
    const minutesOf = (spans: readonly { startAt: number; endAt: number }[]) =>
      spans.reduce((sum, span) => sum + (span.endAt - span.startAt), 0) /
      60_000;
    const week = weekOf(args.date);
    const others = await overtimeRequests(
      ctx,
      employee._id,
      week.from,
      week.to,
      ["PENDING", "APPROVED", "CANCELLATION_REQUESTED"],
    );
    const resolved = resolveIntervals(args.date, args.intervals, clock.offset);
    const requestedMinutes = resolved.ok ? minutesOf(resolved.value.spans) : 0;
    const weeklyMinutes =
      requestedMinutes +
      others
        .filter((other) => other._id !== args.currentRequestId)
        .reduce(
          (sum, other) => sum + minutesOf(requestSpans(other, clock.offset)),
          0,
        );
    return {
      ok: true as const,
      requestedMinutes,
      dayOff: checked.plan.kind === "NONWORKING",
      weeklyMinutes,
      weeklyLimitMinutes: WEEKLY_OVERTIME_LIMIT_MINUTES,
      exceedsWeeklyLimit: weeklyMinutes > WEEKLY_OVERTIME_LIMIT_MINUTES,
    };
  },
});

/** The signed-in employee's calculated overtime in a date range. */
export const mine = queryWithOrg({
  args: { from: v.string(), to: v.string() },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrOvertimeEntries" },
  handler: async (ctx, { from, to }) => {
    const days =
      isIsoDate(from) && isIsoDate(to) && inclusiveDayCount(from, to);
    if (!days || days < 1) return { ok: false as const, code: "RANGE_INVALID" };
    if (days > MAX_LIST_DAYS)
      return { ok: false as const, code: "RANGE_TOO_LARGE" };
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const entries = await ctx.tenantDb
      .byIndex<Doc<"hrOvertimeEntries">>(
        "hrOvertimeEntries",
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: employee._id }],
        {
          field: "businessDate",
          lower: { value: from, inclusive: true },
          upper: { value: to, inclusive: true },
        },
      )
      .all(1000);
    const live = entries.filter((entry) => entry.status !== "VOID");
    return {
      ok: true as const,
      payableMinutes: live.reduce((sum, row) => sum + row.payableMinutes, 0),
      items: live.map(entryView),
    };
  },
});
