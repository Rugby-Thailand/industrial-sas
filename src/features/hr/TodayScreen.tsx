"use client";

import { useMutation } from "convex/react";
import { useHrQuery } from "@/hooks/useHrQuery";
import { ArrowRight, CheckCircle2, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES, destinationHref, hrDayPath } from "@/lib/navigation";

import { formatBusinessDate, formatTime } from "./format";
import { inclusiveDayCount } from "../../../convex/model/hr/calendar";
import { useHrListCriteria } from "./HrListCriteria";
import { HrSiteSelect } from "./HrSiteSelect";
import {
  CorrectionBadge,
  HrGate,
  HrInlineError,
  HrQueryState,
  PlanText,
  SectionTitle,
  type PlanLike,
  useHrBack,
  WriteFeedback,
} from "./HrShared";
import { HrInitials, HrStateChip, HrTimeCell } from "./HrUi";
import { HrShortcuts } from "./HrShortcuts";
import { HrHomeUpdates } from "./HrHomeUpdates";
import { HrUpcomingHoliday } from "./HolidaysScreen";
import {
  clearHrClockRecoveryExcept,
  useHrClockWrite,
  type HrWriteState,
  type HrClockCommand,
} from "./useHrWrite";

interface ClockResult {
  readonly occurredAt?: number;
  readonly businessDate?: string;
  readonly kind?: "CLOCK_IN" | "CLOCK_OUT";
}

export function HrTodayScreen() {
  const t = useTranslations("Hr.today");
  const back = useHrBack();
  const access = useHrAccess();
  const identity =
    access.status === "READY" ? (access.identityKey ?? "anonymous") : undefined;
  useEffect(() => {
    // Loading is not logout: keep recovery until access resolves, including
    // the first authenticated page load and temporary access refreshes.
    if (access.status === "LOADING") return;
    clearHrClockRecoveryExcept(identity);
  }, [access.status, identity]);
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back} />
      <HrGate code={HR_CODES.self}>
        <TodayContent />
      </HrGate>
    </>
  );
}

/**
 * What waits for a reviewer (UX-134), above their own day: live counts
 * that open the queues. Employees without review permission never query it.
 */
const approvalsHref = (
  type: "CORRECTION" | "OPEN_DAY",
  range: { readonly from: string; readonly to: string },
) => `${ROUTES.hrApprovals}?type=${type}&from=${range.from}&to=${range.to}`;
/** The select value that words a count read up to its bound as "at least". */
const marker = (complete: boolean) => (complete ? "exact" : "plus");

function ReviewerStrip() {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  const outcome = useHrQuery(hrRefs.reviewSummary, {});
  const summary =
    outcome?.ok && outcome.value.ok && typeof outcome.value.leave === "number"
      ? outcome.value
      : null;
  if (summary === null) return null;
  const leaveComplete = summary.leaveComplete ?? summary.complete;
  const day = (date: string) =>
    formatBusinessDate(date, locale, { short: true });
  // A count read up to its bound says "at least"; a zero that could not be
  // confirmed still links to its exact list, so the strip never claims
  // that nothing waits when it did not read everything.
  const counted = (
    key: string,
    href: string,
    count: number,
    complete: boolean,
    message: string,
    check: string,
    values: Record<string, string | number> = {},
  ) => ({
    key,
    href,
    show: count > 0 || !complete,
    label:
      count === 0
        ? t(check, values)
        : t(message, { ...values, count, more: marker(complete) }),
  });
  // Each count opens the Approvals inbox filtered to that kind of work.
  // An older server reports only the leave total.
  const leavePending =
    typeof summary.leavePending === "number"
      ? summary.leavePending
      : summary.leave;
  const cancellations =
    typeof summary.cancellations === "number" ? summary.cancellations : 0;
  const earlier = summary.earlierCorrections;
  const older = summary.olderCorrections;
  const items = [
    counted(
      "leave",
      `${ROUTES.hrApprovals}?type=LEAVE`,
      leavePending,
      leaveComplete,
      "reviewLeaveWaiting",
      "reviewLeaveCheck",
    ),
    counted(
      "cancellations",
      `${ROUTES.hrApprovals}?type=CANCELLATION`,
      cancellations,
      leaveComplete,
      "reviewCancellationsWaiting",
      "reviewCancellationsCheck",
    ),
    // Corrections are counted per exact date range and open exactly it:
    // the inbox's own window, then the 31 days before it. Older work is
    // flagged with the range it starts from, without a number.
    ...(summary.window === undefined || earlier === undefined
      ? [
          counted(
            "corrections",
            `${ROUTES.hrApprovals}?type=CORRECTION`,
            summary.corrections,
            summary.complete,
            "reviewCorrectionsWaiting",
            "reviewCorrectionsCheck",
          ),
        ]
      : [
          counted(
            "corrections",
            approvalsHref("CORRECTION", summary.window),
            summary.correctionsInWindow ?? 0,
            summary.correctionsInWindowComplete ?? true,
            "reviewCorrectionsInWindow",
            "reviewCorrectionsInWindowCheck",
            { days: inclusiveDayCount(summary.window.from, summary.window.to) },
          ),
          counted(
            "earlier",
            approvalsHref("CORRECTION", earlier),
            earlier.count,
            earlier.complete,
            "reviewCorrectionsEarlier",
            "reviewCorrectionsEarlierCheck",
            { from: day(earlier.from), to: day(earlier.to) },
          ),
          {
            key: "older",
            show: older != null,
            href: older == null ? "" : approvalsHref("CORRECTION", older),
            label:
              older == null
                ? ""
                : older.known
                  ? t("reviewCorrectionsOlder", { date: day(older.from) })
                  : t("reviewCorrectionsOlderUnknown"),
          },
        ]),
    ...(summary.draftPeriods === undefined
      ? []
      : [
          counted(
            "periods",
            `${ROUTES.hrPeriods}?status=DRAFT`,
            summary.draftPeriods.count,
            summary.draftPeriods.complete,
            "reviewDraftPeriods",
            "reviewDraftPeriodsCheck",
          ),
        ]),
  ].filter((item) => item.show);
  return (
    <nav
      aria-label={t("reviewWaiting")}
      className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3"
      data-testid="hr-today-review-strip"
    >
      <span className="text-sm font-semibold text-text">
        {t("reviewWaiting")}
      </span>
      {items.length === 0 ? (
        <span className="text-sm text-muted">{t("reviewNothing")}</span>
      ) : (
        items.map((item) => (
          <Button key={item.key} asChild variant="outline" size="sm">
            <Link href={item.href}>
              {item.label}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        ))
      )}
      {summary.window === undefined ? null : (
        // Open days are not counted here (each needs its day evaluated);
        // this opens exactly the window the corrections count uses.
        <Link
          href={approvalsHref("OPEN_DAY", summary.window)}
          className="min-h-touch content-center text-sm text-link underline-offset-4 hover:underline"
          data-testid="hr-today-open-days"
        >
          {t("reviewOpenDays", {
            days: inclusiveDayCount(summary.window.from, summary.window.to),
          })}
        </Link>
      )}
      <Link
        href={ROUTES.hrApprovals}
        className="ml-auto min-h-touch content-center text-sm text-link underline-offset-4 hover:underline"
      >
        {t("reviewAll")}
      </Link>
    </nav>
  );
}

const TEAM_TONES = {
  NOT_IN: "danger",
  OPEN_EARLIER: "warning",
  WORKING: "success",
  NOT_YET: "neutral",
  DONE: "accent",
  ON_LEAVE: "pending",
  OFF: "neutral",
} as const;
type TeamStatus = keyof typeof TEAM_TONES;
const TEAM_STATUSES = Object.keys(TEAM_TONES) as TeamStatus[];

/**
 * Who is in today (UX-030), live: HR picks one of their sites, a
 * supervisor sees their reports. Counts lead; the full list, with who has
 * not clocked in after their start first, opens in place.
 */
function TeamToday() {
  const t = useTranslations("Hr.today");
  const tr = useTranslations("Hr.review");
  const locale = useLocale();
  const access = useHrAccess();
  const id = useId();
  const admin = access.permissions.includes(HR_CODES.admin);
  // The chosen site follows the URL, so reload and Back keep it.
  const [criteria, setCriteria] = useHrListCriteria({ team: "" }, "team-today");
  const site =
    criteria.team !== "" ? criteria.team : admin ? access.sites[0]?.id : "";
  const outcome = useHrQuery(
    hrRefs.teamToday,
    site === undefined ? "skip" : site === "" ? {} : { warehouseId: site },
    true,
  );
  if (site === undefined) return null;
  const value = outcome?.ok ? outcome.value : undefined;
  const rows = value?.ok ? value.rows : [];
  const counts = TEAM_STATUSES.map((status) => ({
    status,
    count: rows.filter((row) => row.status === status).length,
  })).filter(({ count }) => count > 0);
  const timezone = value?.ok ? value.timezone : (access.timezone ?? "");
  return (
    <Panel
      aria-labelledby={`${id}-team`}
      className="space-y-3 p-4"
      data-testid="hr-team-today"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id={`${id}-team`} className="text-base font-semibold text-text">
          {t("teamTitle")}
        </h2>
        {admin && access.sites.length > 1 ? (
          <div className="grid w-full gap-2 sm:w-56">
            <Label htmlFor={`${id}-team-site`}>{tr("site")}</Label>
            <HrSiteSelect
              id={`${id}-team-site`}
              surface="team-today-site"
              value={site}
              onChange={(team) => setCriteria({ team })}
              placeholder={tr("site")}
              emptyLabel={tr("site")}
            />
          </div>
        ) : null}
      </div>
      {outcome === undefined ? null : value?.ok === false ? (
        <HrInlineError code={value.code} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">{t("teamEmpty")}</p>
      ) : (
        <>
          <ul
            aria-label={t("teamCounts")}
            className="flex flex-wrap gap-2"
            data-testid="hr-team-counts"
          >
            {counts.map(({ status, count }) => (
              <li key={status}>
                <HrStateChip tone={TEAM_TONES[status]}>
                  {t(`team.${status}`)} · {count}
                </HrStateChip>
              </li>
            ))}
          </ul>
          <details>
            <summary className="min-h-touch cursor-pointer py-2 text-sm text-link">
              {t("teamShow", { count: rows.length })}
            </summary>
            <ul className="divide-y divide-border">
              {rows.map((row) => (
                <li
                  key={row.employeeId}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="min-w-0">
                    <span className="font-medium text-text">{row.name}</span>
                    <span className="text-muted"> · {row.code}</span>
                    <span className="block text-xs text-muted">
                      {row.plan.kind === "SCHEDULED"
                        ? t("teamPlan", {
                            start: formatTime(
                              row.plan.startAt,
                              locale,
                              timezone,
                            ),
                            end: formatTime(row.plan.endAt, locale, timezone),
                          })
                        : t("teamNoShift")}
                      {row.clockInAt === undefined
                        ? ""
                        : ` · ${t("teamIn", { time: formatTime(row.clockInAt, locale, timezone) })}`}
                      {row.clockOutAt === undefined
                        ? ""
                        : ` · ${t("teamOut", { time: formatTime(row.clockOutAt, locale, timezone) })}`}
                      {row.openDate === undefined
                        ? ""
                        : ` · ${t("teamOpenDate", { date: formatBusinessDate(row.openDate, locale, { short: true }) })}`}
                    </span>
                  </span>
                  <HrStateChip tone={TEAM_TONES[row.status as TeamStatus]}>
                    {t(`team.${row.status}`)}
                  </HrStateChip>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </Panel>
  );
}

function TodayContent() {
  const access = useHrAccess();
  const identity = access.identityKey;
  const canReview =
    access.status === "READY" && access.permissions.includes(HR_CODES.review);
  const outcome = useHrQuery(hrRefs.today, {});
  return (
    <div className="space-y-4">
      {canReview ? (
        <>
          <ReviewerStrip />
          <TeamToday />
        </>
      ) : null}
      <TodayDay identity={identity} outcome={outcome} />
    </div>
  );
}

function TodayDay({
  identity,
  outcome,
}: {
  readonly identity: string | undefined;
  readonly outcome: ReturnType<typeof useHrQuery<typeof hrRefs.today>>;
}) {
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok ? (
          <TodayView
            key={`${identity}:${"employee" in outcome.value ? outcome.value.employee.id : "unlinked"}`}
            today={outcome.value}
          />
        ) : null
      }
    </HrQueryState>
  );
}

type TodayValue = RefValue<typeof hrRefs.today>;

function TodayView({ today }: { readonly today: TodayValue }) {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  const clockIn = useMutation(hrRefs.clockIn);
  const clockOut = useMutation(hrRefs.clockOut);
  const liveAction =
    "nextAction" in today && today.nextAction !== "NONE"
      ? today.nextAction
      : undefined;
  const employeeKey = "employee" in today ? today.employee.id : "";
  async function sendClock(command: HrClockCommand) {
    const outcome =
      command.kind === "CLOCK_IN"
        ? await clockIn({
            requestId: command.requestId,
            expectedBusinessDate: command.expectedBusinessDate,
          })
        : await clockOut({
            requestId: command.requestId,
            expectedBusinessDate: command.expectedBusinessDate,
          });
    if (
      outcome.ok &&
      outcome.value.written === true &&
      (outcome.value.kind !== command.kind ||
        outcome.value.businessDate !== command.expectedBusinessDate ||
        typeof outcome.value.occurredAt !== "number" ||
        !Number.isFinite(outcome.value.occurredAt))
    )
      return undefined;
    return outcome;
  }
  const clock = useHrClockWrite<ClockResult>(
    employeeKey,
    "businessDate" in today ? today.businessDate : "",
    sendClock,
  );
  const action = clock.command?.kind ?? liveAction;
  // Leaving cannot cancel a clock write: hold search, AI and links until
  // the server answers, like every other HR write.
  usePendingGuard(clock.pending);
  const [receipt, setReceipt] = useState<{
    readonly employee: string;
    readonly result: ClockResult;
  } | null>(null);
  // A shared command can settle after remount, without this view's submit callback.
  const ownReceipt = clock.pending
    ? null
    : clock.state.kind === "SAVED"
      ? clock.state.value
      : receipt?.employee === employeeKey
        ? receipt.result
        : null;
  const saved =
    ownReceipt?.businessDate ===
    ("businessDate" in today ? today.businessDate : undefined)
      ? ownReceipt
      : null;

  if (today.state === "TIMEZONE_UNSUPPORTED")
    return (
      <Notice tone="warning" role="alert" title={t("timezoneUnsupported")} />
    );
  const timezone = today.timezone;
  if (today.state === "NOT_LINKED")
    return (
      <Notice
        tone="neutral"
        title={t("notLinked")}
        body={t("notLinkedHint")}
        testId="hr-not-linked"
      />
    );
  if (today.state === "INACTIVE")
    return (
      <Notice
        tone="neutral"
        title={t("inactive")}
        body={t("inactiveHint")}
        testId="hr-inactive"
      />
    );

  const submit = async () => {
    if (action === undefined || clock.locked) return;
    const command = action;
    const employee = employeeKey;
    setReceipt(null);
    finish(employee, await clock.submit(command));
  };
  function finish(employee: string, result: HrWriteState<ClockResult>) {
    if (result.kind === "PENDING") return;

    if (result.kind === "SAVED") setReceipt({ employee, result: result.value });
  }

  const stateLabel = t(`state.${today.state}`);
  const plan = today.plan as PlanLike;
  const done = today.state === "CLOCKED_OUT";
  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
        <Panel
          aria-labelledby="hr-today-heading"
          className="min-w-0 space-y-4 p-4 sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <HrInitials name={today.employee.displayName} />
              <div className="min-w-0">
                <h2
                  id="hr-today-heading"
                  className="text-lg leading-7 font-semibold text-text sm:text-xl"
                >
                  {formatBusinessDate(today.businessDate, locale, {
                    weekday: true,
                  })}
                </h2>
                <p className="text-sm wrap-anywhere text-muted">
                  {today.employee.displayName} · {today.employee.code}
                </p>
              </div>
            </div>
            <HrStateChip
              tone={STATE_TONES[today.state] ?? "neutral"}
              testId="hr-today-state"
            >
              {stateLabel}
            </HrStateChip>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <HrTimeCell
              label={t("clockInLabel")}
              recorded={today.clockInAt !== undefined}
              value={
                today.clockInAt === undefined
                  ? "--:--"
                  : formatTime(today.clockInAt, locale, timezone)
              }
              hint={
                today.clockInAt === undefined ? t("notRecorded") : undefined
              }
              testId="hr-today-in"
            />
            <HrTimeCell
              label={t("clockOutLabel")}
              recorded={today.clockOutAt !== undefined}
              value={
                today.clockOutAt === undefined
                  ? "--:--"
                  : formatTime(today.clockOutAt, locale, timezone)
              }
              hint={
                today.clockOutAt === undefined ? t("notRecorded") : undefined
              }
              testId="hr-today-out"
            />
          </div>

          {/* The next step and its result sit together, ahead of the plan. */}
          <div className="space-y-3" data-testid="hr-today-action">
            {action === undefined ? null : (
              <Button
                type="button"
                className="min-h-14 w-full text-base sm:w-auto sm:min-w-56 md:min-h-14"
                disabled={clock.locked}
                onClick={() => void submit()}
                data-testid="hr-clock-action"
              >
                <Clock aria-hidden="true" className="size-5" />
                {clock.pending
                  ? t("submitting")
                  : t(action === "CLOCK_IN" ? "clockIn" : "clockOut")}
              </Button>
            )}
            {saved?.occurredAt !== undefined ? (
              <SavedClock result={saved} timezone={timezone} />
            ) : ownReceipt?.businessDate &&
              ownReceipt.occurredAt !== undefined ? (
              <Notice
                tone="neutral"
                role="status"
                title={t("recoveredEarlier", {
                  date: formatBusinessDate(ownReceipt.businessDate, locale, {
                    weekday: true,
                  }),
                })}
              />
            ) : (
              <WriteFeedback
                state={clock.state}
                onRetry={() => {
                  const employee = employeeKey;
                  void clock.retry().then((result) => finish(employee, result));
                }}
              />
            )}
            {done && saved?.occurredAt === undefined ? (
              <p
                role="status"
                className="flex items-center gap-2 text-sm font-semibold text-success"
              >
                <CheckCircle2 aria-hidden="true" className="size-5" />
                {t("doneHint")}
              </p>
            ) : (
              <StateNotice today={today} timezone={timezone} />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3">
            <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-sm">
              <div className="flex min-w-0 flex-wrap gap-x-2">
                <dt className="text-muted">{t("planned")}</dt>
                <dd className="font-semibold text-text">
                  <PlanText plan={plan} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-wrap gap-x-2">
                <dt className="text-muted">{t("site")}</dt>
                <dd className="min-w-0 font-semibold break-words text-text">
                  {today.employee.site?.name ?? "—"}
                </dd>
              </div>
            </dl>
            <Link
              href={hrDayPath(today.businessDate)}
              className="inline-flex min-h-touch items-center text-sm font-semibold text-link underline-offset-4 hover:underline"
            >
              {t("dayDetail")}
            </Link>
          </div>
        </Panel>

        <div className="space-y-6">
          <HrUpcomingHoliday today={today.today} />
          <Panel aria-labelledby="hr-requests-heading" className="h-fit">
            <SectionTitle
              action={
                <Link
                  href={ROUTES.hrRequests}
                  className="inline-flex min-h-touch items-center text-sm font-semibold text-link underline-offset-4 hover:underline"
                >
                  {t("allRequests")}
                </Link>
              }
            >
              <span id="hr-requests-heading">{t("requests")}</span>
            </SectionTitle>
            {today.corrections.length === 0 ? (
              <p className="text-sm text-muted">{t("noRequests")}</p>
            ) : (
              <ul className="-mx-2 divide-y divide-border">
                {today.corrections.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={hrDayPath(item.businessDate)}
                      className="flex min-h-touch items-center justify-between gap-3 rounded-md px-2 py-2 text-sm hover:bg-raised focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="font-medium text-text">
                        {formatBusinessDate(item.businessDate, locale, {
                          weekday: true,
                          short: true,
                        })}
                      </span>
                      <CorrectionBadge status={item.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
      <HrHomeUpdates />
      <HrShortcuts />
    </div>
  );
}

const STATE_TONES: Readonly<
  Record<string, "neutral" | "accent" | "success" | "warning">
> = {
  NOT_CLOCKED_IN: "neutral",
  CLOCKED_IN: "accent",
  CLOCKED_OUT: "success",
  NONWORKING: "neutral",
  UNRESOLVED_OPEN: "warning",
  OUTSIDE_EMPLOYMENT: "neutral",
};

function SavedClock({
  result,
  timezone,
}: {
  readonly result: ClockResult;
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  return (
    <div
      className="min-w-0 rounded-lg border border-border bg-success-surface px-3 py-0.5 text-sm"
      data-testid="hr-clock-saved"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <div
          role="status"
          className="flex min-w-0 flex-[1_1_10rem] items-start gap-2"
        >
          <CheckCircle2
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-success"
          />
          <div className="min-w-0 wrap-anywhere">
            <p className="leading-5 font-semibold text-success">
              {t(result.kind === "CLOCK_OUT" ? "savedOut" : "savedIn", {
                time: formatTime(result.occurredAt, locale, timezone),
              })}
            </p>
            {result.businessDate ? (
              <p className="leading-5 text-text">
                {formatBusinessDate(result.businessDate, locale, {
                  weekday: true,
                })}
              </p>
            ) : null}
          </div>
        </div>
        <Link
          href={ROUTES.hrTime}
          className="inline-flex min-h-touch items-center text-sm font-semibold text-link underline-offset-4 hover:underline"
        >
          {t("viewHistory")}
        </Link>
      </div>
    </div>
  );
}

function StateNotice({
  today,
  timezone,
}: {
  readonly today: TodayValue;
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  if (today.state === "UNRESOLVED_OPEN" && "openDay" in today && today.openDay)
    return (
      <Notice
        tone="warning"
        role="alert"
        title={t("openDay", {
          date: formatBusinessDate(today.openDay.businessDate, locale, {
            short: true,
          }),
          time: formatTime(today.openDay.clockInAt, locale, timezone),
        })}
        body={t(
          today.openDay.pendingCorrection
            ? "openDayPendingHint"
            : "openDayHint",
        )}
        testId="hr-open-day"
        action={
          today.openDay.pendingCorrection ? null : (
            <Button asChild>
              <Link
                href={
                  destinationHref({
                    key: "hr.selfDay",
                    date: today.openDay.businessDate,
                    focus: "correction",
                  }) ?? hrDayPath(today.openDay.businessDate)
                }
                data-testid="hr-open-day-correct"
              >
                {t("requestCorrection")}
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          )
        }
      />
    );
  if (today.state === "OUTSIDE_EMPLOYMENT")
    return <Notice tone="neutral" title={t("outsideEmployment")} />;
  if (today.state === "NONWORKING")
    return <Notice tone="neutral" title={t("nonworkingHint")} />;
  return null;
}
