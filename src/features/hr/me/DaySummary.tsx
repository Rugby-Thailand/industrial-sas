"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { axisOf, dayMarks, shiftOf } from "../parts/dayLine";
import { shortDate } from "../parts/shortDate";
import { TimeAxis, TimeBar } from "../parts/TimeBar";
import { useDayWords } from "../parts/useDayWords";
import { markOf, type MyDay } from "./dayMark";
import { MarkIcon } from "./MarkIcon";
import { useMarkWords } from "./useMarkWords";

/** The times of one day as words, numbers and a bar; `action` is beside them. */
export function DaySummary({
  day,
  timezone,
  action,
}: {
  readonly day: MyDay;
  readonly timezone: string;
  readonly action: ReactNode;
}) {
  const t = useTranslations("Hr.month");
  const locale = useLocale();
  const words = useDayWords(timezone);
  const wordsOf = useMarkWords(timezone);
  const [now] = useState(() => Date.now());
  const mark = markOf(day);
  const marks = dayMarks(day, timezone, now);
  const axis = axisOf(marks);
  const shift = shiftOf(day);
  const title = shortDate(day.date, locale, { weekday: true });
  const facts = [
    ...(shift === null
      ? []
      : [t("shift", { start: shift.startTime, end: shift.endTime })]),
    ...(day.workedMinutes > 0
      ? [t("worked", { time: words.minutes(day.workedMinutes) })]
      : []),
    ...(day.overtimeMinutes > 0
      ? [t("overtime", { time: words.minutes(day.overtimeMinutes) })]
      : []),
  ];
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 text-sm leading-6">
        <h2 className="font-semibold text-text">{title}</h2>
        <p className="flex items-center gap-1.5 text-text">
          {mark === null ? null : <MarkIcon mark={mark} />}
          {wordsOf(day)}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {day.startAt === null ? null : (
          <p className="text-2xl leading-9 font-semibold text-text tabular-nums">
            {words.time(day.startAt)} –{" "}
            {day.endAt !== null
              ? words.time(day.endAt)
              : day.chips.includes("WORKING")
                ? "…"
                : "?"}
          </p>
        )}
        {action}
      </div>
      {marks.length === 0 ? null : (
        <div className="max-w-xl">
          <TimeBar marks={marks} axis={axis} label={words.exact(day)} />
          <TimeAxis axis={axis} />
        </div>
      )}
      {facts.length === 0 ? null : (
        <p className="text-sm leading-6 text-muted">{facts.join(" · ")}</p>
      )}
    </section>
  );
}
