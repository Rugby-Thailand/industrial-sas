import { dateFormat, intlLocale } from "@/lib/dateFormat";

/** A date near today, so the year is not said: `24 ธ.ค.` or `พฤ. 24 ธ.ค.`. */
export const shortDate = (
  date: string,
  locale: string,
  { weekday = false }: { readonly weekday?: boolean } = {},
): string =>
  dateFormat(intlLocale(locale), {
    ...(weekday ? { weekday: "short" as const } : {}),
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
