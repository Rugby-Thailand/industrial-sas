import {
  compareDates,
  inclusiveDayCount,
} from "../../../convex/model/hr/calendar";

import { addDays } from "./format";

/**
 * Pure review date helpers, kept apart from the Review and Leave review
 * screens so a list that only needs the dates (Approvals) does not load
 * either whole screen.
 */

const DEFAULT_DAYS = 14;

/**
 * The default two-week window, moved back to contain an earlier linked
 * date. A future linked date keeps the default window: the queue never
 * lists the future, and `from` must not pass `to` (the day itself still
 * opens through its own detail query).
 */
export function rangeFor(today: string, date: string | undefined) {
  const from = addDays(today, -(DEFAULT_DAYS - 1));
  if (
    date === undefined ||
    compareDates(date, today) > 0 ||
    compareDates(from, date) <= 0
  )
    return { from, to: today };
  const end = addDays(date, DEFAULT_DAYS - 1);
  return { from: date, to: compareDates(end, today) > 0 ? today : end };
}

/** Whole days from `today` until `from`; negative once it has started. */
export function daysUntil(today: string, from: string): number {
  return compareDates(from, today) >= 0
    ? inclusiveDayCount(today, from) - 1
    : -(inclusiveDayCount(from, today) - 1);
}
