"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * Charts follow the dataviz rules: one hue for magnitude (severity steps get
 * darker, never a new colour), thin bars with a rounded data end, hover and
 * focus tooltips that only repeat what the table view also shows.
 */

export interface TableView {
  readonly caption: string;
  readonly columns: readonly { label: string; numeric?: boolean }[];
  readonly rows: readonly {
    readonly id: string;
    readonly cells: readonly ReactNode[];
  }[];
}

/** A chart with a Chart / Table switch; the table holds every value. */
export function ChartFrame({
  table,
  children,
}: {
  readonly table: TableView;
  readonly children: ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.chart");
  const [asTable, setAsTable] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={asTable}
          onClick={() => setAsTable((value) => !value)}
        >
          {asTable ? t("showChart") : t("showTable")}
        </Button>
      </div>
      {asTable ? (
        <Table>
          <caption className="sr-only">{table.caption}</caption>
          <TableHeader>
            <TableRow>
              {table.columns.map((column) => (
                <TableHead
                  key={column.label}
                  numeric={column.numeric}
                  className="h-auto px-2 py-1.5"
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((row) => (
              <TableRow key={row.id}>
                {row.cells.map((cell, index) => (
                  <TableCell
                    key={table.columns[index]?.label ?? index}
                    numeric={table.columns[index]?.numeric}
                    wrap
                    className="px-2 py-1.5"
                  >
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        children
      )}
    </div>
  );
}

export interface Bar {
  readonly id: string;
  readonly label: ReactNode;
  readonly value: number;
  /** The one number printed at the bar's end. */
  readonly valueLabel: string;
  /** Hover and focus detail; the table view carries it too. */
  readonly detail: string;
  /** 0 (lightest) to 3 (darkest): severity steps of the one hue. */
  readonly step?: 0 | 1 | 2 | 3 | undefined;
  /** Status marker beside the label, never colour alone. */
  readonly marker?: ReactNode;
}

const STEPS = ["bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"] as const;

/** Horizontal bars from one baseline, scaled to the largest value. */
export function BarList({
  bars,
  label,
}: {
  readonly bars: readonly Bar[];
  readonly label: string;
}) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <ul aria-label={label} className="space-y-1.5">
      {bars.map((bar) => (
        <li
          key={bar.id}
          tabIndex={0}
          aria-label={bar.detail}
          className="group relative grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted">
            {bar.marker}
            <span className="truncate">{bar.label}</span>
          </span>
          <span className="h-3 min-w-0">
            <span
              aria-hidden
              className={cn(
                "block h-3 rounded-r-[4px] transition-opacity group-hover:opacity-80",
                STEPS[bar.step ?? 1],
              )}
              style={{
                width: bar.value > 0 ? `${(bar.value / max) * 100}%` : 0,
                minWidth: bar.value > 0 ? 3 : 0,
              }}
            />
          </span>
          <span className="text-right text-xs font-semibold text-text tabular-nums">
            {bar.valueLabel}
          </span>
          <span
            role="tooltip"
            // Kept inside the row (the chart's width) and allowed to wrap, so a
            // long label never runs past a phone screen.
            className="pointer-events-none absolute bottom-full left-0 z-10 mb-1 hidden w-max max-w-full rounded-md border border-border bg-overlay px-2 py-1 text-xs break-words text-text shadow-sm group-hover:block group-focus-visible:block"
          >
            {bar.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface LineSeries {
  readonly name: string;
  readonly values: readonly number[];
  /** A CSS colour for the line and its key; text keeps the text colour. */
  readonly color: string;
}

const W = 330;
const H = 150;
const PAD = { left: 30, right: 56, top: 10, bottom: 22 };

/**
 * Lines over time with a crosshair: pointer or arrow keys pick a position and
 * the tooltip lists every series there. One y-axis, starting at zero.
 */
export function LineChart({
  labels,
  series,
  label,
  format = formatTick,
}: {
  readonly labels: readonly string[];
  readonly series: readonly LineSeries[];
  readonly label: string;
  /** Axis ticks and tooltip values; plain numbers by default. */
  readonly format?: (value: number) => string;
}) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const count = labels.length;
  const max = Math.max(1, ...series.flatMap((line) => line.values));
  const top = niceCeiling(max);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (index: number) =>
    PAD.left + (count <= 1 ? plotW / 2 : (index * plotW) / (count - 1));
  const y = (value: number) => PAD.top + (1 - value / top) * plotH;
  const ticks = [0, top / 2, top];
  const every = Math.max(1, Math.ceil(count / 4));
  const ends = endLabelPositions(
    series.map((line) => y(line.values[count - 1] ?? 0)),
  );
  const pick = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * W;
    const index = Math.round(((px - PAD.left) / plotW) * (count - 1));
    setActive(Math.max(0, Math.min(count - 1, index)));
  };
  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.key === "ArrowLeft" ? -1 : 1;
    setActive((current) =>
      Math.max(0, Math.min(count - 1, (current ?? count - 1) + step)),
    );
  };
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={label}
        aria-describedby={`${id}-tip`}
        tabIndex={0}
        className="overflow-visible rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerMove={(event) =>
          pick(event.clientX, event.currentTarget.getBoundingClientRect())
        }
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={onKey}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-border"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 4}
              y={y(tick) + 3}
              textAnchor="end"
              fontSize={9}
              className="fill-muted tabular-nums"
            >
              {format(tick)}
            </text>
          </g>
        ))}
        {labels.map((text, index) =>
          index % every === 0 || index === count - 1 ? (
            <text
              key={`${text}-${index}`}
              x={x(index)}
              y={H - 6}
              textAnchor="middle"
              fontSize={9}
              className="fill-muted"
            >
              {text}
            </text>
          ) : null,
        )}
        {series.map((line, index) => {
          const last = line.values.length - 1;
          return (
            <g key={line.name}>
              <polyline
                points={line.values
                  .map((value, at) => `${x(at)},${y(value)}`)
                  .join(" ")}
                fill="none"
                stroke={line.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {last >= 0 ? (
                <>
                  <circle
                    cx={x(last)}
                    cy={y(line.values[last]!)}
                    r={4}
                    fill={line.color}
                    className="stroke-surface"
                    strokeWidth={2}
                  />
                  <text
                    x={x(last) + 8}
                    y={(ends[index] ?? 0) + 3}
                    fontSize={10}
                    fontWeight={600}
                    className="fill-text"
                  >
                    {line.name}
                  </text>
                </>
              ) : null}
            </g>
          );
        })}
        {active !== null ? (
          <line
            x1={x(active)}
            x2={x(active)}
            y1={PAD.top}
            y2={H - PAD.bottom}
            className="stroke-muted"
            strokeWidth={1}
          />
        ) : null}
      </svg>
      <div
        id={`${id}-tip`}
        role="status"
        className={cn(
          "pointer-events-none absolute top-0 right-0 max-w-full rounded-md border border-border bg-overlay px-2 py-1 text-xs break-words text-text shadow-sm",
          active === null && "sr-only",
        )}
      >
        {active !== null ? (
          <>
            <div className="text-muted">{labels[active]}</div>
            {series.map((line) => (
              <div key={line.name} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="inline-block h-0.5 w-3 rounded"
                  style={{ background: line.color }}
                />
                <b className="tabular-nums">
                  {format(line.values[active] ?? 0)}
                </b>
                <span className="text-muted">{line.name}</span>
              </div>
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** A legend key per line: a short stroke in the line's colour. */
export function LineLegend({
  series,
}: {
  readonly series: readonly LineSeries[];
}) {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-muted">
      {series.map((line) => (
        <li key={line.name} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block h-0.5 w-3.5 rounded"
            style={{ background: line.color }}
          />
          {line.name}
        </li>
      ))}
    </ul>
  );
}

function niceCeiling(value: number) {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * magnitude >= value) ?? 10;
  return step * magnitude;
}

function formatTick(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** End labels at least 12px apart, so two names never overlap. */
function endLabelPositions(ends: readonly number[]) {
  if (ends.length !== 2) return ends;
  const [a, b] = ends as [number, number];
  if (Math.abs(a - b) >= 12) return ends;
  const middle = (a + b) / 2;
  return a <= b ? [middle - 6, middle + 6] : [middle + 6, middle - 6];
}
