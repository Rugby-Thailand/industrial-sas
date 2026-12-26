"use client";

import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import { Link } from "@/i18n/navigation";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";
import { HR_PERIOD_CODES, PAYROLL_CODES } from "@/lib/navigationHr";

import { HrInlineError, HrQueryState, WriteFeedback } from "../HrShared";
import { keepWords } from "../parts/keepWords";
import { StepTrack } from "../parts/StepTrack";
import { dayInPeriod } from "../periods/month";
import { DaysNote } from "./PayDates";
import { PayDayButton, PayDayForm } from "./PayDay";
import {
  hasOwnDates,
  PAY_STEPS,
  payRangeText,
  payStep,
  placeClosed,
  type PayRun,
  type PaySite,
  type PayStep,
} from "./payRun";
import { UnpaidDays } from "./UnpaidDays";
import type { RunWork } from "./useRunWork";

/** Where the run stands, on one line. */
export function PaySteps({ current }: { readonly current: PayStep | null }) {
  const t = useTranslations("Hr.payRun");
  return (
    <StepTrack
      label={t("steps")}
      current={current}
      steps={PAY_STEPS.map((key) => ({ key, name: t(`step.${key}`) }))}
    />
  );
}

/** One line with what comes next, and its button. */
export function NextStep({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex min-h-15 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-y border-border py-2">
      <div className="min-w-0 flex-[1_1_12rem] text-sm leading-6 text-text">
        {children}
      </div>
      {action}
    </div>
  );
}

/** How far the server is, while a run is being worked on. */
export function Working({
  run,
  work,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
}) {
  const t = useTranslations("Hr.payRun");
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const canApprove = useHrCan(PAYROLL_CODES.approve);
  if (run.work === null) return null;
  const words = t(`working.${run.work.kind}`, { count: run.totals.employees });
  return (
    <NextStep
      action={
        !work.pending && (canManage || canApprove) ? (
          <Button
            type="button"
            variant="outline"
            disabled={work.locked}
            onClick={() => void work.goOn(run)}
            data-testid="hr-pay-go-on"
          >
            {t("goOn")}
          </Button>
        ) : undefined
      }
    >
      <p role="status" className="flex items-center gap-2">
        {work.pending ? <Spinner aria-hidden="true" /> : null}
        {words}
      </p>
    </NextStep>
  );
}

/** Before the amounts: which days, which workplaces, and the calculation. */
export function PayRunPrepare({
  payMonth,
  part,
  run,
  work,
  timeRulesFrom,
}: {
  readonly payMonth: string;
  readonly part: number;
  readonly run: PayRun | undefined;
  readonly work: RunWork;
  /** Null while overtime and lateness have no rules; undefined unknown. */
  readonly timeRulesFrom: string | null | undefined;
}) {
  const t = useTranslations("Hr.payRun");
  const locale = useLocale();
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const [settingDay, setSettingDay] = useState(false);
  // Dates of its own stay; all others follow the settings.
  const outcome = useQuery(payrollRefs.proposal, {
    payMonth,
    part,
    ...(run === undefined ? {} : { runId: run._id }),
  });
  return (
    <HrQueryState outcome={outcome}>
      {() => {
        if (!outcome?.ok) return null;
        const { value } = outcome;
        if (!value.ok)
          return value.code === "PAYROLL_SETTINGS_REQUIRED" ? (
            <NotSetUp canManage={canManage} />
          ) : (
            <HrInlineError code={value.code} />
          );
        const { from, to } = value;
        const closed = value.sites.map((site) => placeClosed(site, from, to));
        return (
          <div className="space-y-5">
            <PaySteps
              current={payStep(run, closed.length > 0 && closed.every(Boolean))}
            />
            {run?.work ? (
              <Working run={run} work={work} />
            ) : settingDay ? (
              <PayDayForm
                payMonth={payMonth}
                payDate={value.payDate}
                run={run}
                work={work}
                onDone={() => setSettingDay(false)}
              />
            ) : (
              <NextStep
                action={
                  canManage ? (
                    <Button
                      type="button"
                      pending={work.pending}
                      disabled={work.locked}
                      onClick={() => void work.calculate(run)}
                      data-testid="hr-pay-calculate"
                    >
                      {t("calculate")}
                    </Button>
                  ) : undefined
                }
              >
                <span className="inline-flex max-w-full items-center gap-1">
                  {t("range", {
                    range: payRangeText(from, to, locale),
                    date: dayInPeriod(value.payDate, locale),
                  })}
                  <PayDayButton
                    work={work}
                    onOpen={() => setSettingDay(true)}
                  />
                </span>
                {run !== undefined && hasOwnDates(run) ? null : (
                  <DaysNote days={value.days} usual={value.usual} />
                )}
                {canManage ? null : (
                  <span className="block text-muted">{t("notCalculated")}</span>
                )}
              </NextStep>
            )}
            {run?.sentBack && run.work === null ? (
              <SentBack run={run} sentBack={run.sentBack} />
            ) : null}
            {run?.failure ? (
              <Notice
                tone="warning"
                role="status"
                title={t("changedSince")}
                testId="hr-pay-changed"
              />
            ) : null}
            {work.pending ? null : (
              <WriteFeedback
                state={work.state}
                saved={null}
                onRetry={() => void work.retry()}
              />
            )}
            {run === undefined ? null : <UnpaidDays run={run} work={work} />}
            <Places sites={value.sites} closed={closed} from={from} />
            {timeRulesFrom === null ? (
              <Unset>{t("timeRulesUnset")}</Unset>
            ) : null}
            {value.ratesKnown ? null : <Unset>{t("ratesUnknown")}</Unset>}
          </div>
        );
      }}
    </HrQueryState>
  );
}

/** Why an approver gave the run back; a warning for whoever has to fix it. */
function SentBack({
  run,
  sentBack,
}: {
  readonly run: PayRun;
  readonly sentBack: NonNullable<PayRun["sentBack"]>;
}) {
  const t = useTranslations("Hr.payRun");
  const mine = sentBack.byMe && !run.calculatedByMe;
  return (
    <Notice
      tone={mine ? "neutral" : "warning"}
      role="status"
      title={
        mine
          ? t("youSentBack", { name: run.calculatedBy ?? "" })
          : t("sentBack", { name: sentBack.by ?? "" })
      }
      body={sentBack.reason}
      testId="hr-pay-sent-back"
    />
  );
}

function NotSetUp({ canManage }: { readonly canManage: boolean }) {
  const t = useTranslations("Hr.payRun");
  return (
    <EmptyState
      title={t("unset")}
      body={keepWords(t(canManage ? "unsetHint" : "unsetAsk"))}
      action={
        canManage ? (
          <Button asChild>
            <Link href={ROUTES.hrPayrollSettings}>{t("setUp")}</Link>
          </Button>
        ) : undefined
      }
    />
  );
}

/** Something the company has not decided yet; never a silent default. */
const Unset = ({ children }: { readonly children: ReactNode }) => (
  <p className="flex items-start gap-2 text-sm leading-6 text-text">
    <CircleAlert
      aria-hidden="true"
      className="mt-1 size-4 shrink-0 text-warning"
    />
    <span className="min-w-0">{children}</span>
  </p>
);

/** The workplaces whose time the run pays, and which are still open. */
function Places({
  sites,
  closed,
  from,
}: {
  readonly sites: readonly PaySite[];
  readonly closed: readonly boolean[];
  readonly from: string;
}) {
  const t = useTranslations("Hr.payRun");
  const canOpen = useHrCan(HR_PERIOD_CODES);
  if (sites.length === 0)
    return <p className="text-sm text-muted">{t("noPlaces")}</p>;
  return (
    <section aria-label={t("places")} className="space-y-1">
      <h2 className="text-sm leading-6 font-semibold text-text">
        {t("places")}
      </h2>
      <RowList flush>
        {sites.map((site, index) => {
          const done = closed[index] === true;
          const open = site.periods.find(
            (period) => period.status !== "CLOSED" && period.to >= from,
          );
          const Icon = done ? CircleCheck : Clock;
          return (
            <ListRow
              key={site.id}
              title={<span className="font-normal">{site.name}</span>}
              status={
                <span className="flex items-center gap-1.5 text-[0.8125rem] leading-5 text-muted">
                  <Icon
                    aria-hidden="true"
                    className={
                      done
                        ? "size-4 shrink-0 text-success"
                        : "size-4 shrink-0 text-warning"
                    }
                  />
                  {t(done ? "placeClosed" : "placeOpen")}
                </span>
              }
              {...(canOpen
                ? {
                    href:
                      open === undefined
                        ? ROUTES.hrPeriods
                        : `${ROUTES.hrPeriods}?period=${encodeURIComponent(open.id)}`,
                  }
                : {})}
            />
          );
        })}
      </RowList>
    </section>
  );
}
