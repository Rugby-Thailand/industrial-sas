"use client";

import { useLayoutEffect, useRef } from "react";
import { CircleAlert, TreePalm } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import { isoWeekday } from "../../../../convex/model/hr/calendar";
import { addDays, narrowWeekday, weekdayName } from "../format";
import { shiftOf } from "../parts/dayLine";

/** How tall an ordinary day of eight hours is drawn, of a scale for twelve. */
const FULL_DAY = 480;
const TALLEST = 720;
const HEIGHT = 72;

/** The hours of this week: a bar a day with its hours, and the total. */
export function WeekBars({ today }: { readonly today: string }) {
  const t = useTranslations("Hr.week");
  const locale = useLocale();
  const total = useRef<HTMLSpanElement>(null);
  const monday = addDays(today, 1 - isoWeekday(today));
  const answer = useHrQuery(
    hrRefs.myTime,
    { from: monday, to: today },
    // Nothing here moves with the clock; a punch or a new day runs it again.
    false,
  );
  const value = answer?.ok && answer.value.ok ? answer.value : undefined;
  const worked = value?.totals.workedMinutes;
  useLayoutEffect(() => {
    const element = total.current;
    if (
      !element ||
      !worked ||
      !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches
    )
      return;
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    const end = t("hours", { hours: number.format(worked / 60) });
    const start = performance.now();
    let frame = 0;
    function tick(now: number) {
      const progress = Math.max(0, Math.min(1, (now - start) / 420));
      const eased = 1 - (1 - progress) ** 3;
      if (element && worked) {
        element.textContent =
          progress === 1
            ? end
            : t("hours", { hours: number.format((worked * eased) / 60) });
        if (progress < 1) frame = requestAnimationFrame(tick);
      }
    }
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      element.textContent = end;
    };
  }, [worked, locale, t]);
  if (answer !== undefined && value === undefined) return null;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const hours = (minutes: number) => number.format(minutes / 60);
  const byDate = new Map(value?.days.map((day) => [day.date, day]));
  const scale = Math.max(
    TALLEST,
    ...(value?.days.map((day) => day.workedMinutes) ?? []),
  );
  const columns = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(monday, index);
    const day = byDate.get(date);
    const shift = day ? shiftOf(day) : null;
    const running = date === today && (day?.workedMinutes ?? 0) === 0;
    const problem = day?.chips.some(
      (chip) => chip === "MISSING_END" || chip === "MISSING_RECORD",
    );
    return {
      date,
      name: weekdayName(index + 1, locale),
      letter: narrowWeekday(index + 1, locale),
      minutes: day?.workedMinutes ?? 0,
      leave: day?.chips.includes("LEAVE") ?? false,
      problem: problem ?? false,
      // Today is drawn as planned until its hours are known.
      planned: running && shift !== null ? FULL_DAY : 0,
    };
  });
  const spoken = columns
    .filter((column) => column.minutes > 0 || column.leave || column.problem)
    .map((column) =>
      t(column.minutes > 0 ? "day" : column.leave ? "leave" : "problem", {
        day: column.name,
        hours: hours(column.minutes),
      }),
    )
    .join(" · ");
  return (
    <section aria-label={t("title")} className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-sm leading-6">
        <span className="text-muted">{t("title")}</span>
        {value ? (
          <span
            key={value.totals.workedMinutes}
            ref={total}
            className="font-semibold text-text tabular-nums"
          >
            {t("hours", { hours: hours(value.totals.workedMinutes) })}
          </span>
        ) : (
          <Skeleton aria-hidden="true" className="h-4 w-14" />
        )}
      </div>
      <div
        role="img"
        aria-label={spoken === "" ? t("none") : spoken}
        className="flex items-end justify-between"
      >
        {columns.map((column, index) => (
          <span
            key={column.date}
            data-day={column.date}
            className="flex w-9 flex-col items-center gap-0.5 text-xs leading-5 text-muted tabular-nums"
          >
            {column.minutes > 0 ? (
              <span className="text-text">{hours(column.minutes)}</span>
            ) : column.leave ? (
              <TreePalm className="mb-1 size-4 text-pending" />
            ) : column.problem ? (
              <CircleAlert className="mb-1 size-4 text-danger" />
            ) : null}
            <span
              className={cn(
                "w-4 rounded-t-[4px]",
                column.minutes > 0 && "week-bar",
                column.minutes > 0
                  ? "bg-data-1 forced-colors:bg-[CanvasText]"
                  : column.planned > 0
                    ? "bg-data-track forced-colors:border"
                    : "bg-border",
              )}
              style={{
                animationDelay: `${index * 24}ms`,
                height: Math.max(
                  2,
                  ((column.minutes || column.planned) / scale) * HEIGHT,
                ),
              }}
            />
            <span
              className={cn(column.date === today && "font-semibold text-text")}
            >
              {column.letter}
            </span>
          </span>
        ))}
      </div>
    </section>
  );
}
