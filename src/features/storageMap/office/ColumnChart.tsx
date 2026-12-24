"use client";

import { ChartColumn, Table2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/SectionHeader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { niceTop } from "./reporting";

export interface Column {
  readonly id: string;
  /** Short, for the axis. */
  readonly label: string;
  /** In full, for the figures under the pointer and in the table. */
  readonly name: string;
}
export interface Series {
  readonly name: string;
  readonly values: readonly number[];
}

/** The first series has the first data colour, the second the second. */
const FILLS = ["bg-data-1", "bg-data-2"] as const;
/** More labels than this run into each other on a phone. */
const MOST_LABELS = 6;

/**
 * Columns over time with one axis from zero, and the same figures as a table.
 * Pointer, finger or arrow keys pick a column and say what it stands for.
 */
export function ColumnChart({
  title,
  head,
  columns,
  series,
  say,
  cell = say,
}: {
  readonly title: string;
  /** What the columns are, such as "Month", for the table. */
  readonly head: string;
  readonly columns: readonly Column[];
  readonly series: readonly [Series] | readonly [Series, Series];
  /** A figure in words. */
  readonly say: (value: number) => string;
  /** In the table, where the title already names the unit. */
  readonly cell?: (value: number) => string;
}) {
  const t = useTranslations("StockOffice.chart");
  const id = useId();
  const [asTable, setAsTable] = useState(false);
  return (
    <section aria-labelledby={id} className="space-y-2">
      <SectionHeader
        id={id}
        level={3}
        title={title}
        actions={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setAsTable(!asTable)}
          >
            {asTable ? (
              <ChartColumn aria-hidden="true" />
            ) : (
              <Table2 aria-hidden="true" />
            )}
            {t(asTable ? "chart" : "table")}
          </Button>
        }
      />
      {asTable ? (
        <div className="overflow-hidden rounded-lg border border-border">
          <Table aria-labelledby={id}>
            <TableHeader>
              <TableRow>
                <TableHead>{head}</TableHead>
                {series.map(({ name }) => (
                  <TableHead key={name} numeric>
                    {name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {columns.map((column, i) => (
                <TableRow key={column.id}>
                  <TableCell>{column.name}</TableCell>
                  {series.map(({ name, values }) => (
                    <TableCell key={name} numeric>
                      {cell(values[i] ?? 0)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Plot title={title} columns={columns} series={series} say={say} />
      )}
    </section>
  );
}

function Plot({
  title,
  columns,
  series,
  say,
}: Pick<
  Parameters<typeof ColumnChart>[0],
  "title" | "columns" | "series" | "say"
>) {
  const t = useTranslations("StockOffice.chart");
  const format = useFormatter();
  const [active, setActive] = useState<number | null>(null);
  const top = niceTop(Math.max(0, ...series.flatMap(({ values }) => values)));
  const last = columns.length - 1;
  const every = Math.ceil(columns.length / MOST_LABELS);
  const onKeyDown = (event: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, (active ?? last + 1) + by)));
  };
  const picked = active === null ? undefined : columns[active];
  const figures = (i: number) =>
    series
      .map(({ name, values }) =>
        series.length > 1
          ? `${name} ${say(values[i] ?? 0)}`
          : say(values[i] ?? 0),
      )
      .join(" · ");
  return (
    <div className="space-y-1">
      {series.length > 1 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {series.map(({ name }, i) => (
            <li key={name} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn("size-2.5 rounded-[2px]", FILLS[i])}
              />
              {name}
            </li>
          ))}
        </ul>
      ) : null}
      {/* One line above the columns: nothing covers them on a phone. */}
      <p role="status" className="min-h-8 text-xs leading-4 text-text">
        {picked && active !== null ? (
          <>
            <span className="block text-muted">{picked.name}</span>
            <span className="tabular-nums">{figures(active)}</span>
          </>
        ) : (
          <span className="text-muted">{t("how")}</span>
        )}
      </p>
      <div
        role="img"
        aria-label={t("label", { title })}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        onPointerLeave={(event) => {
          // A finger that lifts leaves the figures it asked for.
          if (event.pointerType === "mouse") setActive(null);
        }}
        className="flex h-40 gap-2 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <div className="flex flex-col justify-between pb-5 text-right text-[0.6875rem] leading-none text-muted tabular-nums">
          {[top, top / 2, 0].map((tick) => (
            <span key={tick}>
              {format.number(tick, {
                notation: "compact",
                maximumFractionDigits: 1,
              })}
            </span>
          ))}
        </div>
        <div className="relative flex min-w-0 flex-1">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-[0.34rem] bottom-[1.6rem] flex flex-col justify-between"
          >
            {[0, 1, 2].map((line) => (
              <span
                key={line}
                className={cn(
                  "border-t",
                  line === 2 ? "border-border-strong" : "border-border",
                )}
              />
            ))}
          </div>
          {columns.map((column, i) => (
            <div
              key={column.id}
              onPointerEnter={() => setActive(i)}
              onPointerDown={() => setActive(i)}
              className={cn(
                "relative flex min-w-0 flex-1 flex-col rounded-sm",
                active === i && "bg-raised",
              )}
            >
              <div className="mt-[0.34rem] flex min-h-0 flex-1 items-end justify-center gap-0.5 px-0.5">
                {series.map(({ name, values }, s) => {
                  const value = values[i] ?? 0;
                  return (
                    <span
                      key={name}
                      className={cn("w-full max-w-5 rounded-t-[4px]", FILLS[s])}
                      style={{
                        height: `${(value / top) * 100}%`,
                        // A little is not nothing.
                        minHeight: value > 0 ? 2 : 0,
                      }}
                    />
                  );
                })}
              </div>
              <span className="flex h-[1.6rem] items-end justify-center text-[0.6875rem] leading-none whitespace-nowrap text-muted">
                {/* From the last one back, so today always has its label. */}
                {(last - i) % every === 0 ? column.label : null}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
