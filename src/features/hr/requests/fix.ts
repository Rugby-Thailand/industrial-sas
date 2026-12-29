/** A time fix: what counts now, what somebody asks for, and the difference. */
import {
  typedEnd,
  typedStart,
  typedTime,
  type TypedTime,
} from "../../../../convex/model/hr/typedTime";
import { MAX_PLAUSIBLE_MINUTES } from "../../../../convex/model/hr/schedule";
import { formatTime, parseTimeInput } from "../format";
import { minuteOf, type LineMark } from "../parts/dayLine";
import { clockText, type Draft, type OwnDay } from "./draft";

const DAY = 1440;

export interface Fix {
  /** `HH:MM`, or empty when nothing is known and nothing was planned. */
  readonly timeIn: string;
  readonly timeOut: string;
  /** Early for a shift after midnight. */
  readonly inDayBefore: boolean;
  readonly outNextDay: boolean;
  /** A time nobody recorded or typed yet: it is the shift's. */
  readonly fromShift: boolean;
  /** Longer than any day can be, so one of the times is wrong. */
  readonly tooLong: boolean;
  /** Both times are usable and one of them is new. */
  readonly ready: boolean;
  readonly start?: TypedTime;
  readonly end?: TypedTime;
  readonly marks: readonly LineMark[];
}

/**
 * The form starts from the times that count, and from the plan where one is
 * missing. A time that equals the original clock event is left out, so the
 * server keeps that exact event.
 */
export function fixOf(
  draft: Pick<Draft, "timeIn" | "timeOut">,
  day: OwnDay,
  timezone: string,
): Fix {
  const planned = day.kind === "WORK" ? day : null;
  const recorded = "noFix" in day ? day : null;
  const text = (at: number | undefined) =>
    at === undefined ? undefined : formatTime(at, "en", timezone);
  const at = (instant: number) => minuteOf(instant, day.date, timezone);
  const nowIn = text(recorded?.workedFromAt);
  const nowOut = text(recorded?.workedToAt);
  const timeIn = draft.timeIn ?? nowIn ?? planned?.startTime ?? "";
  const timeOut = draft.timeOut ?? nowOut ?? planned?.endTime ?? "";
  /** A recorded time is known with its day; any other is only a clock time. */
  const known = (time: string, ...events: readonly (number | undefined)[]) => {
    const event = events.find((found) => text(found) === time);
    return event === undefined ? undefined : at(event);
  };
  const startMinute = parseTimeInput(timeIn);
  const endMinute = parseTimeInput(timeOut);
  const from =
    startMinute === null
      ? null
      : (known(timeIn, recorded?.clockInAt, recorded?.workedFromAt) ??
        typedStart(
          startMinute,
          planned && { from: at(planned.startAt), to: at(planned.endAt) },
        ));
  const to =
    from === null || endMinute === null
      ? null
      : (known(timeOut, recorded?.clockOutAt, recorded?.workedToAt) ??
        typedEnd(endMinute, from));
  const before =
    recorded?.workedFromAt === undefined
      ? null
      : {
          from: at(recorded.workedFromAt),
          to: at(recorded.workedToAt ?? recorded.workedFromAt),
        };
  const marks: LineMark[] = planned
    ? [{ kind: "SHIFT", from: at(planned.startAt), to: at(planned.endAt) }]
    : [];
  if (from !== null && to !== null) {
    const kept = before && {
      from: Math.max(before.from, from),
      to: Math.min(before.to, to),
    };
    if (kept !== null && kept.to > kept.from) {
      if (from < kept.from) marks.push({ kind: "ADDED", from, to: kept.from });
      marks.push({ kind: "WORKED", ...kept });
      if (to > kept.to) marks.push({ kind: "ADDED", from: kept.to, to });
    } else marks.push({ kind: "ADDED", from, to });
  }
  const tooLong =
    from !== null && to !== null && to - from > MAX_PLAUSIBLE_MINUTES;
  const isNew = timeIn !== nowIn || timeOut !== nowOut;
  return {
    timeIn,
    timeOut,
    inDayBefore: from !== null && from < 0,
    outNextDay: to !== null && to >= DAY,
    fromShift:
      planned !== null &&
      ((draft.timeIn === null && nowIn === undefined) ||
        (draft.timeOut === null && nowOut === undefined)),
    tooLong,
    ready: to !== null && isNew && !tooLong,
    ...(from === null || timeIn === text(recorded?.clockInAt)
      ? {}
      : { start: typedTime(from) }),
    ...(to === null || timeOut === text(recorded?.clockOutAt)
      ? {}
      : { end: typedTime(to) }),
    marks,
  };
}

/** `17:00`, or `05:00` with a word that it is the next day. */
export const fixText = (fix: Pick<Fix, "timeIn" | "timeOut">): string =>
  `${clockText(parseTimeInput(fix.timeIn) ?? 0)}–${clockText(parseTimeInput(fix.timeOut) ?? 0)}`;
