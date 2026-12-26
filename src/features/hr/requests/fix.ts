/** A time fix: what counts now, what somebody asks for, and the difference. */
import { formatTime, parseTimeInput } from "../format";
import { minuteOf, type LineMark } from "../parts/dayLine";
import { clockText, type Draft, type OwnDay } from "./draft";

const DAY = 1440;

export interface Fix {
  /** `HH:MM`, or empty when nothing is known and nothing was planned. */
  readonly timeIn: string;
  readonly timeOut: string;
  readonly outNextDay: boolean;
  /** Both times are usable and one of them is new. */
  readonly ready: boolean;
  readonly start?: { readonly minute: number; readonly nextDay: boolean };
  readonly end?: { readonly minute: number; readonly nextDay: boolean };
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
  const nowIn = text(recorded?.workedFromAt);
  const nowOut = text(recorded?.workedToAt);
  const timeIn = draft.timeIn ?? nowIn ?? planned?.startTime ?? "";
  const timeOut = draft.timeOut ?? nowOut ?? planned?.endTime ?? "";
  const startMinute = parseTimeInput(timeIn);
  const endMinute = parseTimeInput(timeOut);
  // A night shift also takes people who come after midnight.
  const inNextDay =
    startMinute !== null &&
    planned?.endsNextDay === true &&
    startMinute < (parseTimeInput(planned.endTime) ?? 0);
  const outNextDay =
    startMinute !== null &&
    endMinute !== null &&
    (inNextDay || endMinute <= startMinute);
  const known = startMinute !== null && endMinute !== null;
  const from = (startMinute ?? 0) + (inNextDay ? DAY : 0);
  const to = (endMinute ?? 0) + (outNextDay ? DAY : 0);
  const at = (instant: number) => minuteOf(instant, day.date, timezone);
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
  if (known) {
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
  const isNew = timeIn !== nowIn || timeOut !== nowOut;
  return {
    timeIn,
    timeOut,
    outNextDay,
    ready: known && isNew,
    ...(startMinute === null || timeIn === text(recorded?.clockInAt)
      ? {}
      : { start: { minute: startMinute, nextDay: inNextDay } }),
    ...(endMinute === null || timeOut === text(recorded?.clockOutAt)
      ? {}
      : { end: { minute: endMinute, nextDay: outNextDay } }),
    marks,
  };
}

/** `17:00`, or `05:00` with a word that it is the next day. */
export const fixText = (fix: Pick<Fix, "timeIn" | "timeOut">): string =>
  `${clockText(parseTimeInput(fix.timeIn) ?? 0)}–${clockText(parseTimeInput(fix.timeOut) ?? 0)}`;
