"use client";

import { useConvex, useQuery } from "@/lib/convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

import { FEATURES, type Feature } from "../../../convex/model/aiUsage/usage";
import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { Notice } from "@/components/ui/Notice";
import { Skeleton } from "@/components/ui/skeleton";
import {
  unavailableEstimate,
  withCurrentStatus,
  type UsageEstimate,
} from "@/lib/aiUsage/estimateSources";
import { AutomaticEstimate } from "./AutomaticEstimate";
import { useUsageFormat } from "./format";
import { RecentActivity } from "./RecentActivity";
import {
  activeConditionCount,
  NO_FILTERS,
  presetDateRange,
  summaryRef,
  type DateRange,
  type Period,
  type Report,
  type UsageCriteria,
  type UsageFilters,
} from "./report";
import { downloadCsv } from "@/lib/csv";
import { useEstimateRefresh } from "./useEstimateRefresh";
import { UsageBreakdown } from "./UsageBreakdown";
import { FeatureStrip, UsageStatement } from "./UsageOverview";
import { UsageToolbar } from "./UsageToolbar";
import {
  exportUsage,
  usageExportSource,
  usageExportScope,
} from "./usageExport";

/** Translation key of each feature's label. */
const FEATURE_LABEL_KEYS: Readonly<Record<Feature, string>> = Object.freeze({
  JOB_TICKET_SCAN: "image",
  LOCATION_LABEL_SCAN: "locationScan",
  AI_SEARCH: "search",
  CUSTOMER_SETUP: "customerSetup",
  CUSTOMER_PROBLEM: "customerProblem",
  STAFF_CHAT: "staffChat",
});

/**
 * The AI usage report. `estimate` is the server-loaded automatic estimate
 * snapshot (public FX rate and funding policy, cached for one day); it never
 * rejects and carries no tenant data or credentials.
 */
export function AiUsageScreen({
  estimate,
}: {
  readonly estimate: Promise<UsageEstimate>;
}) {
  const t = useTranslations("AiUsage"),
    access = useAiUsageAccess();
  // Organization-scoped access, independent of warehouse permissions.
  return (
    <>
      <PageHeader
        title={t("title")}
        helpText={t("summary")}
        backFallbackHref={null}
      />
      {access.status === "LOADING" ? (
        <p role="status">{t("loading")}</p>
      ) : access.status === "READY" &&
        access.permissions.includes("aiUsage.read") ? (
        <UsageReport estimate={estimate} />
      ) : (
        <Notice title={t("denied")} />
      )}
    </>
  );
}

/** The resolved snapshot; undefined while it loads. */
function useEstimate(source: Promise<UsageEstimate>) {
  const [loaded, setLoaded] = useState<{
    source: Promise<UsageEstimate>;
    value: UsageEstimate;
  } | null>(null);
  useEffect(() => {
    let current = true;
    source.then(
      (value) => current && setLoaded({ source, value }),
      () =>
        current &&
        setLoaded({ source, value: unavailableEstimate(Date.now()) }),
    );
    return () => {
      current = false;
    };
  }, [source]);
  return loaded?.source === source ? loaded.value : undefined;
}

function UsageReport({
  estimate: source,
}: {
  estimate: Promise<UsageEstimate>;
}) {
  const t = useTranslations("AiUsage"),
    locale = useLocale(),
    convex = useConvex();
  // Convex queries do not invalidate with time alone. Re-key at half-hour
  // boundaries, including midnight in every supported organization timezone.
  const [refreshKey, setRefreshKey] = useState(() =>
    Math.floor(Date.now() / 1800000),
  );
  useEffect(() => {
    const refresh = () => setRefreshKey(Math.floor(Date.now() / 1800000));
    const timer = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const [period, setPeriod] = useState<Period>("month");
  const [dates, setDates] = useState<DateRange | null>(null);
  const [filters, setFilters] = useState<UsageFilters>(NO_FILTERS);
  // Filter choices and org timezone outlive a reload, so selected names and
  // timezone-aware presets stay stable while the next answer loads.
  const [options, setOptions] = useState<Report | null>(null);
  const [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState<
      "exportError" | "exportChanged" | null
    >(null);
  const exportLife = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      exportLife.current?.abort();
      exportLife.current = null;
    },
    [],
  );
  const { feature, actorUserId, warehouseId, requestedModel, environment } =
    filters;
  const filter = {
    ...(feature ? { feature } : {}),
    ...(actorUserId ? { actorUserId } : {}),
    ...(warehouseId ? { warehouseId } : {}),
    ...(requestedModel ? { requestedModel } : {}),
    ...(environment ? { environment } : {}),
  };
  const now = refreshKey * 1800000;
  const knownTimezone = options?.range.timezone ?? null;
  const weekRange =
    period === "week" ? presetDateRange("week", knownTimezone, now) : null;
  const criteriaArgs =
    period === "week" && !weekRange
      ? null
      : {
          ...filter,
          ...(period === "custom" && dates
            ? dates
            : period === "week" && weekRange
              ? weekRange
              : {
                  period:
                    period === "today"
                      ? ("today" as const)
                      : ("month" as const),
                }),
        };
  const criteria = JSON.stringify(criteriaArgs);
  const answer = useQuery(
    summaryRef,
    criteriaArgs ? { refreshKey, ...criteriaArgs } : "skip",
  );
  // Keep the mounted report through clock-only subscription reloads. A change
  // to the requested period or filters must still discard the previous answer.
  const [retained, setRetained] = useState({ criteria, answer });
  if (
    retained.criteria !== criteria ||
    (answer !== undefined && retained.answer !== answer)
  )
    setRetained({ criteria, answer });
  const outcome =
    answer ?? (retained.criteria === criteria ? retained.answer : undefined);
  const data =
    outcome?.ok && !("error" in outcome.value) ? outcome.value : null;
  if (data && data !== options) setOptions(data);
  const applyCriteria = (next: UsageCriteria) => {
    setPeriod(next.period);
    setDates(next.dates);
    setFilters(next.filters);
  };
  const loadedEstimate = useEstimate(source);
  useEstimateRefresh(loadedEstimate);
  // A page left open past a source's refresh window shows it as stale; the
  // CSV freezes exactly this snapshot.
  const estimate = useMemo(
    () =>
      loadedEstimate && withCurrentStatus(loadedEstimate, refreshKey * 1800000),
    [loadedEstimate, refreshKey],
  );
  const format = useUsageFormat(estimate ?? null);
  const label = (kind: Feature) => t(FEATURE_LABEL_KEYS[kind]);
  const shownFeatures = FEATURES.filter((kind) => !feature || feature === kind);
  async function exportCsv() {
    if (!data || !estimate) return;
    // One lifecycle per export: a newer export or the report's unmount (an
    // organization switch or sign-out unmounts it) invalidates this one.
    exportLife.current?.abort();
    const life = new AbortController();
    exportLife.current = life;
    const scope = usageExportScope(data, filter, estimate);
    setExporting(true);
    setExportError(null);
    const result = await exportUsage(
      usageExportSource(convex, life.signal),
      scope,
      () => !life.signal.aborted,
    ).finally(() => life.abort());
    if (result.kind === "CANCELLED" || exportLife.current !== life) return;
    exportLife.current = null;
    setExporting(false);
    if (result.kind === "FAILED") {
      setExportError(
        result.reason === "CHANGED" ? "exportChanged" : "exportError",
      );
      return;
    }
    try {
      downloadCsv(result.fileName, result.csv);
    } catch {
      setExportError("exportError");
    }
  }
  const rangeTimezone = data?.range.timezone;
  const trackingDateFormatter = useMemo(
    () =>
      rangeTimezone
        ? new Intl.DateTimeFormat(locale, {
            dateStyle: "medium",
            timeZone: rangeTimezone,
          })
        : null,
    [locale, rangeTimezone],
  );
  return (
    <div className="min-w-0 space-y-8">
      <UsageToolbar
        period={period}
        dates={dates}
        range={data?.range ?? null}
        timezone={data?.range.timezone ?? knownTimezone}
        now={now}
        filters={filters}
        onApply={applyCriteria}
        options={data ?? options}
        featureLabel={label}
      />
      {outcome === undefined ? (
        <div aria-busy="true" className="space-y-4">
          <p role="status" className="sr-only">
            {t("loading")}
          </p>
          <Skeleton className="h-24 w-full rounded-lg" />
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-5">
            {FEATURES.map((kind) => (
              <Skeleton key={kind} className="h-16 w-full rounded-lg" />
            ))}
          </div>
        </div>
      ) : !outcome.ok ? (
        <Notice tone="danger" role="alert" title={t("denied")} />
      ) : !data ? (
        <Notice tone="danger" role="alert" title={t("queryError")} />
      ) : (
        <>
          {data.trackingStartedAt && trackingDateFormatter ? (
            <p className="-mt-3 text-xs text-muted">
              {t("started", {
                date: trackingDateFormatter.format(data.trackingStartedAt),
              })}
            </p>
          ) : null}
          {exportError ? (
            <Notice tone="danger" role="alert" title={t(exportError)} />
          ) : null}
          {!data.complete ? (
            <Notice tone="warning" title={t("partial")} />
          ) : null}
          <div>
            <UsageStatement
              report={data}
              features={shownFeatures}
              filterCount={activeConditionCount(period, filters)}
              estimate={estimate}
              format={format}
            />
            <FeatureStrip
              report={data}
              features={shownFeatures}
              selected={feature}
              onSelect={(next) => setFilters({ ...filters, feature: next })}
              featureLabel={label}
              format={format}
            />
            {shownFeatures.some(
              (kind) => data.byFeature[kind].operationCount > 0,
            ) ? (
              <p className="mt-2 max-w-prose text-xs leading-relaxed text-muted">
                {t("completeAverage")}
              </p>
            ) : null}
          </div>
          <UsageBreakdown
            report={data}
            criteria={criteria}
            featureLabel={label}
            format={format}
            csvExport={{
              canExport: estimate !== undefined,
              exporting,
              filtered: activeConditionCount(period, filters) > 0,
              onExport: () => void exportCsv(),
            }}
          />
          <RecentActivity
            args={{ ...filter, from: data.range.from, to: data.range.to }}
            signature={JSON.stringify(data.byFeature)}
            timezone={data.range.timezone}
            featureLabel={label}
            usd={format.usd}
            thb={format.thb}
          />
          <AutomaticEstimate
            estimate={estimate}
            format={format}
            timezone={data.range.timezone}
          />
        </>
      )}
    </div>
  );
}
