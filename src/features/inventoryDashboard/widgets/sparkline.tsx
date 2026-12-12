"use client";

import type { OccupancyStep } from "@/features/storageLayouts";
import { cn } from "@/lib/utils";
import { STEP_SWATCH } from "./mapScale";

/** A point of a share-of-floor line: `x` in days from the line's start. */
export interface SparkPoint {
  readonly x: number;
  readonly pct: number;
}

const W = 300;
const H = 64;
const PAD = 6;

/** Runs of points one day apart, so a day with no record leaves a gap. */
function runsOf(points: readonly SparkPoint[]) {
  const runs: SparkPoint[][] = [];
  for (const point of points) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run && last && point.x - last.x <= 1) run.push(point);
    else runs.push([point]);
  }
  return runs;
}

/**
 * A small 0–100% line over days, with an optional dashed reference line (the
 * full line, labelled when given a label), a dashed projection from the last
 * point, and a strip that colours each day with the space map's scale. Its
 * values are also in a table view beside it (`ChartFrame`), so the strip is
 * decoration for sighted readers.
 */
export function Sparkline({
  points,
  xMax,
  threshold,
  thresholdLabel,
  projection,
  splitAtGaps = false,
  strip,
  axis,
  label,
}: {
  readonly points: readonly SparkPoint[];
  readonly xMax: number;
  readonly threshold?: number | undefined;
  readonly thresholdLabel?: string | undefined;
  readonly projection?:
    { readonly from: SparkPoint; readonly to: SparkPoint } | undefined;
  /** Break the line where a day is missing instead of joining across it. */
  readonly splitAtGaps?: boolean | undefined;
  /** One step per day from x = 0; null for a day with no record. */
  readonly strip?: readonly (OccupancyStep | null)[] | undefined;
  /** Labels under the line's start and end. */
  readonly axis?: { readonly from: string; readonly to: string } | undefined;
  readonly label: string;
}) {
  const x = (value: number) =>
    PAD + (xMax > 0 ? Math.min(1, value / xMax) : 0) * (W - PAD * 2);
  const y = (pct: number) =>
    PAD + (1 - Math.min(100, Math.max(0, pct)) / 100) * (H - PAD * 2);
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
          {threshold !== undefined ? (
            <line
              x1={PAD}
              x2={W - PAD}
              y1={y(threshold)}
              y2={y(threshold)}
              className="stroke-muted"
              strokeDasharray="6 4"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          {(splitAtGaps ? runsOf(points) : [points]).map((run) =>
            run.length > 1 ? (
              <polyline
                key={run[0]!.x}
                points={run
                  .map((point) => `${x(point.x)},${y(point.pct)}`)
                  .join(" ")}
                fill="none"
                className="stroke-series-1"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : run[0] && run[0] !== last ? (
              <circle
                key={run[0].x}
                cx={x(run[0].x)}
                cy={y(run[0].pct)}
                r={1.75}
                className="fill-series-1"
              />
            ) : null,
          )}
          {last ? (
            <circle
              cx={x(last.x)}
              cy={y(last.pct)}
              r={3.5}
              className="fill-series-1 stroke-surface"
              strokeWidth={2}
            />
          ) : null}
          {projection ? (
            <>
              <line
                x1={x(projection.from.x)}
                y1={y(projection.from.pct)}
                x2={x(projection.to.x)}
                y2={y(projection.to.pct)}
                className="stroke-badge-warning"
                strokeDasharray="4 4"
                strokeWidth={2}
              />
              <circle
                cx={x(projection.to.x)}
                cy={y(projection.to.pct)}
                r={3.5}
                className="fill-badge-warning stroke-surface"
                strokeWidth={2}
              />
            </>
          ) : null}
        </svg>
        {threshold !== undefined && thresholdLabel ? (
          // HTML, so the label keeps its size at any width, on a backing the
          // line passes behind.
          <span
            className="absolute left-1.5 rounded-sm bg-popover/90 px-1 text-xs leading-4 text-muted"
            style={{ top: `calc(${(y(threshold) / H) * 100}% + 2px)` }}
          >
            {thresholdLabel}
          </span>
        ) : null}
      </div>
      {strip ? (
        <div aria-hidden className="flex gap-0.5">
          {strip.map((step, day) => (
            <span
              key={day}
              data-step={step ?? undefined}
              className={cn(
                "h-3 min-w-0 flex-1 rounded-[2px]",
                step !== null && [
                  "border border-border-strong",
                  STEP_SWATCH[step],
                ],
              )}
            />
          ))}
        </div>
      ) : null}
      {axis ? (
        <div className="flex justify-between text-xs text-muted">
          <span>{axis.from}</span>
          <span>{axis.to}</span>
        </div>
      ) : null}
    </div>
  );
}
