import { addDays } from "../format";

/** One workplace's period, as the period list returns it. */
export interface PeriodItem {
  readonly id: string;
  readonly siteId: string;
  readonly siteCode: string;
  readonly siteName: string;
  readonly siteActive: boolean;
  readonly startDate: string;
  readonly endDate: string;
  readonly status: "DRAFT" | "CLOSING" | "CLOSED";
  readonly draftVersion: number;
  readonly latestClosedVersion: number;
}

/** The workplaces that close the same dates. */
export interface PeriodMonth {
  readonly key: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly periods: readonly PeriodItem[];
}

/** Periods with the same dates, newest first, workplaces by code. */
export function groupMonths(
  items: readonly PeriodItem[],
): readonly PeriodMonth[] {
  const groups = new Map<string, PeriodItem[]>();
  for (const item of items) {
    const key = `${item.startDate}_${item.endDate}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups]
    .map(([key, periods]) => ({
      key,
      startDate: periods[0]!.startDate,
      endDate: periods[0]!.endDate,
      periods: periods.sort((a, b) => a.siteCode.localeCompare(b.siteCode)),
    }))
    .sort(
      (a, b) =>
        b.startDate.localeCompare(a.startDate) ||
        b.endDate.localeCompare(a.endDate),
    );
}

/**
 * What the page opens on: the oldest month that has ended and is not closed,
 * since that one is waited for; else the newest that has work left; else the
 * newest.
 */
export function monthToShow(
  months: readonly PeriodMonth[],
  today: string | undefined,
): PeriodMonth | undefined {
  const open = months.filter((month) =>
    month.periods.some((period) => period.status !== "CLOSED"),
  );
  const ended = open.filter(
    (month) => today !== undefined && month.endDate < today,
  );
  return ended.at(-1) ?? open.at(-1) ?? months[0];
}

/**
 * The workplace to look at first: one whose closing was started and waits for
 * somebody, since its attendance is locked meanwhile; else one still to close.
 */
export const placeToShow = (month: PeriodMonth): PeriodItem =>
  month.periods.find((period) => period.status === "CLOSING") ??
  month.periods.find((period) => period.status !== "CLOSED") ??
  month.periods[0]!;

const formats = new Map<string, Intl.DateTimeFormat>();

function format(locale: string, options: Intl.DateTimeFormatOptions) {
  const key = `${locale}:${JSON.stringify(options)}`;
  let known = formats.get(key);
  if (!known) {
    known = new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
      ...options,
      timeZone: "UTC",
    });
    formats.set(key, known);
  }
  return known;
}

const utc = (date: string) => new Date(`${date}T00:00:00Z`);

export const isWholeMonth = ({
  startDate,
  endDate,
}: {
  readonly startDate: string;
  readonly endDate: string;
}): boolean =>
  startDate.endsWith("-01") &&
  endDate.startsWith(startDate.slice(0, 8)) &&
  addDays(endDate, 1).endsWith("-01");

/**
 * A period by its name: “ธันวาคม” for a whole calendar month, else its dates.
 * The year follows only when the period is about a year old, so the twelve
 * months people work with stay one word.
 */
export function periodName(
  dates: { readonly startDate: string; readonly endDate: string },
  locale: string,
  today: string | undefined,
): string {
  const { startDate, endDate } = dates;
  const recent =
    today !== undefined && startDate > addDays(today, -330).slice(0, 8);
  const year = recent ? {} : { year: "numeric" as const };
  if (isWholeMonth(dates))
    return format(locale, { month: "long", ...year }).format(utc(startDate));
  return format(locale, {
    day: "numeric",
    month: "short",
    ...year,
  }).formatRange(utc(startDate), utc(endDate));
}

/** “25 ธ.ค.”: a day inside a period whose name is already on the page. */
export const dayInPeriod = (date: string, locale: string) =>
  format(locale, { day: "numeric", month: "short" }).format(utc(date));
