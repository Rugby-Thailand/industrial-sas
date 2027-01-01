"use client";

import { Box, ClipboardList, Package, Truck } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionCard } from "@/components/ui/SectionCard";
import { SegmentBar, type Segment } from "@/components/ui/SegmentBar";
import { StatStrip } from "@/components/ui/StatStrip";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { customerJobRecordsPath } from "@/lib/customerJobRecordsPath";
import { palletJobPath } from "@/lib/storageMapPaths";
import {
  isAtLeast,
  type DueStep,
} from "../../../convex/model/dashboard/palletJobs";
import type { CustomerWork } from "./customerRecords";

type Stock = NonNullable<CustomerWork["stock"]>;
type Shipped = NonNullable<CustomerWork["shipped"]>;

const NO_PALLET_JOBS: Stock["palletJobs"] = { count: 0, cut: null, first: [] };
/**
 * A server from before jobs on pallets (a rollback, or between two deploys)
 * leaves them out: it has none.
 */
const palletJobsOf = (stock: Partial<Pick<Stock, "palletJobs">>) =>
  stock.palletJobs ?? NO_PALLET_JOBS;

/**
 * What must leave next, by delivery date: sheets in stock and open jobs on
 * pallets. A sheet without a usable date is counted, not hidden.
 */
export function DueCard({
  stock,
  complete,
  customerId,
  today,
}: {
  readonly stock: Stock;
  readonly complete: boolean;
  readonly customerId: string;
  readonly today: string;
}) {
  const t = useTranslations("CustomerProfile.due");
  const format = useFormatter();
  const canShip = useCan("scanRecords", "update");
  const { due, ready, soonDays } = stock;
  const palletJobs = palletJobsOf(stock);
  if (!Object.values(due).some((jobs) => jobs > 0)) return null;
  const soon = due.today + due.soon;
  /** More jobs on pallets are due than one read covers: "500+". */
  const atLeast = (step: DueStep) => isAtLeast(step, palletJobs.cut);
  const figure = (step: DueStep, jobs: number) =>
    `${format.number(jobs)}${atLeast(step) ? "+" : ""}`;
  return (
    <SectionCard
      title={t("title")}
      helpText={palletJobs.count ? t("palletHelp") : undefined}
      data-testid="customer-due"
    >
      <StatStrip
        label={t("title")}
        items={[
          {
            id: "late",
            label: t("late"),
            value: figure("late", due.late),
            tone: due.late ? "danger" : "neutral",
          },
          {
            id: "soon",
            label:
              soonDays === null ? t("soon") : t("soonDays", { days: soonDays }),
            value: figure("soon", soon),
            tone: due.today ? "warning" : "neutral",
            ...(due.today
              ? {
                  hint: t(atLeast("soon") ? "todayAtLeast" : "today", {
                    count: due.today,
                  }),
                }
              : {}),
          },
          { id: "later", label: t("later"), value: figure("later", due.later) },
          {
            id: "undated",
            label: t("undated"),
            value: format.number(due.undated),
          },
        ]}
      />
      {complete ? null : (
        <p className="text-xs text-muted">{t("someWarehouses")}</p>
      )}
      <PalletJobs jobs={palletJobs} today={today} />
      {canShip && ready.length ? (
        <div className="flex flex-wrap gap-2">
          {ready.map((warehouse) => (
            <Button asChild key={warehouse.warehouseId} variant="outline">
              <Link
                href={customerJobRecordsPath({
                  warehouseId: warehouse.warehouseId,
                  customerId,
                  dueBy: today,
                })}
                prefetch={false}
              >
                <Truck aria-hidden="true" />
                {ready.length === 1
                  ? t("choose", { count: warehouse.jobs })
                  : t("chooseIn", {
                      warehouse: warehouse.name,
                      count: warehouse.jobs,
                    })}
              </Link>
            </Button>
          ))}
        </div>
      ) : null}
    </SectionCard>
  );
}

/**
 * What is made or in stock for them without a delivery day: it is kept until
 * they need it. The server before this one does not say it.
 */
export function KeptCard({
  kept,
}: {
  readonly kept: Partial<Pick<Stock, "kept">>["kept"];
}) {
  const t = useTranslations("CustomerProfile.kept");
  const tDue = useTranslations("CustomerProfile.due");
  const format = useFormatter();
  if (!kept?.count) return null;
  const more = kept.count - kept.first.length;
  return (
    <SectionCard
      title={t("title")}
      helpText={t("help")}
      data-testid="customer-kept"
    >
      <p className="text-sm">
        {t("pallets", { count: kept.pallets })}
        {kept.more ? ` (${t("atLeast")})` : ""}
      </p>
      <RowList plain aria-label={t("title")}>
        {kept.first.map((job) => (
          <ListRow
            key={job.jobId}
            href={palletJobPath(job.jobId, job.warehouseId)}
            title={job.number}
            facts={[
              t("here", { count: job.here }),
              ...(job.here && job.since !== null
                ? [t("since", { day: format.dateTime(job.since, SINCE) })]
                : []),
            ].join(" · ")}
            value={t("of", { due: job.pallets.due })}
          />
        ))}
      </RowList>
      {more > 0 ? (
        <p className="text-xs text-muted">
          {kept.more
            ? tDue("notAllCounted")
            : tDue("morePalletJobs", { count: more })}
        </p>
      ) : null}
    </SectionCard>
  );
}
const SINCE = { day: "numeric", month: "short" } as const;

/** The jobs on pallets that are due first; each opens on the jobs page. */
function PalletJobs({
  jobs: { first, count, cut },
  today,
}: {
  readonly jobs: Stock["palletJobs"];
  readonly today: string;
}) {
  const t = useTranslations("CustomerProfile.due");
  const day = useBusinessDateText({ day: "numeric", month: "short" });
  if (!first.length) return null;
  const more = count - first.length;
  return (
    <div className="space-y-2">
      <RowList plain aria-label={t("palletJobs")}>
        {first.map((job) => (
          <ListRow
            key={job.jobId}
            href={palletJobPath(job.jobId, job.warehouseId)}
            title={job.number}
            facts={t("pallets", job.pallets)}
            value={day(job.deliveryOn)}
            status={
              job.deliveryOn < today ? (
                <StatusBadge tone="danger" compact label={t("late")} />
              ) : null
            }
          />
        ))}
      </RowList>
      {cut || more > 0 ? (
        <p className="text-xs text-muted">
          {cut ? t("notAllCounted") : t("morePalletJobs", { count: more })}
        </p>
      ) : null}
    </div>
  );
}

/** Seven server age bands as the bar's four steps: a week, a month, 90 days, older. */
const STEP: readonly Segment["step"][] = [0, 1, 2, 2, 3, 3, 3];

/**
 * What we hold for them, how long it has been here, and the newest tickets. A
 * figure without `onOpen` has no list of its own on this page.
 */
export function StockCard({
  stock,
  figures,
  children,
  hasTickets,
  onOpen,
}: {
  readonly stock: Stock | null | undefined;
  /** Figures as text: a count may be “At least 100”, or still pending. */
  readonly figures: {
    readonly jobs: string;
    readonly products: string;
    readonly pallets: ReactNode;
  };
  readonly children: ReactNode;
  /** Some of the jobs are on tickets, which have their own list. */
  readonly hasTickets: boolean;
  readonly onOpen: (section: "jobs" | "products" | "stock") => void;
}) {
  const t = useTranslations("CustomerProfile.stock");
  const workspace = useTranslations("Customers.workspace");
  const format = useFormatter();
  const bands = new Map<
    Segment["step"],
    { from: number; to: number | null; jobs: number }
  >();
  stock?.ages.forEach(({ minDays, maxDays, jobs }, index) => {
    const step = STEP[index] ?? 3;
    const band = bands.get(step);
    bands.set(step, {
      from: band?.from ?? minDays,
      to: maxDays,
      jobs: (band?.jobs ?? 0) + jobs,
    });
  });
  const segments = [...bands].map(([step, { from, to, jobs }]) => ({
    id: String(step),
    step,
    label:
      to === null ? t("bandOver", { days: from - 1 }) : t("band", { from, to }),
    value: jobs,
    valueLabel: format.number(jobs),
  }));
  return (
    <SectionCard title={t("title")}>
      <StatStrip
        label={workspace("warehouseSummary")}
        items={[
          {
            id: "jobs",
            icon: ClipboardList,
            label: workspace("jobsInStock"),
            value: figures.jobs,
            ...(hasTickets ? { onOpen: () => onOpen("jobs") } : {}),
          },
          {
            id: "stock",
            icon: Package,
            label: workspace("stock"),
            value: figures.pallets,
            onOpen: () => onOpen("stock"),
          },
          {
            id: "products",
            icon: Box,
            label: workspace("linkedProducts"),
            value: figures.products,
            onOpen: () => onOpen("products"),
          },
        ]}
      />
      {stock?.oldest ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">{t("age")}</h3>
          <SegmentBar
            label={segments
              .map((part) =>
                t("bandJobs", { band: part.label, count: part.value }),
              )
              .join(", ")}
            segments={segments}
          />
          <p className="text-sm text-muted">
            {t("oldest", {
              job: stock.oldest.factoryOrder,
              days: stock.oldest.days,
            })}
          </p>
        </div>
      ) : null}
      {children}
    </SectionCard>
  );
}

/**
 * Whether their jobs left on or before the delivery date. A percentage only
 * once there is enough history; until then, the counts.
 */
export function ShippedOnTimeCard({ shipped }: { readonly shipped: Shipped }) {
  const t = useTranslations("CustomerProfile.shipped");
  const format = useFormatter();
  const date = useBusinessDateText();
  const dated = shipped.onTime + shipped.late;
  return (
    <SectionCard title={t("title")} helpText={t("help")}>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-xl font-semibold tabular-nums">
          {dated === 0
            ? t("jobs", { count: shipped.jobs })
            : shipped.share === null
              ? t("counts", { onTime: shipped.onTime, dated })
              : format.number(shipped.share, {
                  style: "percent",
                  maximumFractionDigits: 0,
                })}
        </span>
        <span className="text-sm text-muted">
          {shipped.share === null
            ? t("since", { date: date(shipped.since) })
            : t("countsSince", {
                onTime: shipped.onTime,
                dated,
                date: date(shipped.since),
              })}
        </span>
      </p>
      <DescriptionList
        layout="columns"
        items={[
          ...(dated
            ? [
                {
                  id: "late",
                  label: t("late"),
                  value: t("jobs", { count: shipped.late }),
                },
              ]
            : []),
          ...(shipped.late
            ? [
                {
                  id: "average",
                  label: t("averageLate"),
                  value: t("days", {
                    days: Math.round(shipped.averageDaysLate * 10) / 10,
                  }),
                },
              ]
            : []),
          ...(shipped.undated
            ? [
                {
                  id: "undated",
                  label: t("undated"),
                  value: t("jobs", { count: shipped.undated }),
                },
              ]
            : []),
        ]}
      />
    </SectionCard>
  );
}
