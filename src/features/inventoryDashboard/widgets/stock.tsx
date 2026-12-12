"use client";

import { useTranslations } from "next-intl";
import { activeFilterCount } from "../dashboardState";
import { useAging, useByCustomer, type ReadState } from "../dashboardApi";
import { BarList, ChartFrame, type Bar } from "./charts";
import {
  Figure,
  ReadStatus,
  StatusIcon,
  WhenReady,
  WidgetCard,
  useCountText,
  useNumbers,
  type WidgetProps,
} from "./parts";

/** Rows one stock read covers (`MAX_JOB_ROWS` in `convex/dashboard/jobReads.ts`). */
const MAX_JOB_ROWS = 2_000;

/**
 * A stock read refused for too many rows still says something without
 * filters: there are more than it reads. With filters it cannot say how many.
 */
function TooManyFigure({
  ctx,
  state,
  unit,
}: Pick<WidgetProps, "ctx"> & {
  readonly state: ReadState<unknown>;
  readonly unit: string;
}) {
  const count = useCountText();
  if (state.status !== "refused" || state.code !== "TOO_MANY_ROWS")
    return <ReadStatus state={state} />;
  return activeFilterCount(ctx.filters) === 0 ? (
    <Figure
      value={count.figure({ count: MAX_JOB_ROWS, capped: true })}
      unit={unit}
    />
  ) : (
    <Figure value="—" unit={count.tooManyHint} />
  );
}

export function JobsInStock({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stock");
  const numbers = useNumbers();
  const state = useAging(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("inStock")}
    >
      {state.status === "ready" ? (
        <Figure
          value={numbers.number(state.value.total)}
          unit={t("inStockUnit", { count: state.value.total })}
        />
      ) : (
        <TooManyFigure
          ctx={ctx}
          state={state}
          unit={t("inStockUnit", { count: MAX_JOB_ROWS })}
        />
      )}
    </WidgetCard>
  );
}

/** In stock at least the warehouse's old-stock limit: a number, or the oldest jobs. */
export function OldStock({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stock");
  const numbers = useNumbers();
  const state = useAging(ctx);
  const days = ctx.settings.oldStockDays;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("oldTitle", { days })}
    >
      <WhenReady state={state}>
        {(aging) =>
          size === "half" ? (
            <Figure
              value={numbers.number(aging.oldStock)}
              tone={aging.oldStock > 0 ? "warning" : undefined}
              unit={t("oldUnit", { count: aging.oldStock })}
            />
          ) : aging.oldStock === 0 ? (
            <p className="text-sm text-muted">{t("noOldStock")}</p>
          ) : (
            <>
              <p className="mb-1 text-xs text-muted">
                {t("oldCount", { count: aging.oldStock })}
              </p>
              <ul>
                {aging.oldest
                  .filter((job) => job.daysInStock >= days)
                  .map((job) => (
                    <li
                      key={job.id}
                      className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 border-t border-border py-2 first:border-t-0"
                    >
                      <span className="min-w-0 text-sm">
                        <b className="font-semibold text-text">
                          {job.factoryOrder}
                        </b>
                        {job.customerName ? (
                          <span className="text-muted">
                            {" "}
                            · {job.customerName}
                          </span>
                        ) : null}
                      </span>
                      <span className="row-span-2 flex items-center gap-1.5 text-xs font-semibold text-text">
                        <StatusIcon tone="warning" small />
                        {t("days", { count: job.daysInStock })}
                      </span>
                      <span className="min-w-0 text-xs text-muted">
                        {[job.partName, job.location]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </li>
                  ))}
              </ul>
            </>
          )
        }
      </WhenReady>
    </WidgetCard>
  );
}

/** Jobs by time since scan; older bands are darker steps of the one hue. */
export function StockAge({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stock");
  const state = useAging(ctx);
  const limit = ctx.settings.oldStockDays;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("ageTitle")}
    >
      <WhenReady state={state}>
        {(aging) => {
          const bands = aging.buckets.map((bucket, index) => {
            const label =
              bucket.maxDays === null
                ? t("bandOver", { days: bucket.minDays - 1 })
                : t("band", { from: bucket.minDays, to: bucket.maxDays });
            // Marked only when every job in the band is old stock.
            const old = bucket.minDays >= limit;
            return {
              id: String(bucket.minDays),
              label,
              jobs: bucket.jobs,
              old,
              step: Math.min(3, Math.floor(index / 2)) as Bar["step"],
            };
          });
          return (
            <ChartFrame
              table={{
                caption: t("ageTitle"),
                columns: [
                  { label: t("timeSinceScan") },
                  { label: t("jobsColumn"), numeric: true },
                ],
                rows: bands.map((band) => ({
                  id: band.id,
                  cells: [
                    band.old ? `${band.label} (${t("oldLabel")})` : band.label,
                    band.jobs,
                  ],
                })),
              }}
            >
              <BarList
                label={t("ageTitle")}
                bars={bands.map((band) => ({
                  id: band.id,
                  label: band.label,
                  value: band.jobs,
                  valueLabel: String(band.jobs),
                  step: band.step,
                  detail: t("bandDetail", {
                    band: band.label,
                    count: band.jobs,
                  }),
                  ...(band.old
                    ? { marker: <StatusIcon tone="warning" small /> }
                    : {}),
                }))}
              />
              <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
                <StatusIcon tone="warning" small />
                {t("ageLegend", { days: limit, total: aging.total })}
              </p>
            </ChartFrame>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}

/** Who has the most jobs in stock. */
export function ByCustomer({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stock");
  const state = useByCustomer(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("byCustomerTitle")}
    >
      <WhenReady state={state}>
        {(stock) => {
          if (!stock.customers.length)
            return <p className="text-sm text-muted">{t("noJobs")}</p>;
          const top = stock.customers.slice(0, 8);
          const rest = stock.customers.slice(8);
          const others = {
            customers: rest.length + stock.others.customers,
            jobs:
              rest.reduce((sum, row) => sum + row.jobs, 0) + stock.others.jobs,
          };
          const rows = [
            ...top.map((row) => ({
              id: row.customerId ?? "none",
              name: row.name ?? t("noCustomer"),
              jobs: row.jobs,
            })),
            ...(others.jobs > 0
              ? [
                  {
                    id: "others",
                    name: t("otherCustomers", { count: others.customers }),
                    jobs: others.jobs,
                  },
                ]
              : []),
          ];
          return (
            <ChartFrame
              table={{
                caption: t("byCustomerTitle"),
                columns: [
                  { label: t("customer") },
                  { label: t("jobsColumn"), numeric: true },
                ],
                rows: rows.map((row) => ({
                  id: row.id,
                  cells: [row.name, row.jobs],
                })),
              }}
            >
              <BarList
                label={t("byCustomerTitle")}
                bars={rows.map((row) => ({
                  id: row.id,
                  label: row.name,
                  value: row.jobs,
                  valueLabel: String(row.jobs),
                  detail: t("customerDetail", {
                    name: row.name,
                    count: row.jobs,
                  }),
                }))}
              />
            </ChartFrame>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
