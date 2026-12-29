import { cn } from "@/lib/utils";

import { isoWeekday } from "../../../../convex/model/hr/calendar";
import type { DayMark } from "../me/dayMark";

/** Shape and pattern as well as colour, so a mark is told apart without it. */
const LOOK: Readonly<Record<DayMark, string>> = {
  FIX: "h-4 rounded-[2px] bg-[repeating-linear-gradient(135deg,var(--token-danger)_0_2px,transparent_2px_4px)] inset-ring inset-ring-danger forced-colors:border",
  WAITING:
    "h-4 rounded-[2px] inset-ring-[1.5px] inset-ring-pending forced-colors:border",
  ABSENT: "h-4 rounded-[2px] bg-danger forced-colors:bg-[CanvasText]",
  LATE: "h-2.5 rounded-[2px] bg-warning forced-colors:bg-[Highlight]",
  EARLY:
    "h-2.5 rounded-[2px] inset-ring-[1.5px] inset-ring-warning forced-colors:border",
  LEAVE:
    "h-4 rounded-[2px] bg-[repeating-linear-gradient(135deg,var(--token-pending)_0_1.5px,transparent_1.5px_4px)] inset-ring inset-ring-pending forced-colors:border forced-colors:border-dashed",
  HOLIDAY: "size-1 rounded-full bg-pending forced-colors:bg-[CanvasText]",
  FINE: "size-1 rounded-full bg-success forced-colors:bg-[CanvasText]",
};

export const startsWeek = (date: string): boolean => isoWeekday(date) === 1;

/** Thin columns for the days, wider apart between weeks. */
const columns = (dates: readonly string[]) => ({
  gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))`,
});

/** A month in one line: what is out of the ordinary stands up. */
export function MonthStrip({
  dates,
  markOn,
  dimmed,
  className,
}: {
  readonly dates: readonly string[];
  readonly markOn: (date: string) => DayMark | null;
  /** Days that are not what the list is filtered by. */
  readonly dimmed: (date: string) => boolean;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid h-5 items-center", className)}
      style={columns(dates)}
    >
      {dates.map((date, index) => {
        const mark = markOn(date);
        const small = mark === "FINE" || mark === "HOLIDAY";
        return (
          <span
            key={date}
            data-date={date}
            data-mark={mark ?? undefined}
            className={cn(
              "flex h-5 items-center justify-center px-px",
              index > 0 && startsWeek(date) && "border-l border-border",
              mark !== null && dimmed(date) && "opacity-30",
            )}
          >
            {mark === null ? null : (
              <span className={cn(!small && "w-full max-w-3", LOOK[mark])} />
            )}
          </span>
        );
      })}
    </span>
  );
}

/** The date of each Monday above a column of strips. */
export function StripDates({
  dates,
  className,
}: {
  readonly dates: readonly string[];
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid text-[0.6875rem] leading-4 text-muted tabular-nums",
        className,
      )}
      style={columns(dates)}
    >
      {dates.map((date, index) => (
        <span key={date} className="w-0 whitespace-nowrap">
          {/* The first week is named unless its number would touch the next. */}
          {(startsWeek(date) && index < dates.length - 1) ||
          (index === 0 && !dates.slice(1, 3).some(startsWeek))
            ? Number(date.slice(8))
            : null}
        </span>
      ))}
    </span>
  );
}
