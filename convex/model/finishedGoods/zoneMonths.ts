/**
 * The monthly zone rollup (`storageZoneMonthlyOccupancy`): one row per zone
 * per business month holding that month's daily floor use, so a dashboard
 * read takes one row per zone per month instead of one per zone per day.
 *
 * A row keeps each day's peak and end-of-day share (slot `n` is day `n + 1`;
 * null when the zone has no daily row that day), not a "full days" counter.
 * `zoneFullPct` is a warehouse setting that can change, so readers count full
 * days against the current setting when they read: a changed setting
 * re-counts every stored day, and a day whose row changes several times
 * (crossing the threshold and back) counts by its peak, as
 * `storageZoneDailyOccupancy` and the zone list always have.
 */
import { addDays, dayNumber, type IsoDate } from "../hr/calendar";
import type { ZoneDay } from "./dailyHistory";

/** A business month, `YYYY-MM`. */
export type MonthKey = string;

export interface ZoneMonthSlots {
  /** Each day's peak floor use (0–100); null: no row that day. */
  readonly peakPcts: readonly (number | null)[];
  /** Each day's last (end-of-day) floor use. */
  readonly lastPcts: readonly (number | null)[];
}

export interface ZoneMonth extends ZoneMonthSlots {
  readonly month: MonthKey;
}

/** One recorded day of a zone. */
export interface ZoneDayValue {
  readonly date: IsoDate;
  readonly peakPct: number;
  readonly lastPct: number;
}

export const monthOf = (date: IsoDate): MonthKey => date.slice(0, 7);

export function daysInMonth(month: MonthKey) {
  const [year, value] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, value, 0)).getUTCDate();
}

/** Every month from `from` through `to`, oldest first; none when `to` is earlier. */
export function monthsBetween(from: IsoDate, to: IsoDate): MonthKey[] {
  if (dayNumber(from) === null || dayNumber(to) === null || to < from)
    return [];
  const months: MonthKey[] = [];
  let [year, month] = from.split("-").map(Number) as [number, number];
  const last = monthOf(to);
  for (;;) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    months.push(key);
    if (key >= last) return months;
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
}

const empty = (month: MonthKey): ZoneMonthSlots => {
  const slots = Array.from({ length: daysInMonth(month) }, () => null);
  return { peakPcts: slots, lastPcts: [...slots] };
};

/**
 * The month's slots with these days set to their rows' values (each day
 * replaced, never added to: a row rewritten several times in a day ends as
 * its last write). Days of other months are ignored.
 */
export function withDays(
  month: MonthKey,
  current: ZoneMonthSlots | null,
  days: readonly { readonly date: IsoDate; readonly day: ZoneDay }[],
): ZoneMonthSlots {
  const base = current ?? empty(month);
  const length = daysInMonth(month);
  const peakPcts = Array.from({ length }, (_, i) => base.peakPcts[i] ?? null);
  const lastPcts = Array.from({ length }, (_, i) => base.lastPcts[i] ?? null);
  for (const { date, day } of days) {
    if (monthOf(date) !== month) continue;
    const index = Number(date.slice(8, 10)) - 1;
    peakPcts[index] = day.peakPct;
    lastPcts[index] = day.lastPct;
  }
  return { peakPcts, lastPcts };
}

export const sameSlots = (a: ZoneMonthSlots, b: ZoneMonthSlots) =>
  a.peakPcts.length === b.peakPcts.length &&
  a.peakPcts.every((value, i) => value === b.peakPcts[i]) &&
  a.lastPcts.every((value, i) => value === b.lastPcts[i]);

/** A zone's recorded days from `from` through `to`, oldest first. */
export function recordedDays(
  rows: readonly ZoneMonth[],
  from: IsoDate,
  to: IsoDate,
): ZoneDayValue[] {
  const days: ZoneDayValue[] = [];
  for (const row of [...rows].sort((a, b) => a.month.localeCompare(b.month)))
    row.peakPcts.forEach((peakPct, index) => {
      const lastPct = row.lastPcts[index];
      if (peakPct === null || lastPct === null || lastPct === undefined) return;
      const date = `${row.month}-${String(index + 1).padStart(2, "0")}`;
      if (date >= from && date <= to) days.push({ date, peakPct, lastPct });
    });
  return days;
}

/** Days at or above the threshold (by the day's peak), out of the recorded days. */
export function fullDays(days: readonly ZoneDayValue[], fullPct: number) {
  return days.filter((day) => day.peakPct >= fullPct).length;
}

/** The `days` dates ending on `to`, oldest first. */
export const windowStart = (to: IsoDate, days: number) => addDays(to, 1 - days);
