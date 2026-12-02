/** Internal person-level collision checks. No other employee or site is returned to a caller. */
import type { Doc, Id } from "../_generated/dataModel";
import { TenantDbError } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, MS_PER_MINUTE } from "../model/hr/calendar";
import { MAX_PLAUSIBLE_MINUTES, openDayDeadline } from "../model/hr/schedule";
import {
  employeeDaysInRange,
  employeeReviewIdentities,
  planFromStored,
  type AttendanceDay,
  type Employee,
} from "./shared";

const missingOwner = {
  field: "attendanceUserId",
  value: undefined,
  missing: true as const,
};

async function owners(
  ctx: TenantFunctionContext,
  employee: Employee,
  day: AttendanceDay | null,
) {
  if (day?.attendanceUserId) return new Set([day.attendanceUserId]);
  if (day?.clockInAt !== undefined) {
    const events = await ctx.tenantDb
      .byIndex<Doc<"hrAttendanceEvents">>(
        "hrAttendanceEvents",
        "by_orgId_dayId",
        [{ field: "dayId", value: day._id }],
      )
      .take(2);
    const original = events.find((event) => event.kind === "CLOCK_IN");
    if (original) return new Set([original.actorUserId]);
  }
  if (!day && employee.userId) return new Set([employee.userId]);
  // Older manually recorded days have no event actor. Use their retained
  // affiliations conservatively when assessing a potentially conflicting interval.
  return await employeeReviewIdentities(ctx, employee);
}

function tooMany(error: unknown) {
  if (error instanceof TenantDbError && error.code === "CAPACITY_DATA_LIMIT")
    return "LIMIT_EXCEEDED";
  throw error;
}

export async function foreignOpenBlocker(
  ctx: TenantFunctionContext,
  employeeId: string | undefined,
  userId: Id<"users">,
) {
  try {
    for (const owner of [
      { field: "attendanceUserId", value: userId },
      missingOwner,
    ]) {
      const opens = await ctx.tenantDb
        .byIndex<AttendanceDay>(
          "hrAttendanceDays",
          "by_orgId_attendanceUserId_open",
          [owner, { field: "open", value: true }],
        )
        .all(500);
      for (const day of opens) {
        if (day.employeeId === employeeId) continue;
        if (day.attendanceUserId === userId) return "HR_LINK_OPEN_PUNCH";
        const employee = await ctx.tenantDb.get<Employee>(
          "hrEmployees",
          day.employeeId,
        );
        if (!employee) return "LIMIT_EXCEEDED";
        const identities = await owners(ctx, employee, day);
        if (!identities) return "LIMIT_EXCEEDED";
        if (identities.has(userId)) return "HR_LINK_OPEN_PUNCH";
      }
    }
    return null;
  } catch (error) {
    return tooMany(error);
  }
}

function intersects(
  day: AttendanceDay,
  start: number,
  end: number,
  now: number,
) {
  const cert =
    day.certification?.revision === day.revision
      ? day.certification
      : undefined;
  if (cert)
    return (
      cert.disposition === "WORKED" &&
      cert.startAt !== undefined &&
      cert.endAt !== undefined &&
      cert.startAt < end &&
      start < cert.endAt
    );
  if (day.clockInAt === undefined || day.clockInAt >= end) return false;
  if (day.clockOutAt !== undefined) return start < day.clockOutAt;
  // An expired arrival proves a point in time. Never infer its departure.
  if (
    day.open &&
    now < openDayDeadline(planFromStored(day.plan), day.clockInAt)
  )
    return start <= now;
  return start <= day.clockInAt;
}

export async function workedIntervalBlocker(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: string,
  day: AttendanceDay | null,
  start: number,
  end: number,
  now: number,
) {
  try {
    const from = addDays(date, -2);
    const to = addDays(date, 2);
    const ownDays = await employeeDaysInRange(ctx, employee._id, from, to);
    const candidates = new Map(
      [...ownDays.values()].map((row) => [row._id, row]),
    );
    const identities = await owners(ctx, employee, day);
    if (!identities) return "LIMIT_EXCEEDED";
    for (const userId of identities) {
      const rows = await ctx.tenantDb
        .byIndex<AttendanceDay>(
          "hrAttendanceDays",
          "by_orgId_attendanceUserId_businessDate",
          [{ field: "attendanceUserId", value: userId }],
          {
            field: "businessDate",
            lower: { value: from, inclusive: true },
            upper: { value: to, inclusive: true },
          },
        )
        .all(100);
      for (const row of rows) candidates.set(row._id, row);
    }
    // Legacy rows lack the retained user ID. Only original or certified starts
    // that can intersect a payable interval need an identity check.
    if (identities.size)
      for (const [index, field] of [
        ["by_orgId_attendanceUserId_clockInAt", "clockInAt"],
        ["by_orgId_attendanceUserId_certifiedStart", "certification.startAt"],
      ] as const) {
        const rows = await ctx.tenantDb
          .byIndex<AttendanceDay>("hrAttendanceDays", index, [missingOwner], {
            field,
            lower: {
              value: start - MAX_PLAUSIBLE_MINUTES * MS_PER_MINUTE,
              inclusive: true,
            },
            upper: { value: end, inclusive: false },
          })
          .all(500);
        for (const row of rows) candidates.set(row._id, row);
      }
    for (const other of candidates.values()) {
      if (other.employeeId === employee._id && other.businessDate === date)
        continue;
      if (!intersects(other, start, end, now)) continue;
      if (other.employeeId === employee._id) return "HR_WORK_INTERVAL_OVERLAP";
      if (other.attendanceUserId) {
        if (identities.has(other.attendanceUserId))
          return "HR_WORK_INTERVAL_OVERLAP";
        continue;
      }
      const otherEmployee = await ctx.tenantDb.get<Employee>(
        "hrEmployees",
        other.employeeId,
      );
      if (!otherEmployee) return "LIMIT_EXCEEDED";
      const otherIds = await owners(ctx, otherEmployee, other);
      if (!otherIds) return "LIMIT_EXCEEDED";
      if ([...otherIds].some((id) => identities.has(id)))
        return "HR_WORK_INTERVAL_OVERLAP";
    }
    return null;
  } catch (error) {
    return tooMany(error);
  }
}
