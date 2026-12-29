/** The days of the month view: a calendar month, or a period such as 26–25. */
import {
  inclusiveDayCount,
  isIsoDate,
} from "../../../../convex/model/hr/calendar";
import { addDays } from "../format";
import type { FilterRange } from "../HrFilterRange";
import { monthEnd } from "../parts/MonthGrid";
import { addMonths } from "../parts/months";
import { isWholeMonth } from "../periods/month";

const MAX_DAYS = 31;
const whole = (month: string): FilterRange => ({
  from: `${month}-01`,
  to: monthEnd(month),
});

/** What the address asks for, or else the month of today. */
export function readRange(asked: FilterRange, today: string): FilterRange {
  const { from, to } = asked;
  return isIsoDate(from) &&
    isIsoDate(to) &&
    from <= to &&
    from <= today &&
    inclusiveDayCount(from, to) <= MAX_DAYS
    ? { from, to }
    : whole(today.slice(0, 7));
}

/** The longest range that ends today, for what is still open in it. */
export const lastDays = (today: string): FilterRange => ({
  from: addDays(today, 1 - MAX_DAYS),
  to: today,
});

/** What to put in the address; the month of today needs nothing. */
export function writeRange(range: FilterRange, today: string): FilterRange {
  const now = whole(today.slice(0, 7));
  return range.from === now.from && range.to === now.to
    ? { from: "", to: "" }
    : { from: range.from, to: range.to };
}

export const isMonth = ({ from, to }: FilterRange): boolean =>
  isWholeMonth({ startDate: from, endDate: to });

/**
 * What a choice of days up to today stands for. The days to come cannot be
 * chosen, so the same days again are the whole range, and a month up to today
 * is that month: what is planned for the rest of it belongs to it.
 */
export function chosenRange(
  chosen: FilterRange,
  shown: FilterRange,
  today: string,
): FilterRange {
  const { from, to } = untilToday(shown, today);
  if (chosen.from === from && chosen.to === to) return shown;
  const month = whole(today.slice(0, 7));
  return chosen.from === month.from && chosen.to === today ? month : chosen;
}

/** The same days a month earlier or later, on the last day of a short month. */
export function turnRange(range: FilterRange, step: number): FilterRange {
  const month = (date: string) => addMonths(date.slice(0, 7), step);
  if (isMonth(range)) return whole(month(range.from));
  const move = (date: string) => {
    const end = monthEnd(month(date));
    const moved = `${end.slice(0, 8)}${date.slice(8)}`;
    return moved > end ? end : moved;
  };
  const from = move(range.from);
  const longest = addDays(from, MAX_DAYS - 1);
  const to = move(range.to);
  return { from, to: to > longest ? longest : to };
}

/** Attendance after today does not exist, so it is never asked for. */
export const untilToday = (range: FilterRange, today: string): FilterRange => ({
  from: range.from,
  to: range.to > today ? today : range.to,
});

/** Every date of the range, the ones to come as well. */
export const datesOf = ({ from, to }: FilterRange): readonly string[] =>
  Array.from({ length: inclusiveDayCount(from, to) }, (_, index) =>
    addDays(from, index),
  );
