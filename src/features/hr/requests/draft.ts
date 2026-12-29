/** What somebody is asking for, before it is sent. */
import type { FunctionArgs } from "convex/server";

import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import type { LeaveType } from "../../../../convex/model/hr/policy";
import type { TimeRange } from "../../../../convex/model/hr/requestRules";
import { typedOvertime } from "../../../../convex/model/hr/typedTime";
import { parseTimeInput } from "../format";
import type { UploadedFile } from "../parts/useUploads";
import type { MyRequest, RequestKind } from "./look";

type OwnDays = Extract<RefValue<typeof hrRefs.ownDays>, { readonly ok: true }>;
export type OwnDay = OwnDays["items"][number];
export type WorkDay = Extract<OwnDay, { readonly kind: "WORK" }>;
/** Kinds that share the record and the command of the request engine. */
export type EngineKind = Exclude<RequestKind, "LEAVE" | "TIME_FIX">;
export type Details = FunctionArgs<typeof hrRefs.submitRequest>["details"];

/** In the order of the picker, with the name each has in the address. */
export const FORM_KINDS = [
  ["LEAVE", "leave"],
  ["TIME_FIX", "fix"],
  ["OVERTIME", "ot"],
  ["OFFSITE", "site"],
  ["SHIFT_SWAP", "swap"],
  ["SHIFT_CHANGE", "shift"],
  ["HOLIDAY_CHANGE", "holiday"],
  ["EXPENSE", "expense"],
  ["ADVANCE", "advance"],
] as const satisfies readonly (readonly [RequestKind, string])[];
export type FormKind = (typeof FORM_KINDS)[number][0];
/** Kinds about money have a form without days. */
export type MoneyKind = "EXPENSE" | "ADVANCE";
export type TimeKind = Exclude<FormKind, MoneyKind>;
export const isMoney = (kind: FormKind): kind is MoneyKind =>
  kind === "EXPENSE" || kind === "ADVANCE";
export const kindOf = (name: string | null): FormKind | undefined =>
  FORM_KINDS.find(([, address]) => address === name)?.[0];
export const addressOf = (kind: FormKind): string =>
  FORM_KINDS.find(([found]) => found === kind)![1];

export interface Draft {
  /** Empty while no day is chosen. */
  readonly from: string;
  readonly to: string;
  readonly leaveType: LeaveType;
  readonly eventDate: string;
  /** Written proof of an older request; the form asks for files instead. */
  readonly evidence: string;
  readonly certificateLater: boolean;
  /** Null as long as nobody changed the time the form suggests. */
  readonly timeIn: string | null;
  readonly timeOut: string | null;
  readonly otStart: string | null;
  readonly otMinutes: number;
  /**
   * Hours a request that was sent back has and this form does not ask for:
   * the part of the one day away, or overtime after the first. They stay
   * until they are taken out.
   */
  readonly kept: readonly TimeRange[];
  readonly place: "OFFSITE" | "HOME";
  readonly location: string;
  readonly colleague: string;
  readonly shift: string;
  readonly holiday: string;
  readonly reason: string;
  readonly files: readonly UploadedFile[];
}

export const EMPTY: Draft = {
  from: "",
  to: "",
  leaveType: "ANNUAL",
  eventDate: "",
  evidence: "",
  certificateLater: false,
  timeIn: null,
  timeOut: null,
  otStart: null,
  otMinutes: 120,
  kept: [],
  place: "OFFSITE",
  location: "",
  colleague: "",
  shift: "",
  holiday: "",
  reason: "",
  files: [],
};

/** Several days in one request. Hours, a swap and a fix are about one day. */
export const takesRange = (kind: TimeKind): boolean =>
  kind === "LEAVE" || kind === "OFFSITE" || kind === "SHIFT_CHANGE";

/**
 * Entered work worth asking about before it is thrown away. A day is one tap;
 * a colleague, a shift or how long is a choice somebody thought about.
 */
export const hasWork = (draft: Draft): boolean =>
  draft.reason.trim() !== "" ||
  draft.files.length > 0 ||
  draft.location.trim() !== "" ||
  draft.timeIn !== null ||
  draft.timeOut !== null ||
  draft.otStart !== null ||
  draft.eventDate !== "" ||
  draft.colleague !== "" ||
  draft.shift !== "" ||
  draft.holiday !== "" ||
  draft.otMinutes !== EMPTY.otMinutes;

/**
 * Another kind keeps the reason, the files and the days. A time fix is about
 * days gone by, so its days do not carry over.
 */
export function carried(draft: Draft, from: TimeKind, to: TimeKind): Draft {
  const days =
    (from === "TIME_FIX") === (to === "TIME_FIX")
      ? { from: draft.from, to: takesRange(to) ? draft.to : draft.from }
      : { from: "", to: "" };
  return {
    ...draft,
    ...days,
    timeIn: null,
    timeOut: null,
    otStart: null,
    kept: [],
    colleague: "",
  };
}

export const clockText = (minutes: number): string => {
  const inDay = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(inDay / 60)).padStart(2, "0")}:${String(inDay % 60).padStart(2, "0")}`;
};

/**
 * Overtime starts when the shift ends, or ends when a night shift starts. A
 * typed start goes to the nearer end of the shift: 05:00 after a night shift
 * is the next morning.
 */
export function overtimeOf(
  draft: Pick<Draft, "otStart" | "otMinutes">,
  day: OwnDay | undefined,
): {
  readonly start: string;
  readonly end: string;
  readonly endsNextDay: boolean;
  readonly startsNextDay?: true;
} {
  const suggested =
    day?.kind !== "WORK"
      ? "08:00"
      : day.endsNextDay
        ? clockText((parseTimeInput(day.startTime) ?? 0) - draft.otMinutes)
        : day.endTime;
  const start = draft.otStart ?? suggested;
  const from = typedOvertime(
    parseTimeInput(start) ?? 0,
    draft.otMinutes,
    day?.kind === "WORK"
      ? {
          from: parseTimeInput(day.startTime) ?? 0,
          to: (parseTimeInput(day.endTime) ?? 0) + (day.endsNextDay ? 1440 : 0),
        }
      : null,
  );
  const end = from + draft.otMinutes;
  return {
    start,
    end: clockText(end),
    endsNextDay: end >= 1440,
    ...(from >= 1440 ? { startsNextDay: true } : {}),
  };
}

/** The part of the day away. Several days are whole days. */
export const partOfDay = ({
  from,
  to,
  kept,
}: Pick<Draft, "from" | "to" | "kept">): TimeRange | undefined =>
  from === to ? kept[0] : undefined;

/** Without what the server adds to it. */
const rangeOf = (range: TimeRange): TimeRange => ({
  startTime: range.startTime,
  endTime: range.endTime,
  endsNextDay: range.endsNextDay,
});

/** The draft of a request that was sent back, to correct and send again. */
export function draftOf(
  item: MyRequest,
  toTime: (at: number) => string,
): Draft {
  const base = {
    ...EMPTY,
    from: item.from,
    to: item.to,
    reason: item.reason,
  };
  if (item.source === "LEAVE")
    return {
      ...base,
      leaveType: item.leaveType,
      eventDate: item.eventDate ?? "",
      evidence: item.evidence ?? "",
      certificateLater: item.certificateLater,
      kept: item.partial === undefined ? [] : [rangeOf(item.partial)],
      files: item.files ?? [],
    };
  if (item.source === "CORRECTION")
    return {
      ...base,
      timeIn: toTime(item.startAt),
      timeOut: toTime(item.endAt),
    };
  const { details } = item;
  const sent = { ...base, files: item.files ?? [] };
  switch (details.kind) {
    case "OVERTIME": {
      const [first, ...kept] = details.intervals;
      if (first === undefined) return sent;
      return {
        ...sent,
        kept,
        otStart: first.startTime,
        otMinutes:
          (parseTimeInput(first.endTime) ?? 0) -
          (parseTimeInput(first.startTime) ?? 0) +
          (first.endsNextDay ? 1440 : 0) -
          (first.startsNextDay ? 1440 : 0),
      };
    }
    case "OFFSITE":
      return {
        ...sent,
        place: details.place,
        location: details.location ?? "",
        kept: details.hours === undefined ? [] : [rangeOf(details.hours)],
      };
    case "SHIFT_SWAP":
      return { ...sent, colleague: details.colleagueEmployeeId };
    case "SHIFT_CHANGE":
      return { ...sent, shift: details.shiftId };
    case "HOLIDAY_CHANGE":
      return {
        ...sent,
        from: details.substituteDate,
        to: details.substituteDate,
        holiday: details.holidayDate,
      };
    default:
      return sent;
  }
}
