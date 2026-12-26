"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { useKeptResult } from "@/hooks/useKeptResult";
import { updateBrowserQuery } from "@/lib/browser/history";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { HrGate, HrInlineError, HrQueryState, useHrBack } from "../HrShared";
import { OwnRunHead, OwnRuns } from "./OwnRuns";
import {
  isFinished,
  partsOf,
  payMonthName,
  readPayMonth,
  shiftMonth,
  type PayMonth,
  type PayRun,
} from "./payRun";
import { PayRunCheck } from "./PayRunCheck";
import { PayRunPrepare } from "./PayRunPrepare";
import { PayslipFiles } from "./PayslipFiles";
import { useRunWork } from "./useRunWork";

/**
 * Payroll. Whoever may not read pay sees the payslip files only, under that
 * name; the server refuses them everything else on this page.
 */
export function HrPayrollScreen() {
  const canRead = useHrCan(PAYROLL_CODES.read);
  const hasFiles = useHrCan(HR_CODES.payslips);
  return hasFiles && !canRead ? <PayslipFiles /> : <PayRunMonth />;
}

/** The pay month on screen, kept in the address. */
function usePayMonth(live: string | undefined) {
  const params = useQueryParams();
  const [picked, setPicked] = useUrlBackedState(
    params.toString(),
    readPayMonth(params.get("month")),
  );
  // What the page opened on stays: paying the last person must not turn the
  // page to the next month.
  const [first, setFirst] = useState<string | null>(null);
  if (first === null && picked === null && live !== undefined) setFirst(live);
  return {
    payMonth: picked ?? first ?? undefined,
    /** A run for just some people, opened from its month. */
    ownRunId: params.get("run"),
    choose: (payMonth: string) => {
      setPicked(payMonth);
      updateBrowserQuery(
        (query) => {
          query.set("month", payMonth);
          query.delete("run");
        },
        { mode: "replace" },
      );
    },
  };
}

function PayRunMonth() {
  const t = useTranslations("Hr.payRun");
  const locale = useLocale();
  const back = useHrBack();
  const { today, identityKey } = useHrAccess();
  const canRead = useHrCan(PAYROLL_CODES.read);
  const [opened, setOpened] = useState<string>();
  const { payMonth, ownRunId, choose } = usePayMonth(opened);
  const outcome = useQuery(
    payrollRefs.month,
    canRead && today
      ? {
          fallback: today.slice(0, 7),
          ...(payMonth === undefined ? {} : { payMonth }),
        }
      : "skip",
  );
  const live = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  if (opened === undefined && live !== undefined) setOpened(live.payMonth);
  const refused = outcome !== undefined && live === undefined;
  const { data, stale } = useKeptResult(
    live,
    refused ? null : (identityKey ?? ""),
    payMonth ?? "",
  );
  const shown = payMonth ?? data?.payMonth;
  const own = data?.own.find((run) => run._id === ownRunId);
  const people = (own ? [own] : data?.runs)?.reduce(
    (most, run) => Math.max(most, run.totals.employees),
    0,
  );
  return (
    <>
      <PageHeader
        title={
          shown === undefined ? t("title") : payMonthName(shown, locale, today)
        }
        compact
        {...back}
        {...(own === undefined
          ? {}
          : { backFallbackHref: `${ROUTES.hrPayroll}?month=${own.payMonth}` })}
      >
        {shown === undefined ? null : (
          <>
            {people ? (
              <span className="text-sm text-muted">
                {t("people", { count: people })}
              </span>
            ) : null}
            <span className={own === undefined ? "-mr-2 flex" : "hidden"}>
              <IconButton
                label={t("previous")}
                onClick={() => choose(shiftMonth(shown, -1))}
              >
                <ChevronLeft aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t("next")}
                onClick={() => choose(shiftMonth(shown, 1))}
              >
                <ChevronRight aria-hidden="true" />
              </IconButton>
            </span>
          </>
        )}
      </PageHeader>
      <HrGate code={PAYROLL_CODES.read}>
        {data === undefined ? (
          <HrQueryState outcome={outcome}>
            {() =>
              outcome?.ok && !outcome.value.ok ? (
                <HrInlineError code={outcome.value.code} />
              ) : null
            }
          </HrQueryState>
        ) : (
          <UpdatingRegion updating={stale} className="space-y-6">
            <Runs
              key={own?._id ?? data.payMonth}
              month={data}
              own={own}
              onDropped={() => choose(data.payMonth)}
            />
            {own === undefined ? (
              <>
                <OwnRuns month={data} />
                <Elsewhere />
              </>
            ) : null}
          </UpdatingRegion>
        )}
      </HrGate>
    </>
  );
}

/** The run of the month, of the half of it that is chosen, or an own one. */
function Runs({
  month,
  own,
  onDropped,
}: {
  readonly month: PayMonth;
  readonly own: PayRun | undefined;
  readonly onDropped: () => void;
}) {
  const t = useTranslations("Hr.payRun");
  const rules = useQuery(payrollRefs.settings, {});
  const settings =
    rules?.ok && rules.value.ok ? rules.value.settings : undefined;
  const parts = partsOf(month.runs, settings?.frequency);
  const unfinished = [1, 2].find((part) => {
    const run = month.runs.find((one) => one.part === part);
    return run === undefined || !isFinished(run, month.paymentsOn);
  });
  // Paying the last person of a half must not turn the page to the other.
  const [opened] = useState(unfinished ?? 1);
  const [picked, setPicked] = useState<number | null>(null);
  const part = Math.min(picked ?? opened, parts);
  const shared = {
    paymentsOn: month.paymentsOn,
    hasFund:
      settings != null &&
      settings.pvdEmployeeBasisPoints + settings.pvdEmployerBasisPoints > 0,
    timeRulesFrom:
      rules?.ok && rules.value.ok ? rules.value.workRulesFrom : undefined,
  };
  if (own !== undefined)
    return (
      <OneRun
        payMonth={own.payMonth}
        part={own.part}
        run={own}
        onDropped={onDropped}
        {...shared}
      />
    );
  return (
    <div className="space-y-5">
      {parts === 1 ? null : (
        <Segmented
          label={t("part")}
          value={String(part)}
          onValueChange={(value) => setPicked(Number(value))}
          options={[
            { value: "1", label: t("first") },
            { value: "2", label: t("second") },
          ]}
        />
      )}
      <OneRun
        key={part}
        payMonth={month.payMonth}
        part={part}
        run={month.runs.find((one) => one.part === part)}
        {...shared}
      />
    </div>
  );
}

/** Drives the run's work here, so the page may change while it goes on. */
function OneRun({
  payMonth,
  part,
  run,
  timeRulesFrom,
  paymentsOn,
  hasFund,
  onDropped,
}: {
  readonly payMonth: string;
  readonly part: number;
  readonly run: PayRun | undefined;
  readonly timeRulesFrom: string | null | undefined;
  readonly paymentsOn: boolean;
  readonly hasFund: boolean;
  /** Only for a run for some people, which may be dropped again. */
  readonly onDropped?: () => void;
}) {
  const work = useRunWork(
    payMonth,
    part,
    onDropped === undefined ? undefined : run?._id,
  );
  const body =
    run === undefined || run.status === "DRAFT" ? (
      <PayRunPrepare
        payMonth={payMonth}
        part={part}
        run={run}
        work={work}
        timeRulesFrom={timeRulesFrom}
      />
    ) : (
      <PayRunCheck
        key={run._id}
        run={run}
        work={work}
        paymentsOn={paymentsOn}
        hasFund={hasFund}
      />
    );
  return onDropped === undefined || run === undefined ? (
    body
  ) : (
    <div className="space-y-5">
      <OwnRunHead run={run} work={work} onDropped={onDropped} />
      {body}
    </div>
  );
}

/** What a pay run is worked out from. */
function Elsewhere() {
  const t = useTranslations("Hr.payRun");
  return (
    <nav aria-label={t("more")}>
      <RowList flush>
        <ListRow
          title={<span className="font-normal">{t("salaries")}</span>}
          href={ROUTES.hrSalaries}
        />
        <ListRow
          title={<span className="font-normal">{t("rules")}</span>}
          href={ROUTES.hrPayrollSettings}
        />
      </RowList>
    </nav>
  );
}
