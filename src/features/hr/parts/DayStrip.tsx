import { cn } from "@/lib/utils";

import { addDays, narrowWeekday } from "../format";
import { daysBetween } from "./dayLine";

const WEEK = 7;

/** A week shows the days asked for; a longer time is said as a number. */
export const fitsWeek = (from: string, to: string): boolean =>
  daysBetween(from, to) < WEEK;

/** Seven days from the first one, with the days asked for filled in. */
export function DayStrip({
  from,
  dates,
  locale,
  label,
  className,
}: {
  readonly from: string;
  readonly dates: readonly string[];
  readonly locale: string;
  /** The whole picture in words. */
  readonly label: string;
  readonly className?: string;
}) {
  const asked = new Set(dates);
  return (
    <span
      role="img"
      aria-label={label}
      className={cn("grid max-w-44 grid-cols-7 gap-0.5", className)}
    >
      {Array.from({ length: WEEK }, (_, index) => {
        const date = addDays(from, index);
        // 1 January 2024 was a Monday.
        const weekday =
          (((daysBetween("2024-01-01", date) % WEEK) + WEEK) % WEEK) + 1;
        const on = asked.has(date);
        return (
          <span
            key={date}
            data-asked={on || undefined}
            className="flex flex-col items-center gap-0.5"
          >
            <span
              className={cn(
                "text-[0.6875rem] leading-4",
                on ? "font-semibold text-text" : "text-muted",
              )}
            >
              {narrowWeekday(weekday, locale)}
            </span>
            <span
              className={cn(
                "h-3 w-full rounded-[3px]",
                on
                  ? "bg-data-1 forced-colors:bg-[CanvasText]"
                  : "bg-data-track forced-colors:border forced-colors:border-[GrayText]",
              )}
            />
          </span>
        );
      })}
    </span>
  );
}
