"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { usePageSearchContext } from "@/components/shell/search/pageContext";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  useDeepLinkFocus,
  useGuardedUrl,
  useQueryParams,
  useUrlBackedState,
} from "@/lib/deepLink";
import {
  FOCUS_TARGET_IDS,
  ROUTES,
  destinationHref,
  readPeriodUrl,
} from "@/lib/navigation";
import { HR_PERIOD_CODES } from "@/lib/navigationHr";

import { formatBusinessDate, formatDateTime } from "./format";
import { HrGate, HrInlineError, HrQueryState } from "./HrShared";
import {
  CloseControls,
  CloseFailureNotice,
  DiscardRevision,
} from "./periods/CloseControls";
import { OpenDays } from "./periods/OpenDays";
import { PeriodStep } from "./periods/PeriodStep";
import {
  DraftEmployees,
  EmployeeTable,
  FrozenRows,
} from "./periods/PeriodTables";
import { PeriodTotals } from "./periods/PeriodTotals";
import { PeriodVersions } from "./periods/PeriodVersions";
import { closeFailureOf, type PeriodPreview } from "./periods/preview";

/**
 * One workplace's period in full: its totals, its versions, its days and the
 * file. Month end shows the same period among the others of its month.
 */
export function HrPeriodDetailScreen({
  periodId,
}: {
  readonly periodId: string;
}) {
  const t = useTranslations("Hr.period");
  const nav = useTranslations("Navigation");
  return (
    <>
      <PageHeader
        title={t("title")}
        helpText={t("summary")}
        breadcrumbs={[{ href: ROUTES.hrPeriods, label: nav("hrPeriods") }]}
      />
      {/* Closed history uses its frozen timezone, so an unsupported current
          zone does not block it; the draft view explains the restriction. */}
      <HrGate code={HR_PERIOD_CODES} allowUnsupportedTimezone>
        <PeriodContent periodId={periodId} />
      </HrGate>
    </>
  );
}

function PeriodContent({ periodId }: { readonly periodId: string }) {
  const t = useTranslations("Hr.period");
  const params = useQueryParams();
  const url = readPeriodUrl(params);
  const navigate = useGuardedUrl();
  // The shown version follows `?version=`, so a link, reload or Back opens it.
  const [version, setVersionState] = useUrlBackedState<number | undefined>(
    params.toString(),
    url.version,
  );
  const setVersion = (next: number | undefined) =>
    navigate(
      destinationHref({
        key: "hr.period",
        periodId,
        ...(next === undefined ? {} : { version: next }),
      }) ?? ROUTES.hrPeriods,
      () => setVersionState(next),
    );
  const outcome = useQuery(
    hrRefs.periodPreview,
    url.invalidVersion
      ? "skip"
      : {
          periodId,
          clockFree: true,
          ...(version === undefined ? {} : { version }),
        },
  );
  // The export area (or why export is not possible yet) once loaded.
  useDeepLinkFocus(
    url.focus === undefined ? null : FOCUS_TARGET_IDS.export,
    outcome?.ok === true && outcome.value.ok,
    `${periodId}?${params.toString()}`,
  );
  if (url.invalidVersion)
    return (
      <div className="space-y-3">
        <HrInlineError code="VERSION_NOT_FOUND" />
        <Button
          type="button"
          variant="outline"
          onClick={() => setVersion(undefined)}
        >
          {t("showCurrent")}
        </Button>
      </div>
    );
  return (
    <HrQueryState outcome={outcome}>
      {() => {
        if (!outcome?.ok) return null;
        const result = outcome.value;
        if (!result.ok)
          return (
            <div className="space-y-3">
              <HrInlineError code={result.code} />
              {version === undefined ? null : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setVersion(undefined)}
                >
                  {t("showCurrent")}
                </Button>
              )}
            </div>
          );
        return (
          <PeriodView
            preview={result}
            version={version}
            onVersion={setVersion}
          />
        );
      }}
    </HrQueryState>
  );
}

function PeriodView({
  preview,
  version,
  onVersion,
}: {
  readonly preview: PeriodPreview;
  readonly version: number | undefined;
  readonly onVersion: (version: number | undefined) => void;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const id = useId();
  const { period, view } = preview;
  usePageSearchContext({
    page: "hr.period",
    period: {
      id: period.id,
      startDate: period.startDate,
      endDate: period.endDate,
      siteCode: period.siteCode,
      latestClosedVersion: period.latestClosedVersion,
      ...(view.kind === "CLOSED" ? { version: view.version } : {}),
    },
  });

  // The version on screen: an explicit one, else the current draft or the
  // latest closed version.
  const shown =
    view.kind === "CLOSED"
      ? { closed: true, version: view.version }
      : { closed: false, version: period.draftVersion };
  const current =
    period.status !== "CLOSED"
      ? !shown.closed
      : shown.closed && shown.version === period.latestClosedVersion;
  const rows = view.kind === "DRAFT" || view.kind === "CLOSED" ? view.rows : [];
  // Each shown version keeps its own list positions.
  const listScope = `hr-period:${period.id}:${shown.closed ? `v${shown.version}` : `draft${shown.version}`}`;
  const closeFailure = closeFailureOf(view);

  return (
    <div className="space-y-5">
      <section className="space-y-4" aria-labelledby={`${id}-heading`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id={`${id}-heading`}
              className="text-lg leading-7 font-semibold text-text sm:text-xl"
            >
              {t("rangeTitle", {
                from: formatBusinessDate(period.startDate, locale, {
                  short: true,
                }),
                to: formatBusinessDate(period.endDate, locale, { short: true }),
              })}
            </h2>
            <p className="text-sm text-muted">
              {period.siteCode} · {period.siteName} · {period.timezone}
            </p>
          </div>
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <span data-testid="hr-period-shown">
              <StatusBadge
                tone={shown.closed ? "success" : "pending"}
                label={t(shown.closed ? "shownClosed" : "shownDraft", {
                  version: shown.version,
                })}
              />
            </span>
            {view.kind === "CLOSED" ? (
              <p className="text-xs text-muted">
                {t("closedAt", {
                  at: formatDateTime(view.closedAt, locale, period.timezone),
                })}
              </p>
            ) : null}
          </div>
        </div>
        {current ? null : (
          <div
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-raised px-3 py-1 text-sm text-text"
            data-testid="hr-period-earlier"
          >
            <span>{t("earlierVersion")}</span>
            <Button
              type="button"
              variant="link"
              onClick={() => onVersion(undefined)}
            >
              {t("showCurrent")}
            </Button>
          </div>
        )}
        {view.kind === "DRAFT" || view.kind === "CLOSED" ? (
          <PeriodTotals view={view} />
        ) : null}
        {closeFailure === null ? null : (
          <CloseFailureNotice failure={closeFailure} />
        )}
        {/* The one next step for the version on screen. */}
        {view.kind === "DRAFT" || view.kind === "PAGED" ? (
          <CloseControls
            periodId={period.id}
            version={period.draftVersion}
            blocker={view.blocker}
            {...(view.kind === "DRAFT"
              ? { fingerprint: view.fingerprint, rows: view.rows }
              : { rows: [] })}
          />
        ) : (
          <PeriodStep preview={preview} />
        )}
        {period.revisionKey &&
        (view.kind === "DRAFT" || view.kind === "PAGED") ? (
          <DiscardRevision
            key={period.revisionKey}
            periodId={period.id}
            revisionKey={period.revisionKey}
            version={period.latestClosedVersion}
          />
        ) : null}
        <PeriodVersions
          preview={preview}
          version={version}
          onVersion={onVersion}
        />
      </section>

      {view.kind === "TIMEZONE_UNSUPPORTED" ? (
        <Notice
          tone="warning"
          role="alert"
          title={t("draftTimezone", { timezone: period.timezone })}
          body={t("draftTimezoneHint")}
          testId="hr-period-timezone"
        />
      ) : null}

      {view.kind === "PAGED" ? <DraftEmployees periodId={period.id} /> : null}
      {view.kind === "CLOSED" && view.rowsPaged ? (
        <Disclosure
          plain
          keepMounted
          label={t("frozenRows")}
          className="border-t border-border"
          testId="hr-period-frozen-rows"
        >
          <FrozenRows versionId={view.versionId} timezone={period.timezone} />
        </Disclosure>
      ) : null}

      {/* Days still open are the work list of a blocked draft: shown. */}
      <OpenDays rows={rows} scope={listScope} />
      {rows.length > 0 ? (
        <Disclosure
          plain
          keepMounted
          label={t("byEmployee")}
          className="border-t border-border"
          testId="hr-period-breakdown"
        >
          <EmployeeTable rows={rows} scope={listScope} />
        </Disclosure>
      ) : null}
    </div>
  );
}
