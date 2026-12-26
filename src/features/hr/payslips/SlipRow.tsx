"use client";

import { Download, LockKeyhole, ReceiptText } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";

import { Facts } from "../HrShared";
import { AmountBars } from "../parts/AmountBars";
import { PayLock, PayLockError, ShownUntil } from "../parts/PayLock";
import { PayMark } from "../parts/PayMark";
import {
  lineName,
  payMonthName,
  payRangeText,
  signedAmount,
} from "../payroll/payRun";
import { dayInPeriod } from "../periods/month";
import type { FreshAccess } from "../useFreshAccess";
import type { OpenedSlip, PayslipEmployer } from "./openSlip";
import type { Slip } from "./slip";

/** One month; a tap opens its amounts underneath. */
export function SlipRow({
  slip,
  shared,
  open,
  access,
  available,
  employer,
  onToggle,
  onShow,
  onDownload,
}: {
  readonly slip: Slip;
  /** Another payslip is for the same month. */
  readonly shared: boolean;
  readonly open: boolean;
  readonly access: FreshAccess<OpenedSlip>;
  /** Its amounts can be opened here at all. */
  readonly available: boolean;
  /** Who issued the file that was just saved. */
  readonly employer: PayslipEmployer | undefined;
  readonly onToggle: () => void;
  readonly onShow: () => void;
  readonly onDownload: () => void;
}) {
  const t = useTranslations("Hr.payslips");
  const locale = useLocale();
  const { today } = useHrAccess();
  const month = payMonthName(slip.month, locale, today);
  const payDay = t("pays", { date: dayInPeriod(slip.payDate, locale) });
  const facts = [
    ...(shared ? [payDay] : []),
    ...(slip.corrected ? [t("corrected")] : []),
  ].join(" · ");
  const shown = access.shown?.value.id === slip.id ? access.shown : null;
  return (
    <ListRow
      leading={
        <ReceiptText
          aria-hidden="true"
          className="size-4 shrink-0 text-muted"
        />
      }
      title={open ? month : <span className="font-normal">{month}</span>}
      facts={facts}
      status={
        slip.paid ? (
          <PayMark paid label={t("paid")} />
        ) : shared ? null : (
          <span className="text-[0.8125rem] leading-5 text-muted">
            {payDay}
          </span>
        )
      }
      onOpen={onToggle}
      expanded={open}
      testId="hr-payslip"
      footer={
        open ? (
          <div className="space-y-2 pb-2" data-testid="hr-payslip-open">
            {shown ? (
              <>
                <SlipBars slip={shown.value} label={t("amounts", { month })} />
                <PayLockError error={access.error} />
              </>
            ) : available ? (
              <PayLock access={access} onOpen={onShow} />
            ) : (
              <p className="flex items-center gap-2 border-y border-border py-2 text-sm leading-6 text-text">
                <LockKeyhole aria-hidden="true" className="size-4 shrink-0" />
                {t("notAvailable")}
              </p>
            )}
            <div className="flex items-center gap-2 text-xs leading-5 text-muted">
              <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  {t("dates", {
                    range: payRangeText(slip.from, slip.to, locale),
                    date: dayInPeriod(slip.payDate, locale),
                  })}
                </span>
                {shown ? <ShownUntil until={shown.until} /> : null}
              </p>
              {slip.source === "IMPORT" && available ? (
                <IconButton
                  label={t("downloadMonth", { month })}
                  className="-my-1 -mr-2 shrink-0"
                  disabled={access.pending || !access.ready}
                  onClick={onDownload}
                >
                  <Download aria-hidden="true" />
                </IconButton>
              ) : null}
            </div>
            {employer ? <Employer employer={employer} /> : null}
          </div>
        ) : null
      }
    />
  );
}

function SlipBars({
  slip,
  label,
}: {
  readonly slip: OpenedSlip;
  readonly label: string;
}) {
  const t = useTranslations("Hr.payslips");
  const line = useTranslations("Hr.payRun.line");
  return (
    <AmountBars
      label={label}
      amounts={
        "lines" in slip
          ? slip.lines.map((one, index) => ({
              key: `${index}:${one.code}`,
              name: lineName(one, line),
              satang: signedAmount(one),
            }))
          : [
              { key: "gross", name: t("gross"), satang: slip.gross },
              {
                key: "deductions",
                name: t("deductions"),
                satang: -slip.deductions,
              },
            ]
      }
      total={{ name: t("net"), satang: slip.net }}
    />
  );
}

function Employer({ employer }: { readonly employer: PayslipEmployer }) {
  const t = useTranslations("Hr.payslips");
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="space-y-2">
      <h3 id={heading} className="text-sm font-semibold text-text">
        {t("employer")}
      </h3>
      <Facts
        dense
        items={[
          { label: t("employerName"), value: employer.name },
          { label: t("employerTaxId"), value: employer.taxId },
          {
            label: t("employerAddress"),
            value:
              employer.addressEn === undefined ? (
                employer.address
              ) : (
                <>
                  <span className="block">{employer.address}</span>
                  <span className="block">{employer.addressEn}</span>
                </>
              ),
          },
        ]}
      />
    </section>
  );
}
