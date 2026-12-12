"use client";

import { useLocale, useTranslations } from "next-intl";
import { useStatsByCustomer, type DashboardContext } from "../dashboardApi";
import { inclusiveDayCount } from "../../../../convex/model/hr/calendar";
import { formatDay } from "../period";
import { BarList, ChartFrame, LineChart, LineLegend } from "./charts";
import { TopRows } from "./ListSheet";
import { SmallTrend } from "./sparkline";
import {
  KpiTile,
  WhenReady,
  WidgetCard,
  useNumbers,
  type WidgetProps,
} from "./parts";
import {
  Delta,
  IN_COLOR,
  MAX_DAILY_POINTS,
  SHIPPED_COLOR,
  SeriesSparkline,
  StatsCard,
  countedFrom,
  n,
  oneDecimal,
  periodPoints,
  usePointLabel,
  type Stats,
} from "./stats";

/** Old stock as a share of jobs in stock (0–100), or null with no stock. */
const oldSharePct = (stock: number, old: number) =>
  stock > 0 ? oneDecimal((old / stock) * 100) : null;

/**
 * Each recorded night's stock and old-stock share, oldest first. Longer
 * periods keep the last recorded night of each week, so every point is one
 * real count.
 */
export function stockNights(stats: Stats) {
  const from = countedFrom(stats);
  const weekly = inclusiveDayCount(from, stats.period.to) > MAX_DAILY_POINTS;
  const nights = new Map<string | number, StockNight>();
  for (const day of stats.days) {
    const stock = day.stockJobs ?? 0;
    const old = day.oldStockJobs ?? 0;
    // A day the nightly count did not record (or nothing in stock).
    if (stock === 0) continue;
    const key = weekly
      ? Math.floor((inclusiveDayCount(from, day.date) - 1) / 7)
      : day.date;
    nights.set(key, {
      date: day.date,
      stock,
      old,
      pct: oldSharePct(stock, old)!,
    });
  }
  return [...nights.values()];
}
interface StockNight {
  readonly date: string;
  readonly stock: number;
  readonly old: number;
  readonly pct: number;
}

/**
 * Registered pallets stored and shipped or retired, warehouse-wide. Folded
 * on a phone until opened.
 */
export function PalletFlow(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  return (
    <StatsCard {...props} allCustomers folds info={t("defPalletFlow")}>
      {(stats) => <PalletChart ctx={props.ctx} stats={stats} />}
    </StatsCard>
  );
}

function PalletChart({
  ctx,
  stats,
}: {
  readonly ctx: DashboardContext;
  readonly stats: Stats;
}) {
  const t = useTranslations("InventoryDashboard.stats");
  const { points, weekly } = periodPoints(stats, ["palletsIn", "palletsOut"]);
  const label = usePointLabel(ctx, weekly);
  const moved = n(stats.totals, "palletsIn") + n(stats.totals, "palletsOut");
  if (!points.length || moved === 0)
    return <p className="text-sm text-muted">{t("noPalletMoves")}</p>;
  const series = [
    {
      name: t("palletsIn"),
      values: points.map((point) => point.palletsIn),
      color: IN_COLOR,
    },
    {
      name: t("palletsOut"),
      values: points.map((point) => point.palletsOut),
      color: SHIPPED_COLOR,
    },
  ];
  return (
    <ChartFrame
      table={{
        caption: t("palletFlowTitle"),
        columns: [
          { label: weekly ? t("week") : t("day") },
          { label: t("palletsIn"), numeric: true },
          { label: t("palletsOut"), numeric: true },
        ],
        rows: points.map((point) => ({
          id: point.date,
          cells: [label(point.date), point.palletsIn, point.palletsOut],
        })),
      }}
    >
      <SmallTrend preview={<SeriesSparkline series={series} />}>
        <LineChart
          label={t("palletFlowLabel", {
            received: n(stats.totals, "palletsIn"),
            shipped: n(stats.totals, "palletsOut"),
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
 * The share of jobs in stock that are old stock: over the period (all its
 * counted nights together), with each night plotted.
 */
export function OldStockShare(props: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  return (
    <StatsCard
      {...props}
      info={t("defOldShare", { days: props.ctx.settings.oldStockDays })}
      counted={(stats) =>
        t("oldShareUnit", {
          count: stats.days.filter((day) => (day.stockJobs ?? 0) > 0).length,
        })
      }
    >
      {(stats, coverage) => (
        <ShareChart
          ctx={props.ctx}
          stats={stats}
          comparable={coverage.comparable}
        />
      )}
    </StatsCard>
  );
}

function ShareChart({
  ctx,
  stats,
  comparable,
}: {
  readonly ctx: DashboardContext;
  readonly stats: Stats;
  readonly comparable: boolean;
}) {
  const t = useTranslations("InventoryDashboard.stats");
  const locale = useLocale();
  const numbers = useNumbers();
  const nights = stockNights(stats);
  const label = (date: string) => formatDay(date, locale, ctx.today);
  const share = oldSharePct(
    n(stats.totals, "stockJobs"),
    n(stats.totals, "oldStockJobs"),
  );
  const last = nights.at(-1);
  if (!last || share === null)
    return <p className="text-sm text-muted">{t("noShare")}</p>;
  const started = stats.stockStartedOn;
  const series = [
    {
      name: t("oldShareSeries"),
      values: nights.map((night) => night.pct),
      color: IN_COLOR,
    },
  ];
  return (
    <>
      <KpiTile
        value={numbers.pct(share)}
        delta={
          <Delta
            ctx={ctx}
            current={share}
            previous={oldSharePct(
              n(stats.prevTotals, "stockJobs"),
              n(stats.prevTotals, "oldStockJobs"),
            )}
            // Only once nightly counts began by the start of the period before.
            comparable={
              comparable && started !== null && started <= stats.prev.from
            }
            goodWhen="down"
            format={(change) => t("points", { change })}
          />
        }
      />
      <div className="mt-2">
        <ChartFrame
          table={{
            caption: t("oldShareTitle"),
            columns: [
              { label: t("day") },
              { label: t("stockColumn"), numeric: true },
              { label: t("oldColumn"), numeric: true },
              { label: t("shareColumn"), numeric: true },
            ],
            rows: nights.map((night) => ({
              id: night.date,
              cells: [
                label(night.date),
                night.stock,
                night.old,
                numbers.pct(night.pct),
              ],
            })),
          }}
        >
          {/* One series: its end label names it, so no legend. */}
          <SmallTrend preview={<SeriesSparkline series={series} />}>
            <LineChart
              label={t("oldShareLabel", { pct: numbers.pct(last.pct) })}
              labels={nights.map((night) => label(night.date))}
              series={series}
              format={(value) => numbers.pct(oneDecimal(value))}
            />
          </SmallTrend>
        </ChartFrame>
      </div>
      {/* Nightly counts began after the period (and history) started. */}
      {started !== null && started > countedFrom(stats) ? (
        <p className="mt-1 text-xs text-muted">
          {t("shareSince", { date: label(started) })}
        </p>
      ) : null}
    </>
  );
}

/**
 * Average days from scan to shipped per customer, longest first: the top
 * five, then the 20 the read lists (a note counts the rest).
 */
export function DaysInStockByCustomer({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stats");
  const locale = useLocale();
  const state = useStatsByCustomer(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("defByCustomer")}
    >
      <WhenReady state={state}>
        {(stats) => {
          if (stats.historyStartedOn === null)
            return <p className="text-sm text-muted">{t("noHistory")}</p>;
          const rows = stats.customers.map((row) => {
            const name = row.name ?? t("unknownCustomer");
            const days = oneDecimal(row.daysInStockSum / row.jobsShipped);
            return {
              id: row.customerId,
              name,
              days,
              shipped: row.jobsShipped,
              detail: t("byCustomerDetail", {
                name,
                days: t("days", { days }),
                count: row.jobsShipped,
              }),
            };
          });
          const more =
            stats.moreCustomers > 0 ? (
              <p className="mt-1 text-xs text-muted">
                {t("moreCustomers", { count: stats.moreCustomers })}
              </p>
            ) : null;
          const longest = Math.max(0, ...rows.map((row) => row.days));
          return (
            <>
              {rows.length ? (
                <TopRows
                  rows={rows}
                  capped={stats.moreCustomers > 0}
                  note={more}
                >
                  {(some) => (
                    <ChartFrame
                      table={{
                        caption: t("byCustomerTitle"),
                        columns: [
                          { label: t("customerColumn") },
                          { label: t("avgDaysColumn"), numeric: true },
                          { label: t("shippedColumn"), numeric: true },
                        ],
                        rows: some.map((row) => ({
                          id: row.id,
                          cells: [row.name, row.days, row.shipped],
                        })),
                      }}
                    >
                      <BarList
                        label={t("byCustomerTitle")}
                        max={longest}
                        bars={some.map((row) => ({
                          id: row.id,
                          label: row.name,
                          value: row.days,
                          valueLabel: t("days", { days: row.days }),
                          detail: row.detail,
                        }))}
                      />
                    </ChartFrame>
                  )}
                </TopRows>
              ) : (
                <p className="text-sm text-muted">{t("noCustomerShipments")}</p>
              )}
              {more}
              {stats.historyStartedOn > stats.period.from ? (
                <p className="mt-1 text-xs text-muted">
                  {t("historySince", {
                    date: formatDay(stats.historyStartedOn, locale, ctx.today),
                  })}
                </p>
              ) : null}
            </>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
