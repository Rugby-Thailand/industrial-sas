"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { isoWeekday } from "../../../../convex/model/hr/calendar";
import { addDays, narrowWeekday, weekdayName } from "../format";
import { daysBetween } from "./dayLine";
import { addMonths } from "./months";

export interface MonthDay {
  /** The day in words: its date and what happened. */
  readonly label: string;
  readonly mark?: ReactNode;
  /** A day off is written lighter. */
  readonly quiet?: boolean;
}

/** The last day of a month (`2026-12`). */
export const monthEnd = (month: string): string =>
  addDays(`${addMonths(month, 1)}-01`, -1);

/** Weeks from Monday; null for the days before the first and after the last. */
function weeksOf(
  first: string,
  last: string,
): readonly (readonly (string | null)[])[] {
  const before = isoWeekday(first) - 1;
  const days = daysBetween(first, last) + 1;
  return Array.from({ length: Math.ceil((before + days) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_day, index) => {
      const number = week * 7 + index - before;
      return number < 0 || number >= days ? null : addDays(first, number);
    }),
  );
}

const STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/** A month, or the days of a period that does not follow the months. */
type Shown =
  { readonly month: string } | { readonly from: string; readonly to: string };

/**
 * A month with one small picture a day. Days in `days` can be opened; the
 * others only keep their place. One day takes the Tab key, arrows move on.
 */
export function MonthGrid({
  today,
  locale,
  label,
  days,
  selected,
  onSelect,
  className,
  ...shown
}: Shown & {
  readonly today: string;
  readonly locale: string;
  readonly label: string;
  readonly days: ReadonlyMap<string, MonthDay>;
  readonly selected: string | null;
  readonly onSelect: (date: string) => void;
  readonly className?: string;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const { from: first, to: last } =
    "month" in shown
      ? { from: `${shown.month}-01`, to: monthEnd(shown.month) }
      : shown;
  const stop =
    selected !== null && days.has(selected)
      ? selected
      : [...days.keys()].at(-1);
  const move = (event: KeyboardEvent, from: string) => {
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    let next = addDays(from, step);
    // Over a day that cannot be opened, to the next one that can.
    while (next >= first && next <= last && !days.has(next))
      next = addDays(next, step);
    if (!days.has(next)) return;
    onSelect(next);
    grid.current?.querySelector<HTMLElement>(`[data-date="${next}"]`)?.focus();
  };
  return (
    <div
      ref={grid}
      role="grid"
      aria-label={label}
      className={cn("space-y-0.5", className)}
    >
      <div role="row" className="grid grid-cols-7">
        {[1, 2, 3, 4, 5, 6, 7].map((weekday) => (
          <span
            key={weekday}
            role="columnheader"
            aria-label={weekdayName(weekday, locale)}
            className="text-center text-xs leading-6 text-muted"
          >
            {narrowWeekday(weekday, locale)}
          </span>
        ))}
      </div>
      {weeksOf(first, last).map((week, index) => (
        <div key={index} role="row" className="grid grid-cols-7">
          {week.map((date, place) => {
            const day = date === null ? undefined : days.get(date);
            const chosen = date !== null && date === selected;
            const number =
              date === null ? null : (
                <>
                  <span
                    aria-hidden={day === undefined ? undefined : true}
                    className={cn(
                      "text-[0.9375rem] leading-6 tabular-nums",
                      date === today && "font-semibold text-link",
                    )}
                  >
                    {Number(date.slice(8))}
                  </span>
                  <span
                    aria-hidden="true"
                    className="flex h-4 items-center justify-center"
                  >
                    {day?.mark}
                  </span>
                </>
              );
            return (
              <div
                key={date ?? place}
                role="gridcell"
                aria-selected={day === undefined ? undefined : chosen}
                className="min-w-0"
              >
                {date === null ? null : day === undefined ? (
                  <span className="flex min-h-11 flex-col items-center justify-center text-muted/60">
                    {number}
                  </span>
                ) : (
                  <button
                    type="button"
                    data-date={date}
                    aria-label={day.label}
                    aria-current={date === today ? "date" : undefined}
                    tabIndex={date === stop ? 0 : -1}
                    onClick={() => onSelect(date)}
                    onKeyDown={(event) => move(event, date)}
                    className={cn(
                      "flex min-h-11 w-full flex-col items-center justify-center rounded-md focus-ring transition-colors hover:bg-raised",
                      day.quiet === true ? "text-muted" : "text-text",
                      chosen &&
                        "bg-selected font-semibold hover:bg-selected forced-colors:outline-2",
                    )}
                  >
                    {number}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
