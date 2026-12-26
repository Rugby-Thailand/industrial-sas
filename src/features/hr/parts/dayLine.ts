/**
 * A day as marks on a line of time. Everything is in minutes from the day's
 * own midnight, so Friday and today share one axis, and a night shift simply
 * runs past 1440.
 */
import { dayNumber } from "../../../../convex/model/hr/calendar";
import type { TimeChip } from "../../../../convex/model/hr/timeStatus";
import { businessDateIn, formatTime, parseTimeInput } from "../format";

const DAY = 1440;
/** Clocked in with nothing planned and no end: how much of the line it takes. */
const UNKNOWN_END = 240;

export interface LineDay {
  readonly date: string;
  readonly chips: readonly TimeChip[];
  readonly plan:
    | {
        readonly kind: "SCHEDULED";
        readonly startAt: number;
        readonly endAt: number;
        readonly startTime: string;
        readonly endTime: string;
      }
    | { readonly kind: string; readonly holidayName?: string | undefined };
  readonly startAt: number | null;
  readonly endAt: number | null;
  readonly lateMinutes?: number;
  /** Leave that nobody has decided yet looks like leave. */
  readonly waiting?: { readonly kind: string } | undefined;
}

export type MarkKind =
  /** The planned hours, under everything else. */
  | "SHIFT"
  | "WORKED"
  | "LATE"
  /** Clocked in, and the end is not known. */
  | "MISSING"
  /** Time somebody asks to add. */
  | "ADDED"
  | "LEAVE"
  /** Nobody was there. */
  | "NOBODY";
export interface LineMark {
  readonly kind: MarkKind;
  readonly from: number;
  readonly to: number;
}

export const daysBetween = (from: string, to: string): number =>
  (dayNumber(to) ?? 0) - (dayNumber(from) ?? 0);

export function minuteOf(
  instant: number,
  date: string,
  timezone: string,
): number {
  return (
    daysBetween(date, businessDateIn(instant, timezone)) * DAY +
    (parseTimeInput(formatTime(instant, "en", timezone)) ?? 0)
  );
}

/** The planned hours, or null on a day without any. */
export const shiftOf = (day: Pick<LineDay, "plan">) =>
  day.plan.kind === "SCHEDULED" && "startAt" in day.plan ? day.plan : null;

export function dayMarks(
  day: LineDay,
  timezone: string,
  now: number,
): readonly LineMark[] {
  const at = (instant: number) => minuteOf(instant, day.date, timezone);
  const plan = shiftOf(day);
  const shift = plan && { from: at(plan.startAt), to: at(plan.endAt) };
  const has = (...chips: readonly TimeChip[]) =>
    chips.some((chip) => day.chips.includes(chip));
  const marks: LineMark[] = [];
  if (shift) {
    if (has("LEAVE") || day.waiting?.kind === "LEAVE")
      marks.push({ kind: "LEAVE", ...shift });
    else if (has("NOT_CLOCKED_IN", "MISSING_RECORD", "ABSENT"))
      marks.push({ kind: "NOBODY", ...shift });
    else marks.push({ kind: "SHIFT", ...shift });
  }
  if (day.startAt === null) return marks;
  const from = at(day.startAt);
  if (shift && (day.lateMinutes ?? 0) > 0 && from > shift.from)
    marks.push({ kind: "LATE", from: shift.from, to: from });
  if (day.endAt !== null)
    marks.push({ kind: "WORKED", from, to: at(day.endAt) });
  else if (has("WORKING")) marks.push({ kind: "WORKED", from, to: at(now) });
  else
    marks.push({
      kind: "MISSING",
      from,
      to: shift && shift.to > from ? shift.to : from + UNKNOWN_END,
    });
  return marks;
}

export interface LineAxis {
  readonly from: number;
  readonly to: number;
  readonly ticks: readonly number[];
}

/** From the earliest to the latest time shown, in whole steps of three hours. */
export function axisOf(marks: readonly LineMark[]): LineAxis {
  const step = 180;
  const from = Math.min(...marks.map((mark) => mark.from));
  const to = Math.max(...marks.map((mark) => mark.to));
  const start = marks.length === 0 ? 360 : Math.floor(from / step) * step;
  const end =
    marks.length === 0
      ? 1080
      : Math.max(Math.ceil(to / step) * step, start + 4 * step);
  // Nine hours names fit on a small phone; a longer line names every other.
  const every = end - start > 8 * step ? 2 * step : step;
  return {
    from: start,
    to: end,
    ticks: Array.from(
      { length: Math.floor((end - start) / every) + 1 },
      (_, index) => start + index * every,
    ),
  };
}

/** Where a minute sits on the axis, from 0 to 100. */
export const share = (axis: LineAxis, minute: number): number =>
  Math.min(
    100,
    Math.max(0, ((minute - axis.from) / (axis.to - axis.from)) * 100),
  );

/** `6` → `06`, and 24 or 30 hours are 00 and 06 of the next day. */
export const hourName = (minute: number): string =>
  String((((minute / 60) % 24) + 24) % 24).padStart(2, "0");
