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
import {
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
    choose: (payMonth: string) => {
      setPicked(payMonth);
      updateBrowserQuery((query) => query.set("month", payMonth), {
        mode: "replace",
      });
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
  const { payMonth, choose } = usePayMonth(opened);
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
  const people = data?.runs.reduce(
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
      >
        {shown === undefined ? null : (
          <>
            {people ? (
              <span className="text-sm text-muted">
                {t("people", { count: people })}
              </span>
            ) : null}
            <span className="-mr-2 flex">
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
            <Runs key={data.payMonth} month={data} />
            <Elsewhere />
          </UpdatingRegion>
        )}
      </HrGate>
    </>
  );
}

/** The run of the month, or of the half of it that is chosen. */
function Runs({ month }: { readonly month: PayMonth }) {
  const t = useTranslations("Hr.payRun");
  const rules = useQuery(payrollRefs.settings, {});
  const settings =
    rules?.ok && rules.value.ok ? rules.value.settings : undefined;
  const parts = Math.max(
    settings?.frequency === "TWICE" ? 2 : 1,
    ...month.runs.map((run) => run.parts),
  );
  const unpaid = [1, 2].find(
    (part) => month.runs.find((run) => run.part === part)?.status !== "PAID",
  );
  // Paying the last person of a half must not turn the page to the other.
  const [opened] = useState(unpaid ?? 1);
  const [picked, setPicked] = useState<number | null>(null);
  const part = Math.min(picked ?? opened, parts);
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
        paymentsOn={month.paymentsOn}
        hasFund={
          settings != null &&
          settings.pvdEmployeeBasisPoints + settings.pvdEmployerBasisPoints > 0
        }
        timeRulesFrom={
          rules?.ok && rules.value.ok ? rules.value.workRulesFrom : undefined
        }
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
}: {
  readonly payMonth: string;
  readonly part: number;
  readonly run: PayRun | undefined;
  readonly timeRulesFrom: string | null | undefined;
  readonly paymentsOn: boolean;
  readonly hasFund: boolean;
}) {
  const work = useRunWork(payMonth, part);
  return run === undefined || run.status === "DRAFT" ? (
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
