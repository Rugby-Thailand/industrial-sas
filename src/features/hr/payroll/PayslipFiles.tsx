"use client";

import {
  CircleCheck,
  Clock,
  Eye,
  HandCoins,
  ReceiptText,
  Upload,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { PageHeader } from "@/components/ui/PageHeader";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { HrGate, HrInlineError, HrQueryState, useHrBack } from "../HrShared";
import { keepWords } from "../parts/keepWords";
import { payMonthName } from "./payRun";

type Overview = Extract<
  RefValue<typeof payrollRefs.payslipFiles>,
  { ok: true }
>;
interface FileMonth {
  readonly payMonth: string;
  readonly sent: number;
  readonly waiting: number;
}

/**
 * Imported payslips by the month they end in, newest first, and this month
 * even while nothing was imported for it.
 */
export function fileMonths(
  imports: Overview["imports"],
  thisMonth: string | undefined,
): readonly FileMonth[] {
  const months = new Map<string, { sent: number; waiting: number }>();
  if (thisMonth !== undefined) months.set(thisMonth, { sent: 0, waiting: 0 });
  for (const { to, sent, people } of imports) {
    const month = months.get(to.slice(0, 7)) ?? { sent: 0, waiting: 0 };
    // The newest file of a month comes first: a later one replaced it.
    if (sent) month.sent ||= people;
    else month.waiting ||= people;
    months.set(to.slice(0, 7), month);
  }
  return [...months]
    .map(([payMonth, counts]) => ({ payMonth, ...counts }))
    .sort((a, b) => b.payMonth.localeCompare(a.payMonth));
}

/** Payroll for whoever may bring in payslip files and nothing more. */
export function PayslipFiles() {
  const t = useTranslations("Hr.payFiles");
  const back = useHrBack();
  const canImport = useHrCan(HR_CODES.payslips);
  const outcome = useQuery(payrollRefs.payslipFiles, canImport ? {} : "skip");
  return (
    <>
      <PageHeader title={t("title")} compact {...back}>
        <Button asChild>
          <Link href={ROUTES.hrPayslipImport} data-testid="hr-pay-files-import">
            <Upload aria-hidden="true" />
            {t("import")}
          </Link>
        </Button>
      </PageHeader>
      <HrGate code={HR_CODES.payslips}>
        <HrQueryState outcome={outcome}>
          {() =>
            outcome?.ok ? (
              outcome.value.ok ? (
                <Files overview={outcome.value} />
              ) : (
                <HrInlineError code={outcome.value.code} />
              )
            ) : null
          }
        </HrQueryState>
      </HrGate>
    </>
  );
}

function Files({ overview }: { readonly overview: Overview }) {
  const t = useTranslations("Hr.payFiles");
  const locale = useLocale();
  const { today } = useHrAccess();
  const months = fileMonths(overview.imports, today?.slice(0, 7));
  const { people, more } = overview.advances;
  return (
    <div className="space-y-5">
      <RowList flush aria-label={t("title")}>
        {months.map(({ payMonth, sent, waiting }) => (
          <ListRow
            key={payMonth}
            leading={
              <ReceiptText
                aria-hidden="true"
                className="size-5 shrink-0 text-muted"
              />
            }
            title={
              <span className="font-normal">
                {payMonthName(payMonth, locale, today)}
              </span>
            }
            status={
              sent > 0 ? (
                <State icon="SENT">{t("sent", { count: sent })}</State>
              ) : (
                <State icon="WAITING">
                  {waiting > 0
                    ? t("waiting", { count: waiting })
                    : t("notImported")}
                </State>
              )
            }
          />
        ))}
        {people === 0 ? null : (
          <ListRow
            leading={
              <HandCoins
                aria-hidden="true"
                className="size-5 shrink-0 text-muted"
              />
            }
            title={<span className="font-normal">{t("advances")}</span>}
            status={
              <span className="text-[0.8125rem] text-text">
                {t(more ? "advancesMore" : "advancesCount", { count: people })}
              </span>
            }
          />
        )}
      </RowList>
      <p className="flex items-start gap-2 text-xs leading-5 text-muted">
        <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{keepWords(t("seesPay"))}</span>
      </p>
    </div>
  );
}

const State = ({
  icon,
  children,
}: {
  readonly icon: "SENT" | "WAITING";
  readonly children: ReactNode;
}) => {
  const Icon = icon === "SENT" ? CircleCheck : Clock;
  return (
    <span className="flex items-center gap-1.5 text-[0.8125rem] leading-5 text-muted">
      <Icon
        aria-hidden="true"
        className={
          icon === "SENT"
            ? "size-4 shrink-0 text-success"
            : "size-4 shrink-0 text-muted"
        }
      />
      {children}
    </span>
  );
};
