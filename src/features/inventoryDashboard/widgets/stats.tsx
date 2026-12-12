"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  addDays,
  inclusiveDayCount,
} from "../../../../convex/model/hr/calendar";
import { cn } from "@/lib/utils";
import { useStats, type DashboardContext, type Ready } from "../dashboardApi";
import { formatDay } from "../period";
import { ChartFrame, LineChart, LineLegend } from "./charts";
import {
  Figure,
  WhenReady,
  WidgetCard,
  useNumbers,
  useUnappliedNote,
  type WidgetProps,
} from "./parts";

type Stats = Ready<"stats">;
type Counts = Stats["totals"];

/** Validated with the dataviz palette check: blue and orange, direct labels and a table view. */
const IN_COLOR = "#1d4ed8";
const SHIPPED_COLOR = "#e87b1c";
/** Longer periods plot one point per week. */
const MAX_DAILY_POINTS = 62;

const n = (counts: Counts, field: keyof Counts) => counts[field] ?? 0;
export const onTimePct = (c: Counts) => {
  const judged = n(c, "shippedOnTime") + n(c, "shippedLate");
  return judged > 0 ? Math.round((n(c, "shippedOnTime") / judged) * 100) : null;
};
export const avgDaysLate = (c: Counts) =>
  n(c, "shippedLate") > 0 ? n(c, "daysLateSum") / n(c, "shippedLate") : null;
export const avgDaysInStock = (c: Counts) =>
  n(c, "jobsShipped") > 0 ? n(c, "daysInStockSum") / n(c, "jobsShipped") : null;
const oneDecimal = (value: number) => Math.round(value * 10) / 10;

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

/** "▲ 3 points vs last month", coloured by whether the change is good. */
function Delta({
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
  if (!comparable || current === null || previous === null)
    return <p className="text-xs text-muted">{t("noComparison")}</p>;
  const change = oneDecimal(current - previous);
  if (change === 0)
    return <p className="text-xs text-muted">{t("noChange", { versus })}</p>;
  const up = change > 0;
  const good = up === (goodWhen === "up");
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <p
      className={cn(
        "flex items-center gap-1 text-xs font-medium",
        good ? "text-badge-success" : "text-danger",
      )}
    >
      <Icon aria-hidden className="size-3" />
      {t(good ? "better" : "worse", {
        change: format(Math.abs(change)),
        versus,
      })}
    </p>
  );
}

function StatsCard({
  ctx,
  size,
  definition,
  title,
  children,
}: WidgetProps & {
  readonly title: string;
  readonly children: (
    stats: Stats,
    coverage: ReturnType<typeof useCoverage>,
  ) => ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.stats");
  const state = useStats(ctx);
  const unapplied = useUnappliedNote();
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={title}
      note={
        state.status === "ready"
          ? unapplied(state.value.unappliedFilters)
          : undefined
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
    <StatsCard {...props} title={t("onTimeTitle")}>
      {(stats, coverage) => {
        const pct = onTimePct(stats.totals);
        return (
          <>
            <Figure
              value={pct === null ? "—" : numbers.pct(pct)}
              unit={
                pct === null
                  ? t("nothingShipped")
                  : t("onTimeUnit", {
                      count:
                        n(stats.totals, "shippedOnTime") +
                        n(stats.totals, "shippedLate"),
                    })
              }
            />
            <Delta
              ctx={props.ctx}
              current={pct}
              previous={onTimePct(stats.prevTotals)}
              comparable={coverage.comparable}
              goodWhen="up"
              format={(change) => t("points", { change })}
            />
          </>
        );
      }}
    </StatsCard>
  );
}

export function DaysInStock(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  return (
    <StatsCard {...props} title={t("daysInStockTitle")}>
      {(stats, coverage) => {
        const days = avgDaysInStock(stats.totals);
        return (
          <>
            <Figure
              value={
                days === null ? "—" : t("days", { days: oneDecimal(days) })
              }
              unit={
                days === null
                  ? t("nothingShipped")
                  : t("daysInStockUnit", {
                      count: n(stats.totals, "jobsShipped"),
                    })
              }
            />
            <Delta
              ctx={props.ctx}
              current={days}
              previous={avgDaysInStock(stats.prevTotals)}
              comparable={coverage.comparable}
              goodWhen="down"
              format={(change) => t("daysChange", { change })}
            />
          </>
        );
      }}
    </StatsCard>
  );
}

export function DeliveryPerformance(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  const numbers = useNumbers();
  return (
    <StatsCard {...props} title={t("performanceTitle")}>
      {(stats) => {
        const pct = onTimePct(stats.totals);
        const late = avgDaysLate(stats.totals);
        const stay = avgDaysInStock(stats.totals);
        const items = [
          {
            id: "onTime",
            value: pct === null ? "—" : numbers.pct(pct),
            label: t("kpiOnTime"),
          },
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
        ];
        return (
          <>
            <dl className="grid grid-cols-3 text-center">
              {items.map((item, index) => (
                <div
                  key={item.id}
                  className={cn("px-1", index > 0 && "border-l border-border")}
                >
                  <dd className="text-lg font-bold text-text">{item.value}</dd>
                  <dt className="text-xs text-muted">{item.label}</dt>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-muted">
              {t("performanceCounts", {
                shipped: n(stats.totals, "jobsShipped"),
                received: n(stats.totals, "jobsIn"),
              })}
            </p>
            <p className="text-xs text-muted">{t("onTimeDefinition")}</p>
          </>
        );
      }}
    </StatsCard>
  );
}

/** Daily (or weekly) jobs scanned in and shipped out over the period. */
export function flowPoints(stats: Stats) {
  const from =
    stats.historyStartedOn && stats.historyStartedOn > stats.period.from
      ? stats.historyStartedOn
      : stats.period.from;
  const days = Math.max(0, inclusiveDayCount(from, stats.period.to));
  const byDate = new Map(stats.days.map((day) => [day.date, day]));
  const step = days > MAX_DAILY_POINTS ? 7 : 1;
  const points: { date: string; jobsIn: number; jobsShipped: number }[] = [];
  for (let offset = 0; offset < days; offset += step) {
    const date = addDays(from, offset);
    let jobsIn = 0;
    let jobsShipped = 0;
    for (let day = offset; day < Math.min(days, offset + step); day += 1) {
      const row = byDate.get(addDays(from, day));
      jobsIn += row?.jobsIn ?? 0;
      jobsShipped += row?.jobsShipped ?? 0;
    }
    points.push({ date, jobsIn, jobsShipped });
  }
  return { points, weekly: step === 7 };
}

export function Flow(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  const locale = useLocale();
  return (
    <StatsCard {...props} title={t("flowTitle")}>
      {(stats) => {
        const { points, weekly } = flowPoints(stats);
        if (!points.length)
          return <p className="text-sm text-muted">{t("noHistory")}</p>;
        const label = (date: string) =>
          weekly
            ? t("weekOf", { date: formatDay(date, locale, props.ctx.today) })
            : formatDay(date, locale, props.ctx.today);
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
            <LineChart
              label={t("flowLabel", {
                received: n(stats.totals, "jobsIn"),
                shipped: n(stats.totals, "jobsShipped"),
              })}
              labels={points.map((point) => label(point.date))}
              series={series}
            />
            <LineLegend series={series} />
          </ChartFrame>
        );
      }}
    </StatsCard>
  );
}
