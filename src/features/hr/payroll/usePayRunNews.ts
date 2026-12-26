"use client";

import { useLocale, useTranslations } from "next-intl";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { ROUTES } from "@/lib/navigation";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { payMonthName, placeClosed, shortMonth } from "./payRun";

const ONCE_A_MINUTE = { shareResultMs: 60_000 } as const;

/**
 * What the pay run waits for, for whoever may read pay; null when it waits for
 * nothing. Counts only; an amount needs the page and a recent sign-in.
 */
export function usePayRunNews() {
  const t = useTranslations("Hr.payRun.today");
  const locale = useLocale();
  const { today } = useHrAccess();
  const canRead = useHrCan(PAYROLL_CODES.read);
  const canApprove = useHrCan(PAYROLL_CODES.approve);
  const months = usePointInTimeQuery(
    payrollRefs.month,
    canRead && today !== undefined ? { fallback: today.slice(0, 7) } : "skip",
    ONCE_A_MINUTE,
  );
  const month =
    months.data?.ok && months.data.value.ok ? months.data.value : undefined;
  const run = month?.runs.find((one) => one.status !== "PAID");
  // With nothing calculated or sent back, closing the workplaces comes first.
  const closing =
    month !== undefined &&
    run?.status !== "CALCULATED" &&
    run?.status !== "CONFIRMED" &&
    !run?.sentBack;
  const places = usePointInTimeQuery(
    payrollRefs.proposal,
    closing
      ? {
          payMonth: month.payMonth,
          part: run?.part ?? (month.runs.length > 0 ? 2 : 1),
        }
      : "skip",
    ONCE_A_MINUTE,
  );

  const facts = (): string | null => {
    // Confirmed and only waiting for its payment: nothing to look at here.
    if (run?.status === "CONFIRMED") return null;
    if (run?.status === "CALCULATED") {
      const { changes, totals } = run;
      const found = [
        canApprove && !run.calculatedByMe && totals.blocked === 0
          ? t("approve")
          : null,
        totals.blocked > 0 ? t("blocked", { count: totals.blocked }) : null,
        changes !== undefined && changes.changed > 0
          ? t("changed", {
              count: changes.changed,
              month: shortMonth(changes.since, locale),
            })
          : null,
      ].filter((fact) => fact !== null);
      return found.length > 0 ? found.join(" · ") : t("check");
    }
    if (run?.sentBack) return t("sentBack");
    const value =
      places.data?.ok && places.data.value.ok ? places.data.value : undefined;
    // Workplaces still open after the last day the month pays.
    if (value === undefined || today === undefined || value.to >= today)
      return null;
    const open = value.sites.filter(
      (site) => !placeClosed(site, value.from, value.to),
    ).length;
    return open === 0 ? null : t("open", { count: open });
  };
  const words = month === undefined ? null : facts();
  const reads = [months, places];
  return {
    loading: reads.some((read) => read.loading),
    failed: reads.some(
      (read) => read.error !== undefined || read.data?.ok === false,
    ),
    refresh: () => {
      for (const read of reads)
        if (read.error !== undefined || read.data?.ok === false) read.refresh();
    },
    news:
      month === undefined || words === null || today === undefined
        ? null
        : {
            title: t("title", {
              month: payMonthName(month.payMonth, locale, today),
            }),
            facts: words,
            href: `${ROUTES.hrPayroll}?month=${month.payMonth}`,
          },
  };
}
