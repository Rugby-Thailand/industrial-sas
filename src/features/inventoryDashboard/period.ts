/**
 * The page's period: the linked one when it has started, else the month that
 * holds today. Labels are calendar dates (`YYYY-MM-DD`), formatted as UTC so
 * the browser's own zone never moves them.
 */
import {
  canStepForward,
  periodBounds,
  periodContaining,
  resolvePeriod,
  stepPeriod,
  type DashboardPeriod,
  type ResolvedPeriod,
} from "../../../convex/model/dashboard/period";

export { canStepForward, stepPeriod, type DashboardPeriod };

export interface PagePeriod {
  readonly period: DashboardPeriod;
  readonly resolved: ResolvedPeriod;
}

const intlLocale = (locale: string) => (locale === "th" ? "th-TH" : "en-GB");
const utc = (date: string) => new Date(`${date}T00:00:00Z`);

/** The linked period once it has started and resolves; otherwise this month. */
export function pagePeriod(
  linked: DashboardPeriod | null,
  today: string,
  cutoffDay: number,
): PagePeriod {
  if (linked) {
    const resolved = resolvePeriod(linked, cutoffDay, today);
    if (resolved.ok) return { period: linked, resolved: resolved.value };
  }
  const period = periodContaining("month", today, cutoffDay);
  const resolved = resolvePeriod(period, cutoffDay, today);
  if (!resolved.ok) throw new RangeError("Today has no dashboard period");
  return { period, resolved: resolved.value };
}

/** "12 Dec" or, outside today's year, "12 Dec 2025". */
export function formatDay(date: string, locale: string, today?: string) {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    ...(today && today.slice(0, 4) === date.slice(0, 4)
      ? {}
      : { year: "numeric" as const }),
    timeZone: "UTC",
  }).format(utc(date));
}

export function formatDateRange(
  from: string,
  to: string,
  locale: string,
  today: string,
) {
  const sameYear =
    from.slice(0, 4) === today.slice(0, 4) &&
    to.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" as const }),
    timeZone: "UTC",
  }).formatRange(utc(from), utc(to));
}

function formatMonth(
  year: number,
  month: number,
  locale: string,
  style: "long" | "short" = "long",
) {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    month: style,
    // Thai writes a short month with a two-digit year: "ธ.ค. 69".
    year: style === "short" && locale === "th" ? "2-digit" : "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/**
 * The period's own name: a month, or the dates a cycle or range covers.
 * `short` months ("Dec 2026", "ธ.ค. 69") fit the toolbar chip.
 */
export function periodName(
  period: DashboardPeriod,
  cutoffDay: number,
  locale: string,
  today: string,
  style: "long" | "short" = "long",
) {
  if (period.mode === "month")
    return formatMonth(period.year, period.month, locale, style);
  const bounds = periodBounds(period, cutoffDay);
  return bounds ? formatDateRange(bounds.from, bounds.to, locale, today) : "";
}
