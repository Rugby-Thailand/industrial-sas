/** What a draft sends, and the first thing it still lacks. */
import type { FunctionArgs } from "convex/server";

import type { hrRefs } from "@/lib/convex/hrApi";
import {
  overtimeOf,
  partOfDay,
  type Details,
  type Draft,
  type OwnDay,
  type TimeKind,
} from "./draft";
import { CERTIFICATE_DAYS, needsEvent, takesCertificate } from "./leaveRules";

type LeavePayload = Omit<
  FunctionArgs<typeof hrRefs.submitLeave>,
  "requestId" | "expectedPreviewHash"
>;

/** The shortest reason the server accepts for leave and time fixes. */
export const SHORT_REASON = 3;
/** Stands in for a reason not written yet, so the days can be counted. */
const NO_REASON_YET = "..........";

export function leavePayload(draft: Draft, counting = false): LeavePayload {
  const reason = draft.reason.trim();
  const partial = partOfDay(draft);
  return {
    type: draft.leaveType,
    from: draft.from,
    to: draft.to,
    reason: counting ? NO_REASON_YET : reason,
    ...(partial === undefined ? {} : { partial }),
    ...(draft.evidence === "" ? {} : { evidence: draft.evidence }),
    ...(needsEvent(draft.leaveType) && draft.eventDate !== ""
      ? { eventDate: draft.eventDate }
      : {}),
    ...(draft.files.length === 0
      ? {}
      : { attachmentIds: draft.files.map((file) => file.id) }),
    ...(draft.certificateLater &&
    draft.files.length === 0 &&
    takesCertificate(draft.leaveType)
      ? { certificateLater: true }
      : {}),
  };
}

/** The record of a request engine kind; null while a choice is open. */
export function detailsOf(
  kind: TimeKind,
  draft: Draft,
  day: OwnDay | undefined,
): Details | null {
  const { from, to } = draft;
  if (from === "") return null;
  switch (kind) {
    case "OVERTIME": {
      const time = overtimeOf(draft, day);
      return {
        kind,
        date: from,
        intervals: [
          {
            startTime: time.start,
            endTime: time.end,
            endsNextDay: time.endsNextDay,
            ...(time.startsNextDay ? { startsNextDay: true } : {}),
          },
          ...draft.kept,
        ],
      };
    }
    case "OFFSITE": {
      const hours = partOfDay(draft);
      return {
        kind,
        from,
        to,
        place: draft.place,
        ...(hours === undefined ? {} : { hours }),
        ...(draft.place === "OFFSITE"
          ? { location: draft.location.trim() }
          : {}),
      };
    }
    case "SHIFT_SWAP":
      return { kind, date: from, colleagueEmployeeId: draft.colleague };
    case "SHIFT_CHANGE":
      return { kind, from, to, shiftId: draft.shift };
    case "HOLIDAY_CHANGE":
      return { kind, holidayDate: draft.holiday, substituteDate: from };
    case "LEAVE":
    case "TIME_FIX":
      return null;
  }
}

/** The day the rules count from: a moved holiday has two. */
export const firstDayOf = (
  kind: TimeKind,
  { from, holiday }: Pick<Draft, "from" | "holiday">,
): string =>
  kind === "HOLIDAY_CHANGE" && (holiday === "" || holiday < from)
    ? holiday
    : from;

export type Missing =
  | "days"
  | "day"
  | "newDay"
  | "workday"
  | "time"
  | "timeTooLong"
  | "location"
  | "colleague"
  | "shift"
  | "holiday"
  | "birthDate"
  | "reason"
  | "reasonShort"
  | "certificate"
  | "file";

/** What to fill in next, in the order of the form. */
export function missingOf(
  kind: TimeKind,
  draft: Draft,
  facts: {
    readonly day: OwnDay | undefined;
    readonly fixReady: boolean;
    readonly fixTooLong?: boolean;
    /** Working days of leave, once counted. */
    readonly leaveDays: number;
    readonly reasonRequired: boolean;
    readonly fileRequired: boolean;
  },
): Missing | null {
  const reason = draft.reason.trim();
  if (draft.from === "")
    return kind === "HOLIDAY_CHANGE"
      ? draft.holiday === ""
        ? "holiday"
        : "newDay"
      : kind === "LEAVE" || kind === "OFFSITE" || kind === "SHIFT_CHANGE"
        ? "days"
        : "day";
  switch (kind) {
    case "LEAVE":
      if (needsEvent(draft.leaveType) && draft.eventDate === "")
        return "birthDate";
      if (reason.length < SHORT_REASON) return "reasonShort";
      return draft.leaveType === "SICK" &&
        facts.leaveDays >= CERTIFICATE_DAYS &&
        draft.files.length === 0 &&
        draft.evidence === "" &&
        !draft.certificateLater &&
        reason.length < 10
        ? "certificate"
        : facts.fileRequired &&
            draft.files.length === 0 &&
            draft.evidence === "" &&
            !draft.certificateLater
          ? "file"
          : null;
    case "TIME_FIX":
      if (facts.fixTooLong) return "timeTooLong";
      if (!facts.fixReady) return "time";
      return reason.length < SHORT_REASON ? "reasonShort" : null;
    case "OFFSITE":
      if (draft.place === "OFFSITE" && draft.location.trim() === "")
        return "location";
      break;
    case "SHIFT_SWAP":
      if (draft.colleague === "") return "colleague";
      break;
    case "SHIFT_CHANGE":
      if (draft.shift === "") return "shift";
      break;
    case "HOLIDAY_CHANGE":
      if (draft.holiday === "") return "holiday";
      if (facts.day !== undefined && facts.day.kind !== "WORK")
        return "workday";
      break;
    case "OVERTIME":
      break;
  }
  if (facts.reasonRequired && reason === "") return "reason";
  return facts.fileRequired && draft.files.length === 0 ? "file" : null;
}
