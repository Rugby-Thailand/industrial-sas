import { dateFormat, intlLocale } from "@/lib/dateFormat";

/** The month `count` months after `month` (`2026-12`). */
export function addMonths(month: string, count: number): string {
  const at = new Date(`${month}-01T00:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + count);
  return at.toISOString().slice(0, 7);
}

/** A month near today, so the year is not said: `ม.ค.`. */
export const shortMonth = (month: string, locale: string): string =>
  dateFormat(intlLocale(locale), { month: "short", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
