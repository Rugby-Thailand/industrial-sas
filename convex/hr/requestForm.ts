/**
 * What the request form shows before anything is sent: the caller's own days,
 * who will decide, and the choices staff may not look up themselves. These
 * answers only help to choose. The command checks everything again.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  addDays,
  datesInRange,
  inclusiveDayCount,
  isIsoDate,
  type IsoDate,
} from "../model/hr/calendar";
import { rosterPlanFor } from "../model/hr/roster";
import { isEmployedOn } from "../model/hr/schedule";
import { configuredFlow, resolveSteps } from "./approvalFlows";
import { plainStep } from "./reach";
import { heldBy } from "./requestKinds/shiftSwap";
import { ownAdvanceRefusal } from "./requestKinds/advance";
import {
  liveRequests,
  overlappingRequests,
  settingsRefusal,
} from "./requestSettings";
import { flowKindValidator, requestKindValidator } from "./schema/requests";
import { shiftSnapshot } from "./shiftSnapshots";
import {
  employeeDaysInRange,
  employeeReviewIdentities,
  employeeRosterInRange,
  employeeRosterRowsInRange,
  employmentOf,
  hasCapturedPlan,
  holidaysInRange,
  isRefusal,
  linkedEmployee,
  MAX_SITE_EMPLOYEES,
  memberName,
  orgClock,
  periodLockReader,
  recordedDay,
  siteRosterInRange,
  type Employee,
  type OrgClock,
} from "./shared";

const MAX_DAYS = 62;
/** How far ahead a holiday can be moved. */
const HOLIDAYS_AHEAD = 366;
const MAX_HOLIDAYS = 30;
const MAX_NAMES = 3;
const MAX_COLLEAGUES = 50;
/** Colleagues checked in full; a workplace has at most 99 active people. */
const MAX_CHECKED = 80;
const MAX_SHIFTS = 100;

const refused = (code: string) => ({ ok: false as const, code });

/** The caller's own active record and the clock, or why there is none. */
async function self(
  ctx: TenantFunctionContext,
): Promise<
  | ReturnType<typeof refused>
  | { readonly ok: true; readonly clock: OrgClock; readonly employee: Employee }
> {
  const clock = orgClock(ctx);
  if (clock === null) return refused("TIMEZONE_UNSUPPORTED");
  const employee = await linkedEmployee(ctx);
  if (employee === null) return refused("HR_NOT_LINKED");
  if (employee.status !== "ACTIVE") return refused("HR_EMPLOYEE_INACTIVE");
  return { ok: true, clock, employee };
}

/** The dates with leave, asked for or approved. */
async function leaveDates(
  ctx: TenantFunctionContext,
  employeeId: Id<"hrEmployees">,
  from: IsoDate,
  to: IsoDate,
): Promise<ReadonlySet<string>> {
  const rows = await ctx.tenantDb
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
    .all(MAX_DAYS * 2);
  return new Set(rows.map((row) => row.businessDate));
}

/**
 * The caller's own days: planned hours, days off and holidays, and up to
 * today the recorded times with the reason a day takes no time fix.
 */
export const days = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    from: v.string(),
    to: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const own = await self(ctx);
    if (!own.ok) return own;
    const { clock, employee } = own;
    const { from, to } = args;
    if (!isIsoDate(from) || !isIsoDate(to)) return refused("RANGE_INVALID");
    const count = inclusiveDayCount(from, to);
    if (count < 1) return refused("RANGE_INVALID");
    if (count > MAX_DAYS) return refused("RANGE_TOO_LARGE");
    const dates = datesInRange(from, to);
    const [recorded, roster, rows, holidays, leave] = await Promise.all([
      employeeDaysInRange(ctx, employee._id, from, to),
      employeeRosterInRange(ctx, employee, from, to),
      employeeRosterRowsInRange(ctx, employee._id, from, to),
      holidaysInRange(ctx, employee.warehouseId, from, to),
      leaveDates(ctx, employee._id, from, to),
    ]);
    const lockOf = periodLockReader(ctx, employee.warehouseId, dates);
    const employment = employmentOf(employee);
    const items = [];
    for (const date of dates) {
      if (!isEmployedOn(employment, date)) {
        items.push({ date, kind: "NONE" as const });
        continue;
      }
      const day = recorded.get(date);
      const saved = day && recordedDay(day, clock.offset);
      const plan =
        saved?.plan ??
        rosterPlanFor({
          date,
          schedule: employee.schedule,
          assignment: roster.get(date),
          holidayName: holidays.get(date),
          offsetMinutes: clock.offset,
        });
      const row = rows.get(date);
      const shift =
        plan.roster?.shiftId !== undefined &&
        row?.shift?.shiftId === plan.roster.shiftId
          ? { name: row.shift.name, color: row.shift.color }
          : undefined;
      items.push({
        date,
        ...(plan.kind === "SCHEDULED"
          ? {
              kind: "WORK" as const,
              startTime: plan.startTime,
              endTime: plan.endTime,
              endsNextDay: plan.endsNextDay,
              startAt: plan.startAt,
              endAt: plan.endAt,
              shift,
            }
          : plan.reason === "HOLIDAY"
            ? { kind: "HOLIDAY" as const, holidayName: plan.holidayName }
            : { kind: "OFF" as const }),
        leave: leave.has(date),
        ...(date > clock.today
          ? {}
          : {
              clockInAt: day?.clockInAt,
              clockOutAt: day?.clockOutAt,
              // What counts now, after a certified fix.
              workedFromAt: saved?.certification?.startAt ?? day?.clockInAt,
              workedToAt: saved?.certification?.endAt ?? day?.clockOutAt,
              // In the order in which `self.submitCorrection` refuses them.
              noFix:
                (await lockOf(date)) ??
                (day?.approvedLeaveRequestId !== undefined
                  ? "HR_DAY_ON_APPROVED_LEAVE"
                  : day?.pendingCorrectionId !== undefined
                    ? "CORRECTION_ALREADY_PENDING"
                    : null),
            }),
      });
    }
    return {
      ok: true as const,
      today: clock.today,
      timezone: clock.timezone,
      items,
    };
  },
});

/** Who decides a request of this kind from the caller, step by step. */
export const route = queryWithOrg({
  args: { kind: v.union(flowKindValidator, v.literal("TIME_FIX")) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrApprovalFlows" },
  handler: async (ctx, { kind }) => {
    const own = await self(ctx);
    if (!own.ok) return own;
    const { employee } = own;
    const conflicts = new Set<string>([
      ...((await employeeReviewIdentities(ctx, employee)) ?? []),
      ctx.tenant.actor._id,
    ]);
    // A time fix never has a flow of its own, and leave may have none.
    const plain =
      kind === "TIME_FIX" ||
      (kind === "LEAVE" &&
        (await configuredFlow(ctx, kind, employee.departmentId)) === null);
    const steps = plain
      ? [await plainStep(ctx, employee, conflicts)]
      : await resolveSteps(ctx, kind, employee, conflicts);
    return {
      ok: true as const,
      steps: await Promise.all(
        steps.map(async (step) => {
          const names = await Promise.all(
            step.approverUserIds
              .slice(0, MAX_NAMES)
              .map((userId) => memberName(ctx, userId)),
          );
          return {
            label: step.label,
            hr: step.lane === "HR",
            names: names.filter((name) => name !== null),
            more: Math.max(0, step.approverUserIds.length - MAX_NAMES),
          };
        }),
      ),
    };
  },
});

/**
 * The company's rule that a request of this kind breaks, in the words of the
 * command: too late, too many this month, more than the advance limit. Only
 * the caller's own requests of that kind are read.
 */
export const allowed = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    kind: requestKindValidator,
    /** The first day it is about. */
    date: v.string(),
    minutes: v.optional(v.number()),
    amountSatang: v.optional(v.number()),
    /** The request that is being corrected does not count against itself. */
    currentRequestId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrRequestSettings" },
  handler: async (ctx, args) => {
    const own = await self(ctx);
    if (!own.ok) return own;
    const { clock, employee } = own;
    if (!isIsoDate(args.date)) return refused("DATE_INVALID");
    const refusal =
      (await settingsRefusal(ctx, {
        key: args.kind,
        employee,
        fromDate: args.date,
        today: clock.today,
        minutes: args.minutes,
        // The form asks for these itself.
        reason: "-",
        hasAttachment: true,
        onBehalf: false,
        count: async (from, to) =>
          (
            await liveRequests(
              ctx,
              employee._id,
              args.kind,
              from,
              to,
              args.currentRequestId,
            )
          ).length,
      })) ??
      (args.kind === "ADVANCE" && args.amountSatang !== undefined
        ? await ownAdvanceRefusal(
            ctx,
            employee,
            args.amountSatang,
            clock.today,
            args.currentRequestId,
          )
        : null);
    return { ok: true as const, reason: refusal?.error.code ?? null };
  },
});

const shiftWords = (shift: {
  readonly name: string;
  readonly color: Doc<"hrShifts">["color"];
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
}) => ({
  name: shift.name,
  color: shift.color,
  startTime: shift.startTime,
  endTime: shift.endTime,
  endsNextDay: shift.endsNextDay,
});

/** Whose own swap of that day still waits; it would move the same shift. */
async function swappingOn(ctx: TenantFunctionContext, date: IsoDate) {
  const open = await Promise.all(
    (["PENDING", "CANCELLATION_REQUESTED"] as const).map((status) =>
      ctx.tenantDb
        .byIndex<Doc<"hrRequests">>(
          "hrRequests",
          "by_orgId_kind_status_fromDate",
          [
            { field: "kind", value: "SHIFT_SWAP" },
            { field: "status", value: status },
            { field: "fromDate", value: date },
          ],
        )
        .take(MAX_SITE_EMPLOYEES),
    ),
  );
  return new Set<string>(open.flat().map((row) => row.employeeId));
}

/**
 * Who the caller can swap with on one day: people of the same workplace who
 * can sign in and are on another named shift, or off. Names and shifts only.
 * When the caller's own day cannot move, `reason` says why and nobody is
 * listed.
 */
export const swapChoices = queryWithOrg({
  args: { clockRefresh: v.optional(v.number()), date: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrEmployees" },
  handler: async (ctx, { date }) => {
    const own = await self(ctx);
    if (!own.ok) return own;
    const { clock, employee } = own;
    if (!isIsoDate(date)) return refused("DATE_INVALID");
    const nobody = (reason: string) => ({
      ok: true as const,
      reason,
      own: null,
      people: [],
      more: false,
    });
    if (date < clock.today) return nobody("SWAP_DATE_PAST");
    const mine = await heldBy(ctx, employee, date, clock.offset);
    if (isRefusal(mine)) return nobody(mine.error.code);
    const open = await overlappingRequests(
      ctx,
      employee._id,
      "SHIFT_SWAP",
      date,
      date,
      0,
    );
    if (open.some((row) => row.status !== "APPROVED"))
      return nobody("REQUEST_OVERLAP");
    const [found, roster, swapping] = await Promise.all([
      ctx.tenantDb
        .byIndex<Employee>(
          "hrEmployees",
          "by_orgId_warehouseId_status_employmentStartDate_code",
          [
            { field: "warehouseId", value: employee.warehouseId },
            { field: "status", value: "ACTIVE" },
          ],
        )
        .take(MAX_SITE_EMPLOYEES + 1),
      siteRosterInRange(ctx, employee.warehouseId, date, date),
      swappingOn(ctx, date),
    ]);
    // Usual working hours belong to one person and never move, so most people
    // are ruled out before anything more is read about them.
    const able = found.filter((person) => {
      if (
        person._id === employee._id ||
        person.userId === undefined ||
        swapping.has(person._id) ||
        !isEmployedOn(employmentOf(person), date)
      )
        return false;
      const row = roster.get(`${person._id}:${date}`);
      if (row !== undefined)
        return row.kind === "OFF"
          ? mine.kind !== "OFF"
          : row.shift !== undefined &&
              row.shift.shiftId !== mine.shift?.shiftId;
      return (
        mine.kind !== "OFF" &&
        rosterPlanFor({
          date,
          schedule: person.schedule,
          assignment: undefined,
          holidayName: undefined,
          offsetMinutes: clock.offset,
        }).kind === "NONWORKING"
      );
    });
    able.sort((a, b) => a.code.localeCompare(b.code));
    const people = [];
    let checked = 0;
    for (const person of able) {
      if (people.length === MAX_COLLEAGUES || checked === MAX_CHECKED) break;
      checked += 1;
      if ((await ctx.members.get(person.userId!))?.active !== true) continue;
      const theirs = await heldBy(ctx, person, date, clock.offset);
      if (isRefusal(theirs)) continue;
      people.push({
        id: person._id,
        name: person.displayName,
        shift: theirs.shift === undefined ? null : shiftWords(theirs.shift),
      });
    }
    return {
      ok: true as const,
      reason: null,
      own: { shift: mine.shift === undefined ? null : shiftWords(mine.shift) },
      people,
      more: checked < able.length || found.length > MAX_SITE_EMPLOYEES,
    };
  },
});

/** The active shifts of the caller's workplace, with their hours that day. */
export const shiftChoices = queryWithOrg({
  args: { date: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrShifts" },
  handler: async (ctx, { date }) => {
    const own = await self(ctx);
    if (!own.ok) return own;
    if (!isIsoDate(date)) return refused("DATE_INVALID");
    const rows = await ctx.tenantDb
      .byIndex<Doc<"hrShifts">>("hrShifts", "by_orgId_warehouseId_code", [
        { field: "warehouseId", value: own.employee.warehouseId },
      ])
      .take(MAX_SHIFTS);
    return {
      ok: true as const,
      items: rows.flatMap((row) => {
        const shift = row.status === "ACTIVE" ? shiftSnapshot(row, date) : null;
        return shift === null ? [] : [{ id: row._id, ...shiftWords(shift) }];
      }),
    };
  },
});

/** The caller's coming holidays that fall on a day they would have worked. */
export const holidayChoices = queryWithOrg({
  args: { clockRefresh: v.optional(v.number()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrHolidays" },
  handler: async (ctx) => {
    const own = await self(ctx);
    if (!own.ok) return own;
    const { clock, employee } = own;
    const to = addDays(clock.today, HOLIDAYS_AHEAD);
    const [holidays, roster, recorded] = await Promise.all([
      holidaysInRange(ctx, employee.warehouseId, clock.today, to),
      employeeRosterInRange(ctx, employee, clock.today, to),
      employeeDaysInRange(ctx, employee._id, clock.today, to),
    ]);
    const employment = employmentOf(employee);
    return {
      ok: true as const,
      today: clock.today,
      items: [...holidays]
        .sort(([a], [b]) => a.localeCompare(b))
        .filter(([date]) => {
          const day = recorded.get(date);
          return (
            isEmployedOn(employment, date) &&
            // An earlier move, or any record, already fixed that day.
            !(day && hasCapturedPlan(day, clock.offset)) &&
            rosterPlanFor({
              date,
              schedule: employee.schedule,
              assignment: roster.get(date),
              holidayName: undefined,
              offsetMinutes: clock.offset,
            }).kind === "SCHEDULED"
          );
        })
        .slice(0, MAX_HOLIDAYS)
        .map(([date, name]) => ({ date, name })),
    };
  },
});
