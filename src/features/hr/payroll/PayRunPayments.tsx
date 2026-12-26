"use client";

import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { InlineAsk } from "../parts/InlineAsk";
import { keepWords } from "../parts/keepWords";
import type { FreshAccess, Shown } from "../useFreshAccess";
import { openEverybody, type RunAmounts } from "./amounts";
import { PayPeople } from "./PayPeople";
import { PayReason } from "./PayReason";
import type { PayRow, PayRun } from "./payRun";
import type { PaymentResult, RunWork } from "./useRunWork";

/** How many were paid, or that nobody is paid from here yet. */
export function PaymentCount({
  run,
  paymentsOn,
}: {
  readonly run: PayRun;
  readonly paymentsOn: boolean;
}) {
  const t = useTranslations("Hr.payRun.payments");
  const { paid, employees } = run.totals;
  if (!paymentsOn && paid === 0)
    return (
      <p
        className="flex items-start gap-2 text-sm leading-6 text-text"
        data-testid="hr-pay-payments-off"
      >
        <Info aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted" />
        <span className="min-w-0">
          {t("off")}{" "}
          <span className="text-muted">{keepWords(t("offHint"))}</span>
        </span>
      </p>
    );
  const Icon = paid >= employees ? CircleCheck : Info;
  return (
    <p className="flex items-center gap-2 text-sm leading-6 text-text">
      <Icon
        aria-hidden="true"
        className={
          paid >= employees
            ? "size-4 shrink-0 text-success"
            : "size-4 shrink-0 text-muted"
        }
      />
      {paid >= employees
        ? t("allPaid")
        : t("count", { paid, count: employees })}
    </p>
  );
}

/**
 * Writing down what the bank did, for whoever records payments: everybody at
 * once, or one person whose transfer failed or came back.
 */
export function RecordPayments({
  run,
  work,
  access,
  shown,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
  readonly access: FreshAccess<RunAmounts>;
  readonly shown: Shown<RunAmounts>;
}) {
  const t = useTranslations("Hr.payRun.payments");
  const canPay = useHrCan(PAYROLL_CODES.pay);
  const [asking, setAsking] = useState(false);
  const [listed, setListed] = useState(false);
  if (!canPay || run.work !== null) return null;
  const { everybody } = shown.value;
  const read = () => access.open(openEverybody(run._id, shown), { keep: true });
  const needed = () => {
    if (everybody === null) void read();
  };
  const record = async (results: readonly PaymentResult[]) => {
    const done = (await work.recordPayments(run, results)).kind === "SAVED";
    // Read again either way: what the server has is what stands here.
    void read();
    return done;
  };
  // A transfer that failed is settled on its own, never with the others.
  const unpaid = everybody?.filter((row) => row.payment.status === "UNPAID");
  const left = run.totals.employees - run.totals.paid;
  return (
    <div className="space-y-2" data-testid="hr-pay-payments">
      {asking && unpaid !== undefined && unpaid.length > 0 ? (
        <div className="border-y border-border py-2">
          <InlineAsk question={t("ask", { count: unpaid.length })}>
            <Button
              type="button"
              variant="ghost"
              disabled={work.pending}
              onClick={() => setAsking(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              type="button"
              pending={work.pending}
              disabled={work.locked}
              onClick={() =>
                void record(
                  unpaid.map((row) => ({ rowId: row._id, status: "PAID" })),
                ).then(() => setAsking(false))
              }
              data-testid="hr-pay-all-paid-yes"
            >
              {t("yes")}
            </Button>
          </InlineAsk>
        </div>
      ) : left > 0 && (unpaid === undefined || unpaid.length > 0) ? (
        <Button
          type="button"
          variant="outline"
          pending={asking && access.pending}
          disabled={work.locked}
          onClick={() => {
            setAsking(true);
            needed();
          }}
          data-testid="hr-pay-all-paid"
        >
          <CircleCheck aria-hidden="true" />
          {t("record")}
        </Button>
      ) : null}
      <Disclosure
        plain
        label={t("each")}
        open={listed}
        onToggle={(open) => {
          setListed(open);
          if (open) needed();
        }}
        testId="hr-pay-each"
      >
        <PayPeople
          rows={everybody}
          pending={access.pending}
          total={run.totals.employees}
          statusOf={(row) => <PaymentState row={row} />}
          footerOf={(row) => (
            <OnePayment row={row} work={work} onRecord={record} />
          )}
        />
      </Disclosure>
    </div>
  );
}

function PaymentState({ row }: { readonly row: PayRow }) {
  const t = useTranslations("Hr.payRun.payments");
  if (row.payment.status === "UNPAID") return null;
  const paid = row.payment.status === "PAID";
  const Icon = paid ? CircleCheck : CircleAlert;
  return (
    <span className="flex items-center gap-1 text-[0.8125rem] leading-5 text-muted">
      <Icon
        aria-hidden="true"
        className={
          paid ? "size-4 shrink-0 text-success" : "size-4 shrink-0 text-warning"
        }
      />
      {t(paid ? "paid" : "failed")}
    </span>
  );
}

function OnePayment({
  row,
  work,
  onRecord,
}: {
  readonly row: PayRow;
  readonly work: RunWork;
  readonly onRecord: (results: readonly PaymentResult[]) => Promise<boolean>;
}) {
  const t = useTranslations("Hr.payRun.payments");
  const [failing, setFailing] = useState(false);
  const { status, reason } = row.payment;
  const paid = status === "PAID";
  if (failing)
    return (
      <PayReason
        label={t(paid ? "returnedWhy" : "failedWhy")}
        action={t("save")}
        work={work}
        onSend={(why) =>
          onRecord([{ rowId: row._id, status: "FAILED", reason: why }])
        }
        onCancel={() => setFailing(false)}
      />
    );
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      {status === "FAILED" && reason ? (
        <p className="basis-full text-sm leading-6 text-muted">{reason}</p>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        disabled={work.locked}
        onClick={() => setFailing(true)}
      >
        {t(paid ? "returned" : "didNotGo")}
      </Button>
      {paid ? null : (
        <Button
          type="button"
          variant="outline"
          pending={work.pending}
          disabled={work.locked}
          onClick={() => void onRecord([{ rowId: row._id, status: "PAID" }])}
        >
          {t("paid")}
        </Button>
      )}
    </div>
  );
}
