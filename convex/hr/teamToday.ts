/**
 * Team today: where everybody stands now, and under it what is still open from
 * the last seven days. The counts and the list behind each count come from the
 * same `standing`, so they always agree.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, isIsoDate, type IsoDate } from "../model/hr/calendar";
import {
  TIME_GROUPS,
  groupOf,
  type TimeGroup,
  type TimeStatus,
} from "../model/hr/timeStatus";
import { deliverNotification } from "./notifications";
import { hrPageArgs, isHrPageSize } from "./pagination";
import {
  REVIEW_GATE,
  leaveReader,
  noReach,
  timeReviewAccess,
  timeReviewQuery,
  timeScope,
} from "./reach";
import {
  fail,
  hrCommand,
  orgClock,
  reviewAccess,
  type Employee,
  type OrgClock,
} from "./shared";
import {
  employeeLabels,
  timeDayReader,
  timePage,
  wholeSet,
  type TimeDay,
} from "./timeRows";

/** Problems stay listed this many days, or until somebody fixes them. */
const OPEN_DAYS = 7;
/** Without a punch the answer still changes; this is how late it may be. */
const STALE_MS = 10 * 60_000;

/** `REST` is everybody without something to fix today. */
const PARTS = [...TIME_GROUPS, "REST"] as const;
type Part = (typeof PARTS)[number];
const isPart = (value: string): value is Part =>
  (PARTS as readonly string[]).includes(value);

const windowOf = (clock: OrgClock) => ({
  from: addDays(clock.today, -OPEN_DAYS),
  to: clock.today,
});
const groupOn = (day: TimeStatus) => groupOf(day.chips);

/**
 * One person's group and the days that show it: the day they are in now, then
 * every earlier day that is still open. An old gap never hides that somebody is
 * at work. A night shift that began yesterday is still that day. Who is not
 * employed today is listed for the open days alone; null when none is open.
 */
function standing(
  days: readonly TimeDay[],
  today: IsoDate,
): {
  readonly group: TimeGroup;
  readonly days: readonly TimeDay[];
  /** Days gone by that still need somebody. */
  readonly earlier: number;
} | null {
  const open = days.filter((day) => groupOn(day) === "FIX");
  const now =
    days.filter((day) => day.status === "IN_PROGRESS").at(-1) ??
    days.find((day) => day.date === today);
  if (now === undefined)
    return open.length === 0
      ? null
      : { group: "FIX", days: open, earlier: open.length };
  const earlier = open.filter((day) => day !== now);
  return {
    group: groupOn(now),
    days: [now, ...earlier],
    earlier: earlier.length,
  };
}

/** When the next shift starts, for an answer nobody's punch changes. */
const refreshAt = (days: readonly TimeDay[], now: number) =>
  days.reduce(
    (soonest, { plan }) =>
      plan.kind === "SCHEDULED" && plan.startAt > now
        ? Math.min(soonest, plan.startAt)
        : soonest,
    now + STALE_MS,
  );

/** Nothing here says what leave pays, so nobody needs to be asked. */
const noLeavePay = async () => false;

const siteArgs = {
  clockRefresh: v.optional(v.number()),
  warehouseId: v.optional(v.string()),
  departmentId: v.optional(v.string()),
};

/**
 * How many people are in each group. Refuses a set too large for one answer:
 * the screen then shows the list without numbers, never a wrong number.
 */
export const groups = timeReviewQuery({
  args: siteArgs,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args, scope) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const { from, to } = windowOf(clock);
    const employees = await wholeSet(ctx, scope, {
      warehouseId: args.warehouseId,
      departmentId: args.departmentId,
      from,
      to,
    });
    if (employees === null)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const reader = timeDayReader(ctx, from, to, clock, noLeavePay);
    const days = await Promise.all(employees.map(reader.daysOf));
    const counts: Record<TimeGroup, number> = {
      FIX: 0,
      AWAY: 0,
      LATE: 0,
      IN: 0,
      LATER: 0,
      OFF: 0,
    };
    let total = 0;
    let withEarlier = 0;
    for (const own of days) {
      const place = standing(own, clock.today);
      if (place === null) continue;
      counts[place.group] += 1;
      total += 1;
      if (place.earlier > 0) withEarlier += 1;
    }
    return {
      ok: true as const,
      today: clock.today,
      now: clock.now,
      total,
      groups: counts,
      /** People with an earlier day that still needs somebody. */
      withEarlier,
      refreshAt: refreshAt(days.flat(), clock.now),
    };
  },
});

const reminderKey = (date: IsoDate) => `CLOCK_IN_REMINDER:${date}`;
const automaticKey = (date: IsoDate) => `CLOCK_IN_MISSING:${date}`;

const noticeOf = (
  ctx: TenantFunctionContext,
  employeeId: Id<"hrEmployees">,
  eventKey: string,
) =>
  ctx.tenantDb
    .byIndex<Doc<"hrNotifications">>(
      "hrNotifications",
      "by_orgId_employeeId_eventKey",
      [
        { field: "employeeId", value: employeeId },
        { field: "eventKey", value: eventKey },
      ],
    )
    .unique();

/** What waits for a decision on one date: leave, or a time fix. */
async function waitingOn(
  ctx: TenantFunctionContext,
  mayReadLeave: ReturnType<typeof leaveReader>,
  employee: Employee,
  date: IsoDate,
) {
  const claims = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveDayClaims">>(
      "hrLeaveDayClaims",
      "by_orgId_employeeId_businessDate",
      [
        { field: "employeeId", value: employee._id },
        { field: "businessDate", value: date },
      ],
    )
    .take(2);
  for (const { leaveRequestId } of claims) {
    const request = await ctx.tenantDb.get<Doc<"hrLeaveRequests">>(
      "hrLeaveRequests",
      leaveRequestId,
    );
    if (
      request?.status !== "PENDING" &&
      request?.status !== "CANCELLATION_REQUESTED"
    )
      continue;
    // Why somebody is away is for who may read their leave, whatever else lets
    // a person see their time.
    return {
      kind: "LEAVE" as const,
      ...((await mayReadLeave(employee))
        ? { leaveType: request.type, requestId: request._id }
        : {}),
    };
  }
  return { kind: "CORRECTION" as const };
}

/** The people of one part, a page at a time, in site and code order. */
export const page = timeReviewQuery({
  args: { ...siteArgs, part: v.string(), ...hrPageArgs },
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args, scope) => {
    const pageSize = args.pageSize ?? 20;
    if (!isHrPageSize(pageSize))
      return { ok: false as const, code: "PAGE_SIZE_INVALID" };
    const { part } = args;
    if (!isPart(part)) return { ok: false as const, code: "GROUP_INVALID" };
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const { from, to } = windowOf(clock);
    const reader = timeDayReader(ctx, from, to, clock, noLeavePay);
    const mayReadLeave = leaveReader(ctx, scope);
    const labelOf = employeeLabels(ctx);
    const read: TimeDay[] = [];
    const lineOf = async (employee: Employee, day: TimeDay) => ({
      date: day.date,
      weekday: day.weekday,
      group: groupOn(day),
      chips: day.chips,
      plan: day.plan,
      startAt: day.startAt ?? day.clockInAt,
      endAt: day.endAt ?? day.clockOutAt,
      lateMinutes: day.lateMinutes,
      earlyLeaveMinutes: day.earlyLeaveMinutes,
      ...(day.chips.includes("PENDING_CORRECTION")
        ? { waiting: await waitingOn(ctx, mayReadLeave, employee, day.date) }
        : {}),
      ...(day.chips.includes("NOT_CLOCKED_IN")
        ? await reminderOf(ctx, employee, day.date)
        : {}),
    });
    const answer = await timePage(
      ctx,
      scope,
      {
        warehouseId: args.warehouseId,
        departmentId: args.departmentId,
        from,
        to,
      },
      {
        surface: "team-today",
        criteria: { part },
        leavesOut: part === "REST" ? "SOME" : "MOST",
        pageSize,
        cursor: args.cursor,
        scanCursor: args.scanCursor,
        rowOf: async (employee) => {
          const own = await reader.daysOf(employee);
          const place = standing(own, clock.today);
          if (
            place === null ||
            (part === "REST" ? place.group === "FIX" : place.group !== part)
          )
            return null;
          read.push(...own);
          return {
            ...(await labelOf(employee)),
            group: place.group,
            /** HR sees their own row, and decides nothing on it. */
            own: (await reviewAccess(ctx, scope, employee)) === "SELF_REVIEW",
            days: await Promise.all(
              place.days.map((day) => lineOf(employee, day)),
            ),
          };
        },
      },
    );
    return answer.ok
      ? {
          ...answer,
          today: clock.today,
          now: clock.now,
          timezone: clock.timezone,
          refreshAt: refreshAt(read, clock.now),
        }
      : answer;
  },
});

async function reminderOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: IsoDate,
) {
  const [own, automatic] = await Promise.all([
    noticeOf(ctx, employee._id, reminderKey(date)),
    noticeOf(ctx, employee._id, automaticKey(date)),
  ]);
  const last = Math.max(own?.createdAt ?? 0, automatic?.createdAt ?? 0);
  return {
    remindedAt: last === 0 ? null : last,
    // Nobody reads a notice without an account, and once a day is enough.
    canRemind: employee.userId !== undefined && own === null,
  };
}

/**
 * Tells one person in the app that they have not clocked in. The automatic
 * reminder has its own key, so it never swallows this one.
 */
export const remind = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    businessDate: v.string(),
  },
  returns: v.any(),
  anyPermissionCodes: REVIEW_GATE,
  target: { table: "hrNotifications" },
  handler: async (ctx, args) => {
    const target = async () => {
      const scope = await timeScope(ctx);
      if (scope === null) return noReach();
      const employee = await ctx.tenantDb.get<Employee>(
        "hrEmployees",
        args.employeeId,
      );
      if (employee === null) return fail("NOT_FOUND");
      const blocker = await timeReviewAccess(ctx, scope, employee);
      return blocker === null ? employee : fail(blocker);
    };
    return await hrCommand(ctx, {
      operation: "hr.teamToday.remind",
      requestId: args.requestId,
      payload: {
        employeeId: args.employeeId,
        businessDate: args.businessDate,
      },
      table: "hrNotifications",
      replay: async (id) => {
        const employee = await target();
        if ("written" in employee) return employee;
        const notice = await ctx.tenantDb.get<Doc<"hrNotifications">>(
          "hrNotifications",
          id,
        );
        return notice === null ? null : { remindedAt: notice.createdAt };
      },
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const employee = await target();
        if ("written" in employee) return employee;
        if (employee.status !== "ACTIVE" || employee.userId === undefined)
          return fail("REMIND_NO_ACCOUNT");
        const date = args.businessDate;
        // Today, or the night shift that began yesterday.
        if (
          !isIsoDate(date) ||
          (date !== clock.today && date !== addDays(clock.today, -1))
        )
          return fail("REMIND_NOT_NEEDED");
        const [day] = await timeDayReader(
          ctx,
          date,
          date,
          clock,
          noLeavePay,
        ).daysOf(employee);
        if (!day?.chips.includes("NOT_CLOCKED_IN"))
          return fail("REMIND_NOT_NEEDED");
        const documentId = await deliverNotification(ctx, {
          employeeId: employee._id,
          event: "CLOCK_IN_MISSING",
          title: date,
          eventKey: reminderKey(date),
        });
        const notice = await ctx.tenantDb.get<Doc<"hrNotifications">>(
          "hrNotifications",
          documentId,
        );
        return {
          documentId,
          warehouseId: employee.warehouseId,
          extra: { remindedAt: notice?.createdAt ?? clock.now },
          changes: [
            { field: "employeeId", to: employee._id },
            { field: "businessDate", to: date },
          ],
        };
      },
    });
  },
});
