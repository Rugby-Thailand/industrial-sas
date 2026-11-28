"use client";

import { useMutation, useQuery_experimental } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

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
  writeViewKey,
  type PublicUsageView,
} from "./usageLink";
import { api } from "../../../convex/_generated/api";
import { clientRef } from "@/lib/convex/clientRef";

export const viewRef = clientRef(api.aiUsage.views.get);
export const createViewRef = clientRef(api.aiUsage.views.create);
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
import { useStagedBreakdown } from "./stagedBreakdown";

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
  // A saved view (`?view=` alone) is resolved by the server within this
  // organization and the reader's report permission. Until it answers no
  // report is read; if it is unavailable the standard view is shown.
  const viewQuery = useQuery_experimental({
    query: viewRef,
    args:
      hydrated && link.viewKey
        ? {
            viewKey: link.viewKey,
            ...(clerkScope ? { expectedClerkScope: clerkScope } : {}),
          }
        : "skip",
  });
  const viewAnswer =
    viewQuery.status === "success" ? viewQuery.data : undefined;
  const savedView =
    link.viewKey && viewAnswer?.ok && viewAnswer.value.ok
      ? viewAnswer.value.view
      : null;
  const viewFailure = !link.viewKey
    ? null
    : viewQuery.status === "error" || (viewAnswer && !viewAnswer.ok)
      ? ("VIEW_UNAVAILABLE" as const)
      : viewAnswer?.ok && !viewAnswer.value.ok
        ? viewAnswer.value.code
        : null;
  const viewPending = Boolean(link.viewKey) && !savedView && !viewFailure;
  const applied: UsageCriteria = useMemo(
    () =>
      savedView
        ? {
            period: "custom",
            dates: { from: savedView.from, to: savedView.to },
            filters: {
              feature: savedView.feature ?? "",
              actorUserId: savedView.actorUserId ?? "",
              warehouseId: savedView.warehouseId ?? "",
              requestedModel: savedView.requestedModel ?? "",
              environment: savedView.environment ?? "",
            },
          }
        : {
            period: link.period,
            dates: link.dates,
            filters: {
              ...NO_FILTERS,
              ...privateFilters,
              feature: link.feature,
            },
          },
    [link, privateFilters, savedView],
  );
  const { period, dates, filters } = applied;
  const group = savedView?.group ?? link.group,
    sort = savedView?.sort ?? link.sort;
  // Replacing the entry keeps Back on its earlier destination: the link
  // records the view, it is not a workflow step. Writing the public keys
  // also leaves a saved view, whose filters then stay in memory.
  const writeLink = (view: PublicUsageView) =>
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
  const criteriaArgs =
    !hydrated || viewPending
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
  // A capped report's breakdown is read again in bounded, validated pages;
  // only a verified snapshot replaces the partial rows. Pinned answered
  // dates and timezone, so the range cannot move while reading.
  // The live access timezone must still be the one the report answered in;
  // otherwise no read runs and no exact result is shown until it refreshes.
  const stagedInput =
    data &&
    !data.complete &&
    (accessTimezone === undefined || accessTimezone === data.range.timezone)
      ? {
          scope: {
            ...scopedFilter,
            from: data.range.from,
            to: data.range.to,
            expectedTimezone: data.range.timezone,
          },
          dayCount: data.range.utcDays.length,
        }
      : null;
  const staged = useStagedBreakdown(
    stagedInput
      ? JSON.stringify([
          criteria,
          data?.range,
          stagedInput,
          accessTimezone ?? null,
          clerkScope ?? null,
        ])
      : null,
    stagedInput,
  );
  const stagedStatus = staged.status;
  const breakdownReport =
    data && stagedStatus.kind === "EXACT"
      ? {
          ...data,
          breakdown: stagedStatus.rows as Report["breakdown"],
          complete: true,
        }
      : data;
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
      group,
      sort,
    });
  };
  const privateFilterActive = Boolean(
    actorUserId || warehouseId || requestedModel || environment,
  );
  // Saving is explicit: only this action stores the private filters.
  const createView = useMutation(createViewRef);
  const [saved, setSaved] = useState<
    | { status: "saving" | "failed" | "conflict"; criteria: string }
    | { status: "saved"; viewKey: string; href: string; copied: boolean }
    | null
  >(null);
  const viewIdentity = JSON.stringify([criteria, group, sort]);
  const latestCriteria = useRef(viewIdentity);
  useEffect(() => {
    latestCriteria.current = viewIdentity;
  }, [viewIdentity]);
  // Every save is one operation bound to an epoch of this mounted report.
  // The epoch advances on any committed URL entry change (including Back,
  // Forward and same-path query changes), Clerk scope change, view change
  // or report denial, and never returns to an earlier value, so A -> B -> A
  // still invalidates a save started in A. A result from an older epoch
  // writes no URL, copies nothing and reports nothing.
  const saveOperation = useRef(0);
  const mounted = useRef(true);
  const scopeIdentity = JSON.stringify(clerkScope ?? null);
  const authFailure =
    query.status === "error" ? failureCodeOf(query.error) : "";
  const reportDenied =
    outcome?.ok === false ||
    isOrganizationAccessDenial(authFailure) ||
    authFailure === "TENANT_SCOPE_MISMATCH";
  const epoch = useRef(0);
  useLayoutEffect(() => {
    epoch.current += 1;
  }, [snapshot, scopeIdentity, viewIdentity, reportDenied]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      saveOperation.current += 1;
    };
  }, []);
  async function saveView() {
    if (!data || saved?.status === "saving") return;
    const dispatch = {
      operation: ++saveOperation.current,
      epoch: epoch.current,
      criteria: latestCriteria.current,
      href: window.location.href,
      path: window.location.pathname,
    };
    // The exact href also catches history changes the URL store was not
    // told about.
    const current = () =>
      mounted.current &&
      saveOperation.current === dispatch.operation &&
      epoch.current === dispatch.epoch &&
      window.location.href === dispatch.href;
    setSaved({ status: "saving", criteria: dispatch.criteria });
    let result;
    try {
      result = await createView({
        ...(clerkScope ? { expectedClerkScope: clerkScope } : {}),
        // The dates are local to the report that answered them.
        expectedTimezone: data.range.timezone,
        from: data.range.from,
        to: data.range.to,
        ...filter,
        group,
        sort,
      });
    } catch {
      result = null;
    }
    if (!current()) {
      if (mounted.current && saveOperation.current === dispatch.operation)
        setSaved(null);
      return;
    }
    if (!result?.ok || !result.value.ok)
      return setSaved({
        status:
          result?.ok && result.value.code === "VIEW_TIMEZONE_CHANGED"
            ? "conflict"
            : "failed",
        criteria: dispatch.criteria,
      });
    const viewKey = result.value.viewKey;
    // The URL write and the clipboard request happen together, right after
    // the check: no await separates them from it.
    updateBrowserQuery((query) => writeViewKey(query, viewKey), {
      mode: "replace",
      event: LINK_EVENT,
    });
    const href = `${window.location.origin}${dispatch.path}?view=${viewKey}`;
    let copied = true;
    try {
      await navigator.clipboard.writeText(href);
    } catch {
      copied = false;
    }
    if (mounted.current && saveOperation.current === dispatch.operation)
      setSaved({ status: "saved", viewKey, href, copied });
  }
  const savedHere =
    saved?.status === "saved" && saved.viewKey === link.viewKey ? saved : null;
  const saveFailed =
    (saved?.status === "failed" || saved?.status === "conflict") &&
    saved.criteria === viewIdentity
      ? saved.status
      : null;
  const exportCsv = () => {
    if (data && estimate)
      void exportJob.run(usageExportScope(data, scopedFilter, estimate));
  };
  if (reportDenied) {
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
      {viewFailure ? (
        <Notice
          tone="warning"
          role="alert"
          title={t(
            viewFailure === "VIEW_TIMEZONE_CHANGED"
              ? "viewTimezoneChanged"
              : "viewUnavailable",
          )}
        />
      ) : null}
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
            period,
            dates,
            feature,
            group,
            sort,
          })
        }
      />
      {savedView || privateFilterActive ? (
        <div className="-mt-3 space-y-1 text-xs text-muted sm:-mt-6">
          {savedView ? (
            <p>{t("viewActive", { timezone: savedView.timezone })}</p>
          ) : (
            <p className="flex flex-wrap items-center gap-x-2">
              <span>{t("linkPrivate")}</span>
              {data ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto min-h-touch px-0 text-xs"
                  disabled={saved?.status === "saving"}
                  onClick={() => void saveView()}
                >
                  {t(saved?.status === "saving" ? "viewSaving" : "viewSave")}
                </Button>
              ) : null}
            </p>
          )}
          {savedHere ? (
            <p role="status" className="wrap-anywhere">
              {savedHere.copied
                ? t("viewSavedCopied")
                : t("viewSavedFallback", { href: savedHere.href })}
            </p>
          ) : saveFailed === "conflict" ? (
            <div role="alert" className="space-y-1 text-danger">
              <p>{t("viewSaveTimezoneChanged")}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSaved(null);
                  retry((value) => value + 1);
                }}
              >
                {t("retryReport")}
              </Button>
            </div>
          ) : saveFailed ? (
            <p role="alert" className="text-danger">
              {t("viewSaveFailed")}
            </p>
          ) : null}
        </div>
      ) : null}
      {/* Progress names the scope being written: the answered dates,
          timezone and conditions this export started with. */}
      <p
        role="status"
        className="-mt-3 text-xs text-muted empty:hidden sm:-mt-6"
      >
        {activeExport === "pending" && data
          ? t("exportingScope", {
              from: data.range.from,
              to: data.range.to,
              timezone: data.range.timezone,
              count: activeConditionCount(period, filters),
            })
          : ""}
      </p>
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
          ) : activeExport === "timezone" ? (
            // The answered dates belong to the old timezone: rerun the report
            // first; exporting again would only repeat the conflict.
            <Notice
              tone="danger"
              role="alert"
              title={t("exportTimezoneChanged")}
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
          {stagedStatus.kind !== "IDLE" ? (
            <div className="-mb-3 space-y-1 text-sm sm:-mb-6">
              {stagedStatus.kind === "READING" ? (
                <p role="status" className="text-muted">
                  {t("exactReading", { pages: stagedStatus.pages })}
                </p>
              ) : stagedStatus.kind === "EXACT" ? (
                <p role="status" className="text-muted">
                  {t("exactReady", {
                    time: new Intl.DateTimeFormat(locale, {
                      timeStyle: "short",
                      timeZone: data.range.timezone,
                    }).format(stagedStatus.verifiedAt),
                  })}
                </p>
              ) : stagedStatus.kind === "TIMEZONE_CHANGED" ? (
                <Notice
                  tone="danger"
                  role="alert"
                  title={t("exactTimezoneChanged")}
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
              ) : (
                <Notice
                  tone="warning"
                  role="alert"
                  title={t(
                    stagedStatus.kind === "TOO_LARGE"
                      ? "exactTooLarge"
                      : stagedStatus.kind === "CHANGING"
                        ? "exactChanging"
                        : "exactFailed",
                  )}
                  {...(stagedStatus.kind === "TOO_LARGE"
                    ? {}
                    : {
                        action: (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={staged.retry}
                          >
                            {t("exactRetry")}
                          </Button>
                        ),
                      })}
                />
              )}
            </div>
          ) : null}
          <UsageBreakdown
            report={breakdownReport ?? data}
            criteria={criteria}
            featureLabel={label}
            format={format}
            group={group}
            sort={sort}
            onViewChange={(view) => {
              // Leaving a saved view keeps its filters in memory.
              setPrivateFilters({
                actorUserId,
                warehouseId,
                requestedModel,
                environment,
              });
              writeLink({ period, dates, feature, ...view });
            }}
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
