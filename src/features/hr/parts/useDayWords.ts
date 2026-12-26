"use client";

import { useLocale, useTranslations } from "next-intl";

import { formatTime, splitMinutes } from "../format";
import { shiftOf, type LineDay } from "./dayLine";

/** A day's line of time in words: spoken for the picture, shown on a tap. */
export function useDayWords(timezone: string) {
  const t = useTranslations("Hr.dayLine");
  const locale = useLocale();
  const time = (instant: number) => formatTime(instant, locale, timezone);
  const minutes = (value: number) => {
    const { hours, minutes: rest } = splitMinutes(value);
    return hours === 0
      ? t("minutes", { minutes: rest })
      : rest === 0
        ? t("hours", { hours })
        : t("hoursMinutes", { hours, minutes: rest });
  };
  return {
    time,
    minutes,
    late: (value: number) => t("late", { time: minutes(value) }),
    exact(day: LineDay): string {
      const shift = shiftOf(day);
      const working = day.chips.includes("WORKING");
      return [
        shift === null
          ? t("noShift")
          : t("shift", { start: shift.startTime, end: shift.endTime }),
        ...(day.startAt === null
          ? []
          : [
              t("in", { time: time(day.startAt) }),
              ...((day.lateMinutes ?? 0) > 0
                ? [t("late", { time: minutes(day.lateMinutes ?? 0) })]
                : []),
              ...(day.endAt !== null
                ? [t("out", { time: time(day.endAt) })]
                : working
                  ? []
                  : [t("noOut")]),
            ]),
      ].join(" · ");
    },
  };
}
