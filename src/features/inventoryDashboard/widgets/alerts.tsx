"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { jobScanRecordsPath } from "@/lib/navigation";
import { useAlerts } from "../dashboardApi";
import { BarList, ChartFrame } from "./charts";
import {
  Figure,
  StatusIcon,
  WhenReady,
  WidgetCard,
  useCountText,
  useFilterScope,
  type Count,
  type Tone,
  type WidgetProps,
} from "./parts";
import { ZONE_FILTERS } from "./registry";

function AlertRow({
  tone,
  label,
  value,
  meta,
}: {
  readonly tone: Tone;
  readonly label: string;
  readonly value: string;
  readonly meta: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-0.5 border-t border-border py-2 first:border-t-0">
      <span className="row-span-2">
        <StatusIcon tone={tone} />
      </span>
      <b className="min-w-0 text-sm font-semibold text-text">{label}</b>
      <span className="row-span-2 rounded-full bg-raised px-2.5 py-0.5 text-sm font-bold text-text">
        {value}
      </span>
      <span className="min-w-0 text-xs text-muted">{meta}</span>
    </li>
  );
}

const hasAny = ({ count, capped }: Count) => capped || (count ?? 0) > 0;

/** Everything that needs action now, worst first. */
export function DoNow({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.doNow");
  const count = useCountText();
  const canFix = useCan("scanRecords", "read");
  const state = useAlerts(ctx);
  // Full zones count registered pallets: only the building filter applies.
  const zoneScope = useFilterScope(ctx, ZONE_FILTERS);
  const { soonDays, oldStockDays, zoneFullPct } = ctx.settings;
  const fix = canFix ? (
    <Link
      href={jobScanRecordsPath()}
      className="font-semibold text-link underline-offset-2 hover:underline"
    >
      {t("fixDates")}
    </Link>
  ) : (
    t("fixDatesHint")
  );
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("title")}
    >
      <WhenReady state={state}>
        {(alerts) => (
          <ul>
            <AlertRow
              tone={hasAny(alerts.late) ? "danger" : "ok"}
              label={t("late")}
              value={count.jobs(alerts.late)}
              meta={
                !hasAny(alerts.late)
                  ? t("none")
                  : alerts.late.mostDaysLate === null
                    ? count.tooManyHint
                    : t("mostLate", { days: alerts.late.mostDaysLate })
              }
            />
            <AlertRow
              tone={hasAny(alerts.dueSoon) ? "warning" : "ok"}
              label={t("dueSoon", { days: soonDays })}
              value={count.jobs(alerts.dueSoon)}
              meta={
                alerts.dueSoon.count === null
                  ? count.tooManyHint
                  : hasAny(alerts.dueSoon)
                    ? t("dueSoonMeta")
                    : t("none")
              }
            />
            {ctx.hasPlacements ? (
              <AlertRow
                tone={alerts.fullZones.count > 0 ? "danger" : "ok"}
                label={t("fullZones", { pct: zoneFullPct })}
                value={
                  alerts.fullZones.capped
                    ? "—"
                    : t("zones", { count: alerts.fullZones.count })
                }
                meta={
                  <>
                    {!alerts.fullZones.occupancyReady
                      ? t("occupancyRebuilding")
                      : alerts.fullZones.codes.length
                        ? t("fullZonesMeta", {
                            codes: alerts.fullZones.codes.join(" · "),
                          })
                        : t("fullZonesNone")}
                    {zoneScope.note ? (
                      <span className="block">{zoneScope.note}</span>
                    ) : null}
                  </>
                }
              />
            ) : null}
            <AlertRow
              tone={hasAny(alerts.oldStock) ? "warning" : "ok"}
              label={t("oldStock", { days: oldStockDays })}
              value={count.jobs(alerts.oldStock)}
              meta={
                alerts.oldStock.count === null
                  ? count.tooManyHint
                  : hasAny(alerts.oldStock)
                    ? t("oldStockMeta")
                    : t("none")
              }
            />
            {hasAny(alerts.unreadableDates) ? (
              <AlertRow
                tone="info"
                label={t("unreadable")}
                value={count.jobs(alerts.unreadableDates)}
                meta={fix}
              />
            ) : null}
            {hasAny(alerts.noDeliveryDate) ? (
              <AlertRow
                tone="info"
                label={t("noDeliveryDate")}
                value={count.jobs(alerts.noDeliveryDate)}
                meta={t("noDeliveryDateMeta")}
              />
            ) : null}
            {hasAny(alerts.notRead) ? (
              <AlertRow
                tone="info"
                label={t("notRead")}
                value={count.jobs(alerts.notRead)}
                meta={t("notReadMeta")}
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
    <WidgetCard ctx={ctx} definition={definition} size={size} title={t("late")}>
      <WhenReady state={state}>
        {({ late }) => (
          <Figure
            value={count.figure(late)}
            tone={hasAny(late) ? "danger" : undefined}
            unit={
              late.count === null
                ? count.tooManyHint
                : t("lateUnit", { count: late.count })
            }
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
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("soon", { days: ctx.settings.soonDays })}
    >
      <WhenReady state={state}>
        {({ dueSoon }) => (
          <Figure
            value={count.figure(dueSoon)}
            tone={hasAny(dueSoon) ? "warning" : undefined}
            unit={
              dueSoon.count === null
                ? count.tooManyHint
                : t("soonUnit", { count: dueSoon.count })
            }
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
      title={t("title")}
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
              step: 1 as const,
            },
            {
              id: "veryLate",
              label: t("over", { days: limit }),
              value: late.veryLate,
              step: 3 as const,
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
                label={t("title")}
                bars={rows.map((row) => ({
                  ...row,
                  valueLabel: String(row.value),
                  detail: t("detail", { band: row.label, count: row.value }),
                }))}
              />
              <p className="mt-2 text-xs text-muted">
                {t("mostLate", { days: late.mostDaysLate ?? 0 })} ·{" "}
                {t("darker")}
              </p>
            </ChartFrame>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
