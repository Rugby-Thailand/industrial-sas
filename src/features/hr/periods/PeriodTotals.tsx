"use client";

import { useTranslations } from "next-intl";

import { StatStrip, type Stat } from "@/components/ui/StatStrip";

import { Duration } from "../HrShared";

export function PeriodTotals({
  view,
}: {
  readonly view: { readonly totals: unknown };
}) {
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
  const items: Stat[] = [
    {
      label: t("worked"),
      value: <Duration minutes={totals.workedMinutes} />,
    },
    // Only a draft has days still to resolve.
    ...(totals.exceptions === undefined
      ? []
      : [
          {
            label: t("exceptions"),
            value: open,
            tone: open > 0 ? ("warning" as const) : undefined,
          },
        ]),
    { label: t("employees"), value: totals.employees },
    { label: t("days"), value: totals.days },
    { label: t("absent"), value: totals.absentDays },
    { label: t("leave"), value: totals.leaveDays },
  ];
  return <StatStrip items={items} label={t("totals")} />;
}
