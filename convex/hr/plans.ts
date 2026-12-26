/** Stored forms of a day's plan and the roster assignment behind it. */
import type { Doc } from "../_generated/dataModel";
import type { RosterAssignment } from "../model/hr/roster";
import {
  openDayDeadline,
  type DayPlan,
  type RosterProvenance,
} from "../model/hr/schedule";
import type { ShiftOptions } from "../model/hr/shiftOptions";

type StoredPlan = Doc<"hrAttendanceDays">["plan"];
type StoredOptions = NonNullable<StoredPlan["options"]>;
export type RosterRow = Doc<"hrRosterAssignments">;

/** A mutable copy holding only the settings that are present. */
export const storedOptions = (
  options: ShiftOptions | undefined,
): { options?: StoredOptions } => {
  if (options === undefined) return {};
  const { mode, requiredMinutes, breaks, overtime } = options;
  const stored: StoredOptions = {
    ...(mode === undefined || mode === "FIXED" ? {} : { mode }),
    ...(requiredMinutes === undefined ? {} : { requiredMinutes }),
    ...(breaks === undefined
      ? {}
      : {
          breaks: breaks.map(({ startTime, endTime }) => ({
            startTime,
            endTime,
          })),
        }),
    ...(overtime === undefined || overtime === "COMPANY" ? {} : { overtime }),
  };
  return Object.keys(stored).length === 0 ? {} : { options: stored };
};

const storedRoster = (roster: RosterProvenance | undefined) =>
  roster === undefined
    ? {}
    : {
        roster: {
          kind: roster.kind,
          revision: roster.revision,
          ...(roster.shiftId === undefined ? {} : { shiftId: roster.shiftId }),
          ...(roster.shiftCode === undefined
            ? {}
            : { shiftCode: roster.shiftCode }),
          ...(roster.shiftVersion === undefined
            ? {}
            : { shiftVersion: roster.shiftVersion }),
        },
      };

export function storedPlan(plan: DayPlan): StoredPlan {
  return plan.kind === "SCHEDULED"
    ? {
        kind: "SCHEDULED",
        startAt: plan.startAt,
        endAt: plan.endAt,
        startTime: plan.startTime,
        endTime: plan.endTime,
        endsNextDay: plan.endsNextDay,
        breakMinutes: plan.breakMinutes,
        ...storedOptions(plan.options),
        ...storedRoster(plan.roster),
      }
    : {
        kind: "NONWORKING",
        breakMinutes: 0,
        reason: plan.reason,
        ...(plan.holidayName === undefined
          ? {}
          : { holidayName: plan.holidayName }),
        ...storedRoster(plan.roster),
      };
}

export function planFromStored(plan: StoredPlan): DayPlan {
  if (
    plan.kind === "SCHEDULED" &&
    plan.startAt !== undefined &&
    plan.endAt !== undefined
  )
    return {
      kind: "SCHEDULED",
      startAt: plan.startAt,
      endAt: plan.endAt,
      startTime: plan.startTime ?? "",
      endTime: plan.endTime ?? "",
      endsNextDay: plan.endsNextDay ?? false,
      breakMinutes: plan.breakMinutes,
      ...storedOptions(plan.options),
      ...storedRoster(plan.roster),
    };
  return {
    kind: "NONWORKING",
    reason: plan.reason ?? "NO_SCHEDULE",
    ...(plan.holidayName === undefined
      ? {}
      : { holidayName: plan.holidayName }),
    breakMinutes: 0,
    ...storedRoster(plan.roster),
  };
}

/** The plan input of a stored assignment row; a CLEARED tombstone is none. */
export function rosterAssignment(
  row: RosterRow | null | undefined,
): RosterAssignment | undefined {
  if (row === null || row === undefined || row.kind === "CLEARED")
    return undefined;
  if (row.kind === "OFF") return { kind: "OFF", revision: row.revision };
  if (row.shift === undefined) return undefined;
  return {
    kind: "SHIFT",
    revision: row.revision,
    shiftId: row.shift.shiftId,
    shiftCode: row.shift.code,
    shiftVersion: row.shift.version,
    times: {
      startTime: row.shift.startTime,
      endTime: row.shift.endTime,
      endsNextDay: row.shift.endsNextDay,
      breakMinutes: row.shift.breakMinutes,
    },
    ...storedOptions(row.shift.options),
  };
}

/** Clocked in, and still early enough to clock out. */
export const isRunning = (
  day: Doc<"hrAttendanceDays">,
  now: number,
): day is Doc<"hrAttendanceDays"> & { readonly clockInAt: number } =>
  day.clockInAt !== undefined &&
  now <
    openDayDeadline(planFromStored(day.plan), day.clockInAt, day.overtimeEndAt);
