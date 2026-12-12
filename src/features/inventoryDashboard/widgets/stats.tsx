"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  addDays,
  inclusiveDayCount,
} from "../../../../convex/model/hr/calendar";
import { useStats, type DashboardContext, type Ready } from "../dashboardApi";
import { NO_FILTERS } from "../dashboardState";
import { formatDay } from "../period";
import { ChartFrame, LineChart, LineLegend } from "./charts";
import {
  DeltaChip,
  KpiTile,
  WhenReady,
  WidgetCard,
  isFolded,
  useFold,
  useNumbers,
  type WidgetProps,
} from "./parts";
import { SmallTrend, Sparkline } from "./sparkline";

export type Stats = Ready<"stats">;
type Counts = Stats["totals"];

/** The series tokens (globals.css): blue and orange, direct labels and a table view. */
export const IN_COLOR = "var(--token-series-1)";
export const SHIPPED_COLOR = "var(--token-series-2)";
/** Longer periods plot one point per week. */
export const MAX_DAILY_POINTS = 62;

export const n = (counts: Counts, field: keyof Counts) => counts[field] ?? 0;
/** Shipped jobs with a delivery date: on time or late. */
const judged = (c: Counts) => n(c, "shippedOnTime") + n(c, "shippedLate");
const onTimePct = (c: Counts) =>
  judged(c) > 0 ? Math.round((n(c, "shippedOnTime") / judged(c)) * 100) : null;
const avgDaysLate = (c: Counts) =>
  n(c, "shippedLate") > 0 ? n(c, "daysLateSum") / n(c, "shippedLate") : null;
const avgDaysInStock = (c: Counts) =>
  n(c, "jobsShipped") > 0 ? n(c, "daysInStockSum") / n(c, "jobsShipped") : null;
export const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/** How the period's history coverage limits what the numbers mean. */
function useCoverage(ctx: DashboardContext, stats: Stats) {
  const t = useTranslations("InventoryDashboard.stats");
  const locale = useLocale();
  const started = stats.historyStartedOn;
  return {
    none: started === null,
    note:
      started !== null && started > stats.period.from
        ? t("historySince", { date: formatDay(started, locale, ctx.today) })
        : undefined,
    comparable: started !== null && started <= stats.prev.from,
  };
}

/** "+3 points" against the period before, as a chip; a dash when nothing earlier was counted. */
export function Delta({
  ctx,
  current,
  previous,
  comparable,
  goodWhen,
  format,
}: {
  readonly ctx: DashboardContext;
  readonly current: number | null;
  readonly previous: number | null;
  readonly comparable: boolean;
  readonly goodWhen: "up" | "down";
  readonly format: (change: number) => string;
}) {
  const t = useTranslations("InventoryDashboard.stats");
  const versus = t(`versus.${ctx.page.period.mode}`, {
    days: ctx.page.resolved.days,
  });
  if (current === null) return null;
  if (!comparable || previous === null)
    return <DeltaChip trend={null} change="–" label={t("noComparison")} />;
  const change = oneDecimal(current - previous);
  if (change === 0)
    return (
      <p className="text-[11px] text-muted">{t("noChange", { versus })}</p>
    );
  const up = change > 0;
  const good = up === (goodWhen === "up");
  return (
    <DeltaChip
      trend={{ up, good }}
      change={`${up ? "+" : "\u2212"}${format(Math.abs(change))}`}
      label={t(good ? "better" : "worse", {
        change: format(Math.abs(change)),
        versus,
      })}
    />
  );
}

/**
 * A card over daily history; what its numbers mean, and what they counted,
 * sit behind its ⓘ. `allCustomers` reads the warehouse totals whatever the
 * customer filter (pallets are not linked to customers). A `folds` card
 * starts folded on a phone and reads nothing until opened.
 */
export function StatsCard({
  ctx,
  size,
  definition,
  info,
  counted,
  allCustomers = false,
  folds = false,
  children,
}: WidgetProps & {
  readonly info: string;
  /** "From 4 shipped jobs": what the numbers counted, once read. */
  readonly counted?: (stats: Stats) => string;
  readonly allCustomers?: boolean;
  readonly folds?: boolean;
  readonly children: (
    stats: Stats,
    coverage: ReturnType<typeof useCoverage>,
  ) => ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.stats");
  const fold = useFold(folds);
  const state = useStats(
    ctx,
    allCustomers ? NO_FILTERS : undefined,
    isFolded(fold),
  );
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      fold={fold}
      info={
        <>
          <p>{info}</p>
          {counted && state.status === "ready" ? (
            <p>{counted(state.value)}</p>
          ) : null}
        </>
      }
    >
      <WhenReady state={state}>
        {(stats) => (
          <Covered ctx={ctx} stats={stats}>
            {(coverage) =>
              coverage.none ? (
                <p className="text-sm text-muted">{t("noHistory")}</p>
              ) : (
                <>
                  {children(stats, coverage)}
                  {coverage.note ? (
                    <p className="mt-1 text-xs text-muted">{coverage.note}</p>
                  ) : null}
                </>
              )
            }
          </Covered>
        )}
      </WhenReady>
    </WidgetCard>
  );
}

function Covered({
  ctx,
  stats,
  children,
}: {
  readonly ctx: DashboardContext;
  readonly stats: Stats;
  readonly children: (coverage: ReturnType<typeof useCoverage>) => ReactNode;
}) {
  return <>{children(useCoverage(ctx, stats))}</>;
}

export function OnTime(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  const numbers = useNumbers();
  return (
    <StatsCard
      {...props}
      info={t("defOnTime")}
      counted={(stats) => t("onTimeUnit", { count: judged(stats.totals) })}
    >
      {(stats, coverage) => {
        const pct = onTimePct(stats.totals);
        return (
          <KpiTile
            value={pct === null ? "—" : numbers.pct(pct)}
            sub={pct === null ? t("nothingShipped") : undefined}
            delta={
              <Delta
                ctx={props.ctx}
                current={pct}
                previous={onTimePct(stats.prevTotals)}
                comparable={coverage.comparable}
                goodWhen="up"
                format={(change) => t("points", { change })}
              />
            }
          />
        );
      }}
    </StatsCard>
  );
}

export function DaysInStock(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  const numbers = useNumbers();
  return (
    <StatsCard
      {...props}
      info={t("defDaysInStock")}
      counted={(stats) =>
        t("daysInStockUnit", { count: n(stats.totals, "jobsShipped") })
      }
    >
      {(stats, coverage) => {
        const days = avgDaysInStock(stats.totals);
        return (
          <KpiTile
            value={days === null ? "—" : numbers.number(oneDecimal(days))}
            unit={days === null ? undefined : t("daysUnit")}
            sub={days === null ? t("nothingShipped") : undefined}
            delta={
              <Delta
                ctx={props.ctx}
                current={days}
                previous={avgDaysInStock(stats.prevTotals)}
                comparable={coverage.comparable}
                goodWhen="down"
                format={(change) => t("daysChange", { change })}
              />
            }
          />
        );
      }}
    </StatsCard>
  );
}

/** On time first and big, then days late, days in stock and shipped / in. */
export function DeliveryPerformance(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  const numbers = useNumbers();
  return (
    <StatsCard {...props} info={t("onTimeDefinition")}>
      {(stats, coverage) => {
        const pct = onTimePct(stats.totals);
        const late = avgDaysLate(stats.totals);
        const stay = avgDaysInStock(stats.totals);
        const items = [
          {
            id: "late",
            value: late === null ? "—" : t("days", { days: oneDecimal(late) }),
            label: t("kpiDaysLate"),
          },
          {
            id: "stay",
            value: stay === null ? "—" : t("days", { days: oneDecimal(stay) }),
            label: t("kpiInStock"),
          },
          {
            id: "moved",
            value: `${numbers.number(n(stats.totals, "jobsShipped"))}/${numbers.number(n(stats.totals, "jobsIn"))}`,
            label: t("kpiShippedIn"),
          },
        ];
        return (
          <>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-[34px] leading-10 font-semibold tracking-tight">
                {pct === null ? "—" : numbers.pct(pct)}
              </span>
              <span className="text-[13px] text-muted">{t("kpiOnTime")}</span>
              <Delta
                ctx={props.ctx}
                current={pct}
                previous={onTimePct(stats.prevTotals)}
                comparable={coverage.comparable}
                goodWhen="up"
                format={(change) => t("points", { change })}
              />
            </div>
            <dl className="mt-1 grid grid-cols-3 gap-2">
              {items.map((item) => (
                <div key={item.id} className="flex flex-col-reverse">
                  <dt className="text-xs text-muted">{item.label}</dt>
                  <dd className="text-[17px] leading-6 font-semibold text-text">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        );
      }}
    </StatsCard>
  );
}

type DayField = Exclude<keyof Stats["days"][number], "date">;

/** The period's first day that history counted. */
export const countedFrom = (stats: Stats) =>
  stats.historyStartedOn && stats.historyStartedOn > stats.period.from
    ? stats.historyStartedOn
    : stats.period.from;

/**
 * The period's days from the history start, each summing `fields`; longer
 * periods sum each week into its first day.
 */
export function periodPoints<Field extends DayField>(
  stats: Stats,
  fields: readonly Field[],
) {
  const from = countedFrom(stats);
  const days = Math.max(0, inclusiveDayCount(from, stats.period.to));
  const byDate = new Map(stats.days.map((day) => [day.date, day]));
  const step = days > MAX_DAILY_POINTS ? 7 : 1;
  const points: ({ date: string } & Record<Field, number>)[] = [];
  for (let offset = 0; offset < days; offset += step) {
    const sums = Object.fromEntries(
      fields.map((field) => [field, 0]),
    ) as Record<Field, number>;
    for (let day = offset; day < Math.min(days, offset + step); day += 1) {
      const row = byDate.get(addDays(from, day));
      for (const field of fields) sums[field] += row?.[field] ?? 0;
    }
    points.push({ date: addDays(from, offset), ...sums });
  }
  return { points, weekly: step === 7 };
}

/** "12 Dec", or "Week of 12 Dec" for a weekly point. */
export function usePointLabel(ctx: DashboardContext, weekly: boolean) {
  const t = useTranslations("InventoryDashboard.stats");
  const locale = useLocale();
  return (date: string) =>
    weekly
      ? t("weekOf", { date: formatDay(date, locale, ctx.today) })
      : formatDay(date, locale, ctx.today);
}

export function Flow(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  return (
    <StatsCard {...props} info={t("defFlow")}>
      {(stats) => <FlowChart ctx={props.ctx} stats={stats} />}
    </StatsCard>
  );
}

function FlowChart({
  ctx,
  stats,
}: {
  readonly ctx: DashboardContext;
  readonly stats: Stats;
}) {
  const t = useTranslations("InventoryDashboard.stats");
  const { points, weekly } = periodPoints(stats, ["jobsIn", "jobsShipped"]);
  const label = usePointLabel(ctx, weekly);
  if (!points.length)
    return <p className="text-sm text-muted">{t("noHistory")}</p>;
  const series = [
    {
      name: t("jobsIn"),
      values: points.map((point) => point.jobsIn),
      color: IN_COLOR,
    },
    {
      name: t("jobsShipped"),
      values: points.map((point) => point.jobsShipped),
      color: SHIPPED_COLOR,
    },
  ];
  return (
    <ChartFrame
      table={{
        caption: t("flowTitle"),
        columns: [
          { label: weekly ? t("week") : t("day") },
          { label: t("jobsIn"), numeric: true },
          { label: t("jobsShipped"), numeric: true },
        ],
        rows: points.map((point) => ({
          id: point.date,
          cells: [label(point.date), point.jobsIn, point.jobsShipped],
        })),
      }}
    >
      <SmallTrend preview={<SeriesSparkline series={series} />}>
        <LineChart
          label={t("flowLabel", {
            received: n(stats.totals, "jobsIn"),
            shipped: n(stats.totals, "jobsShipped"),
          })}
          labels={points.map((point) => label(point.date))}
          series={series}
        />
      </SmallTrend>
      <LineLegend series={series} />
    </ChartFrame>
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
      label=""
      points={first ?? []}
      second={second}
      max={Math.max(1, ...series.flatMap((line) => line.values))}
      xMax={Math.max(0, (first?.length ?? 1) - 1)}
    />
  );
}
