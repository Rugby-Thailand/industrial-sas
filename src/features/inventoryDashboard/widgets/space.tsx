"use client";

import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusIcon } from "@/components/ui/StatusIcon";
import { useZones, type Ready } from "../dashboardApi";
import { formatDay } from "../period";
import { BarList, ChartFrame, type Bar } from "./charts";
import { TopRows } from "./ListSheet";
import { FloorStatusPill, LiquidGauge, useGaugeValueText } from "./liquidGauge";
import { NEARLY_FULL_PCT, ZONE_BAR_FILL, pctStep, pctTone } from "./mapScale";
import {
  Code,
  KpiTile,
  WhenReady,
  WidgetCard,
  joinDots,
  useNumbers,
  type WidgetProps,
} from "./parts";

type Zones = Ready<"zones">;

/** Floor used by registered pallets, weighted by each zone's floor area. */
export function floorUsedPct(zones: Zones["zones"]) {
  let area = 0;
  let used = 0;
  for (const zone of zones) {
    if (zone.pct === null) continue;
    const size = zone.widthMm * zone.depthMm;
    area += size;
    used += (zone.pct / 100) * size;
  }
  return area > 0 ? Math.round((used / area) * 100) : null;
}

export function NoPallets() {
  const t = useTranslations("InventoryDashboard.space");
  return (
    <EmptyState compact title={t("noPallets")} body={t("noPalletsBody")} />
  );
}

/**
 * The share of the floor that registered pallets use now: the number with
 * its state in words under it, a small liquid tank beside them on the map's
 * scale.
 */
export function SpaceUsed({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.space");
  const gauge = useTranslations("InventoryDashboard.gauge");
  const gaugeText = useGaugeValueText();
  const numbers = useNumbers();
  const state = useZones(ctx);
  const fullPct = ctx.settings.zoneFullPct;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("usedInfo")}
    >
      <WhenReady state={state}>
        {(space) => {
          const pct = space.occupancyReady ? floorUsedPct(space.zones) : null;
          return (
            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <KpiTile
                  value={pct === null ? "—" : numbers.pct(pct)}
                  tone={pct === null ? undefined : pctTone(pct, fullPct)}
                  sub={
                    !space.occupancyReady
                      ? t("rebuilding")
                      : space.zones.length === 0
                        ? t("noZones")
                        : undefined
                  }
                  delta={
                    pct === null ? null : (
                      <FloorStatusPill pct={pct} fullPct={fullPct} />
                    )
                  }
                />
              </div>
              {pct === null ? null : (
                <LiquidGauge
                  size="card"
                  value={pct}
                  fullPct={fullPct}
                  label={gauge("floorLabel")}
                  valueText={gaugeText(pct, fullPct)}
                />
              )}
            </div>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}

export function FullZones({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.space");
  const numbers = useNumbers();
  const state = useZones(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("fullInfo", { pct: ctx.settings.zoneFullPct })}
    >
      <WhenReady state={state}>
        {(space) => {
          const full = space.zones.filter((zone) => zone.full);
          return (
            <KpiTile
              value={space.occupancyReady ? numbers.number(full.length) : "—"}
              tone={full.length > 0 ? "danger" : undefined}
              sub={
                !space.occupancyReady
                  ? t("rebuilding")
                  : full.length
                    ? joinDots(
                        full
                          .slice(0, 6)
                          .map((zone) => (
                            <Code key={zone.id}>{zone.code}</Code>
                          )),
                      )
                    : undefined
              }
            />
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}

/**
 * The fullest zones now, with how many days of the period each was full:
 * the top five, then every zone in the sheet.
 */
export function ZoneList({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.space");
  const locale = useLocale();
  const numbers = useNumbers();
  const state = useZones(ctx);
  const fullPct = ctx.settings.zoneFullPct;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("legend", { pct: fullPct, nearly: NEARLY_FULL_PCT })}
    >
      <WhenReady state={state}>
        {(space) => {
          if (!space.hasPlacements) return <NoPallets />;
          if (!space.occupancyReady)
            return <p className="text-sm text-muted">{t("rebuilding")}</p>;
          const zones = space.zones
            .filter((zone) => zone.pct !== null)
            .sort((a, b) => b.pct! - a.pct! || a.code.localeCompare(b.code));
          const daysFull = (zone: (typeof zones)[number]) =>
            zone.daysFull === null || zone.recordedDays === null
              ? t("daysFullUnknown")
              : t("daysFull", {
                  days: zone.daysFull,
                  recorded: zone.recordedDays,
                });
          const started =
            space.historyStartedOn === null
              ? t("historyNotStarted")
              : space.historyStartedOn > space.period.from
                ? t("historySince", {
                    date: formatDay(space.historyStartedOn, locale, ctx.today),
                  })
                : null;
          return (
            <>
              <TopRows rows={zones}>
                {(some, all) => (
                  <ChartFrame
                    table={{
                      caption: t("listTitle"),
                      columns: [
                        { label: t("zone") },
                        { label: t("usedNow"), numeric: true },
                        { label: t("palletsColumn"), numeric: true },
                        { label: t("daysFullColumn") },
                      ],
                      rows: some.map((zone) => ({
                        id: zone.id,
                        cells: [
                          zone.code,
                          numbers.pct(zone.pct!),
                          zone.held ?? "—",
                          daysFull(zone),
                        ],
                      })),
                    }}
                  >
                    <BarList
                      label={t("listTitle")}
                      max={Math.max(...all.map((zone) => zone.pct!))}
                      bars={some.map((zone): Bar => {
                        // The map's scale: calm until nearly full.
                        const step = pctStep(zone.pct!, fullPct);
                        return {
                          id: zone.id,
                          label: zone.code,
                          value: zone.pct!,
                          valueLabel: numbers.pct(zone.pct!),
                          fill: ZONE_BAR_FILL[step],
                          detail: t("zoneDetail", {
                            zone: zone.code,
                            pct: zone.pct!,
                            days: daysFull(zone),
                          }),
                          ...(step === 4
                            ? { marker: <StatusIcon tone="danger" small /> }
                            : step === 3
                              ? { marker: <StatusIcon tone="warning" small /> }
                              : {}),
                        };
                      })}
                    />
                  </ChartFrame>
                )}
              </TopRows>
              {space.historyCapped ? (
                <p className="mt-1.5 text-xs text-muted">
                  {t("historyCapped")}
                </p>
              ) : null}
              {started ? (
                <p className="mt-1.5 text-xs text-muted">{started}</p>
              ) : null}
            </>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
