import { dateFormat, intlLocale } from "@/lib/dateFormat";

const at = (date: string) => new Date(`${date}T00:00:00Z`);

/** "08:00–17:00". */
export const hoursText = (hours: {
  readonly startTime: string;
  readonly endTime: string;
}) => `${hours.startTime}–${hours.endTime}`;

/** A day inside a week that already shows its year: "จันทร์ 28 ธ.ค.". */
export const dayText = (
  date: string,
  locale: string,
  length: "long" | "short" = "short",
) =>
  dateFormat(intlLocale(locale), {
    weekday: length,
    day: "numeric",
    month: length,
    timeZone: "UTC",
  }).format(at(date));

const plainDay = (date: string, locale: string, month: boolean) =>
  dateFormat(intlLocale(locale), {
    day: "numeric",
    ...(month ? { month: "short" as const } : {}),
    timeZone: "UTC",
  }).format(at(date));

/** "28 ธ.ค. – 3 ม.ค.", or "21 – 27 ธ.ค." inside one month. */
export const weekText = (from: string, to: string, locale: string) =>
  `${plainDay(from, locale, from.slice(0, 7) !== to.slice(0, 7))} – ${plainDay(to, locale, true)}`;

export const monthText = (month: string, locale: string) =>
  dateFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(
    at(`${month}-01`),
  );
