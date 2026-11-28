"use client";

import { useMutation } from "convex/react";
import { useHrQuery } from "@/hooks/useHrQuery";
import { ArrowRight, CheckCircle2, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES, destinationHref, hrDayPath } from "@/lib/navigation";

import { formatBusinessDate, formatTime } from "./format";
import {
  CorrectionBadge,
  HrGate,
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
function ReviewerStrip() {
  const t = useTranslations("Hr.today");
  const outcome = useHrQuery(hrRefs.reviewSummary, {});
  const summary =
    outcome?.ok && outcome.value.ok && typeof outcome.value.leave === "number"
      ? outcome.value
      : null;
  if (summary === null) return null;
  const atLeast = summary.complete ? "" : "+";
  const items = [
    {
      key: "leave",
      count: summary.leave,
      href: ROUTES.hrLeaveReview,
      label: t("reviewLeaveWaiting", {
        count: summary.leave,
        more: atLeast,
      }),
    },
    {
      key: "corrections",
      count: summary.corrections,
      href: ROUTES.hrReview,
      label: t("reviewCorrectionsWaiting", {
        count: summary.corrections,
        more: atLeast,
      }),
    },
  ].filter((item) => item.count > 0);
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
    </nav>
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
      {canReview ? <ReviewerStrip /> : null}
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
