"use client";

import {
  ChevronDown,
  CircleCheck,
  Clock,
  Eye,
  HandCoins,
  ReceiptText,
  Upload,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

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
type FileMonth = Overview["months"][number];

/** This month stands first, also while nothing was imported for it. */
const withThisMonth = (
  months: readonly FileMonth[],
  payMonth: string | undefined,
): readonly FileMonth[] =>
  payMonth === undefined || months.some((month) => month.payMonth === payMonth)
    ? months
    : [{ payMonth, sent: 0, waiting: 0, more: false }, ...months].sort((a, b) =>
        b.payMonth.localeCompare(a.payMonth),
      );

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
  const { today } = useHrAccess();
  const { people, more } = overview.advances;
  return (
    <div className="space-y-5">
      <RowList flush aria-label={t("title")}>
        <Months
          months={withThisMonth(overview.months, today?.slice(0, 7))}
          before={overview.before}
        />
      </RowList>
      {people === 0 ? null : (
        <RowList flush>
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
        </RowList>
      )}
      <p className="flex items-start gap-2 text-xs leading-5 text-muted">
        <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{keepWords(t("seesPay"))}</span>
      </p>
    </div>
  );
}

/** Some months and, once asked for, those before them. */
function Months({
  months,
  before,
}: {
  readonly months: readonly FileMonth[];
  readonly before: string | null;
}) {
  const t = useTranslations("Hr.payFiles");
  const locale = useLocale();
  const { today } = useHrAccess();
  const [open, setOpen] = useState(false);
  return (
    <>
      {months.map((month) => (
        <ListRow
          key={month.payMonth}
          leading={
            <ReceiptText
              aria-hidden="true"
              className="size-5 shrink-0 text-muted"
            />
          }
          title={
            <span className="font-normal">
              {payMonthName(month.payMonth, locale, today)}
            </span>
          }
          status={<MonthState month={month} />}
        />
      ))}
      {before === null ? null : open ? (
        <Before month={before} />
      ) : (
        <li className="py-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setOpen(true)}
            data-testid="hr-pay-files-before"
          >
            <ChevronDown aria-hidden="true" />
            {t("before")}
          </Button>
        </li>
      )}
    </>
  );
}

function Before({ month }: { readonly month: string }) {
  const outcome = useQuery(payrollRefs.payslipFiles, { before: month });
  return outcome?.ok && outcome.value.ok ? (
    <Months months={outcome.value.months} before={outcome.value.before} />
  ) : (
    <li className="py-2">
      <HrQueryState outcome={outcome}>
        {() =>
          outcome?.ok && !outcome.value.ok ? (
            <HrInlineError code={outcome.value.code} />
          ) : null
        }
      </HrQueryState>
    </li>
  );
}

/** Sent and not sent beside each other: one never hides the other. */
function MonthState({ month }: { readonly month: FileMonth }) {
  const t = useTranslations("Hr.payFiles");
  const { sent, waiting, more } = month;
  if (sent === 0 && waiting === 0)
    return <State icon="WAITING">{t("notImported")}</State>;
  return (
    <span className="flex flex-col items-end">
      {sent === 0 ? null : (
        <State icon="SENT">
          {t(more ? "sentMore" : "sent", { count: sent })}
        </State>
      )}
      {waiting === 0 ? null : (
        <State icon="WAITING">
          {t(more ? "waitingMore" : "waiting", { count: waiting })}
        </State>
      )}
    </span>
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
