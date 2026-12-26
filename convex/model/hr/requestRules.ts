/** Catalogue rules a request must meet, and the events it raises. Pure. */
import { addDays, dayNumber, isoWeekday, parseLocalTime } from "./calendar";

export const REQUEST_EVENTS = [
  "SUBMITTED",
  "STEP_APPROVED",
  "APPROVED",
  "RETURNED",
  "REJECTED",
  "WITHDRAWN",
  "CANCELLATION_REQUESTED",
  "CANCELLATION_REFUSED",
  "CANCELLED",
] as const;
export type RequestEvent = (typeof REQUEST_EVENTS)[number];

export interface RequestRules {
  readonly minAdvanceDays?: number | undefined;
  readonly maxBackdateDays?: number | undefined;
  readonly minMinutes?: number | undefined;
  readonly maxPerDay?: number | undefined;
  readonly maxPerWeek?: number | undefined;
  readonly maxPerMonth?: number | undefined;
  readonly gender?: "MALE" | "FEMALE" | undefined;
  readonly reasonRequired: boolean;
  readonly attachmentRequired: boolean;
}

export interface TimeRange {
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
  readonly startsNextDay?: boolean;
}
/** Length in minutes, or null for a malformed, empty or over-a-day range. */
export function rangeMinutes(range: TimeRange): number | null {
  const start = parseLocalTime(range.startTime);
  const end = parseLocalTime(range.endTime);
  if (start === null || end === null) return null;
  const minutes =
    end -
    start +
    (range.endsNextDay ? 1440 : 0) -
    (range.startsNextDay === true ? 1440 : 0);
  return minutes > 0 && minutes <= 1440 ? minutes : null;
}

/** Hours asked for, when the kind has any. */
export function minutesAsked(details: {
  readonly kind: string;
  readonly hours?: TimeRange | undefined;
  readonly intervals?: readonly TimeRange[];
}): number | undefined {
  const ranges =
    details.intervals ?? (details.hours === undefined ? null : [details.hours]);
  return ranges?.reduce((sum, range) => sum + (rangeMinutes(range) ?? 0), 0);
}

/** Monday to Sunday of the date, and its calendar month. */
export function limitWindows(date: string) {
  const monday = addDays(date, 1 - isoWeekday(date));
  return {
    maxPerDay: [date, date],
    maxPerWeek: [monday, addDays(monday, 6)],
    maxPerMonth: [`${date.slice(0, 7)}-01`, `${date.slice(0, 7)}-31`],
  } as const;
}
export type LimitField = keyof ReturnType<typeof limitWindows>;

/** The first rule the request breaks, as a refusal code and field. */
export function ruleViolation(
  rules: RequestRules,
  input: {
    readonly fromDate: string;
    readonly today: string;
    /** Hours requested; absent for whole days and money. */
    readonly minutes?: number | undefined;
    readonly gender?: string | undefined;
    readonly hasReason: boolean;
    readonly hasAttachment: boolean;
    /** Live requests whose first date falls in each window. */
    readonly counts: Readonly<Record<LimitField, number>>;
    /** HR entering a request for someone is not bound by notice limits. */
    readonly onBehalf: boolean;
  },
): { readonly code: string; readonly field?: string } | null {
  if (rules.reasonRequired && !input.hasReason)
    return { code: "REASON_REQUIRED", field: "reason" };
  if (rules.attachmentRequired && !input.hasAttachment)
    return { code: "REQUEST_ATTACHMENT_REQUIRED", field: "attachmentIds" };
  if (rules.gender !== undefined && rules.gender !== input.gender)
    return { code: "REQUEST_GENDER_NOT_ELIGIBLE" };
  if (
    rules.minMinutes !== undefined &&
    input.minutes !== undefined &&
    input.minutes < rules.minMinutes
  )
    return { code: "REQUEST_TOO_SHORT", field: "details" };
  if (!input.onBehalf) {
    const ahead = dayNumber(input.fromDate)! - dayNumber(input.today)!;
    if (
      rules.minAdvanceDays !== undefined &&
      rules.minAdvanceDays > 0 &&
      ahead < rules.minAdvanceDays
    )
      return { code: "REQUEST_NOTICE_REQUIRED", field: "fromDate" };
    if (rules.maxBackdateDays !== undefined && -ahead > rules.maxBackdateDays)
      return { code: "REQUEST_TOO_LATE", field: "fromDate" };
  }
  for (const field of ["maxPerDay", "maxPerWeek", "maxPerMonth"] as const)
    if (rules[field] !== undefined && input.counts[field] >= rules[field])
      return { code: "REQUEST_LIMIT_REACHED", field };
  return null;
}
