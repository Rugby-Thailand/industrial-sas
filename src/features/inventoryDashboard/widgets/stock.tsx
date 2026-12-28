"use client";

import { useTranslations } from "next-intl";
import { StatusIcon } from "@/components/ui/StatusIcon";
import { activeFilterCount } from "../dashboardState";
import { useAging, useByCustomer, type ReadState } from "../dashboardApi";
import { SegmentBar, type Segment } from "@/components/ui/SegmentBar";
import { BarList, ChartFrame } from "./charts";
import { TopRows } from "./ListSheet";
import {
  Code,
  KpiTile,
  ReadStatus,
  WhenReady,
  WidgetCard,
  isFolded,
  joinDots,
  useCountText,
  useFold,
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
  const tp = useTranslations("InventoryDashboard.palletJobs");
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
                        {joinDots([
                          job.partName,
                          job.kind === "PALLETS"
                            ? tp("here", { count: job.palletsHere ?? 0 })
                            : job.location && <Code>{job.location}</Code>,
                        ])}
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
 * Jobs by time in stock as one bar on the ramp: the first two bands,
 * the rest before the old-stock limit, and old stock (darkest, marked). The
 * table keeps every band. Folded on a phone until opened.
 */
export function StockAge({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stock");
  const numbers = useNumbers();
  const count = useCountText();
  const fold = useFold(true);
  const state = useAging(ctx, { skip: isFolded(fold) });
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
      fold={fold}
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
                  { label: t("timeInStock") },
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

/**
 * What a customer list leaves out: the stock read lists 50 customers and
 * sums the rest ("12 other customers: 30 jobs in stock").
 */
export function OtherCustomersNote({
  others,
}: {
  readonly others: { readonly customers: number; readonly jobs: number };
}) {
  const t = useTranslations("InventoryDashboard.stock");
  return others.customers > 0 ? (
    <p className="text-xs text-muted">
      {t("customerDetail", {
        name: t("otherCustomers", { count: others.customers }),
        count: others.jobs,
      })}
    </p>
  ) : null;
}

/**
 * Who has the most jobs in stock: the top five, then every customer the
 * read lists (50 at most; the rest are summed in a note). Folded on a phone
 * until opened.
 */
export function ByCustomer({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.stock");
  const fold = useFold(true);
  const state = useByCustomer(ctx, { skip: isFolded(fold) });
  return (
    <WidgetCard ctx={ctx} definition={definition} size={size} fold={fold}>
      <WhenReady state={state}>
        {(stock) => {
          if (!stock.customers.length)
            return <p className="text-sm text-muted">{t("noJobs")}</p>;
          const rows = stock.customers.map((row) => ({
            id: row.customerId ?? "none",
            name: row.name ?? t("noCustomer"),
            jobs: row.jobs,
          }));
          const others = stock.others;
          return (
            <TopRows
              rows={rows}
              capped={others.customers > 0}
              note={<OtherCustomersNote others={others} />}
            >
              {(some, all) => (
                <ChartFrame
                  table={{
                    caption: t("byCustomerTitle"),
                    columns: [
                      { label: t("customer") },
                      { label: t("jobsColumn"), numeric: true },
                    ],
                    rows: some.map((row) => ({
                      id: row.id,
                      cells: [row.name, row.jobs],
                    })),
                  }}
                >
                  <BarList
                    label={t("byCustomerTitle")}
                    max={Math.max(...all.map((row) => row.jobs))}
                    bars={some.map((row) => ({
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
              )}
            </TopRows>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
