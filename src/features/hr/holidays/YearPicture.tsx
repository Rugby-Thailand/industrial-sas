import { isoWeekday } from "../../../../convex/model/hr/calendar";
import { cn } from "@/lib/utils";

import { monthEnd } from "../parts/MonthGrid";
import { shortMonth } from "../parts/months";

/**
 * The year as twelve small months with a dot a day: holidays filled, days
 * gone by lighter. Only a picture; the list beside it says the same.
 */
export function YearPicture({
  year,
  today,
  dates,
  locale,
  className,
}: {
  readonly year: number;
  readonly today: string;
  readonly dates: ReadonlySet<string>;
  readonly locale: string;
  readonly className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn("grid grid-cols-3 gap-x-5 gap-y-4", className)}
    >
      {Array.from({ length: 12 }, (_, index) => {
        const month = `${year}-${String(index + 1).padStart(2, "0")}`;
        const before = isoWeekday(`${month}-01`) - 1;
        const days = Number(monthEnd(month).slice(8));
        return (
          <div key={month}>
            <p className="mb-1 text-xs leading-4 text-muted">
              {shortMonth(month, locale)}
            </p>
            <svg viewBox="0 0 70 60" className="w-full">
              {Array.from({ length: days }, (_day, at) => {
                const date = `${month}-${String(at + 1).padStart(2, "0")}`;
                const spot = before + at;
                const off = dates.has(date);
                return (
                  <circle
                    key={date}
                    cx={(spot % 7) * 10 + 5}
                    cy={Math.floor(spot / 7) * 10 + 5}
                    r={off ? 4.2 : 1.6}
                    className={cn(
                      off
                        ? "fill-data-1 forced-colors:fill-[CanvasText]"
                        : "fill-data-neutral/60",
                      date < today && "opacity-40",
                      date === today && !off && "fill-text",
                    )}
                  />
                );
              })}
            </svg>
          </div>
        );
      })}
    </div>
  );
}
