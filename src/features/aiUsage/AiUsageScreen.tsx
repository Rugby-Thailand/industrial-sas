"use client";

import { useQuery_experimental } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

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
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import {
  getServerBrowserQuery,
  updateBrowserQuery,
} from "@/lib/browser/history";
import {
  activeConditionCount,
  NO_FILTERS,
  presetDateRange,
  summaryRef,
  type Report,
  type UsageCriteria,
  type UsageFilters,
} from "./report";
import {
  LINK_EVENT,
  readUsageLink,
  usageViewHref,
  writeUsageLink,
  type UsageLink,
} from "./usageLink";
import {
  failureCodeOf,
  isOrganizationAccessDenial,
} from "@/lib/convex/ledgerState";
import { useEstimateRefresh } from "./useEstimateRefresh";
import { UsageBreakdown } from "./UsageBreakdown";
import { FeatureStrip, UsageStatement } from "./UsageOverview";
import { UsageToolbar } from "./UsageToolbar";
import { usageExportScope } from "./usageExport";
import { useReportExport } from "./useReportExport";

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
        <UsageReport
          key={JSON.stringify(access.clerkScope)}
          estimate={estimate}
        />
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
    locale = useLocale();
  const { clerkScope, timezone: accessTimezone } = useAiUsageAccess();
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
  // Period, dates, feature and grouping come from the page URL's validated
  // allowlist, so a refresh or link reproduces them. Member, warehouse, model
  // and environment choices stay in memory and never enter the URL.
  const snapshot = useBrowserQuery(LINK_EVENT);
  const hydrated = snapshot !== getServerBrowserQuery();
  const link = useMemo(() => readUsageLink(snapshot.search), [snapshot]);
  const [privateFilters, setPrivateFilters] =
    useState<Omit<UsageFilters, "feature">>(NO_FILTERS);
  const applied: UsageCriteria = useMemo(
    () => ({
      period: link.period,
      dates: link.dates,
      filters: { ...NO_FILTERS, ...privateFilters, feature: link.feature },
    }),
    [link, privateFilters],
  );
  const { period, dates, filters } = applied;
  // Replacing the entry keeps Back on its earlier destination: the link
  // records the view, it is not a workflow step.
  const writeLink = (view: Omit<UsageLink, "invalid">) =>
    updateBrowserQuery((query) => writeUsageLink(query, view), {
      mode: "replace",
      event: LINK_EVENT,
    });
  // Filter choices and org timezone outlive a reload, so selected names and
  // timezone-aware presets stay stable while the next answer loads.
  const [options, setOptions] = useState<Report | null>(null);
  const [retryKey, retry] = useState(0);
  const reportContent = useRef<HTMLDivElement>(null);
  const { feature, actorUserId, warehouseId, requestedModel, environment } =
    filters;
  const filter = {
    ...(feature ? { feature } : {}),
    ...(actorUserId ? { actorUserId } : {}),
    ...(warehouseId ? { warehouseId } : {}),
    ...(requestedModel ? { requestedModel } : {}),
    ...(environment ? { environment } : {}),
  };
  const scopedFilter = {
    ...filter,
    ...(clerkScope ? { expectedClerkScope: clerkScope } : {}),
  };
  const now = refreshKey * 1800000;
  // Before any report answers (a fresh Last 7 days link), the organization
  // timezone authorized by the access query computes the preset dates.
  const knownTimezone = options?.range.timezone ?? accessTimezone ?? null;
  const weekRange =
    period === "week" ? presetDateRange("week", knownTimezone, now) : null;
  // Without any known timezone, Last 7 days first reads This month only to
  // learn the organization timezone. That answer is never shown, exported
  // or retained as the week's report.
  const bootstrapping = hydrated && period === "week" && !weekRange;
  const criteriaArgs = !hydrated
    ? null
    : bootstrapping
      ? { ...scopedFilter, period: "month" as const }
      : {
          ...scopedFilter,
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
    (query.status !== "pending" && retained.answer !== answer)
  )
    setRetained({ answerKey, answer });
  const outcome =
    answer ??
    (query.status === "pending" && retained.answerKey === answerKey
      ? retained.answer
      : undefined);
  const answered =
    outcome?.ok && !("error" in outcome.value) ? outcome.value : null;
  if (answered && answered !== options) setOptions(answered);
  const data = bootstrapping ? null : answered;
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
  const exportJob = useReportExport(
    data ? JSON.stringify([criteria, data.range]) : null,
  );
  const activeExport = exportJob.status;
  const applyCriteria = (next: UsageCriteria) => {
    if (JSON.stringify(applied) === JSON.stringify(next)) return;
    exportJob.cancel();
    const { feature: nextFeature, ...rest } = next.filters;
    setPrivateFilters({
      actorUserId: rest.actorUserId,
      warehouseId: rest.warehouseId,
      requestedModel: rest.requestedModel,
      environment: rest.environment,
    });
    writeLink({
      period: next.period,
      dates: next.dates,
      feature: nextFeature,
      group: link.group,
      sort: link.sort,
    });
  };
  const privateFilterActive = Object.values(privateFilters).some(Boolean);
  const exportCsv = () => {
    if (data && estimate)
      void exportJob.run(usageExportScope(data, scopedFilter, estimate));
  };
  const authFailure =
    query.status === "error" ? failureCodeOf(query.error) : "";
  if (
    outcome?.ok === false ||
    isOrganizationAccessDenial(authFailure) ||
    authFailure === "TENANT_SCOPE_MISMATCH"
  ) {
    return <Notice tone="danger" role="alert" title={t("denied")} />;
  }
  const failed = query.status === "error" || (outcome !== undefined && !data);
  return (
    <div
      ref={reportContent}
      tabIndex={-1}
      className="min-w-0 space-y-5 sm:space-y-8"
    >
      {link.invalid ? <Notice tone="warning" title={t("linkInvalid")} /> : null}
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
              variant="ghost"
              aria-label={
                activeExport === "pending"
                  ? t("cancelExport")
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
              disabled={!estimate && activeExport !== "pending"}
              onClick={
                activeExport === "pending" ? exportJob.cancel : exportCsv
              }
            >
              {t(activeExport === "pending" ? "cancelExport" : "exportShort")}
            </Button>
          ) : null
        }
        viewLink={() =>
          usageViewHref(window.location, {
            period: link.period,
            dates: link.dates,
            feature: link.feature,
            group: link.group,
            sort: link.sort,
          })
        }
      />
      {privateFilterActive ? (
        <p className="-mt-3 text-xs text-muted sm:-mt-6">{t("linkPrivate")}</p>
      ) : null}
      <span role="status" className="sr-only">
        {activeExport === "pending" ? t("exporting") : ""}
      </span>
      {failed ? (
        <Notice
          tone="danger"
          role="alert"
          title={t("queryError")}
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                reportContent.current?.focus();
                retry((value) => value + 1);
              }}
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
            group={link.group}
            sort={link.sort}
            onViewChange={(view) =>
              writeLink({
                period: link.period,
                dates: link.dates,
                feature: link.feature,
                ...view,
              })
            }
          />
          <RecentActivity
            args={{ ...scopedFilter, from: data.range.from, to: data.range.to }}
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
