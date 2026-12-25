/**
 * Shared calendar and clock display formatting. Instants are shown in the
 * organization timezone the server reports; civil business dates (`YYYY-MM-DD`)
 * are calendar labels and are formatted as UTC dates so the browser's zone can
 * never shift their weekday or date.
 */

/** Day first and 24 hours, also in English. */
export const intlLocale = (locale: string) =>
  locale === "th" ? "th-TH" : "en-GB";

const formats = new Map<string, Intl.DateTimeFormat>();
/** A format is slow to make, and a list asks for the same one in every row. */
export function dateFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  const known = formats.get(key) ?? new Intl.DateTimeFormat(locale, options);
  formats.set(key, known);
  return known;
}

export function formatTime(
  instant: number | undefined,
  locale: string,
  timeZone: string,
): string {
  if (instant === undefined) return "";
  return dateFormat(intlLocale(locale), {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(instant);
}

export function formatDateTime(
  instant: number | undefined,
  locale: string,
  timeZone: string,
): string {
  if (instant === undefined) return "";
  return dateFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(instant);
}

/** Business date of an instant in the organization timezone, as `YYYY-MM-DD`. */
export function businessDateIn(instant: number, timeZone: string): string {
  const parts = dateFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  }).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function utcDate(date: string): Date | null {
  const match = DATE.exec(date);
  if (match === null) return null;
  return new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
}

export function formatBusinessDate(
  date: string,
  locale: string,
  options: {
    readonly weekday?: boolean;
    readonly short?: boolean;
    readonly monthOnly?: boolean;
  } = {},
): string {
  const value = utcDate(date);
  if (value === null) return date;
  return dateFormat(intlLocale(locale), {
    ...(options.weekday ? { weekday: options.short ? "short" : "long" } : {}),
    ...(options.monthOnly ? {} : { day: "numeric" as const }),
    month: options.short ? "short" : "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}
