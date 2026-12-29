"use client";

import { ChevronLeft, ChevronRight, CircleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";

import { isoWeekday } from "../../../../convex/model/hr/calendar";
import { addDays, narrowWeekday } from "../format";
import { shortDate } from "../parts/shortDate";
import type { OwnDay } from "./draft";

export const STRIP_DAYS = 14;

/**
 * A recorded day that lacks a time and still takes a fix. Today is one once its
 * shift is over and nobody clocked in, as the month of My time says it.
 */
export const lacksTime = (
  day: OwnDay | undefined,
  today: string,
  now: number,
): boolean =>
  day?.kind === "WORK" &&
  (day.date < today ||
    (day.date === today && day.endAt <= now && day.clockInAt === undefined)) &&
  !day.leave &&
  day.noFix === null &&
  (day.workedFromAt === undefined || day.workedToAt === undefined);

/** The next choice after a tap: a day, then the last day, then start again. */
export function nextRange(
  chosen: { readonly from: string; readonly to: string },
  date: string,
  range: boolean,
): { readonly from: string; readonly to: string } {
  const { from, to } = chosen;
  if (!range || from === "" || from !== to) return { from: date, to: date };
  if (date === from) return { from: "", to: "" };
  return date < from ? { from: date, to: from } : { from, to: date };
}

/**
 * Two weeks of the person's own days, one tap each. A day off is underlined
 * with dots and lighter, so somebody sees what a range really costs.
 */
export function DayStrip({
  start,
  days,
  today,
  now,
  from,
  to,
  range,
  past,
  disabled,
  onStart,
  onChange,
}: {
  /** The first day shown. */
  readonly start: string;
  readonly days: ReadonlyMap<string, OwnDay>;
  readonly today: string;
  /** When the form was opened. */
  readonly now: number;
  readonly from: string;
  readonly to: string;
  readonly range: boolean;
  /** Only days up to today, for a time fix. */
  readonly past: boolean;
  readonly disabled: boolean;
  readonly onStart: (start: string) => void;
  readonly onChange: (chosen: {
    readonly from: string;
    readonly to: string;
  }) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const locale = useLocale();
  const dates = Array.from({ length: STRIP_DAYS }, (_, index) =>
    addDays(start, index),
  );
  const last = dates[STRIP_DAYS - 1]!;
  const spoken = (date: string, day: OwnDay | undefined) =>
    [
      shortDate(date, locale, { weekday: true }),
      day?.kind === "HOLIDAY"
        ? (day.holidayName ?? t("holiday"))
        : day?.kind === "OFF" || day?.kind === "NONE"
          ? t("dayOff")
          : null,
      day !== undefined && "leave" in day && day.leave ? t("onLeave") : null,
      past && lacksTime(day, today, now) ? t("lacksTime") : null,
    ]
      .filter((word) => word !== null)
      .join(" · ");
  const step = (delta: number) => onStart(addDays(start, delta * STRIP_DAYS));
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm leading-6 text-muted" aria-live="polite">
          {shortDate(start, locale)} – {shortDate(last, locale)}
        </p>
        <span className="flex">
          <IconButton
            type="button"
            variant="ghost"
            label={t("earlier")}
            disabled={disabled}
            onClick={() => step(-1)}
          >
            <ChevronLeft aria-hidden="true" />
          </IconButton>
          <IconButton
            type="button"
            variant="ghost"
            label={t("later")}
            disabled={disabled || (past && last >= today)}
            onClick={() => step(1)}
          >
            <ChevronRight aria-hidden="true" />
          </IconButton>
        </span>
      </div>
      <div
        role="group"
        aria-label={t("days")}
        className="grid grid-cols-7 gap-[3px] sm:grid-cols-[repeat(14,minmax(0,1fr))]"
      >
        {dates.map((date, index) => {
          const day = days.get(date);
          const off = day !== undefined && day.kind !== "WORK";
          const chosen = from !== "" && from <= date && date <= to;
          const leave = day !== undefined && "leave" in day && day.leave;
          return (
            <button
              key={date}
              type="button"
              aria-pressed={chosen}
              aria-label={spoken(date, day)}
              title={day?.kind === "HOLIDAY" ? day.holidayName : undefined}
              disabled={disabled || (past && date > today)}
              onClick={() => onChange(nextRange({ from, to }, date, range))}
              className={cn(
                "relative flex min-h-10 flex-col items-center justify-center rounded-md text-xs leading-[1.4] text-muted focus-ring transition-colors disabled:cursor-not-allowed disabled:text-muted/45 forced-colors:aria-pressed:outline-2",
                chosen
                  ? off
                    ? "bg-selected text-link"
                    : "bg-primary text-primary-foreground"
                  : "enabled:hover:bg-raised",
              )}
            >
              {/* Two rows of seven share the names above the first. */}
              <span
                aria-hidden="true"
                className={cn(index >= 7 && "max-sm:hidden")}
              >
                {narrowWeekday(isoWeekday(date), locale)}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "relative text-[0.9375rem] leading-6 tabular-nums",
                  off
                    ? "underline decoration-dotted decoration-1 underline-offset-[3px]"
                    : "font-semibold",
                  !chosen && !off && "text-text",
                  !chosen && past && date > today && "text-muted/45",
                )}
              >
                {Number(date.slice(8))}
                {past && lacksTime(day, today, now) ? (
                  <CircleAlert
                    className={cn(
                      "absolute top-1/2 left-full ml-px size-3 -translate-y-1/2",
                      chosen ? "text-current" : "text-danger",
                    )}
                  />
                ) : null}
              </span>
              {leave ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 size-1.5 rounded-full bg-pending"
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The first day of the two weeks that hold `date`, counted from `base`. */
export const stripStart = (base: string, date: string): string => {
  const days = Math.round((Date.parse(date) - Date.parse(base)) / 86_400_000);
  return addDays(base, Math.floor(days / STRIP_DAYS) * STRIP_DAYS);
};
