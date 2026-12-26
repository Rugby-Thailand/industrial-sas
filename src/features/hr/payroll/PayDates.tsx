"use client";

import { CalendarRange, CircleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";

import { useHrError } from "../HrShared";
import { dayInPeriod } from "../periods/month";
import { payMonthName, payRangeText } from "./payRun";
import { calendarFrom, type PayRulesDraft } from "./payRules";

/** That a pay has more or fewer days than usual, and why. */
export function DaysNote({
  days,
  usual,
}: {
  readonly days: number;
  readonly usual: number;
}) {
  const t = useTranslations("Hr.payRun.dates");
  if (days === usual) return null;
  return (
    <span className="block text-muted" data-testid="hr-pay-days-note">
      {days > usual
        ? t("more", { count: days - usual })
        : t("fewer", { count: usual - days })}
    </span>
  );
}

/**
 * The days the next pay would cover with the answers in the form, so a new
 * cut-off is understood before anybody saves it.
 */
export function NextPay({ draft }: { readonly draft: PayRulesDraft }) {
  const t = useTranslations("Hr.payRun");
  const locale = useLocale();
  const message = useHrError();
  const { today } = useHrAccess();
  const calendar = calendarFrom(draft);
  const outcome = useQuery(
    payrollRefs.previewDates,
    calendar === null || today === undefined
      ? "skip"
      : { payMonth: today.slice(0, 7), calendar },
  );
  if (!outcome?.ok) return null;
  const { value } = outcome;
  const Icon = value.ok ? CalendarRange : CircleAlert;
  return (
    <div
      className="flex items-start gap-2 text-sm leading-6 text-text"
      role="status"
      data-testid="hr-pay-next"
    >
      <Icon
        aria-hidden="true"
        className={
          value.ok
            ? "mt-1 size-4 shrink-0 text-muted"
            : "mt-1 size-4 shrink-0 text-warning"
        }
      />
      {value.ok ? (
        <ul className="min-w-0">
          {value.parts.map(({ from, to, days, usual }, index) => (
            <li key={from}>
              {payMonthName(value.payMonth, locale, today)}
              {value.parts.length > 1
                ? ` ${t(index === 0 ? "first" : "second")}`
                : ""}{" "}
              {t("range", {
                range: payRangeText(from, to, locale),
                date: dayInPeriod(value.payDate, locale),
              })}
              <DaysNote days={days} usual={usual} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="min-w-0">{message(value.code)}</p>
      )}
    </div>
  );
}
