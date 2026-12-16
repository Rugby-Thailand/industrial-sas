"use client";

import { ChartColumn, Table2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { OptionButton } from "../FilterSheet";
import type { ZONE_BAR_FILL } from "./mapScale";

/**
 * Charts follow the dataviz rules (docs/design/colors.md): one data blue for
 * any single series, teal for a second, the ramp only for ordered buckets,
 * thin bars with a rounded data end, and hover and focus tooltips that only
 * repeat what the table view also shows.
 */

export interface TableView {
  readonly caption: string;
  readonly columns: readonly { label: string; numeric?: boolean }[];
  readonly rows: readonly {
    readonly id: string;
    readonly cells: readonly ReactNode[];
  }[];
}

interface ChartView {
  readonly asTable: boolean;
  /** A chart joins its card's switch while it is on screen. */
  readonly join: () => () => void;
}
const ChartViewContext = createContext<ChartView | null>(null);
/** Wraps a card's charts, so they follow its switch. */
export const ChartViewScope = ChartViewContext.Provider;

/**
 * A card's one Chart / Table switch for every chart in it. `toggle` is null
 * until a chart is on screen (loading and empty states have none).
 */
export function useChartView() {
  const [asTable, setAsTable] = useState(false);
  const [charts, setCharts] = useState(0);
  const join = useCallback(() => {
    setCharts((count) => count + 1);
    return () => setCharts((count) => count - 1);
  }, []);
  const view = useMemo(() => ({ asTable, join }), [asTable, join]);
  return {
    view,
    toggle:
      charts > 0 ? (
        <ChartToggle asTable={asTable} onChange={setAsTable} />
      ) : null,
  };
}

/** Chart and Table icons, each saying whether it is shown; 16 px apart, so their tap areas just meet. */
function ChartToggle({
  asTable,
  onChange,
}: {
  readonly asTable: boolean;
  readonly onChange: (asTable: boolean) => void;
}) {
  const t = useTranslations("InventoryDashboard.chart");
  return (
    <span role="group" aria-label={t("view")} className="flex gap-4">
      <OptionButton
        pressed={!asTable}
        label={t("chart")}
        onClick={() => onChange(false)}
      >
        <ChartColumn aria-hidden />
      </OptionButton>
      <OptionButton
        pressed={asTable}
        label={t("table")}
        onClick={() => onChange(true)}
      >
        <Table2 aria-hidden />
      </OptionButton>
    </span>
  );
}

/**
 * A chart and its table view, which holds every value. Inside a widget card
 * the card header switches them; elsewhere the switch sits above. A sheet
 * opened from a card covers its header, so it resets the scope with
 * `<ChartViewScope value={null}>`.
 */
export function ChartFrame({
  table,
  children,
}: {
  readonly table: TableView;
  readonly children: ReactNode;
}) {
  const card = useContext(ChartViewContext);
  const [own, setOwn] = useState(false);
  const join = card?.join;
  useEffect(() => join?.(), [join]);
  const asTable = card ? card.asTable : own;
  return (
    <div className="space-y-2">
      {card ? null : (
        <div className="flex justify-end">
          <ChartToggle asTable={own} onChange={setOwn} />
        </div>
      )}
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
  /**
   * The bar's fill: `bg-data-1` (the default) for a ranked list, where the
   * length shows the amount. Ordered buckets take a `RAMP` step and space
   * takes `ZONE_BAR_FILL`; never shade a bar by its own value.
   */
  readonly fill?:
    | "bg-data-1"
    | (typeof RAMP)[number]
    | (typeof ZONE_BAR_FILL)[number]
    | undefined;
  /** Status marker beside the label, never colour alone. */
  readonly marker?: ReactNode;
}

/**
 * The ramp, light to dark, for ordered buckets only (age bands, days late).
 * Each step names its label ink.
 */
export const RAMP = [
  "bg-ramp-1 text-ramp-1-contrast",
  "bg-ramp-2 text-ramp-2-contrast",
  "bg-ramp-3 text-ramp-3-contrast",
  "bg-ramp-4 text-ramp-4-contrast",
] as const;

/**
 * Horizontal bars from one baseline, scaled to the largest value (or `max`,
 * the largest of a whole list shown a page at a time). `short` labels
 * ("1–7 days") get a fixed 5.5 rem column, so none is cut off.
 */
export function BarList({
  bars,
  label,
  short = false,
  max: listMax,
}: {
  readonly bars: readonly Bar[];
  readonly label: string;
  readonly short?: boolean;
  readonly max?: number;
}) {
  const max = Math.max(1, listMax ?? 0, ...bars.map((bar) => bar.value));
  return (
    <ul aria-label={label} className="space-y-1.5">
      {bars.map((bar) => (
        <li
          key={bar.id}
          tabIndex={0}
          aria-label={bar.detail}
          className={cn(
            "group relative grid items-center gap-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring",
            short
              ? "grid-cols-[5.5rem_1fr_auto]"
              : "grid-cols-[minmax(0,7rem)_1fr_auto]",
          )}
        >
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted">
            {bar.marker}
            <span className={short ? "whitespace-nowrap" : "truncate"}>
              {bar.label}
            </span>
          </span>
          <span className="h-3 min-w-0">
            <span
              aria-hidden
              className={cn(
                "block h-3 rounded-r-[4px] transition-[box-shadow] group-hover:ring-1 group-hover:ring-ring",
                bar.fill ?? "bg-data-1",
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

export interface Segment {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly valueLabel: string;
  /** 0 (lightest) to 3 (darkest) on the `RAMP`. */
  readonly step: 0 | 1 | 2 | 3;
  /** Status marker in the key, never colour alone. */
  readonly marker?: ReactNode;
}

/**
 * One bar split into ordered parts on the `RAMP`. A part wide enough prints its
 * count; the key under it gives the rest. `label` reads every part.
 */
export function SegmentBar({
  segments,
  label,
}: {
  readonly segments: readonly Segment[];
  readonly label: string;
}) {
  const total = segments.reduce((sum, part) => sum + part.value, 0);
  const printed = (part: Segment) => part.value / Math.max(1, total) >= 0.1;
  return (
    <div>
      <div role="img" aria-label={label} className="flex h-7 gap-0.5">
        {segments
          .filter((part) => part.value > 0)
          .map((part) => (
            <span
              key={part.id}
              className={cn(
                "grid min-w-1 place-items-center overflow-hidden rounded text-xs font-bold tabular-nums",
                RAMP[part.step],
              )}
              style={{ flex: `${part.value} 1 0` }}
            >
              {printed(part) ? part.valueLabel : null}
            </span>
          ))}
      </div>
      <ul
        aria-hidden
        className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-muted"
      >
        {segments.map((part) => (
          <li key={part.id} className="flex items-center gap-1">
            {part.marker}
            <span
              className={cn(
                "size-3 rounded-[3px] border border-border-strong",
                RAMP[part.step],
              )}
            />
            {printed(part) ? part.label : `${part.label} · ${part.valueLabel}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface LineSeries {
  readonly name: string;
  readonly values: readonly number[];
  /** The label beside the last point; the name when left out. */
  readonly end?: string;
}

/** One line or two: a third would need a colour the palette doesn't have. */
export type Lines = readonly [LineSeries] | readonly [LineSeries, LineSeries];

/**
 * Lines take their colour by position: the first `data-1`, the second
 * `data-2`. Text keeps the text colour; the key's stroke says which.
 */
const SERIES = [
  { line: "stroke-data-1", dot: "fill-data-1", key: "bg-data-1" },
  { line: "stroke-data-2", dot: "fill-data-2", key: "bg-data-2" },
] as const;
const seriesColour = (index: number) => SERIES[index as 0 | 1];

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
  readonly series: Lines;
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
                className={seriesColour(index).line}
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
                    className={cn(seriesColour(index).dot, "stroke-surface")}
                    strokeWidth={2}
                  />
                  <text
                    x={x(last) + 8}
                    y={(ends[index] ?? 0) + 3}
                    fontSize={10}
                    fontWeight={600}
                    className="fill-text"
                  >
                    {line.end ?? line.name}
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
            {series.map((line, index) => (
              <div key={line.name} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    "inline-block h-0.5 w-3 rounded",
                    seriesColour(index).key,
                  )}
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
export function LineLegend({ series }: { readonly series: Lines }) {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-muted">
      {series.map((line, index) => (
        <li key={line.name} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              "inline-block h-0.5 w-3.5 rounded",
              seriesColour(index).key,
            )}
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
