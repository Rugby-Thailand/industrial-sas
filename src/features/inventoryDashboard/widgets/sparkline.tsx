"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useCollapsible } from "@/components/ui/CollapsibleSection";
import type { OccupancyStep } from "@/features/storageLayouts";
import { cn } from "@/lib/utils";
import {
  ChartFrame,
  LineLegend,
  type LineSeries,
  type TableView,
} from "./charts";
import { STEP_SWATCH } from "./mapScale";
import { useCardTitle, usePhone } from "./parts";

/**
 * A point of a small line: `x` in days (or points) from the line's start,
 * `pct` its value on the 0–`max` scale (a share, 0–100, by default).
 */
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
 * full line, keyed under the plot when given a label), a dashed projection
 * from the last point, and a strip that colours each day with the space
 * map's scale. Its values are also in a table view beside it (`ChartFrame`),
 * so the strip is decoration for sighted readers. `max` rescales it for
 * counts; `second` adds a line in the second series colour. Phrasing
 * elements only, so it can sit inside a button (`SmallTrend`).
 */
export function Sparkline({
  points,
  second,
  max = 100,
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
  readonly second?: readonly SparkPoint[] | undefined;
  /** The top of the scale. */
  readonly max?: number | undefined;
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
  /** Its name; without one it is decoration, hidden from assistive tech. */
  readonly label?: string | undefined;
}) {
  const x = (value: number) =>
    PAD + (xMax > 0 ? Math.min(1, value / xMax) : 0) * (W - PAD * 2);
  const y = (pct: number) =>
    PAD + (1 - Math.min(max, Math.max(0, pct)) / max) * (H - PAD * 2);
  const last = points.at(-1);
  const secondLast = second?.at(-1);
  // The full line's key sits under the plot, so it never hides the line.
  const key =
    threshold !== undefined && thresholdLabel ? (
      <span className="flex items-center gap-1">
        <span
          aria-hidden
          className="w-4 border-t-[1.5px] border-dashed border-muted"
        />
        {thresholdLabel}
      </span>
    ) : null;
  return (
    <span className="block space-y-1.5">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role={label ? "img" : undefined}
        aria-label={label || undefined}
        aria-hidden={label ? undefined : true}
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
        {second && second.length > 1 ? (
          <polyline
            points={second
              .map((point) => `${x(point.x)},${y(point.pct)}`)
              .join(" ")}
            fill="none"
            className="stroke-series-2"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {secondLast ? (
          <circle
            cx={x(secondLast.x)}
            cy={y(secondLast.pct)}
            r={3.5}
            className="fill-series-2 stroke-surface"
            strokeWidth={2}
          />
        ) : null}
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
      {strip ? (
        <span aria-hidden className="flex gap-0.5">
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
        </span>
      ) : null}
      {axis || key ? (
        <span className="flex items-center justify-between gap-2 text-xs text-muted">
          <span>{axis?.from}</span>
          {key}
          <span>{axis?.to}</span>
        </span>
      ) : null}
    </span>
  );
}

/**
 * A trend's one or two lines as a small line in the series colours, scaled
 * to their largest value: the phone's first look, inside `SmallTrend`'s
 * toggle (which names it), so it has no name of its own.
 */
export function SeriesSparkline({
  series,
}: {
  readonly series: readonly { readonly values: readonly number[] }[];
}) {
  const [first, second] = series.map((line) =>
    line.values.map((value, x) => ({ x, pct: value })),
  );
  return (
    <Sparkline
      points={first ?? []}
      second={second}
      max={Math.max(1, ...series.flatMap((line) => line.values))}
      xMax={Math.max(0, (first?.length ?? 1) - 1)}
    />
  );
}

/**
 * A trend card's chart, with its table view (`ChartFrame`). On a phone the
 * chart starts as a small line, which a tap expands to the full chart in
 * place (no foreground, so no Back step) and folds again: one toggle with
 * `aria-expanded`, named with the card's title. Its state sits above the
 * frame, so the card's Chart / Table switch keeps it. From `sm` up the full
 * chart shows as before.
 */
export function SmallTrend({
  series,
  table,
  legend = false,
  endLabel,
  children,
}: {
  readonly series: readonly LineSeries[];
  readonly table: TableView;
  /** Key the lines under the chart (a single line's end label names it). */
  readonly legend?: boolean;
  /** Beside the small line's last point: its own value ("latest 12.7%"). */
  readonly endLabel?: string;
  /** The full chart. */
  readonly children: ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.trend");
  const title = useCardTitle();
  const phone = usePhone();
  const { open, panelId, toggle } = useCollapsible();
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <ChartFrame table={table}>
      {phone ? (
        <div className="space-y-2">
          <button
            {...toggle}
            // The visible end label is part of the name.
            aria-label={
              open || !endLabel
                ? t(open ? "hideLabel" : "showLabel", { title })
                : `${t("showLabel", { title })}, ${endLabel}`
            }
            className={cn(
              "w-full rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
              open && "flex min-h-touch items-center justify-end",
            )}
          >
            {open ? null : endLabel ? (
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <SeriesSparkline series={series} />
                </span>
                <span className="shrink-0 text-xs font-semibold text-text tabular-nums">
                  {endLabel}
                </span>
              </span>
            ) : (
              <SeriesSparkline series={series} />
            )}
            <span className="flex min-h-8 items-center justify-end gap-1 text-xs font-semibold text-link">
              {t(open ? "hide" : "show")}
              <Chevron aria-hidden className="size-4" />
            </span>
          </button>
          {open ? <div id={panelId}>{children}</div> : null}
        </div>
      ) : (
        children
      )}
      {legend ? <LineLegend series={series} /> : null}
    </ChartFrame>
  );
}
