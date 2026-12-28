"use client";

import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { useFloorLanguage } from "@/i18n/FloorLanguage";

const FORMS = {
  weekday: { weekday: "short" },
  date: { day: "numeric" },
  month: { month: "short" },
  short: { weekday: "short", day: "numeric" },
  full: { weekday: "short", day: "numeric", month: "short" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

/** A delivery day in the few forms the job pages write it. */
export function useDayWords() {
  const { language } = useFloorLanguage();
  const weekday = useBusinessDateText(FORMS.weekday);
  const date = useBusinessDateText(FORMS.date);
  const month = useBusinessDateText(FORMS.month);
  const short = useBusinessDateText(FORMS.short);
  const full = useBusinessDateText(FORMS.full);
  if (language === null) return { weekday, date, month, short, full };
  /** The address stays Thai, so its own dates would be too. */
  const spoken = (form: keyof typeof FORMS) => (day: string) =>
    new Intl.DateTimeFormat([`${language}-u-nu-latn`, "th"], {
      ...FORMS[form],
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
  return {
    weekday: spoken("weekday"),
    date: spoken("date"),
    month: spoken("month"),
    short: spoken("short"),
    full: spoken("full"),
  };
}
