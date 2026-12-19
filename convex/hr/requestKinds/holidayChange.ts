import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import { isIsoDate } from "../../model/hr/calendar";
import { rosterPlanFor } from "../../model/hr/roster";
import { liveRequests } from "../requestSettings";
import {
  dayOf,
  employeeRosterInRange,
  fail,
  holidayOn,
  isRefusal,
  livePlan,
  orgClock,
  periodLockCode,
  storedPlan,
  type Employee,
  type Refusal,
} from "../shared";
import { planLock } from "./rosterEffects";
import type { DetailsOf, RequestKindHandler } from "./types";

/**
 * The two dates' new plans: normal work on the holiday, and the holiday on
 * the substitute date. Both are saved as captured day plans, which every
 * attendance, period and pay reader already prefers over the calendar.
 */
async function plansOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  { holidayDate, substituteDate }: DetailsOf<"HOLIDAY_CHANGE">,
  offset: number,
): Promise<Refusal | readonly { date: string; plan: object }[]> {
  if (!isIsoDate(holidayDate)) return fail("DATE_INVALID", "holidayDate");
  if (!isIsoDate(substituteDate) || substituteDate === holidayDate)
    return fail("DATE_INVALID", "substituteDate");
  const holiday = await holidayOn(ctx, employee.warehouseId, holidayDate);
  if (holiday === null) return fail("NOT_A_HOLIDAY", "holidayDate");
  for (const [field, date] of [
    ["holidayDate", holidayDate],
    ["substituteDate", substituteDate],
  ] as const) {
    const locked = await planLock(ctx, employee, date, offset);
    if (locked !== null) return fail(locked, field);
    if ((await dayOf(ctx, employee._id, date)) !== null)
      return fail("ROSTER_DAY_RECORDED", field);
  }
  const work = rosterPlanFor({
    date: holidayDate,
    schedule: employee.schedule,
    assignment: (
      await employeeRosterInRange(ctx, employee, holidayDate, holidayDate)
    ).get(holidayDate),
    holidayName: undefined,
    offsetMinutes: offset,
  });
  if (work.kind !== "SCHEDULED")
    return fail("HOLIDAY_NOT_ON_WORKDAY", "holidayDate");
  const substitute = await livePlan(ctx, employee, substituteDate, offset);
  if (substitute.kind !== "SCHEDULED")
    return fail("SUBSTITUTE_NOT_WORKDAY", "substituteDate");
  return [
    { date: holidayDate, plan: storedPlan(work) },
    {
      date: substituteDate,
      plan: storedPlan({
        kind: "NONWORKING",
        reason: "HOLIDAY",
        holidayName: holiday.name,
        breakMinutes: 0,
      }),
    },
  ];
}

export const holidayChange: RequestKindHandler<"HOLIDAY_CHANGE"> = {
  validate: async (ctx, { employee, details, clock, currentRequestId }) => {
    const plans = await plansOf(ctx, employee, details, clock.offset);
    if (isRefusal(plans)) return plans;
    const dates = [details.holidayDate, details.substituteDate].sort();
    const year = details.holidayDate.slice(0, 4);
    const open = await liveRequests(
      ctx,
      employee._id,
      "HOLIDAY_CHANGE",
      `${Number(year) - 1}-01-01`,
      `${Number(year) + 1}-12-31`,
      currentRequestId,
    );
    if (
      open.some(
        (row) =>
          row.status !== "APPROVED" &&
          (dates.includes(row.fromDate) || dates.includes(row.toDate)),
      )
    )
      return fail("REQUEST_OVERLAP", "holidayDate");
    return { details, fromDate: dates[0]!, toDate: dates[1]! };
  },
  onApproved: async (ctx, request, employee) => {
    const clock = orgClock(ctx);
    if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
    if (request.details.kind !== "HOLIDAY_CHANGE") return fail("NOT_FOUND");
    const plans = await plansOf(ctx, employee, request.details, clock.offset);
    if (isRefusal(plans)) return plans;
    for (const { date, plan } of plans)
      await ctx.tenantDb.insert("hrAttendanceDays", {
        employeeId: employee._id,
        warehouseId: employee.warehouseId,
        businessDate: date,
        plan,
        // Recalculation keeps the moved holiday until the request is undone,
        // which deletes these rows.
        approvedRequestId: request._id,
        open: false,
        revision: 0,
        createdAt: clock.now,
        updatedAt: clock.now,
      });
    return null;
  },
  onCancelled: async (ctx, request, employee) => {
    const days = [];
    for (const date of [request.fromDate, request.toDate]) {
      const locked = await periodLockCode(ctx, employee.warehouseId, date);
      if (locked !== null) return fail(locked);
      const day = await dayOf(ctx, employee._id, date);
      if (
        day === null ||
        day.revision !== 0 ||
        day.open ||
        day.clockInAt !== undefined ||
        day.pendingCorrectionId !== undefined ||
        day.certification !== undefined ||
        (day.certificationHistory?.length ?? 0) > 0
      )
        return fail("REQUEST_DAY_USED");
      days.push(day);
    }
    // Nothing was recorded on them, so the calendar may plan them again.
    for (const day of days)
      await ctx.tenantDb.delete("hrAttendanceDays", day._id);
    return null;
  },
};
