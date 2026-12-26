"use client";

import { useLocale, useTranslations } from "next-intl";

import type { FlowChoice } from "../../../../convex/model/hr/flowChoice";
import { MONEY_KINDS } from "../../../../convex/model/hr/requests";
import { formatBusinessDate } from "../format";
import type { SettingsRules } from "./overview";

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
  const date = (value: string) =>
    formatBusinessDate(value, locale, { short: true });
  const times = (basisPoints: number) =>
    t("times", { rate: String(timesOf(basisPoints)) });
  const choice = (value: FlowChoice | "CUSTOM") => t(`choice.${value}`);

  /** "Team lead", or "Team lead · Money: Lead, then HR" where money differs. */
  const steps = ({ kinds, departments }: SettingsRules["approvals"]) => {
    const of = (money: boolean) => [
      ...new Set(
        kinds
          .filter(({ kind }) => MONEY_KINDS.has(kind) === money)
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
  return { t, locale, minutes, date, times, choice, steps };
}
