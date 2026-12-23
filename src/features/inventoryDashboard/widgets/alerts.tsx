"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StatusIcon, type StatusIconTone } from "@/components/ui/StatusIcon";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { jobScanRecordsPath } from "@/lib/navigation";
import { useAlerts } from "../dashboardApi";
import { RAMP } from "@/components/ui/SegmentBar";
import { BarList, ChartFrame } from "./charts";
import {
  KpiTile,
  WhenReady,
  WholeWarehouseTag,
  WidgetCard,
  useCountText,
  useFilterScope,
  type Count,
  type WidgetProps,
} from "./parts";
import { ZONE_FILTERS } from "./registry";

const rowClass =
  "flex min-h-11 w-full items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded";

/**
 * One line per alert: icon, short label, one muted detail, the count (its
 * unit for screen readers only) and a chevron when the row leads somewhere.
 */
function AlertRow({
  tone,
  label,
  detail,
  count,
  countLabel,
  scope,
  to,
}: {
  readonly tone: StatusIconTone;
  readonly label: string;
  readonly detail?: ReactNode;
  /** Active filters this row's count ignores ("Whole warehouse"). */
  readonly scope?: string | undefined;
  /** "14", "2,000+" or "—". */
  readonly count: string;
  /** "14 jobs": what screen readers hear for the count. */
  readonly countLabel: string;
  /** A page to open, or the tab to show; none for a row that only informs. */
  readonly to?: string | (() => void) | null | undefined;
}) {
  const body = (
    <>
      <StatusIcon tone={tone} plain />
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">
        {label}
        {/* Spaces keep the words apart in the row's accessible name. */}
        {detail ? (
          <>
            {" "}
            <span className="ml-0.5 text-xs font-normal text-muted">
              {detail}
            </span>
          </>
        ) : null}
      </span>{" "}
      {scope ? (
        <>
          <WholeWarehouseTag note={scope} />{" "}
        </>
      ) : null}
      <b className="text-base font-semibold text-text tabular-nums">
        <span aria-hidden>{count}</span>
        <span className="sr-only">{countLabel}</span>
      </b>
      {to ? (
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
      ) : (
        <span aria-hidden className="size-4 shrink-0" />
      )}
    </>
  );
  return (
    <li className="border-t border-border first:border-t-0">
      {typeof to === "string" ? (
        <Link href={to} className={rowClass}>
          {body}
        </Link>
      ) : to ? (
        <button type="button" onClick={to} className={rowClass}>
          {body}
        </button>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
    </li>
  );
}

const hasAny = ({ count, capped }: Count) => capped || (count ?? 0) > 0;

/** Everything that needs action now, worst first; each row leads to its list. */
export function DoNow({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.doNow");
  const count = useCountText();
  const canFix = useCan("scanRecords", "read");
  const state = useAlerts(ctx);
  // Full zones count registered pallets: only the building filter applies.
  const zoneScope = useFilterScope(ctx, ZONE_FILTERS);
  const { soonDays, oldStockDays, zoneFullPct } = ctx.settings;
  const open = ctx.openWidget ?? (() => null);
  const records = canFix ? jobScanRecordsPath() : null;
  const jobs = (alert: Count, tone: StatusIconTone) => ({
    tone: hasAny(alert) ? tone : ("success" as const),
    count: count.figure(alert),
    countLabel: count.jobs(alert),
  });
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={
        <>
          <p>
            {t("info", { soon: soonDays, old: oldStockDays, pct: zoneFullPct })}
          </p>
          {ctx.hasPlacements && zoneScope.note ? (
            <p>{t("zonesNote", { note: zoneScope.note })}</p>
          ) : null}
        </>
      }
    >
      <WhenReady state={state}>
        {(alerts) => (
          <ul>
            <AlertRow
              {...jobs(alerts.late, "danger")}
              label={t("late")}
              detail={
                alerts.late.count === null
                  ? count.narrow
                  : hasAny(alerts.late) && alerts.late.mostDaysLate !== null
                    ? t("mostLate", { days: alerts.late.mostDaysLate })
                    : null
              }
              to={hasAny(alerts.late) ? open("lateList") : null}
            />
            <AlertRow
              {...jobs(alerts.dueSoon, "warning")}
              label={t("dueSoon", { days: soonDays })}
              detail={alerts.dueSoon.count === null ? count.narrow : null}
              to={hasAny(alerts.dueSoon) ? open("shipSoon") : null}
            />
            {ctx.hasPlacements ? (
              <AlertRow
                tone={alerts.fullZones.count > 0 ? "danger" : "success"}
                label={t("fullZones")}
                count={
                  alerts.fullZones.capped
                    ? "—"
                    : count.figure({
                        count: alerts.fullZones.count,
                        capped: false,
                      })
                }
                countLabel={
                  alerts.fullZones.capped
                    ? count.jobs({ count: null, capped: true })
                    : t("zones", { count: alerts.fullZones.count })
                }
                detail={
                  alerts.fullZones.occupancyReady
                    ? alerts.fullZones.codes.join(" · ")
                    : t("occupancyRebuilding")
                }
                scope={zoneScope.note}
                to={alerts.fullZones.count > 0 ? open("spaceMap") : null}
              />
            ) : null}
            <AlertRow
              {...jobs(alerts.oldStock, "warning")}
              label={t("oldStock", { days: oldStockDays })}
              detail={alerts.oldStock.count === null ? count.narrow : null}
              to={hasAny(alerts.oldStock) ? open("oldStock") : null}
            />
            {hasAny(alerts.unreadableDates) ? (
              <AlertRow
                {...jobs(alerts.unreadableDates, "accent")}
                label={t("unreadable")}
                detail={records ? t("fixDates") : t("fixDatesHint")}
                to={records}
              />
            ) : null}
            {hasAny(alerts.noDeliveryDate) ? (
              <AlertRow
                {...jobs(alerts.noDeliveryDate, "accent")}
                label={t("noDeliveryDate")}
                detail={t("noDeliveryDateMeta")}
                to={records}
              />
            ) : null}
            {hasAny(alerts.notRead) ? (
              <AlertRow
                {...jobs(alerts.notRead, "accent")}
                label={t("notRead")}
                detail={t("notReadMeta")}
                to={records}
              />
            ) : null}
          </ul>
        )}
      </WhenReady>
    </WidgetCard>
  );
}

export function LateTile({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.tiles");
  const count = useCountText();
  const state = useAlerts(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("lateInfo")}
    >
      <WhenReady state={state}>
        {({ late }) => (
          <KpiTile
            value={count.figure(late)}
            tone={hasAny(late) ? "danger" : undefined}
            sub={late.count === null ? count.tooManyHint : undefined}
          />
        )}
      </WhenReady>
    </WidgetCard>
  );
}

export function SoonTile({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.tiles");
  const count = useCountText();
  const state = useAlerts(ctx);
  const days = ctx.settings.soonDays;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("soonInfo", { days })}
    >
      <WhenReady state={state}>
        {({ dueSoon }) => (
          <KpiTile
            value={count.figure(dueSoon)}
            tone={hasAny(dueSoon) ? "warning" : undefined}
            sub={dueSoon.count === null ? count.tooManyHint : undefined}
          />
        )}
      </WhenReady>
    </WidgetCard>
  );
}

/** Late jobs split at the "very late" limit; darker means later. */
export function HowLate({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.howLate");
  const count = useCountText();
  const state = useAlerts(ctx);
  const limit = ctx.settings.veryLateDays;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("info", { days: limit })}
    >
      <WhenReady state={state}>
        {({ late }) => {
          if (!hasAny(late))
            return <p className="text-sm text-muted">{t("nothingLate")}</p>;
          if (late.count === null || late.veryLate === null)
            return (
              <p className="text-sm text-muted">
                {t("tooMany", { jobs: count.jobs(late) })}
              </p>
            );
          const rows = [
            {
              id: "late",
              label: t("upTo", { days: limit }),
              value: late.count - late.veryLate,
              fill: RAMP[1],
            },
            {
              id: "veryLate",
              label: t("over", { days: limit }),
              value: late.veryLate,
              fill: RAMP[3],
              marker: <StatusIcon tone="danger" small />,
            },
          ];
          return (
            <ChartFrame
              table={{
                caption: t("title"),
                columns: [
                  { label: t("band") },
                  { label: t("jobs"), numeric: true },
                ],
                rows: rows.map((row) => ({
                  id: row.id,
                  cells: [row.label, row.value],
                })),
              }}
            >
              <BarList
                short
                label={t("title")}
                bars={rows.map((row) => ({
                  ...row,
                  valueLabel: String(row.value),
                  detail: t("detail", { band: row.label, count: row.value }),
                }))}
              />
              <p className="mt-1.5 text-xs text-muted">
                {t("mostLate", { days: late.mostDaysLate ?? 0 })}
              </p>
            </ChartFrame>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
