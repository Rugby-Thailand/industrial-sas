"use client";

/** A point of a share-of-floor line: `x` in days from the line's start. */
export interface SparkPoint {
  readonly x: number;
  readonly pct: number;
}

const W = 300;
const H = 64;
const PAD = 6;

/**
 * A small 0–100% line over days, with an optional threshold (the full line)
 * and a dashed projection from the last point. Its values are also in a
 * table view beside it (`ChartFrame`).
 */
export function Sparkline({
  points,
  xMax,
  threshold,
  thresholdLabel,
  projection,
  label,
}: {
  readonly points: readonly SparkPoint[];
  readonly xMax: number;
  readonly threshold?: number | undefined;
  readonly thresholdLabel?: string | undefined;
  readonly projection?:
    { readonly from: SparkPoint; readonly to: SparkPoint } | undefined;
  readonly label: string;
}) {
  const x = (value: number) =>
    PAD + (xMax > 0 ? Math.min(1, value / xMax) : 0) * (W - PAD * 2);
  const y = (pct: number) =>
    PAD + (1 - Math.min(100, Math.max(0, pct)) / 100) * (H - PAD * 2);
  const last = points.at(-1);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={label}
      className="overflow-visible"
    >
      {threshold !== undefined ? (
        <>
          <line
            x1={PAD}
            x2={W - PAD}
            y1={y(threshold)}
            y2={y(threshold)}
            className="stroke-danger"
            strokeDasharray="3 3"
            strokeWidth={1}
          />
          {thresholdLabel ? (
            <text
              x={W - PAD}
              y={y(threshold) + 11}
              textAnchor="end"
              fontSize={9}
              className="fill-muted"
            >
              {thresholdLabel}
            </text>
          ) : null}
        </>
      ) : null}
      <polyline
        points={points
          .map((point) => `${x(point.x)},${y(point.pct)}`)
          .join(" ")}
        fill="none"
        className="stroke-chart-4"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {last ? (
        <circle
          cx={x(last.x)}
          cy={y(last.pct)}
          r={3.5}
          className="fill-chart-4 stroke-surface"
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
  );
}
