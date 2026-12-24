"use client";

import { ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StatusIcon, type StatusIconTone } from "@/components/ui/StatusIcon";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { finishedGoodsAtLocationPath } from "@/lib/navigation";
import { mapBuildingPath } from "@/lib/storageMapPaths";
import {
  SPACE_INSIGHT_RULES as RULES,
  showsForecast,
  showsHeightUse,
} from "../../../../convex/model/dashboard/spaceInsights";
import { addDays, dayNumber } from "../../../../convex/model/hr/calendar";
import {
  useSpaceFit,
  useSpaceHistory,
  type DashboardContext,
  type Ready,
} from "../dashboardApi";
import { formatDay } from "../period";
import { ChartFrame } from "./charts";
import {
  Code,
  ReadStatus,
  WidgetCard,
  joinDots,
  useNumbers,
  type WidgetProps,
} from "./parts";
import { Sparkline } from "./sparkline";

type History = Ready<"spaceHistory">;
type Fit = Ready<"spaceFit">;
const LISTED = 3;
const KNOWN_CONDITIONS = ["COOL", "DRY", "AMBIENT"];

interface Insight {
  readonly id: string;
  readonly tone: StatusIconTone;
  readonly tag: string;
  readonly title: string;
  readonly why: ReactNode;
  readonly rule: string;
  readonly chart?: ReactNode;
  readonly action?: { readonly href: string; readonly label: string } | null;
}

/** One insight: icon, what stands out, why, its chart and what to do. */
function InsightCard({ insight }: { readonly insight: Insight }) {
  return (
    <li className="grid grid-cols-[18px_minmax(0,1fr)] gap-x-2.5 py-2 first:pt-0 last:pb-0">
      <span className="pt-px">
        <StatusIcon tone={insight.tone} plain />
      </span>
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-text">{insight.title}</p>
        <p className="text-xs text-muted">{insight.why}</p>
        {insight.chart}
        {insight.action ? (
          <Link
            href={insight.action.href}
            className="relative inline-flex min-h-8 items-center gap-0.5 text-[13px] font-semibold text-link underline-offset-2 after:absolute after:inset-x-0 after:-inset-y-2 hover:underline"
          >
            {insight.action.label}
            <ChevronRight aria-hidden className="size-4" />
          </Link>
        ) : null}
      </div>
    </li>
  );
}

/** "What it means": rules over floor used by registered pallets, each with an action. */
export function SpaceInsights({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.spaceInsights");
  const locale = useLocale();
  const history = useSpaceHistory(ctx);
  const fit = useSpaceFit(ctx);
  const cards = useInsights(
    ctx,
    history.status === "ready" ? history.value : null,
    fit.status === "ready" ? fit.value : null,
  );
  const started =
    history.status === "ready" ? history.value.historyStartedOn : undefined;
  const collecting =
    started !== undefined &&
    started !== null &&
    started > addDays(ctx.today, 1 - RULES.windowDays);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      count={cards.length ? t("count", { count: cards.length }) : undefined}
      info={
        <>
          <p>{t("info")}</p>
          {cards.length ? (
            <ul className="list-disc space-y-1 pl-4">
              {cards.map((insight) => (
                <li key={insight.id}>
                  {t("rule", { tag: insight.tag, rule: insight.rule })}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      }
    >
      {history.status !== "ready" ? <ReadStatus state={history} /> : null}
      {cards.length ? (
        <ul className="divide-y divide-border">
          {cards.map((insight) => (
            <InsightCard key={insight.id} insight={insight} />
          ))}
        </ul>
      ) : history.status === "ready" && fit.status !== "loading" ? (
        <p className="text-sm text-muted">{t("none")}</p>
      ) : null}
      {started === null ? (
        <p className="mt-2 text-xs text-muted">{t("historyNotStarted")}</p>
      ) : collecting ? (
        <p className="mt-2 text-xs text-muted">
          {t("collecting", { date: formatDay(started, locale, ctx.today) })}
        </p>
      ) : null}
      {fit.status === "ready" && fit.value.capped ? (
        <p className="mt-2 text-xs text-muted">{t("fitCapped")}</p>
      ) : fit.status !== "ready" && fit.status !== "loading" ? (
        <ReadStatus state={fit} />
      ) : null}
    </WidgetCard>
  );
}

function useInsights(
  ctx: DashboardContext,
  history: History | null,
  fit: Fit | null,
): Insight[] {
  const t = useTranslations("InventoryDashboard.spaceInsights");
  const locale = useLocale();
  const numbers = useNumbers();
  // The layout and the pallets tab both read with the storage layout Read.
  const canSeeLayout = useCan("buildings", "read");
  const fullPct = ctx.settings.zoneFullPct;
  const pallets = (zone: { locationId: string; code: string }) =>
    canSeeLayout
      ? {
          href: finishedGoodsAtLocationPath(ctx.warehouseId, zone),
          label: t("oftenFullAction", { zone: zone.code }),
        }
      : null;
  const layout = (buildingId: string, label: string) =>
    canSeeLayout ? { href: mapBuildingPath(buildingId), label } : null;
  const listed = (items: readonly ReactNode[]) => [
    ...joinDots(items.slice(0, LISTED), ", "),
    items.length > LISTED ? ` +${numbers.number(items.length - LISTED)}` : null,
  ];
  /** Zone codes stay whole inside a sentence: "A-03", never "A-" / "03". */
  const code = (chunks: ReactNode) => <Code>{chunks}</Code>;
  const condition = (key: string) =>
    KNOWN_CONDITIONS.includes(key) ? t(`conditions.${key}`) : key;
  const buildingName = (id: string) =>
    history?.buildings.find((building) => building.id === id)?.name ??
    fit?.height.find((building) => building.buildingId === id)?.name ??
    "";
  const cards: Insight[] = [];
  if (history?.oftenFull.length) {
    const zones = history.oftenFull;
    cards.push({
      id: "oftenFull",
      tone: "danger",
      tag: t("oftenFullTag"),
      title: t("oftenFull", {
        count: zones.length,
        days: RULES.oftenFullDays,
      }),
      why: listed(
        zones.map((zone) =>
          t.rich("zoneDays", { zone: zone.code, days: zone.fullDays, code }),
        ),
      ),
      rule: t("oftenFullRule", { days: RULES.oftenFullDays, pct: fullPct }),
      action: pallets(zones[0]!),
    });
  }
  for (const building of history?.buildings ?? []) {
    const trend = building.forecast;
    if (!showsForecast(trend)) continue;
    const first = dayNumber(building.points[0]!.date)!;
    const lastX = dayNumber(building.points.at(-1)!.date)! - first;
    cards.push({
      id: `forecast-${building.id}`,
      tone: "warning",
      tag: t("forecastTag"),
      title:
        trend.daysToFull < 14
          ? t("forecastDays", {
              building: building.name,
              days: trend.daysToFull,
            })
          : t("forecastWeeks", {
              building: building.name,
              weeks: Math.round(trend.daysToFull / 7),
            }),
      why: t("forecastWhy", {
        from: trend.fromPct,
        to: trend.toPct,
        date: formatDay(trend.fromDate, locale, ctx.today),
        perWeek: trend.perWeekPct,
      }),
      chart: (
        <ChartFrame
          table={{
            caption: t("forecastChart", { building: building.name }),
            columns: [{ label: "" }, { label: "%", numeric: true }],
            rows: building.points.map((point) => ({
              id: point.date,
              cells: [
                formatDay(point.date, locale, ctx.today),
                numbers.pct(point.pct),
              ],
            })),
          }}
        >
          <Sparkline
            label={t("forecastChart", { building: building.name })}
            points={building.points.map((point) => ({
              x: dayNumber(point.date)! - first,
              pct: point.pct,
            }))}
            xMax={lastX + trend.daysToFull}
            threshold={fullPct}
            projection={{
              from: { x: lastX, pct: trend.trendPct },
              to: { x: lastX + trend.daysToFull, pct: fullPct },
            }}
          />
        </ChartFrame>
      ),
      rule: t("forecastRule", { pct: fullPct }),
      action: layout(
        building.id,
        t("forecastAction", { building: building.name }),
      ),
    });
  }
  if (history?.unused.length) {
    const zones = history.unused;
    const area = zones.reduce((sum, zone) => sum + zone.freeAreaSqMm, 0) / 1e6;
    cards.push({
      id: "unused",
      tone: "accent",
      tag: t("unusedTag"),
      title: t("unused", { count: zones.length, pct: RULES.unusedBelowPct }),
      why: t.rich("unusedWhy", {
        zones: () =>
          listed(zones.map((zone) => <Code key={zone.id}>{zone.code}</Code>)),
        area: numbers.number(Math.round(area)),
      }),
      rule: t("unusedRule", { pct: RULES.unusedBelowPct }),
      action: layout(
        zones[0]!.buildingId,
        t("unusedAction", { building: buildingName(zones[0]!.buildingId) }),
      ),
    });
  }
  for (const building of fit?.height ?? []) {
    if (!showsHeightUse(building)) continue;
    const metres = (mm: number) => numbers.number(Math.round(mm / 100) / 10);
    cards.push({
      id: `height-${building.buildingId}`,
      tone: "accent",
      tag: t("heightTag"),
      title: t("height", { building: building.name, pct: building.usedPct }),
      why: t("heightWhy", {
        top: metres(building.averageTopMm),
        allowed: metres(building.averageAllowedMm),
        count: building.stacks,
      }),
      rule: t("heightRule", { pct: RULES.heightUsedBelowPct }),
      action: layout(
        building.buildingId,
        t("heightAction", { building: building.name }),
      ),
    });
  }
  if (fit?.wrongCondition.length) {
    const zones = fit.wrongCondition;
    cards.push({
      id: "condition",
      tone: "warning",
      tag: t("conditionTag"),
      title: t("condition", {
        count: zones.reduce((sum, zone) => sum + zone.pallets, 0),
      }),
      why: joinDots(
        zones.slice(0, LISTED).map((zone) =>
          t.rich("conditionWhy", {
            zone: zone.code,
            product: zone.productConditions.map(condition).join(", "),
            zoneCondition: condition(zone.zoneCondition),
            code,
          }),
        ),
      ),
      rule: t("conditionRule"),
      action: canSeeLayout
        ? {
            href: finishedGoodsAtLocationPath(ctx.warehouseId, zones[0]!),
            label: t("conditionAction", { zone: zones[0]!.code }),
          }
        : null,
    });
  }
  return cards;
}
