"use client";

import { cn } from "@/lib/utils";
import { addDays, dayNumber } from "../../../../convex/model/hr/calendar";
import { STEP_SWATCH, pctStep } from "./mapScale";

const W = 300;
const H = 64;
const PAD = 6;

/**
 * A zone's daily peak floor use over a window of days: a line under a dashed,
 * labelled full line, then a strip that colours each recorded day with the
 * space map's scale. The chart frame's table view holds every value, so the
 * strip is decoration for sighted readers.
 */
export function ZoneTrend({
  days,
  from,
  windowDays,
  fullPct,
  label,
  fullLabel,
  fromLabel,
  toLabel,
}: {
  readonly days: readonly { readonly date: string; readonly peakPct: number }[];
  /** The window's first day. */
  readonly from: string;
  readonly windowDays: number;
  readonly fullPct: number;
  readonly label: string;
  /** The full line's label ("Full 95%"). */
  readonly fullLabel: string;
  readonly fromLabel: string;
  readonly toLabel: string;
}) {
  const start = dayNumber(from)!;
  const x = (day: number) =>
    PAD + (Math.min(day, windowDays - 1) / (windowDays - 1)) * (W - PAD * 2);
  const y = (pct: number) =>
    PAD + (1 - Math.min(100, Math.max(0, pct)) / 100) * (H - PAD * 2);
  const peaks = new Map(days.map((entry) => [entry.date, entry.peakPct]));
  const points = days
    .map((entry) => ({ day: dayNumber(entry.date)! - start, ...entry }))
    .filter(({ day }) => day >= 0 && day < windowDays);
  const last = points.at(-1);
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          role="img"
          aria-label={label}
          className="block overflow-visible"
        >
          <line
            x1={PAD}
            x2={W - PAD}
            y1={y(fullPct)}
            y2={y(fullPct)}
            className="stroke-muted"
            strokeDasharray="6 4"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            points={points
              .map((point) => `${x(point.day)},${y(point.peakPct)}`)
              .join(" ")}
            fill="none"
            className="stroke-series-1"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          {last ? (
            <circle
              cx={x(last.day)}
              cy={y(last.peakPct)}
              r={3.5}
              className="fill-series-1 stroke-surface"
              strokeWidth={2}
            />
          ) : null}
        </svg>
        {/* HTML, so the label keeps its size at any sheet width. */}
        <span
          className="absolute left-1.5 text-xs leading-none text-muted"
          style={{ top: `calc(${(y(fullPct) / H) * 100}% + 3px)` }}
        >
          {fullLabel}
        </span>
      </div>
      <div aria-hidden className="flex gap-0.5">
        {Array.from({ length: windowDays }, (_, index) => {
          const date = addDays(from, index);
          const peak = peaks.get(date);
          const step = peak === undefined ? null : pctStep(peak, fullPct);
          return (
            <span
              key={date}
              data-step={step ?? undefined}
              className={cn(
                "h-3 min-w-0 flex-1 rounded-[2px]",
                step !== null && [
                  "border border-border-strong",
                  STEP_SWATCH[step],
                ],
              )}
            />
          );
        })}
      </div>
      <div className="flex justify-between text-xs text-muted">
        <span>{fromLabel}</span>
        <span>{toLabel}</span>
      </div>
    </div>
  );
}
