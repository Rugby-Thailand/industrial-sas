"use client";

import { useTranslations } from "next-intl";
import { activeFilterCount } from "../dashboardState";
import { useAging, useByCustomer, type ReadState } from "../dashboardApi";
import { BarList, ChartFrame, SegmentBar, type Segment } from "./charts";
import {
  KpiTile,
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
}: Pick<WidgetProps, "ctx"> & { readonly state: ReadState<unknown> }) {
  const count = useCountText();
  if (state.status !== "refused" || state.code !== "TOO_MANY_ROWS")
    return <ReadStatus state={state} />;
  return activeFilterCount(ctx.filters) === 0 ? (
    <KpiTile value={count.figure({ count: MAX_JOB_ROWS, capped: true })} />
  ) : (
    <KpiTile value="—" sub={count.tooManyHint} />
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
      info={t("inStockInfo")}
    >
      {state.status === "ready" ? (
        <KpiTile value={numbers.number(state.value.total)} />
      ) : (
        <TooManyFigure ctx={ctx} state={state} />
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
      info={t("oldInfo", { days })}
    >
      <WhenReady state={state}>
        {(aging) =>
          size === "half" ? (
            <KpiTile
              value={numbers.number(aging.oldStock)}
              tone={aging.oldStock > 0 ? "warning" : undefined}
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
                      className="grid min-h-10 grid-cols-[1fr_auto] items-center gap-x-3 border-t border-border py-1.5 first:border-t-0"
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

/**
 * Jobs by time since scan as one bar on the heat ramp: the first two bands,
 * the rest before the old-stock limit, and old stock (darkest, marked). The
 * table keeps every band.
 */
export function StockAge({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stock");
  const numbers = useNumbers();
  const count = useCountText();
  const state = useAging(ctx);
  const limit = ctx.settings.oldStockDays;
  const bandLabel = (minDays: number, maxDays: number | null) =>
    maxDays === null
      ? t("bandOver", { days: minDays - 1 })
      : t("band", { from: minDays, to: maxDays });
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      count={
        state.status === "ready" && state.value.total > 0
          ? count.jobs({ count: state.value.total, capped: false })
          : undefined
      }
      info={t("ageLegend", { days: limit })}
    >
      <WhenReady state={state}>
        {(aging) => {
          if (aging.total === 0)
            return <p className="text-sm text-muted">{t("noJobs")}</p>;
          // Marked old only when every job in the band is old stock.
          const old = (minDays: number) => minDays >= limit;
          const groups: {
            step: Segment["step"];
            buckets: typeof aging.buckets;
          }[] = [];
          aging.buckets.forEach((bucket, index) => {
            const step = old(bucket.minDays)
              ? 3
              : (Math.min(index, 2) as 0 | 1 | 2);
            const last = groups.at(-1);
            if (last?.step === step) last.buckets = [...last.buckets, bucket];
            else groups.push({ step, buckets: [bucket] });
          });
          const segments = groups.map(({ step, buckets }) => {
            const jobs = buckets.reduce((sum, bucket) => sum + bucket.jobs, 0);
            return {
              id: String(buckets[0]!.minDays),
              label: bandLabel(buckets[0]!.minDays, buckets.at(-1)!.maxDays),
              value: jobs,
              valueLabel: numbers.number(jobs),
              step,
              ...(step === 3
                ? { marker: <StatusIcon tone="warning" small /> }
                : {}),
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
                rows: aging.buckets.map((bucket) => {
                  const label = bandLabel(bucket.minDays, bucket.maxDays);
                  return {
                    id: String(bucket.minDays),
                    cells: [
                      old(bucket.minDays)
                        ? `${label} (${t("oldLabel")})`
                        : label,
                      bucket.jobs,
                    ],
                  };
                }),
              }}
            >
              <SegmentBar
                label={segments
                  .map((part) =>
                    t(part.step === 3 ? "bandDetailOld" : "bandDetail", {
                      band: part.label,
                      count: part.value,
                    }),
                  )
                  .join(", ")}
                segments={segments}
              />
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
    <WidgetCard ctx={ctx} definition={definition} size={size}>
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
