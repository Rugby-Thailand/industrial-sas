"use client";

import { Banknote } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { ROUTES } from "@/lib/navigation";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { namesOf, ownRunHref } from "./OwnRuns";
import {
  isFinished,
  payMonthName,
  placeClosed,
  shortMonth,
  type PayMonth,
  waitsForApproval,
  type PayRun,
} from "./payRun";

const ONCE_A_MINUTE = { shareResultMs: 60_000 } as const;

/**
 * On Today, for whoever may read pay: what the pay run waits for. Counts
 * only; an amount needs the page and a recent sign-in.
 */
export function PayrollToday() {
  const { today } = useHrAccess();
  const canRead = useHrCan(PAYROLL_CODES.read);
  return canRead && today !== undefined ? <PayRunRow today={today} /> : null;
}

function PayRunRow({ today }: { readonly today: string }) {
  const { data } = usePointInTimeQuery(
    payrollRefs.month,
    { fallback: today.slice(0, 7) },
    ONCE_A_MINUTE,
  );
  const month = data?.ok && data.value.ok ? data.value : undefined;
  if (month === undefined) return null;
  return (
    <>
      <CompanyRun month={month} today={today} />
      <OwnRunRows month={month} />
    </>
  );
}

/** Runs for just some people that wait for the reader. */
function OwnRunRows({ month }: { readonly month: PayMonth }) {
  const t = useTranslations("Hr.payRun.today");
  const locale = useLocale();
  const canApprove = useHrCan(PAYROLL_CODES.approve);
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const waiting = month.own.filter((run) =>
    canApprove && waitsForApproval(run)
      ? !run.calculatedByMe
      : canManage && run.sentBack !== null,
  );
  if (waiting.length === 0) return null;
  return (
    <RowList flush>
      {waiting.map((run) => (
        <ListRow
          key={run._id}
          leading={
            <Banknote
              aria-hidden="true"
              className="size-5 shrink-0 text-muted"
            />
          }
          title={t("own", {
            month: shortMonth(run.payMonth, locale),
            names: namesOf(run),
          })}
          facts={t(run.sentBack === null ? "approve" : "sentBack")}
          href={ownRunHref(run.payMonth, run._id)}
        />
      ))}
    </RowList>
  );
}

function CompanyRun({
  month,
  today,
}: {
  readonly month: PayMonth;
  readonly today: string;
}) {
  // The second half may wait for approval while the first is being paid.
  const run =
    month.runs.find((one) => one.status === "CALCULATED") ??
    month.runs.find((one) => !isFinished(one, month.paymentsOn));
  if (run?.status === "CALCULATED")
    return <CheckRow month={month} run={run} today={today} />;
  // Confirmed and only waiting for its payment: nothing to look at here.
  if (run?.status === "CONFIRMED") return null;
  if (run?.sentBack) return <SentBackRow month={month} today={today} />;
  return (
    <OpenPlacesRow
      payMonth={month.payMonth}
      part={run?.part ?? (month.runs.length > 0 ? 2 : 1)}
      today={today}
    />
  );
}

function Row({
  payMonth,
  facts,
  today,
}: {
  readonly payMonth: string;
  readonly facts: string;
  readonly today: string;
}) {
  const t = useTranslations("Hr.payRun.today");
  const locale = useLocale();
  return (
    <RowList flush>
      <ListRow
        leading={
          <Banknote aria-hidden="true" className="size-5 shrink-0 text-muted" />
        }
        title={t("title", { month: payMonthName(payMonth, locale, today) })}
        facts={facts}
        href={`${ROUTES.hrPayroll}?month=${payMonth}`}
      />
    </RowList>
  );
}

function SentBackRow({
  month,
  today,
}: {
  readonly month: PayMonth;
  readonly today: string;
}) {
  const t = useTranslations("Hr.payRun.today");
  return <Row payMonth={month.payMonth} today={today} facts={t("sentBack")} />;
}

function CheckRow({
  month,
  run,
  today,
}: {
  readonly month: PayMonth;
  readonly run: PayRun;
  readonly today: string;
}) {
  const t = useTranslations("Hr.payRun.today");
  const locale = useLocale();
  const canApprove = useHrCan(PAYROLL_CODES.approve);
  const { changes } = run;
  const facts = [
    canApprove && !run.calculatedByMe && waitsForApproval(run)
      ? t("approve")
      : null,
    run.daysOpen ? t("daysOpen") : null,
    run.totals.blocked > 0 ? t("blocked", { count: run.totals.blocked }) : null,
    changes !== undefined && changes.changed > 0
      ? t("changed", {
          count: changes.changed,
          month: shortMonth(changes.since, locale),
        })
      : null,
  ].filter((fact) => fact !== null);
  return (
    <Row
      payMonth={month.payMonth}
      today={today}
      facts={facts.length > 0 ? facts.join(" · ") : t("check")}
    />
  );
}

/** Workplaces still open after the last day the month pays. */
function OpenPlacesRow({
  payMonth,
  part,
  today,
}: {
  readonly payMonth: string;
  readonly part: number;
  readonly today: string;
}) {
  const t = useTranslations("Hr.payRun.today");
  const { data } = usePointInTimeQuery(
    payrollRefs.proposal,
    { payMonth, part },
    ONCE_A_MINUTE,
  );
  const value = data?.ok && data.value.ok ? data.value : undefined;
  if (value === undefined || value.to >= today) return null;
  const open = value.sites.filter(
    (site) => !placeClosed(site, value.from, value.to),
  ).length;
  return open === 0 ? null : (
    <Row payMonth={payMonth} today={today} facts={t("open", { count: open })} />
  );
}
