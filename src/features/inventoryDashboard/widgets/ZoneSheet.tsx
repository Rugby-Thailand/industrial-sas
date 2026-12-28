"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCan } from "@/hooks/useCan";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  finishedGoodsAtLocationPath,
  jobScanRecordsPath,
} from "@/lib/navigation";
import { SPACE_INSIGHT_RULES } from "../../../../convex/model/dashboard/spaceInsights";
import { addDays, dayNumber } from "../../../../convex/model/hr/calendar";
import {
  useSpaceZone,
  type DashboardContext,
  type Ready,
} from "../dashboardApi";
import { formatDay } from "../period";
import { ChartFrame, ChartViewScope } from "./charts";
import { RowLink, RowLinks, useLeavingSheet } from "./ListSheet";
import { FloorStatusPill, LiquidGauge, useGaugeValueText } from "./liquidGauge";
import { pctStep, pctTone } from "./mapScale";
import { KpiTile, WhenReady, useNumbers } from "./parts";
import { Sparkline } from "./sparkline";

type Detail = Extract<Ready<"spaceZone">, { days: unknown }>;

/**
 * One zone of the space map: its floor use over the last 30 days, the jobs
 * in it, its customers and old stock. Uses the shared Back-aware
 * Sheet, a half sheet from the bottom on phones (the map stays in view above)
 * and a side sheet from 768px; a link inside it first gives the sheet's
 * history entry back.
 */
export function ZoneSheet({
  ctx,
  zone,
  open,
  onOpenChange,
  onClosed,
  onExited,
}: {
  readonly ctx: DashboardContext;
  readonly zone: { readonly id: string; readonly code: string } | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Where focus goes back to when the sheet closes by itself. */
  readonly onClosed: () => void;
  /**
   * The sheet has finished closing, however it closed: clear `zone` so the
   * zone read stops (it stays through the closing animation).
   */
  readonly onExited: () => void;
}) {
  const t = useTranslations("InventoryDashboard.spaceMap.zone");
  const { completionRef, closeFocus, follow } = useLeavingSheet(() =>
    onOpenChange(false),
  );
  const state = useSpaceZone(ctx, zone?.id ?? null);
  const wide = useMediaQuery("(min-width: 768px)");
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      completionRef={completionRef}
    >
      <SheetContent
        side={wide ? "right" : "bottom"}
        className="max-h-[70dvh] gap-0 rounded-t-2xl data-[side=right]:max-h-none data-[side=right]:w-full data-[side=right]:max-w-md data-[side=right]:rounded-none"
        closeLabel={t("close")}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          onExited();
          if (closeFocus(event)) return;
          event.preventDefault();
          onClosed();
        }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("title", { zone: zone?.code ?? "" })}</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {/* The card's Chart / Table switch is behind this sheet: draw our own. */}
          <ChartViewScope value={null}>
            <RowLinks value={follow}>
              <WhenReady state={state}>
                {(detail) =>
                  "days" in detail && detail.zone ? (
                    <ZoneDetail ctx={ctx} detail={detail} />
                  ) : (
                    <p className="text-sm text-muted">{t("notFound")}</p>
                  )
                }
              </WhenReady>
            </RowLinks>
          </ChartViewScope>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-sm font-semibold text-text">{title}</h3>
      {children}
    </section>
  );
}

function ZoneDetail({
  ctx,
  detail,
}: {
  readonly ctx: DashboardContext;
  readonly detail: Detail;
}) {
  const t = useTranslations("InventoryDashboard.spaceMap.zone");
  const gauge = useTranslations("InventoryDashboard.gauge");
  const gaugeText = useGaugeValueText();
  const locale = useLocale();
  const numbers = useNumbers();
  const canSeeTickets = useCan("scanRecords", "read");
  // The pallets tab borrows the storage layout Read.
  const canSeePallets = useCan("buildings", "read");
  const { zone, jobs } = detail;
  const windowDays = SPACE_INSIGHT_RULES.windowDays;
  const from = addDays(ctx.today, 1 - windowDays);
  const start = dayNumber(from)!;
  const day = (date: string) => formatDay(date, locale, ctx.today);
  const peaks = new Map(detail.days.map((row) => [row.date, row.peakPct]));
  const link = (href: string, label: string) => (
    <RowLink
      href={href}
      // A tap target: the full touch height.
      className="flex min-h-touch w-fit items-center rounded font-semibold text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {label}
    </RowLink>
  );
  return (
    <>
      {/* Floor used now on its own row: a tall tank beside the value. */}
      <div className="flex items-center gap-4">
        {zone.pct === null ? null : (
          <LiquidGauge
            size="sheet"
            value={zone.pct}
            fullPct={detail.zoneFullPct}
            label={gauge("zoneLabel", { zone: zone.code })}
            valueText={gaugeText(zone.pct, detail.zoneFullPct)}
          />
        )}
        <KpiTile
          large
          value={zone.pct === null ? "—" : numbers.pct(zone.pct)}
          sub={t("usedNow")}
          tone={
            zone.pct === null
              ? undefined
              : pctTone(zone.pct, detail.zoneFullPct)
          }
          delta={
            zone.pct === null ? null : (
              <div className="mt-1.5">
                <FloorStatusPill pct={zone.pct} fullPct={detail.zoneFullPct} />
              </div>
            )
          }
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <KpiTile
          value={numbers.number(detail.fullDays)}
          sub={
            <>
              {t("daysFull")}
              <span className="block">
                {t("daysRecorded", { recorded: detail.recordedDays })}
              </span>
            </>
          }
        />
        <KpiTile
          value={jobs.capped ? "—" : numbers.number(jobs.count)}
          sub={t("jobsHere", { count: jobs.count })}
        />
      </div>
      {detail.days.length ? (
        <ChartFrame
          table={{
            caption: t("trendLabel"),
            columns: [
              { label: t("day") },
              { label: t("peak"), numeric: true },
              { label: t("last"), numeric: true },
            ],
            rows: detail.days.map((entry) => ({
              id: entry.date,
              cells: [
                day(entry.date),
                numbers.pct(entry.peakPct),
                numbers.pct(entry.lastPct),
              ],
            })),
          }}
        >
          <Sparkline
            label={t("trendLabel")}
            points={detail.days.map((entry) => ({
              x: dayNumber(entry.date)! - start,
              pct: entry.peakPct,
            }))}
            xMax={windowDays - 1}
            threshold={detail.zoneFullPct}
            thresholdLabel={t("fullLine", { pct: detail.zoneFullPct })}
            splitAtGaps
            strip={Array.from({ length: windowDays }, (_, index) => {
              const peak = peaks.get(addDays(from, index));
              return peak === undefined
                ? null
                : pctStep(peak, detail.zoneFullPct);
            })}
            axis={{ from: day(from), to: day(ctx.today) }}
          />
          <p className="text-xs text-muted">{t("trendLabel")}</p>
        </ChartFrame>
      ) : (
        <p className="text-sm text-muted">{t("trendEmpty")}</p>
      )}
      <Section title={t("jobsTitle")}>
        {jobs.capped ? (
          <p className="text-sm text-muted">{t("jobsCapped")}</p>
        ) : jobs.count === 0 ? (
          <p className="text-sm text-muted">{t("jobsEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {jobs.oldest.map((job) => (
              <li key={job.id} className="py-1.5">
                <b className="font-semibold">{job.factoryOrder}</b>
                <span className="block text-xs text-muted">
                  {t("jobLine", {
                    customer: job.customerName ?? t("noCustomer"),
                    days: job.daysInStock,
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm">
          {t("oldStock", { count: jobs.oldStock, days: detail.oldStockDays })}
        </p>
        {canSeeTickets
          ? link(
              jobScanRecordsPath({
                warehouseId: ctx.warehouseId,
                search: "",
                locationId: zone.locationId,
              }),
              t("seeTickets"),
            )
          : null}
      </Section>
      {jobs.customers.length ? (
        <Section title={t("customersTitle")}>
          <ul className="space-y-1 text-sm">
            {jobs.customers.map((customer, index) => (
              <li key={`${customer.name ?? ""}-${index}`}>
                {t("customerLine", {
                  name: customer.name ?? t("noCustomer"),
                  jobs: customer.jobs,
                })}
              </li>
            ))}
          </ul>
          {jobs.otherCustomers ? (
            <p className="text-xs text-muted">
              {t("otherCustomers", { count: jobs.otherCustomers })}
            </p>
          ) : null}
        </Section>
      ) : null}
      {canSeePallets
        ? link(
            finishedGoodsAtLocationPath(ctx.warehouseId, {
              locationId: zone.locationId,
              code: zone.code,
            }),
            t("seePallets"),
          )
        : null}
    </>
  );
}
