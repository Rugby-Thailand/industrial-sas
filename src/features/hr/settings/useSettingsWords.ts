"use client";

import { useLocale, useTranslations } from "next-intl";

import type { FlowChoice } from "../../../../convex/model/hr/flowChoice";
import { formatBusinessDate } from "../format";
import type { SettingsRules } from "./overview";

/** What a person asks to be paid; overtime counts as work here. */
const MONEY: readonly string[] = ["EXPENSE", "ADVANCE"];

/** Basis points as people say them: 15000 is 1.5. */
export const timesOf = (basisPoints: number) => basisPoints / 10_000;

/** The words settings says everywhere: lengths, rates, dates and steps. */
export function useSettingsWords() {
  const t = useTranslations("Hr.settingsPages");
  const locale = useLocale();
  const minutes = (total: number) => {
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    return hours === 0
      ? t("minutes", { amount: rest })
      : rest === 0
        ? t("hours", { amount: hours })
        : `${t("hours", { amount: hours })} ${t("minutes", { amount: rest })}`;
  };
  const distance = (meters: number) =>
    meters < 1000
      ? t("meters", { amount: meters })
      : t("kilometers", { amount: Math.round(meters / 100) / 10 });
  const date = (value: string) =>
    formatBusinessDate(value, locale, { short: true });
  const times = (basisPoints: number) =>
    t("times", { rate: String(timesOf(basisPoints)) });
  const choice = (value: FlowChoice | "CUSTOM") => t(`choice.${value}`);

  /** "Late after 5 min · absent after 4 h", for the row and the dates. */
  const late = (after: number, absentAfter: number | null) =>
    [
      t("value.late", { time: minutes(after) }),
      ...(absentAfter === null
        ? []
        : [t("value.absent", { time: minutes(absentAfter) })]),
    ].join(" · ");
  const reminders = (clockIn: number | null, clockOut: number | null) =>
    [
      ...(clockIn === null
        ? []
        : [t("value.remindIn", { time: minutes(clockIn) })]),
      ...(clockOut === null
        ? []
        : [t("value.remindOut", { time: minutes(clockOut) })]),
    ].join(" · ") || t("off");

  /** "1.5× · on a day off 3×": the two rates people ask about. */
  const overtime = (rates: {
    readonly workday: number;
    readonly holidayOvertime: number;
  }) =>
    `${times(rates.workday)} · ${t("value.overtime", { rate: times(rates.holidayOvertime) })}`;

  /** "Team lead", or "Team lead · Money: Lead, then HR" where money differs. */
  const steps = ({ kinds, departments }: SettingsRules["approvals"]) => {
    const of = (money: boolean) => [
      ...new Set(
        kinds
          .filter(({ kind }) => MONEY.includes(kind) === money)
          .map((row) => row.choice),
      ),
    ];
    const [work, money] = [of(false), of(true)];
    const same = work.length === 1 && money.length === 1;
    const text = !same
      ? t("stepsMixed")
      : work[0] === money[0]
        ? choice(work[0]!)
        : t("stepsMoney", { work: choice(work[0]!), money: choice(money[0]!) });
    return departments === 0
      ? text
      : `${text} · ${t("stepsDepartments", { count: departments })}`;
  };
  return {
    t,
    locale,
    minutes,
    distance,
    date,
    times,
    late,
    reminders,
    overtime,
    choice,
    steps,
  };
}
