/**
 * Retroactive recalculation of recorded dates (S04-21, S04-25).
 *
 * A date keeps the plan it was recorded with, so a later roster or holiday
 * change does not reach it. HR can apply the current plan, or name a shift
 * or day off, after seeing what would change and confirming it. Punches and
 * certified times are never touched; overtime is worked out again. Closed
 * periods, leave, dates an approved holiday change, shift change or swap
 * planned, waiting corrections, reviewed absences and overtime a payroll run
 * already paid are always left alone and reported. A rerun with the same
 * action changes nothing.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  compareDates,
  datesInRange,
  inclusiveDayCount,
  isIsoDate,
  type IsoDate,
} from "../model/hr/calendar";
import { rosterPlanFor, type RosterAssignment } from "../model/hr/roster";
import { openDayDeadline, type DayPlan } from "../model/hr/schedule";
import { overtimeChange } from "./overtimeEntries";
import type { HrRequest } from "./requestKinds/types";
import {
  leaveClaimedDates,
  rosterCellEligible,
  type RosterTarget,
} from "./rosterAssign";
import {
  employeeDaysInRange,
  employeeRosterRowsInRange,
  fail,
  frozenPlanReader,
  hasCapturedPlan,
  holidaysInRange,
  hrCommand,
  isRefusal,
  orgClock,
  periodLockReader,
  planFromStored,
  planView,
  recordedDay,
  rosterAssignment,
  siteOf,
  siteScope,
  storedPlan,
  type AttendanceDay,
  type Employee,
  type OrgClock,
  type Refusal,
  type RosterRow,
} from "./shared";
import { shiftSnapshot } from "./shiftSnapshots";

const MAX_DAYS = 31;
const MAX_EMPLOYEES = 50;
/** Each recorded date re-derives overtime, so a command stays small. */
export const MAX_RECALCULATED_DATES = 310;
const SHOWN = 200;

const recalculateArgs = {
  warehouseId: v.id("warehouses"),
  employeeIds: v.array(v.id("hrEmployees")),
  from: v.string(),
  to: v.string(),
  /** PLAN applies today's roster, holidays and schedule to old dates. */
  action: v.union(
    v.object({ kind: v.literal("PLAN") }),
    v.object({
      kind: v.literal("SHIFT"),
      shiftId: v.id("hrShifts"),
      expectedShiftVersion: v.number(),
    }),
    v.object({ kind: v.literal("OFF") }),
  ),
};
interface Input {
  readonly warehouseId: string;
  readonly employeeIds: readonly string[];
  readonly from: string;
  readonly to: string;
  readonly action:
    | { readonly kind: "PLAN" | "OFF" }
    | {
        readonly kind: "SHIFT";
        readonly shiftId: string;
        readonly expectedShiftVersion: number;
      };
}

interface Change {
  readonly employee: Employee;
  readonly date: IsoDate;
  readonly day: AttendanceDay;
  readonly before: DayPlan;
  readonly after: DayPlan;
  readonly planChanged: boolean;
  readonly roster?: {
    readonly row: RosterRow | null;
    readonly target: RosterTarget;
  };
  readonly overtime: () => Promise<void>;
}
interface Skip {
  readonly employeeId: string;
  readonly date: IsoDate;
  readonly code: string;
}

/**
 * The roster revision is left out: naming the shift a date already has only
 * bumps it, and a rerun must settle instead of reporting the date again.
 */
const planKey = (plan: DayPlan) => {
  const stored = storedPlan(plan);
  return JSON.stringify(
    stored.roster === undefined
      ? stored
      : { ...stored, roster: { ...stored.roster, revision: 0 } },
  );
};
const samePlan = (a: DayPlan, b: DayPlan) => planKey(a) === planKey(b);

/** Whether the roster cell already holds this shift or day off. */
const holds = (row: RosterRow, target: RosterTarget) =>
  row.kind === target.kind &&
  (target.shift === undefined ||
    (row.shift !== undefined &&
      (
        [
          "shiftId",
          "version",
          "startTime",
          "endTime",
          "endsNextDay",
          "breakMinutes",
        ] as const
      ).every((field) => row.shift![field] === target.shift![field])));

/** An approved request planned this date: undo the request instead. */
const APPROVED_REQUEST = "HR_DAY_ON_APPROVED_REQUEST";

/** Why a recorded date may not be recalculated, before overtime is asked. */
function dayLock(day: AttendanceDay, clock: OrgClock): string | null {
  if (day.approvedLeaveRequestId !== undefined)
    return "HR_DAY_ON_APPROVED_LEAVE";
  // A holiday change moved this date; the calendar would move it back.
  if (day.approvedRequestId !== undefined) return APPROVED_REQUEST;
  if (day.pendingCorrectionId !== undefined) return "CORRECTION_PENDING";
  // Someone judged this absence or day off against the plan it had.
  if (
    day.certification !== undefined &&
    day.certification.disposition !== "WORKED"
  )
    return "DAY_ALREADY_REVIEWED";
  return day.open &&
    day.clockInAt !== undefined &&
    clock.now < openDayDeadline(planFromStored(day.plan), day.clockInAt)
    ? "DAY_IN_PROGRESS"
    : null;
}

/** Everything the command would do, without writing. */
async function plan(
  ctx: TenantFunctionContext,
  input: Input,
  clock: OrgClock,
): Promise<
  | Refusal
  | {
      readonly site: Doc<"warehouses">;
      readonly changes: readonly Change[];
      readonly skipped: readonly Skip[];
    }
> {
  const { from, to, action } = input;
  if (!isIsoDate(from) || !isIsoDate(to) || compareDates(from, to) > 0)
    return fail("DATE_INVALID", "from");
  if (compareDates(to, clock.today) > 0)
    return fail("RECALCULATION_FUTURE", "to");
  const ids = new Set(input.employeeIds);
  const count = inclusiveDayCount(from, to);
  if (
    count > MAX_DAYS ||
    ids.size < 1 ||
    ids.size !== input.employeeIds.length ||
    ids.size > MAX_EMPLOYEES ||
    ids.size * count > MAX_RECALCULATED_DATES
  )
    return fail("RECALCULATION_TOO_LARGE", "employeeIds");
  const site = await siteOf(ctx, await siteScope(ctx), input.warehouseId);
  if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
  let shift: Doc<"hrShifts"> | null = null;
  if (action.kind === "SHIFT") {
    shift = await ctx.tenantDb.get<Doc<"hrShifts">>("hrShifts", action.shiftId);
    if (shift === null || shift.warehouseId !== site._id)
      return fail("NOT_FOUND", "shiftId");
    if (shift.status !== "ACTIVE") return fail("SHIFT_INACTIVE", "shiftId");
    if (shift.version !== action.expectedShiftVersion)
      return fail("SHIFT_STALE", "shiftId");
  }
  const dates = datesInRange(from, to);
  const holidays = await holidaysInRange(ctx, site._id, from, to);
  const lockOn = periodLockReader(ctx, site._id, dates);
  const requests = new Map<string, Promise<HrRequest | null>>();
  /** The roster revision an approved shift change or swap still holds. */
  const requestRow = async (row: RosterRow | null) => {
    if (row?.requestId === undefined || row.warehouseId !== site._id)
      return false;
    let request = requests.get(row.requestId);
    if (request === undefined) {
      request = ctx.tenantDb.get<HrRequest>("hrRequests", row.requestId);
      requests.set(row.requestId, request);
    }
    const found = await request;
    return (
      (found?.status === "APPROVED" ||
        found?.status === "CANCELLATION_REQUESTED") &&
      (found.rosterUndo ?? []).some(
        (cell) =>
          cell.employeeId === row.employeeId &&
          cell.date === row.businessDate &&
          cell.revision === row.revision,
      )
    );
  };
  const changes: Change[] = [];
  const skipped: Skip[] = [];
  for (const employeeId of ids) {
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      employeeId,
    );
    if (employee === null || employee.warehouseId !== site._id)
      return fail("NOT_FOUND", "employeeIds", employeeId);
    const [days, rows, claimed, frozen] = await Promise.all([
      employeeDaysInRange(ctx, employee._id, from, to),
      employeeRosterRowsInRange(ctx, employee._id, from, to),
      leaveClaimedDates(ctx, employee._id, from, to, count * 2),
      frozenPlanReader(ctx, employee._id, [[from, to]]),
    ]);
    for (const date of dates) {
      const day = days.get(date);
      // A date without a record already follows the current plan; naming a
      // shift for it is an ordinary roster change.
      if (day === undefined || !hasCapturedPlan(day, clock.offset)) {
        if (action.kind !== "PLAN")
          skipped.push({ employeeId, date, code: "NOT_RECORDED" });
        continue;
      }
      const skip = (code: string) => skipped.push({ employeeId, date, code });
      const locked =
        (await lockOn(date)) ??
        ((await frozen(date)) ? "ROSTER_DAY_FROZEN" : null) ??
        (claimed.has(date) ? "ROSTER_DAY_LEAVE_CLAIMED" : null) ??
        dayLock(day, clock);
      if (locked !== null) {
        skip(locked);
        continue;
      }
      const eligible = rosterCellEligible(employee, site._id, date);
      if (eligible === "NOT_EMPLOYED") {
        skip(eligible);
        continue;
      }
      const row = rows.get(date) ?? null;
      if (await requestRow(row)) {
        skip(APPROVED_REQUEST);
        continue;
      }
      // Set when the cell already holds the named shift: nothing to write.
      let kept = false;
      let target: RosterTarget | undefined;
      let assignment: RosterAssignment | undefined =
        row?.warehouseId === site._id ? rosterAssignment(row) : undefined;
      if (action.kind !== "PLAN") {
        const snapshot = shift === null ? null : shiftSnapshot(shift, date);
        if (shift !== null && snapshot === null) {
          skip("SHIFT_NOT_ON_DATE");
          continue;
        }
        target =
          snapshot === null
            ? { kind: "OFF" }
            : { kind: "SHIFT", shift: snapshot };
        kept =
          row !== null && row.warehouseId === site._id && holds(row, target);
        assignment = kept
          ? rosterAssignment(row)
          : rosterAssignment({
              ...(target as Pick<RosterRow, "kind" | "shift">),
              revision: (row?.revision ?? 0) + 1,
            } as RosterRow);
      }
      const before = planFromStored(day.plan);
      const after = rosterPlanFor({
        date,
        schedule: employee.schedule,
        assignment,
        holidayName: holidays.get(date),
        offsetMinutes: clock.offset,
      });
      const overtime = await overtimeChange(ctx, {
        employee,
        date,
        clock,
        day: { ...recordedDay(day, clock.offset)!, plan: after },
      });
      if (isRefusal(overtime)) {
        skip(overtime.error.code);
        continue;
      }
      changes.push({
        employee,
        date,
        day,
        before,
        after,
        planChanged: !samePlan(before, after),
        ...(target === undefined || kept ? {} : { roster: { row, target } }),
        overtime,
      });
    }
  }
  return { site, changes, skipped };
}

/** What a recalculation would change, and which dates it must leave. */
export const preview = queryWithOrg({
  args: { clockRefresh: v.optional(v.number()), ...recalculateArgs },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const result = await plan(ctx, args, clock);
    if (isRefusal(result)) return { ok: false as const, ...result.error };
    const changed = result.changes.filter((change) => change.planChanged);
    return {
      ok: true as const,
      recorded: result.changes.length,
      changed: changed.length,
      items: changed
        .slice(0, SHOWN)
        .map(({ employee, date, before, after }) => ({
          employeeId: employee._id,
          code: employee.code,
          name: employee.displayName,
          date,
          before: planView(before),
          after: planView(after),
        })),
      skipped: result.skipped.length,
      skippedItems: result.skipped.slice(0, SHOWN),
    };
  },
});

export const apply = mutationWithOrg({
  args: {
    requestId: v.string(),
    ...recalculateArgs,
    reason: v.string(),
    /** The person has seen the preview and wants past days changed. */
    confirmRetroactive: v.boolean(),
    /** Changed dates the preview showed; another number must be reviewed. */
    expectedChanged: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.attendance.recalculate",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrAttendanceDays",
      warehouseId: args.warehouseId,
      run: async () => {
        if (!args.confirmRetroactive)
          return fail(
            "RETROACTIVE_CONFIRMATION_REQUIRED",
            "confirmRetroactive",
          );
        const reason = args.reason.trim();
        if (reason.length < 3 || reason.length > 500)
          return fail("REASON_REQUIRED", "reason");
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const result = await plan(ctx, args, clock);
        if (isRefusal(result)) return result;
        const changed = result.changes.filter((change) => change.planChanged);
        if (changed.length !== args.expectedChanged)
          return fail("RECALCULATION_STALE", "expectedChanged");
        if (result.changes.length === 0)
          return fail("RECALCULATION_NOTHING_TO_DO");
        const actor = ctx.tenant.actor._id;
        for (const {
          employee,
          date,
          day,
          after,
          roster,
          planChanged,
          overtime,
        } of result.changes) {
          await overtime();
          if (roster !== undefined) {
            const fields = {
              warehouseId: employee.warehouseId,
              kind: roster.target.kind,
              shift: roster.target.shift,
              revision: (roster.row?.revision ?? 0) + 1,
              updatedAt: clock.now,
              updatedByUserId: actor,
            };
            if (roster.row === null)
              await ctx.tenantDb.insert("hrRosterAssignments", {
                ...fields,
                employeeId: employee._id,
                businessDate: date,
                createdAt: clock.now,
              });
            else
              await ctx.tenantDb.patch(
                "hrRosterAssignments",
                roster.row._id,
                fields,
              );
          }
          if (!planChanged) continue;
          // Certified times stay certified; open forms see a new revision.
          const revision = day.revision + 1;
          await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
            plan: storedPlan(after),
            revision,
            ...(day.certification?.revision === day.revision
              ? { certification: { ...day.certification, revision } }
              : {}),
            updatedAt: clock.now,
          });
        }
        return {
          documentId: result.changes[0]!.day._id,
          warehouseId: result.site._id,
          extra: {
            changed: changed.length,
            recalculated: result.changes.length,
            skipped: result.skipped.length,
          },
          changes: [
            { field: "reason", to: reason },
            { field: "range", to: `${args.from}/${args.to}` },
            { field: "action", to: args.action.kind },
            { field: "skipped", to: String(result.skipped.length) },
            ...changed
              .slice(0, 30)
              .map(({ employee, date, before, after }) => ({
                field: `${employee._id}:${date}`,
                from: JSON.stringify(planView(before)),
                to: JSON.stringify(planView(after)),
              })),
          ],
        };
      },
    }),
});
