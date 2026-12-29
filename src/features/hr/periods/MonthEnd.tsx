"use client";

import { ChevronRight, CircleCheck, Lock, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, hrPeriodPath, ROUTES } from "@/lib/navigation";
import { HR_PERIOD_CODES } from "@/lib/navigationHr";

import { addDays } from "../format";
import { HrPagedState, useHrPagedQuery } from "../HrPagedList";
import {
  HrGate,
  HrInlineError,
  HrQueryState,
  useHrBack,
  WriteFeedback,
} from "../HrShared";
import { InlineAsk } from "../parts/InlineAsk";
import { CloseFailureNotice } from "./CloseControls";
import {
  dayInPeriod,
  isWholeMonth,
  periodName,
  placeToShow,
  type PeriodItem,
  type PeriodMonth,
} from "./month";
import { PeopleLeft } from "./PeopleLeft";
import { PeriodStep } from "./PeriodStep";
import { closeFailureOf } from "./preview";
import { useClosePeriod } from "./useClosePeriod";
import { usePeriodChoice } from "./usePeriodChoice";
import { usePlaceCount, type LargeCounts } from "./usePlaceCount";
import { WorkplaceRing } from "./WorkplaceRing";

const OTHER_MONTHS = 5;
/** The steps opened from the foot of the month. */
export type MonthStep = "new" | "all";
interface StepProps {
  readonly onStep: (step: MonthStep) => void;
  /** The step Back came from: its button is found again, in view. */
  readonly returnedFrom: MonthStep | undefined;
}
const NO_PERIOD: PeriodItem = {
  id: "",
  siteId: "",
  siteCode: "",
  siteName: "",
  siteActive: true,
  startDate: "",
  endDate: "",
  status: "CLOSED",
  draftVersion: 0,
  latestClosedVersion: 0,
};

/**
 * Month end: a ring per workplace for the people who are finished, then who
 * still holds the chosen workplace open. One button closes it.
 */
export function MonthEnd({ onStep, returnedFrom }: StepProps) {
  const t = useTranslations("Hr.monthEnd");
  const locale = useLocale();
  const id = useId();
  const back = useHrBack();
  const { today } = useHrAccess();
  const canClose = useHrCan(HR_CODES.close);
  const canRead = useHrCan(HR_PERIOD_CODES);
  const { view } = useHrPagedQuery(
    hrRefs.periodsPage,
    canRead ? {} : "skip",
    "month-end",
  );
  const { months, month, chosen, choose } = usePeriodChoice(
    view.kind === "ready" ? view.rows : undefined,
    view.kind === "ready" && view.value.isDone,
    today,
  );
  const outcome = useQuery(
    hrRefs.periodPreview,
    chosen === undefined ? "skip" : { periodId: chosen.id, clockFree: true },
  );
  const preview = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  const shown = preview?.view;
  const draft =
    shown?.kind === "DRAFT" || shown?.kind === "PAGED" ? shown : undefined;
  const [counts] = useState<LargeCounts>(() => new Map());
  const place = usePlaceCount(chosen ?? NO_PERIOD, preview, counts, true);
  const left = place.count?.left ?? [];
  // A large workplace that could not be counted may still be closed: the
  // staged close checks every person itself.
  const ready =
    draft !== undefined &&
    draft.blocker === null &&
    left.length === 0 &&
    (place.count !== undefined || place.failed);
  const { write, confirmation, send } = useClosePeriod({
    periodId: chosen?.id ?? "",
    version: chosen?.draftVersion ?? 0,
    ready,
    fingerprint: shown?.kind === "DRAFT" ? shown.fingerprint : undefined,
  });
  const rings = useRef<HTMLDivElement>(null);
  // The question goes away with its button: the ring that now says closed, or
  // closing, takes the focus.
  const closeNow = async () => {
    if ((await send()).kind === "SAVED") rings.current?.focus();
  };
  const several = (month?.periods.length ?? 0) > 1;
  const name = month && periodName(month, locale, today);
  const closeFailure = shown === undefined ? null : closeFailureOf(shown);
  // The ring says it when nothing else is left.
  const tooEarly = place.future && left.length > 0;
  return (
    <>
      <PageHeader
        title={name ? `${t("title")} · ${name}` : t("title")}
        compact
        {...back}
      >
        {chosen?.status === "DRAFT" && !confirmation.active ? (
          <Button
            type="button"
            className="h-auto max-w-full whitespace-normal"
            disabled={!ready}
            aria-describedby={ready ? undefined : `${id}-why`}
            onClick={confirmation.enter}
            data-testid="hr-month-close"
          >
            {several ? t("closePlace", { place: chosen.siteName }) : t("close")}
          </Button>
        ) : null}
      </PageHeader>
      <HrGate code={HR_PERIOD_CODES} allowUnsupportedTimezone>
        <HrPagedState
          view={view}
          refused={(code) => <HrInlineError code={code} />}
        >
          {(value) => (
            <div className="space-y-6">
              {value.sitesComplete ? null : (
                <Notice
                  tone="warning"
                  role="alert"
                  title={t("sitesIncomplete")}
                  testId="hr-periods-incomplete"
                />
              )}
              {month === undefined || chosen === undefined ? (
                <EmptyState
                  title={t(canClose ? "empty" : "noneClosed")}
                  action={
                    <NewPeriod onStep={onStep} returnedFrom={returnedFrom} />
                  }
                />
              ) : (
                <>
                  <div className="space-y-4">
                    {confirmation.active ? (
                      <InlineAsk
                        question={t(
                          shown?.kind === "PAGED" ? "askLarge" : "ask",
                          {
                            month: t(
                              isWholeMonth(month) ? "wholeMonth" : "dates",
                              {
                                name: name ?? "",
                              },
                            ),
                            people: place.count?.total ?? 0,
                            place: several ? chosen.siteName : "none",
                          },
                        )}
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={write.pending}
                          onClick={confirmation.back}
                        >
                          {t("cancel")}
                        </Button>
                        <Button
                          type="button"
                          autoFocus
                          pending={write.pending}
                          disabled={write.locked}
                          onClick={() => void closeNow()}
                          data-testid="hr-month-close-confirm"
                        >
                          <Lock aria-hidden="true" />
                          {t("close")}
                        </Button>
                      </InlineAsk>
                    ) : null}
                    {tooEarly ? (
                      <p className="text-sm leading-6 text-muted">
                        {t("from", {
                          date: dayInPeriod(addDays(month.endDate, 1), locale),
                        })}
                      </p>
                    ) : null}
                    <p role="status" className="sr-only">
                      {write.state.kind === "SAVED"
                        ? t(chosen.status === "CLOSED" ? "closed" : "closing")
                        : null}
                    </p>
                    {write.pending ? null : (
                      <WriteFeedback
                        state={write.state}
                        saved={null}
                        onRetry={() => void write.retry()}
                      />
                    )}
                    {closeFailure === null ? null : (
                      <CloseFailureNotice failure={closeFailure} />
                    )}
                    <div
                      ref={rings}
                      tabIndex={-1}
                      role="group"
                      aria-label={t("places")}
                      className="flex flex-wrap gap-x-9 gap-y-5 pt-2 outline-none"
                    >
                      {month.periods.map((period) => (
                        <WorkplaceRing
                          key={period.id}
                          period={period}
                          chosen={period.id === chosen.id ? place : undefined}
                          unreadable={
                            period.id === chosen.id &&
                            shown?.kind === "TIMEZONE_UNSUPPORTED"
                          }
                          counts={counts}
                          statusId={
                            period.id === chosen.id ? `${id}-why` : undefined
                          }
                          disabled={write.pending}
                          onChoose={
                            several ? () => choose(period.id) : undefined
                          }
                        />
                      ))}
                    </div>
                  </div>
                  <ChosenPlace
                    key={chosen.id}
                    period={chosen}
                    outcome={outcome}
                    place={place}
                  />
                  <OtherMonths
                    months={months.filter((other) => other !== month)}
                    more={!value.isDone}
                    onStep={onStep}
                    returnedFrom={returnedFrom}
                    today={today}
                  />
                </>
              )}
            </div>
          )}
        </HrPagedState>
      </HrGate>
    </>
  );
}

/** The chosen workplace: who is left, or what a closing or closed one offers. */
function ChosenPlace({
  period,
  outcome,
  place,
}: {
  readonly period: PeriodItem;
  readonly outcome: ReturnType<typeof useQuery<typeof hrRefs.periodPreview>>;
  readonly place: ReturnType<typeof usePlaceCount>;
}) {
  const t = useTranslations("Hr.monthEnd");
  const left = place.count?.left ?? [];
  const counting =
    period.status === "DRAFT" && place.count === undefined && !place.failed;
  return (
    <HrQueryState outcome={outcome}>
      {() => {
        if (!outcome?.ok) return null;
        if (!outcome.value.ok)
          return <HrInlineError code={outcome.value.code} />;
        const { view } = outcome.value;
        return (
          <div className="space-y-4">
            <PeriodStep preview={outcome.value} />
            {view.kind === "TIMEZONE_UNSUPPORTED" ? (
              <Notice
                tone="warning"
                role="alert"
                title={t("zone", { zone: outcome.value.period.timezone })}
                testId="hr-period-timezone"
              />
            ) : place.failed ? (
              <p
                role="alert"
                className="flex flex-wrap items-center gap-x-2 text-sm"
              >
                {t("failed")}
                <Button type="button" variant="ghost" onClick={place.retry}>
                  {t("retry")}
                </Button>
              </p>
            ) : counting ? (
              <PeopleSkeleton />
            ) : left.length > 0 && view.kind !== "CLOSED" ? (
              <PeopleLeft
                scope={`hr-month:${period.id}`}
                label={t("people", { place: period.siteName })}
                people={left}
              />
            ) : null}
            <RowList flush>
              <ListRow
                title={<span className="font-normal">{t("everyone")}</span>}
                href={hrPeriodPath(period.id)}
              />
            </RowList>
          </div>
        );
      }}
    </HrQueryState>
  );
}

const PeopleSkeleton = () => (
  <div aria-hidden="true" className="space-y-2">
    <Skeleton className="h-10" />
    <Skeleton className="h-10" />
    <Skeleton className="h-10" />
  </div>
);

/** Earlier and later months, one line each, and the way to every period. */
function OtherMonths({
  months,
  more,
  onStep,
  returnedFrom,
  today,
}: StepProps & {
  readonly months: readonly PeriodMonth[];
  /** Older periods than the ones listed exist. */
  readonly more: boolean;
  readonly today: string | undefined;
}) {
  const t = useTranslations("Hr.monthEnd");
  const locale = useLocale();
  const others = months.length > 0 || more;
  return (
    <section aria-label={t("others")} className="space-y-1">
      {others ? (
        <h2 className="text-sm leading-6 font-semibold text-text">
          {t("others")}
        </h2>
      ) : null}
      <RowList flush>
        {months.slice(0, OTHER_MONTHS).map((month) => {
          const closed = month.periods.filter(
            (period) => period.status === "CLOSED",
          ).length;
          const all = closed === month.periods.length;
          return (
            <ListRow
              key={month.key}
              title={
                <span className="font-normal">
                  {periodName(month, locale, today)}
                </span>
              }
              href={`${ROUTES.hrPeriods}?period=${encodeURIComponent(placeToShow(month).id)}`}
              status={
                <span className="flex items-center gap-1.5 text-[0.8125rem] leading-5 text-muted">
                  {all ? (
                    <CircleCheck
                      aria-hidden="true"
                      className="size-4 shrink-0 text-success"
                    />
                  ) : null}
                  {all
                    ? t("closed")
                    : closed === 0
                      ? t("open")
                      : t("someClosed", {
                          closed,
                          total: month.periods.length,
                        })}
                </span>
              }
            />
          );
        })}
      </RowList>
      <div className="-ml-2 flex flex-wrap items-center gap-x-3">
        {others ? (
          <Button
            type="button"
            variant="ghost"
            autoFocus={returnedFrom === "all"}
            onClick={() => onStep("all")}
          >
            {t("all")}
            <ChevronRight aria-hidden="true" />
          </Button>
        ) : null}
        <NewPeriod onStep={onStep} returnedFrom={returnedFrom} />
      </div>
    </section>
  );
}

/** Nothing for somebody who may only download what is closed. */
function NewPeriod({ onStep, returnedFrom }: StepProps) {
  const t = useTranslations("Hr.monthEnd");
  const { timezoneSupported } = useHrAccess();
  const canClose = useHrCan(HR_CODES.close);
  if (!canClose) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      autoFocus={returnedFrom === "new"}
      onClick={() => onStep("new")}
      disabled={!timezoneSupported}
      data-testid="hr-period-new"
    >
      <Plus aria-hidden="true" />
      {t("new")}
    </Button>
  );
}
