"use client";

import { useLocale, useTranslations } from "next-intl";

import { splitEvenly } from "../../../../convex/model/hr/claims";
import { baht } from "../parts/money";
import { shortMonth } from "../parts/months";
import type { MyRequest } from "./look";
import { deductionWords } from "./money";
import { useRequestWords } from "./useRequestWords";

type Asked = Extract<MyRequest, { readonly source: "REQUEST" }>;

/** What a request asks for beside its kind and its days, in a few words. */
export function AskedFor({
  item,
  today,
}: {
  readonly item: Asked;
  readonly today: string;
}) {
  const t = useTranslations("Hr.requestForm");
  const locale = useLocale();
  const { days } = useRequestWords(today);
  const date = (value: string) => days({ from: value, to: value });
  const hours = (range: { startTime: string; endTime: string }) =>
    `${range.startTime}–${range.endTime}`;
  const facts = (): readonly (string | undefined)[] => {
    const { details } = item;
    switch (details.kind) {
      case "OVERTIME":
        return details.intervals.map(hours);
      case "OFFSITE":
        return [
          details.place === "HOME" ? t("home") : undefined,
          details.hours && hours(details.hours),
          details.location,
        ];
      case "HOLIDAY_CHANGE":
        return [
          `${date(details.holidayDate)} → ${date(details.substituteDate)}`,
        ];
      case "SHIFT_CHANGE":
        return [item.shiftName];
      case "SHIFT_SWAP":
        return [item.colleagueName];
      case "EXPENSE":
        return [
          baht(details.totalSatang),
          details.settlement === "PAYROLL" && details.payMonth !== undefined
            ? t("money.withPay", {
                month: shortMonth(details.payMonth, locale),
              })
            : t("money.separately"),
        ];
      case "ADVANCE": {
        const month = shortMonth(details.firstPayMonth, locale);
        const said = deductionWords(
          splitEvenly(details.amountSatang, details.installments),
        );
        return [
          details.installments > 1 ? baht(details.amountSatang) : undefined,
          t(`money.${said.key}`, said.values),
          details.installments > 1
            ? `${t("money.firstMonth")} ${month}`
            : month,
        ];
      }
    }
  };
  const words = facts()
    .filter((fact) => fact)
    .join(" · ");
  return words === "" ? null : (
    <p className="font-medium wrap-anywhere text-text tabular-nums">{words}</p>
  );
}
