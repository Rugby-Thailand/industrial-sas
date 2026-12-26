/**
 * What typed clock times mean for the date of a shift. People write `23:45` or
 * `01:00` and mean the hour next to their shift, so the shift says which day
 * it is. Minutes count from the date's own midnight: below 0 is the evening
 * before, from 1440 on the next day.
 */
import {
  MINUTES_PER_DAY,
  MS_PER_MINUTE,
  fromLocal,
  type IsoDate,
} from "./calendar";
import type { DayPlan } from "./schedule";

/** One typed time as a command sends it. */
export interface TypedTime {
  readonly minute: number;
  readonly nextDay: boolean;
  /** An arrival in the evening before a shift that starts after midnight. */
  readonly previousDay?: boolean;
}
interface ShiftMinutes {
  readonly from: number;
  readonly to: number;
}

/** An arrival this long before the shift still belongs to it. */
const EARLY_START_MINUTES = 4 * 60;

/** Late for a night shift, early for one after midnight, or on the date. */
export function typedStart(minute: number, shift: ShiftMinutes | null): number {
  if (shift === null) return minute;
  if (shift.to > MINUTES_PER_DAY && minute + MINUTES_PER_DAY < shift.to)
    return minute + MINUTES_PER_DAY;
  return shift.from - (minute - MINUTES_PER_DAY) <= EARLY_START_MINUTES
    ? minute - MINUTES_PER_DAY
    : minute;
}

/** The first time the clock shows `minute` after the start. */
export const typedEnd = (minute: number, start: number): number =>
  minute +
  (Math.floor((start - minute) / MINUTES_PER_DAY) + 1) * MINUTES_PER_DAY;

/** Overtime belongs to the end of the shift that it is nearer to. */
export function typedOvertime(
  minute: number,
  length: number,
  shift: ShiftMinutes | null,
): number {
  if (shift === null) return minute;
  const gap = (start: number) =>
    start >= shift.to
      ? start - shift.to
      : Math.max(0, shift.from - (start + length));
  const next = minute + MINUTES_PER_DAY;
  return gap(next) < gap(minute) ? next : minute;
}

/** Minutes of the date as a command sends them. */
export const typedTime = (minutes: number): TypedTime => ({
  minute: ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY,
  nextDay: minutes >= MINUTES_PER_DAY,
  ...(minutes < 0 ? { previousDay: true } : {}),
});

/** The instant of a typed time, or null when it is none. */
export function typedInstant(
  side: TypedTime,
  date: IsoDate,
  offsetMinutes: number,
): number | null {
  if (
    side === null ||
    typeof side !== "object" ||
    !Number.isInteger(side.minute) ||
    side.minute < 0 ||
    side.minute >= MINUTES_PER_DAY ||
    typeof side.nextDay !== "boolean" ||
    (side.nextDay && side.previousDay === true)
  )
    return null;
  const days = side.nextDay ? 1 : side.previousDay === true ? -1 : 0;
  return fromLocal(date, side.minute + days * MINUTES_PER_DAY, offsetMinutes);
}

/**
 * A start belongs to the date when it is on it; after midnight only while a
 * night shift still runs; and the evening before only shortly before a shift.
 * Everything else belongs to the neighbouring date.
 */
export function startBelongsToDate(
  plan: DayPlan,
  date: IsoDate,
  offsetMinutes: number,
  start: TypedTime | undefined,
): boolean {
  if (start === undefined) return true;
  const at = typedInstant(start, date, offsetMinutes);
  // What is no time at all is refused by the interval's own check.
  if (at === null) return true;
  if (start.nextDay)
    return plan.kind === "SCHEDULED" && plan.endsNextDay && at < plan.endAt;
  return (
    start.previousDay !== true ||
    (plan.kind === "SCHEDULED" &&
      plan.startAt - at <= EARLY_START_MINUTES * MS_PER_MINUTE)
  );
}
