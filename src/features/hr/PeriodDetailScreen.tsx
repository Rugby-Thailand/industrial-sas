"use client";

import { useMutation, useQuery } from "convex/react";
import { ArrowRight, Download, Lock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";

import {
  useDraftGuard,
  usePendingGuard,
} from "@/components/providers/draftGuard";
import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Link } from "@/i18n/navigation";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { SelectControl } from "@/components/ui/SelectControl";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import type { RefValue } from "@/lib/convex/clientRef";
import { usePageSearchContext } from "@/components/shell/search/pageContext";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  useDeepLinkFocus,
  useGuardedUrl,
  useQueryParams,
  useUrlBackedState,
} from "@/lib/deepLink";
import {
  FOCUS_TARGET_IDS,
  HR_CODES,
  ROUTES,
  destinationHref,
  hrReviewPath,
  readPeriodUrl,
} from "@/lib/navigation";

import { ReasonField } from "./CorrectionForm";
import { formatBusinessDate, formatDateTime } from "./format";
import { compareDates } from "../../../convex/model/hr/calendar";
import {
  DayStatusBadge,
  Duration,
  HrGate,
  HrInlineError,
  HrQueryState,
  SectionTitle,
  WriteFeedback,
  useHrError,
} from "./HrShared";
import {
  HrLocalPager,
  HrPagedState,
  HrPager,
  useHrLocalPage,
  useHrPagedQuery,
} from "./HrPagedList";
import { HrDisclosure, HrStatStrip, HrStateChip, type HrStat } from "./HrUi";
import { useHrWrite, type HrWriteState } from "./useHrWrite";
import { downloadCsv } from "@/lib/csv";
import {
  attendanceSummaryFileName,
  summarizeAttendanceCsv,
} from "../../../convex/model/hr/csv";

type Preview = Extract<RefValue<typeof hrRefs.periodPreview>, { ok: true }>;
type Row = Extract<Preview["view"], { rows: unknown }>["rows"][number];
type ClosingView = Exclude<
  Extract<Preview["view"], { kind: "CLOSING" }>,
  { state: "UNAVAILABLE" }
>;
type CloseFailure = {
  readonly code: string;
  readonly employeeId?: string;
  readonly businessDate?: string;
};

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
        summary={t("summary")}
        breadcrumbs={[{ href: ROUTES.hrPeriods, label: nav("hrPeriods") }]}
      />
      {/* Closed history uses its frozen timezone, so an unsupported current
          zone does not block it; the draft view explains the restriction. */}
      <HrGate code={HR_CODES.close} allowUnsupportedTimezone>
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

interface EmployeeSummary {
  readonly employeeId: string;
  readonly code: string;
  readonly name: string;
  readonly worked: number;
  readonly outside: number;
  readonly open: number;
  readonly days: number;
}

function summarize(rows: readonly Row[]): readonly EmployeeSummary[] {
  const map = new Map<string, EmployeeSummary>();
  for (const row of rows) {
    const current = map.get(row.employeeId) ?? {
      employeeId: row.employeeId,
      code: row.employeeCode,
      name: row.employeeName,
      worked: 0,
      outside: 0,
      open: 0,
      days: 0,
    };
    map.set(row.employeeId, {
      ...current,
      worked: current.worked + row.workedMinutes,
      outside: current.outside + row.outsideShiftMinutes,
      open: current.open + (row.status === "READY" ? 0 : 1),
      days: current.days + 1,
    });
  }
  return [...map.values()];
}

function PeriodView({
  preview,
  version,
  onVersion,
}: {
  readonly preview: Preview;
  readonly version: number | undefined;
  readonly onVersion: (version: number | undefined) => void;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const id = useId();
  const { period, view, versions } = preview;
  const canExport = useHrCan(HR_CODES.export);
  const access = useHrAccess();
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

  const versionOptions = [
    ...(period.status !== "CLOSED"
      ? [
          {
            value: "",
            label: t("currentDraft", { version: period.draftVersion }),
          },
        ]
      : []),
    ...versions.map((entry) => ({
      value: String(entry.version),
      label: t("closedOption", {
        version: entry.version,
        at: formatDateTime(entry.closedAt, locale, period.timezone),
      }),
    })),
    // An older version opened by number stays selectable in the list.
    ...(view.kind === "CLOSED" &&
    !versions.some((entry) => entry.version === view.version)
      ? [
          {
            value: String(view.version),
            label: t("closedOption", {
              version: view.version,
              at: formatDateTime(view.closedAt, locale, period.timezone),
            }),
          },
        ]
      : []),
  ];
  const selectedValue =
    version !== undefined
      ? String(version)
      : period.status !== "CLOSED"
        ? ""
        : String(period.latestClosedVersion);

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
  const hasVersions = versionOptions.length > 1 || !preview.versionsComplete;
  // A linked version, or a draft that cannot be shown, opens the list (the
  // other versions are where to go next); it follows Back/Forward too.
  const [versionsOpen, setVersionsOpen] = useUrlBackedState(
    `${version ?? ""}:${view.kind}`,
    version !== undefined || view.kind === "TIMEZONE_UNSUPPORTED",
  );
  // Review opens on this period's site and days (never the future).
  const today = access.today ?? undefined;
  const reviewScope: ReviewScope = {
    ...(typeof period.warehouseId === "string"
      ? { site: period.warehouseId }
      : {}),
    from: period.startDate,
    to:
      today !== undefined && compareDates(period.endDate, today) > 0
        ? today
        : period.endDate,
  };
  const closeFailure =
    (view.kind === "DRAFT" || view.kind === "PAGED") &&
    "closeFailure" in view &&
    view.closeFailure !== undefined
      ? (view.closeFailure as CloseFailure)
      : null;

  return (
    <div className="space-y-4">
      <Panel className="space-y-4 p-4 sm:p-5" aria-labelledby={`${id}-heading`}>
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
            <HrStateChip
              tone={shown.closed ? "success" : "pending"}
              testId="hr-period-shown"
            >
              {t(shown.closed ? "shownClosed" : "shownDraft", {
                version: shown.version,
              })}
            </HrStateChip>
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
          <Totals view={view} />
        ) : null}
        {closeFailure === null ? null : (
          <CloseFailureNotice failure={closeFailure} scope={reviewScope} />
        )}
        {/* The one next step for the version on screen. */}
        {view.kind === "DRAFT" ? (
          <CloseControls
            periodId={period.id}
            version={period.draftVersion}
            blocker={view.blocker}
            fingerprint={view.fingerprint}
            rows={view.rows}
            scope={reviewScope}
          />
        ) : view.kind === "PAGED" ? (
          <CloseControls
            periodId={period.id}
            version={period.draftVersion}
            blocker={view.blocker}
            rows={null}
            scope={reviewScope}
          />
        ) : view.kind === "CLOSING" ? (
          view.state === "UNAVAILABLE" ? (
            <HrInlineError code="PERIOD_CLOSE_UNAVAILABLE" />
          ) : (
            <ClosingControls periodId={period.id} view={view} />
          )
        ) : view.kind === "CLOSED" ? (
          <ClosedControls
            periodId={period.id}
            versionId={view.versionId}
            version={view.version}
            latest={
              view.version === period.latestClosedVersion &&
              period.status === "CLOSED"
            }
            canExport={canExport}
          />
        ) : null}
        {hasVersions ||
        (period.revisionReason && period.status !== "CLOSED") ? (
          <HrDisclosure
            label={t("versions")}
            badge={
              versionOptions.length > 1 ? versionOptions.length : undefined
            }
            open={versionsOpen}
            onToggle={setVersionsOpen}
            className="border-t border-border"
            contentClassName="space-y-3"
            testId="hr-period-versions"
          >
            {period.revisionReason && period.status !== "CLOSED" ? (
              <p className="text-sm break-words text-text">
                {t("revisionReason", { reason: period.revisionReason })}
              </p>
            ) : null}
            {hasVersions ? (
              <div className="flex flex-wrap items-end gap-3">
                {versionOptions.length > 1 ? (
                  <div className="grid w-full gap-2 sm:w-80">
                    <Label htmlFor={`${id}-version`}>{t("versionLabel")}</Label>
                    <SelectControl
                      id={`${id}-version`}
                      value={selectedValue}
                      onValueChange={(value) =>
                        onVersion(value === "" ? undefined : Number(value))
                      }
                      placeholder={t("versionLabel")}
                      emptyLabel={t("versionLabel")}
                      options={versionOptions}
                    />
                  </div>
                ) : null}
                {preview.versionsComplete ? null : (
                  <VersionNumberPicker
                    latest={period.latestClosedVersion}
                    listed={versions.length}
                    onOpen={onVersion}
                  />
                )}
                {preview.versionsComplete ? null : (
                  <AllVersions
                    periodId={period.id}
                    timezone={period.timezone}
                    shown={view.kind === "CLOSED" ? view.version : undefined}
                    onOpen={onVersion}
                  />
                )}
              </div>
            ) : null}
          </HrDisclosure>
        ) : null}
      </Panel>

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
        <Panel className="py-1">
          <HrDisclosure label={t("frozenRows")} testId="hr-period-frozen-rows">
            <FrozenRows versionId={view.versionId} timezone={period.timezone} />
          </HrDisclosure>
        </Panel>
      ) : null}

      {/* Days still open are the work list of a blocked draft: shown. */}
      <ExceptionList rows={rows} scope={listScope} />
      {rows.length > 0 ? (
        <Panel className="py-1">
          <HrDisclosure label={t("byEmployee")} testId="hr-period-breakdown">
            <EmployeeTable rows={rows} scope={listScope} />
          </HrDisclosure>
        </Panel>
      ) : null}
    </div>
  );
}

/** Opens any closed version by number when more exist than the list shows. */
/**
 * Every closed version, newest first, a page at a time, so versions older
 * than the selector's newest ones are discoverable, not only by number.
 */
function AllVersions({
  periodId,
  timezone,
  shown,
  onOpen,
}: {
  readonly periodId: string;
  readonly timezone: string;
  readonly shown: number | undefined;
  readonly onOpen: (version: number) => void;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <HrDisclosure
      label={t("allVersions")}
      open={open}
      onToggle={setOpen}
      className="w-full"
      contentClassName="space-y-3"
      testId="hr-period-all-versions"
    >
      {open ? (
        <AllVersionsList
          periodId={periodId}
          timezone={timezone}
          shown={shown}
          onOpen={onOpen}
          locale={locale}
        />
      ) : null}
    </HrDisclosure>
  );
}

function AllVersionsList({
  periodId,
  timezone,
  shown,
  onOpen,
  locale,
}: {
  readonly periodId: string;
  readonly timezone: string;
  readonly shown: number | undefined;
  readonly onOpen: (version: number) => void;
  readonly locale: string;
}) {
  const t = useTranslations("Hr.period");
  const { view, paging } = useHrPagedQuery(
    hrRefs.periodVersionsPage,
    { periodId },
    `period-versions:${periodId}`,
  );
  return (
    <>
      <HrPagedState<typeof hrRefs.periodVersionsPage>
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, rows, { busy }) => (
          <ul className="space-y-1">
            {rows.map((version) => (
              <li key={version.id}>
                <Button
                  type="button"
                  variant={version.version === shown ? "active" : "ghost"}
                  aria-pressed={version.version === shown}
                  disabled={busy}
                  onClick={() => onOpen(version.version)}
                >
                  {t("closedOption", {
                    version: version.version,
                    at: formatDateTime(version.closedAt, locale, timezone),
                  })}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </HrPagedState>
      <HrPager paging={paging} label={t("allVersionsPagination")} />
    </>
  );
}

function VersionNumberPicker({
  latest,
  listed,
  onOpen,
}: {
  readonly latest: number;
  readonly listed: number;
  readonly onOpen: (version: number) => void;
}) {
  const t = useTranslations("Hr.period");
  const id = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const open = (event: FormEvent) => {
    event.preventDefault();
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > latest) {
      setError(t("versionNumberInvalid", { latest }));
      return;
    }
    setError(undefined);
    onOpen(number);
  };
  return (
    <form
      onSubmit={open}
      noValidate
      className="flex flex-wrap items-end gap-3"
      data-testid="hr-version-number"
    >
      <div className="w-full sm:w-48">
        <FormField
          id={`${id}-number`}
          label={t("versionNumber")}
          hint={t("versionNumberHint", { listed, latest })}
          {...(error === undefined ? {} : { error })}
        >
          {(field) => (
            <Input
              {...field}
              type="number"
              inputMode="numeric"
              min={1}
              max={latest}
              step={1}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        </FormField>
      </div>
      <Button type="submit" variant="outline">
        {t("openVersion")}
      </Button>
    </form>
  );
}

function Totals({ view }: { readonly view: { readonly totals: unknown } }) {
  const t = useTranslations("Hr.period");
  const totals = view.totals as {
    employees: number;
    days: number;
    exceptions?: number;
    unfinished?: number;
    workedMinutes: number;
    absentDays: number;
    leaveDays: number;
  };
  const open = (totals.exceptions ?? 0) + (totals.unfinished ?? 0);
  const items: HrStat[] = [
    {
      label: t("worked"),
      value: <Duration minutes={totals.workedMinutes} />,
      tone: "accent",
    },
    // Only a draft has days still to resolve.
    ...(totals.exceptions === undefined
      ? []
      : [
          {
            label: t("exceptions"),
            value: open,
            tone: open > 0 ? ("warning" as const) : ("success" as const),
          },
        ]),
    { label: t("employees"), value: totals.employees },
    { label: t("days"), value: totals.days },
    { label: t("absent"), value: totals.absentDays },
    { label: t("leave"), value: totals.leaveDays },
  ];
  return <HrStatStrip items={items} label={t("totals")} compact />;
}

const BLOCKER_KEYS = new Set([
  "PERIOD_INCLUDES_FUTURE",
  "PERIOD_SHIFT_UNFINISHED",
  "PERIOD_NOT_READY",
  "PERIOD_EMPTY",
]);

/** The Review queue criteria that cover one period. */
type ReviewScope = {
  readonly site?: string;
  readonly from: string;
  readonly to: string;
};

/** Open days of a complete draft per issue, in the order a reviewer fixes them. */
const ISSUE_ORDER = [
  "MISSING_RECORD",
  "MISSING_END",
  "PENDING_CORRECTION",
  "UNPLANNED_WORK",
  "IMPLAUSIBLE",
] as const;
export function openIssueCounts(rows: readonly Row[]) {
  const counts = new Map<string, number>();
  for (const row of rows)
    if (row.status === "EXCEPTION" && row.issue)
      counts.set(row.issue, (counts.get(row.issue) ?? 0) + 1);
  return ISSUE_ORDER.filter((issue) => counts.has(issue)).map((issue) => ({
    issue,
    count: counts.get(issue)!,
  }));
}

function CloseControls({
  periodId,
  version,
  blocker,
  fingerprint,
  rows,
  scope,
}: {
  readonly periodId: string;
  readonly version: number;
  readonly blocker: string | null;
  /** A complete preview's fingerprint; absent for a paged (large) draft. */
  readonly fingerprint?: string;
  /** Every row of a complete draft; null for a paged (large) draft. */
  readonly rows: readonly Row[] | null;
  readonly scope: ReviewScope;
}) {
  const t = useTranslations("Hr.period");
  const ts = useTranslations("Hr.status");
  const message = useHrError();
  const canReview = useHrCan(HR_CODES.review);
  const close = useMutation(hrRefs.beginClose);
  const write = useHrWrite(`period:close:${periodId}:${version}`);
  const confirmation = useWorkflowStep(
    "periodClose",
    `hr-period-close:${periodId}:${version}`,
    blocker === null && write.state.kind !== "SAVED",
    undefined,
    { blocked: write.pending, priority: 200 },
  );
  const confirming = confirmation.active;
  // Closing freezes a version: leave only after the server answers.
  usePendingGuard(write.pending);
  const send = async () => {
    await write.submit((requestId) =>
      close({
        requestId,
        periodId,
        ...(fingerprint === undefined
          ? {}
          : { expectedFingerprint: fingerprint }),
      }),
    );
  };
  // Open days are resolved in Review, listed for exactly this period's
  // site and days; Back returns here, where the blocker updates live.
  const openCount =
    rows === null
      ? null
      : rows.filter((row) => row.status === "EXCEPTION").length;
  const issues = rows === null ? [] : openIssueCounts(rows);
  const reviewHref =
    blocker === "PERIOD_NOT_READY" && canReview
      ? hrReviewPath({ ...scope, tab: "OPEN" })
      : null;
  return (
    <section
      id={FOCUS_TARGET_IDS.export}
      className="space-y-3 rounded-lg"
      aria-label={t("closeTitle", { version })}
    >
      {blocker === null ? (
        <p className="text-sm text-muted">
          {t(fingerprint === undefined ? "pagedReadyHint" : "readyHint")}
        </p>
      ) : (
        <Notice
          tone="warning"
          role="status"
          title={message(blocker)}
          {...(BLOCKER_KEYS.has(blocker)
            ? { body: t(`blocker.${blocker}`) }
            : {})}
          testId="hr-period-blocker"
          action={
            reviewHref === null ? null : (
              <Button asChild>
                <Link href={reviewHref} data-testid="hr-period-review">
                  {openCount === null || openCount === 0
                    ? t("reviewOpen")
                    : t("reviewOpenCount", { count: openCount })}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            )
          }
        />
      )}
      {blocker === "PERIOD_NOT_READY" && issues.length > 0 ? (
        <ul
          aria-label={t("openIssues")}
          className="flex flex-wrap gap-2 text-sm"
          data-testid="hr-period-issues"
        >
          {issues.map(({ issue, count }) => (
            <li
              key={issue}
              className="rounded-full border border-border bg-raised px-3 py-1 text-text"
            >
              {ts(`issue.${issue}`)} · {count}
            </li>
          ))}
        </ul>
      ) : null}
      {blocker !== null ? null : (
        <div className="flex flex-wrap items-center gap-3">
          {confirming ? (
            <>
              <Button
                type="button"
                disabled={write.locked}
                onClick={() => void send()}
                data-testid="hr-period-close-confirm"
              >
                <Lock aria-hidden="true" />
                {t("closeConfirm", { version })}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={write.pending}
                onClick={confirmation.back}
              >
                {t("keepDraft")}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              onClick={confirmation.enter}
              data-testid="hr-period-close"
            >
              <Lock aria-hidden="true" />
              {t("close")}
            </Button>
          )}
        </div>
      )}
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </section>
  );
}

/** Why the last close attempt was discarded, with the day to fix first. */
function CloseFailureNotice({
  failure,
  scope,
}: {
  readonly failure: CloseFailure;
  readonly scope: ReviewScope;
}) {
  const t = useTranslations("Hr.period");
  const message = useHrError();
  const canReview = useHrCan(HR_CODES.review);
  // The named day opens inside this period's filtered queue.
  const reviewHref =
    failure.code === "PERIOD_NOT_READY" && canReview
      ? hrReviewPath(
          failure.employeeId === undefined || failure.businessDate === undefined
            ? scope
            : {
                ...scope,
                employeeId: failure.employeeId,
                date: failure.businessDate,
              },
        )
      : null;
  return (
    <Notice
      tone="warning"
      role="status"
      title={t("closeFailed")}
      body={message(failure.code)}
      testId="hr-period-close-failed"
      action={
        reviewHref === null ? null : (
          <Button asChild>
            <Link href={reviewHref}>
              {t("reviewOpen")}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        )
      }
    />
  );
}

/**
 * A staged close in progress. Whoever has the period open drives the build
 * (or discard) one server step at a time; each step is applied exactly once,
 * so concurrent tabs and retries are safe, and reopening the page resumes an
 * interrupted close. A prepared candidate is published only by its reviewer.
 */
function ClosingControls({
  periodId,
  view,
}: {
  readonly periodId: string;
  readonly view: ClosingView;
}) {
  const t = useTranslations("Hr.period");
  const advance = useMutation(hrRefs.advanceClose);
  const publish = useMutation(hrRefs.publishClose);
  const cancel = useMutation(hrRefs.cancelClose);
  const { versionId, step } = view;
  const publishing = useHrWrite(`period:publish:${periodId}:${versionId}`);
  const cancelling = useHrWrite(`period:cancel:${periodId}:${versionId}`);
  usePendingGuard(publishing.pending || cancelling.pending);
  const working = view.state === "BUILDING" || view.state === "CANCELLING";
  const sent = useRef<string | null>(null);
  const drive = (force: boolean) => {
    if (!working) return;
    const key = `${versionId}:${step}`;
    if (!force && sent.current === key) return;
    sent.current = key;
    // A refused or lost step is harmless: the subscription shows the
    // current step and the next render (or Continue) sends that one.
    void advance({
      requestId: crypto.randomUUID(),
      periodId,
      versionId,
      step,
    }).catch(() => undefined);
  };
  useEffect(() => drive(false));
  if (working)
    return (
      <section
        id={FOCUS_TARGET_IDS.export}
        className="space-y-3 rounded-lg"
        aria-label={t("closeTitle", { version: view.version })}
        data-testid="hr-period-closing"
      >
        <p role="status" className="text-sm text-text">
          {view.state === "CANCELLING"
            ? t("closingDiscard")
            : t("closingProgress", {
                version: view.version,
                employees: view.employees,
                days: view.days,
              })}
        </p>
        <Button type="button" variant="outline" onClick={() => drive(true)}>
          {t("closingContinue")}
        </Button>
      </section>
    );
  const fingerprint = "fingerprint" in view ? view.fingerprint : undefined;
  const totals = "totals" in view ? view.totals : undefined;
  return (
    <section
      id={FOCUS_TARGET_IDS.export}
      className="space-y-3 rounded-lg"
      aria-label={t("closeTitle", { version: view.version })}
      data-testid="hr-period-prepared"
    >
      <p className="text-sm text-muted">
        {t("closingReady", { version: view.version })}
      </p>
      {totals === undefined ? null : <Totals view={{ totals }} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={
            publishing.locked || cancelling.pending || fingerprint === undefined
          }
          onClick={() =>
            void publishing.submit((requestId) =>
              publish({
                requestId,
                periodId,
                versionId,
                expectedFingerprint: fingerprint ?? "",
              }),
            )
          }
          data-testid="hr-period-publish"
        >
          <Lock aria-hidden="true" />
          {t("publishVersion", { version: view.version })}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={publishing.pending || cancelling.locked}
          onClick={() =>
            void cancelling.submit((requestId) =>
              cancel({ requestId, periodId, versionId }),
            )
          }
          data-testid="hr-period-cancel-close"
        >
          {t("cancelClose")}
        </Button>
      </div>
      <WriteFeedback
        state={publishing.state}
        onRetry={() => void publishing.retry()}
      />
      <WriteFeedback
        state={cancelling.state}
        onRetry={() => void cancelling.retry()}
      />
    </section>
  );
}

/** A large draft's employees, one server page at a time. */
function DraftEmployees({ periodId }: { readonly periodId: string }) {
  const t = useTranslations("Hr.period");
  const canReview = useHrCan(HR_CODES.review);
  const { view, paging } = useHrPagedQuery(
    hrRefs.periodDraftEmployeesPage,
    { periodId },
    `period-draft-employees:${periodId}`,
  );
  return (
    <section aria-label={t("byEmployee")} className="space-y-2">
      <SectionTitle>{t("byEmployee")}</SectionTitle>
      <p className="text-sm text-muted">{t("pagedHint")}</p>
      <HrPagedState<typeof hrRefs.periodDraftEmployeesPage>
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, items) => (
          <TableScroller label={t("byEmployee")}>
            <Table scroll={false} className="min-w-[40rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("employee")}</TableHead>
                  <TableHead className="text-right">{t("days")}</TableHead>
                  <TableHead className="text-right">{t("worked")}</TableHead>
                  <TableHead className="text-right">{t("open")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const open = item.totals.exceptions + item.totals.unfinished;
                  const first = item.rows.find(
                    (row) => row.status === "EXCEPTION",
                  );
                  return (
                    <TableRow key={item.employeeId}>
                      <TableCell>
                        <span className="block font-semibold text-text">
                          {item.name}
                        </span>
                        <span className="text-xs text-muted">{item.code}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.totals.days}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <Duration minutes={item.totals.workedMinutes} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {canReview && first !== undefined ? (
                          <Link
                            href={hrReviewPath({
                              employeeId: first.employeeId,
                              date: first.businessDate,
                            })}
                            className="font-semibold text-warning underline"
                          >
                            {open}
                          </Link>
                        ) : (
                          <span
                            className={
                              open > 0
                                ? "font-semibold text-warning"
                                : undefined
                            }
                          >
                            {open}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableScroller>
        )}
      </HrPagedState>
      <HrPager paging={paging} label={t("employeePagination")} />
    </section>
  );
}

/** A large closed version's frozen rows, one server page at a time. */
function FrozenRows({
  versionId,
  timezone,
}: {
  readonly versionId: string;
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const { view, paging } = useHrPagedQuery(
    hrRefs.periodVersionRowsPage,
    { versionId },
    `period-version-rows:${versionId}`,
  );
  return (
    <section aria-label={t("frozenRows")} className="space-y-2">
      <HrPagedState<typeof hrRefs.periodVersionRowsPage>
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, rows) => (
          <TableScroller label={t("frozenRows")}>
            <Table scroll={false} className="min-w-[40rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("employee")}</TableHead>
                  <TableHead>{t("date")}</TableHead>
                  <TableHead className="text-right">{t("worked")}</TableHead>
                  <TableHead className="text-right">{t("outside")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.employeeId}:${row.businessDate}`}>
                    <TableCell>
                      <span className="block font-semibold text-text">
                        {row.employeeName}
                      </span>
                      <span className="text-xs text-muted">
                        {row.employeeCode}
                      </span>
                    </TableCell>
                    <TableCell>
                      {formatBusinessDate(row.businessDate, locale, {
                        weekday: true,
                        short: true,
                      })}
                      <span className="sr-only"> {timezone}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Duration minutes={row.workedMinutes} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Duration minutes={row.outsideShiftMinutes} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroller>
        )}
      </HrPagedState>
      <HrPager paging={paging} label={t("frozenRowsPagination")} />
    </section>
  );
}

type ExportSend = ReturnType<typeof useMutation<typeof hrRefs.exportCsv>>;
type ExportOutcome = Awaited<ReturnType<ExportSend>>;

/**
 * Every part of a version's CSV, joined in order. Each part is its own
 * audited command whose ID derives from the first, so a retried download
 * replays the same parts instead of recording new ones.
 */
async function exportAllParts(
  exportCsv: ExportSend,
  requestId: string,
  versionId: string,
): Promise<ExportOutcome> {
  const first = await exportCsv({ requestId, versionId });
  const firstValue = (first as { ok: boolean; value?: Record<string, unknown> })
    .value;
  if (!first.ok || firstValue?.written !== true || firstValue.isDone !== false)
    return first;
  let content = String(firstValue.content ?? "");
  let cursor = String(firstValue.continueCursor ?? "");
  for (let part = 2; ; part += 1) {
    const next = await exportCsv({
      requestId: `${requestId}-p${part}`,
      versionId,
      cursor,
    });
    const value = (next as { ok: boolean; value?: Record<string, unknown> })
      .value;
    if (!next.ok || value?.written !== true) return next;
    content += String(value.content ?? "");
    if (value.isDone !== false) break;
    cursor = String(value.continueCursor ?? "");
  }
  return {
    ...first,
    value: { ...firstValue, content, isDone: true },
  } as ExportOutcome;
}

function ClosedControls({
  periodId,
  versionId,
  version,
  latest,
  canExport,
}: {
  readonly periodId: string;
  readonly versionId: string;
  readonly version: number;
  readonly latest: boolean;
  readonly canExport: boolean;
}) {
  const t = useTranslations("Hr.period");
  const exportCsv = useMutation(hrRefs.exportCsv);
  const revise = useMutation(hrRefs.startRevision);
  const exporting = useHrWrite<{ fileName: string; content: string }>(
    `period:export:${versionId}`,
  );
  // The per-employee summary (UX-137) is built from the same audited
  // export of this version, so its totals equal the daily file's.
  const summarizing = useHrWrite<{ fileName: string; content: string }>(
    `period:export-summary:${versionId}`,
  );
  const [thaiHeaders, setThaiHeaders] = useState(false);
  const revising = useHrWrite(`period:revise:${periodId}:${version}`);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [showRevise, setShowRevise] = useState(false);
  // A typed revision reason survives version switches, search and links
  // unless discarded, whether or not its section is open; an export or
  // revision in flight must settle first.
  useDraftGuard(
    reason.trim() !== "" && revising.state.kind !== "SAVED",
    () => {
      setReason("");
      setReasonError(undefined);
      setShowRevise(false);
    },
    exporting.pending || revising.pending || summarizing.pending,
  );

  const download = async () => {
    deliver(
      await exporting.submit((requestId) =>
        exportAllParts(exportCsv, requestId, versionId),
      ),
    );
  };
  const deliver = (
    result: HrWriteState<{ fileName: string; content: string }>,
  ) => {
    if (
      result.kind === "SAVED" &&
      result.value.fileName &&
      result.value.content
    )
      downloadCsv(result.value.fileName, result.value.content);
  };

  const deliverSummary = (
    result: HrWriteState<{ fileName: string; content: string }>,
  ) => {
    if (
      result.kind === "SAVED" &&
      result.value.fileName &&
      result.value.content
    )
      downloadCsv(
        attendanceSummaryFileName(result.value.fileName),
        summarizeAttendanceCsv(result.value.content, { thaiHeaders }),
      );
  };
  const downloadSummary = async () => {
    deliverSummary(
      await summarizing.submit((requestId) =>
        exportAllParts(exportCsv, requestId, versionId),
      ),
    );
  };

  const startRevision = async () => {
    if (reason.trim().length < 3) {
      setReasonError(t("revisionReasonRequired"));
      return;
    }
    setReasonError(undefined);
    await revising.submit((requestId) =>
      revise({ requestId, periodId, reason: reason.trim() }),
    );
  };

  return (
    <section
      id={FOCUS_TARGET_IDS.export}
      className="space-y-3 rounded-lg"
      aria-label={t("closedTitle", { version })}
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={!canExport || exporting.pending}
          onClick={() => void download()}
          data-testid="hr-period-export"
        >
          <Download aria-hidden="true" />
          {t("exportVersion", { version })}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!canExport || summarizing.pending}
          onClick={() => void downloadSummary()}
          data-testid="hr-period-export-summary"
        >
          <Download aria-hidden="true" />
          {t("exportSummary")}
        </Button>
        {canExport ? (
          <CheckboxField
            label={t("exportThaiHeaders")}
            checked={thaiHeaders}
            onChange={(event) => setThaiHeaders(event.target.checked)}
          />
        ) : (
          <p className="text-sm text-muted">{t("exportDenied")}</p>
        )}
      </div>
      <WriteFeedback
        state={summarizing.state}
        onRetry={() => void summarizing.retry().then(deliverSummary)}
        saved={
          <p role="status" className="text-sm font-semibold text-success">
            {t("exportedSummary")}
          </p>
        }
      />
      <WriteFeedback
        state={exporting.state}
        onRetry={() => void exporting.retry().then(deliver)}
        saved={
          <p role="status" className="text-sm font-semibold text-success">
            {t("exported")}
          </p>
        }
      />
      {latest ? (
        // Stays mounted while closed, so a typed reason and its guard remain.
        <HrDisclosure
          label={t("revise")}
          open={showRevise}
          onToggle={setShowRevise}
          className="border-t border-border"
          contentClassName="space-y-3"
          testId="hr-period-revise"
        >
          <p className="text-sm text-muted">{t("reviseIntro")}</p>
          <ReasonField
            label={t("revisionReasonLabel")}
            value={reason}
            onChange={setReason}
            error={reasonError}
            disabled={revising.locked}
          />
          <Button
            type="button"
            variant="outline"
            disabled={revising.pending}
            onClick={() => void startRevision()}
            data-testid="hr-period-revise-confirm"
          >
            {t("reviseConfirm", { version: version + 1 })}
          </Button>
          <WriteFeedback
            state={revising.state}
            onRetry={() => void revising.retry()}
          />
        </HrDisclosure>
      ) : null}
    </section>
  );
}

function EmployeeTable({
  rows,
  scope,
}: {
  readonly rows: readonly Row[];
  readonly scope: string;
}) {
  const t = useTranslations("Hr.period");
  const summaries = useMemo(() => summarize(rows), [rows]);
  // Totals below always cover every employee; paging only limits rows shown.
  const local = useHrLocalPage(`${scope}:employees`, summaries.length);
  const total = summaries.reduce(
    (sum, item) => ({
      worked: sum.worked + item.worked,
      outside: sum.outside + item.outside,
      open: sum.open + item.open,
    }),
    { worked: 0, outside: 0, open: 0 },
  );
  return (
    <section aria-label={t("byEmployee")}>
      <TableScroller label={t("byEmployee")}>
        <Table scroll={false} className="min-w-[40rem]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("employee")}</TableHead>
              <TableHead className="text-right">{t("days")}</TableHead>
              <TableHead className="text-right">{t("worked")}</TableHead>
              <TableHead className="text-right">{t("outside")}</TableHead>
              <TableHead className="text-right">{t("open")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {summaries.slice(local.start, local.end).map((item) => (
              <TableRow key={item.employeeId}>
                <TableCell>
                  <span className="block font-semibold text-text">
                    {item.name}
                  </span>
                  <span className="text-xs text-muted">{item.code}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {item.days}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Duration minutes={item.worked} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Duration minutes={item.outside} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <span
                    className={
                      item.open > 0 ? "font-semibold text-warning" : undefined
                    }
                  >
                    {item.open}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>{t("total", { count: summaries.length })}</TableCell>
              <TableCell className="text-right tabular-nums">
                {rows.length}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                <Duration minutes={total.worked} />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                <Duration minutes={total.outside} />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {total.open}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </TableScroller>
      <HrLocalPager local={local} label={t("employeePagination")} />
      <p className="mt-2 text-xs text-muted">{t("outsideNote")}</p>
    </section>
  );
}

function ExceptionList({
  rows,
  scope,
}: {
  readonly rows: readonly Row[];
  readonly scope: string;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const canReview = useHrCan(HR_CODES.review);
  const open = useMemo(
    () => rows.filter((row) => row.status !== "READY"),
    [rows],
  );
  // Every open day is reachable: the preview holds all of them (bounded by
  // 50 employees × 31 days); paging only limits how many are rendered.
  const local = useHrLocalPage(`${scope}:open`, open.length);
  if (open.length === 0) return null;
  return (
    <section aria-labelledby="hr-period-open" className="space-y-2">
      <SectionTitle>
        <span id="hr-period-open">{t("openDays")}</span>
      </SectionTitle>
      <p className="text-sm text-muted" role="status">
        {t("openCount", { count: open.length })}
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {open.slice(local.start, local.end).map((row) => {
          const content = (
            <>
              <span className="min-w-0">
                <span className="font-semibold text-text">
                  {row.employeeName}
                </span>
                <span className="text-muted"> · {row.employeeCode} · </span>
                {formatBusinessDate(row.businessDate, locale, {
                  weekday: true,
                  short: true,
                })}
              </span>
              <DayStatusBadge
                status={row.status}
                issue={row.issue}
                disposition={row.disposition}
              />
            </>
          );
          const layout =
            "flex min-h-touch flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm";
          return (
            <li key={`${row.employeeId}:${row.businessDate}`}>
              {canReview && row.status === "EXCEPTION" ? (
                <Link
                  href={hrReviewPath({
                    employeeId: row.employeeId,
                    date: row.businessDate,
                  })}
                  className={`${layout} hover:bg-raised focus-visible:outline-2 focus-visible:outline-ring`}
                >
                  {content}
                </Link>
              ) : (
                <div className={layout}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      <HrLocalPager local={local} label={t("openPagination")} />
    </section>
  );
}
