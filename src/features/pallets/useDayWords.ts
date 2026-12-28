"use client";

import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { useFloorLanguage } from "@/i18n/FloorLanguage";
import { FLOOR_DAYS } from "@/i18n/floorDays";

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
  const names = FLOOR_DAYS[language];
  const parts = (day: string) => {
    const at = new Date(`${day}T00:00:00Z`);
    return {
      weekday: names.weekdays[at.getUTCDay()] ?? "",
      date: String(at.getUTCDate()),
      month: names.months[at.getUTCMonth()] ?? "",
    };
  };
  return {
    weekday: (day: string) => parts(day).weekday,
    date: (day: string) => parts(day).date,
    month: (day: string) => parts(day).month,
    short: (day: string) => {
      const { weekday, date } = parts(day);
      return `${weekday} ${date}`;
    },
    full: (day: string) => {
      const { weekday, date, month } = parts(day);
      return `${weekday} ${date} ${month}`;
    },
  };
}
