"use client";

import { useConvex, useQuery_experimental } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";

import { FEATURES, type Feature } from "../../../convex/model/aiUsage/usage";
import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";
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
  DEFAULT_CRITERIA,
  presetDateRange,
  summaryRef,
  type Report,
  type UsageCriteria,
} from "./report";
import { downloadCsv } from "@/lib/csv";
import { failureCodeOf } from "@/lib/convex/ledgerState";
import { useEstimateRefresh } from "./useEstimateRefresh";
import { UsageBreakdown } from "./UsageBreakdown";
import { FeatureStrip, UsageStatement } from "./UsageOverview";
import { UsageToolbar } from "./UsageToolbar";
import {
  attemptsRef,
  exportUsage,
  operationsRef,
  usageExportScope,
} from "./usageExport";

/** Translation key of each feature's label. */
export const FEATURE_LABEL_KEYS: Readonly<Record<Feature, string>> =
  Object.freeze({
    JOB_TICKET_SCAN: "image",
    LOCATION_LABEL_SCAN: "locationScan",
    AI_SEARCH: "search",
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
      <header className="mb-5 space-y-1.5 sm:mb-6">
        <h1 className="text-3xl leading-tight font-semibold tracking-tight text-text sm:text-4xl">
          {t("title")}
        </h1>
        <p className="text-base leading-relaxed text-muted">
          <span className="sm:hidden">{t("summaryShort")}</span>
          <span className="hidden sm:inline">{t("summary")}</span>
        </p>
      </header>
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
  const [applied, setApplied] = useState<UsageCriteria>(DEFAULT_CRITERIA);
  const { period, dates, filters } = applied;
  // Filter choices and org timezone outlive a reload, so selected names and
  // timezone-aware presets stay stable while the next answer loads.
  const [options, setOptions] = useState<Report | null>(null);
  const [retryKey, retry] = useState(0);
  const [exportState, setExportState] = useState<{
    scope: string;
    status: "pending" | "error";
  } | null>(null);
  const exportLife = useRef({ generation: 0 });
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
  const query = useQuery_experimental({
    query: summaryRef,
    args: criteriaArgs
      ? { refreshKey, ...criteriaArgs, ...(retryKey ? { retryKey } : {}) }
      : "skip",
  });
  const answer = query.status === "success" ? query.data : undefined;
  const answerKey = JSON.stringify([criteria, retryKey]);
  // Clock-only refresh keeps the last answer. A changed scope, manual retry
  // or read failure must never display an earlier result as the new answer.
  const [retained, setRetained] = useState({ answerKey, answer });
  if (
    retained.answerKey !== answerKey ||
    (answer !== undefined && retained.answer !== answer)
  )
    setRetained({ answerKey, answer });
  const outcome =
    answer ??
    (query.status === "pending" && retained.answerKey === answerKey
      ? retained.answer
      : undefined);
  const data =
    outcome?.ok && !("error" in outcome.value) ? outcome.value : null;
  if (data && data !== options) setOptions(data);
  const applyCriteria = (next: UsageCriteria) => {
    if (JSON.stringify(applied) === JSON.stringify(next)) return;
    exportLife.current.generation++;
    setExportState(null);
    setApplied(next);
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
  const exportScopeKey = data ? JSON.stringify([criteria, data.range]) : null;
  useLayoutEffect(() => {
    const life = exportLife.current;
    return () => {
      life.generation++;
    };
  }, [exportScopeKey]);
  const activeExport =
    exportState?.scope === exportScopeKey ? exportState.status : null;
  async function exportCsv() {
    if (!data || !estimate || !exportScopeKey || activeExport === "pending")
      return;
    const life = exportLife.current,
      generation = ++life.generation,
      isCurrent = () => life.generation === generation;
    const scope = usageExportScope(data, filter, estimate);
    setExportState({ scope: exportScopeKey, status: "pending" });
    const result = await exportUsage(
      {
        operations: (query) => convex.query(operationsRef, query),
        attempts: (query) => convex.query(attemptsRef, query),
      },
      scope,
      isCurrent,
    );
    if (!isCurrent()) return;
    if (result.kind !== "READY") {
      setExportState(
        result.kind === "FAILED"
          ? { scope: exportScopeKey, status: "error" }
          : null,
      );
      return;
    }
    try {
      downloadCsv(result.fileName, result.csv);
      setExportState(null);
    } catch {
      setExportState({ scope: exportScopeKey, status: "error" });
    }
  }
  const authFailure =
    query.status === "error" ? failureCodeOf(query.error) : undefined;
  if (
    outcome?.ok === false ||
    authFailure === "ANONYMOUS" ||
    authFailure === "ACTIVE_ORGANIZATION_MISSING"
  ) {
    return <Notice tone="danger" role="alert" title={t("denied")} />;
  }
  const failed = query.status === "error" || (outcome !== undefined && !data);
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
        exportAction={
          data ? (
            <Button
              type="button"
              variant="outline"
              aria-label={
                activeExport === "pending"
                  ? t("exporting")
                  : t(
                      activeConditionCount(period, filters) > 0
                        ? "exportScopeFiltered"
                        : "exportScope",
                      {
                        from: data.range.from,
                        to: data.range.to,
                        timezone: data.range.timezone,
                      },
                    )
              }
              disabled={!estimate || activeExport === "pending"}
              onClick={() => void exportCsv()}
            >
              <Download aria-hidden="true" className="size-4" />
              {t(activeExport === "pending" ? "exporting" : "exportShort")}
            </Button>
          ) : null
        }
      />
      {failed ? (
        <Notice
          tone="danger"
          role="alert"
          title={t("queryError")}
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => retry((value) => value + 1)}
            >
              {t("retryReport")}
            </Button>
          }
        />
      ) : !data ? (
        <div aria-busy="true" className="space-y-4">
          <p role="status" className="sr-only">
            {t("loading")}
          </p>
          <Skeleton className="h-24 w-full rounded-lg" />
          <div className="grid gap-4 sm:grid-cols-3">
            {FEATURES.map((kind) => (
              <Skeleton key={kind} className="h-16 w-full rounded-lg" />
            ))}
          </div>
        </div>
      ) : (
        <>
          {data.trackingStartedAt ? (
            <p className="-mt-3 text-xs text-muted">
              {t("started", {
                date: new Intl.DateTimeFormat(locale, {
                  dateStyle: "medium",
                  timeZone: data.range.timezone,
                }).format(data.trackingStartedAt),
              })}
            </p>
          ) : null}
          {activeExport === "error" ? (
            <Notice
              tone="danger"
              role="alert"
              title={t("exportError")}
              action={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void exportCsv()}
                >
                  {t("retryExport")}
                </Button>
              }
            />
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
            <AutomaticEstimate
              estimate={estimate}
              format={format}
              timezone={data.range.timezone}
            />
            <FeatureStrip
              report={data}
              features={shownFeatures}
              selected={feature}
              onSelect={(next) =>
                applyCriteria({
                  period,
                  dates,
                  filters: { ...filters, feature: next },
                })
              }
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
          />
          <RecentActivity
            args={{ ...filter, from: data.range.from, to: data.range.to }}
            signature={JSON.stringify(data.byFeature)}
            timezone={data.range.timezone}
            featureLabel={label}
            usd={format.usd}
            thb={format.thb}
          />
        </>
      )}
    </div>
  );
}
