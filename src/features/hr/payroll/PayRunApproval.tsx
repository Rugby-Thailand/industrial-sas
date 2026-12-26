"use client";

import { CircleCheck, LockKeyhole, Stamp, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { InlineAsk } from "../parts/InlineAsk";
import { ShownUntil } from "../parts/PayLock";
import { formatBaht } from "./money";
import { PayReason } from "./PayReason";
import { bankFileOut, waitsForApproval, type PayRun } from "./payRun";
import type { RunWork } from "./useRunWork";

const isApproved = (run: PayRun) =>
  run.status === "CONFIRMED" || run.status === "PAID";

/**
 * Whether the run waits for somebody else, or who approved it. Whoever
 * calculated it sees that it waits, never a button that is refused.
 */
export function Standing({
  run,
  work,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
}) {
  const t = useTranslations("Hr.payRun.approval");
  const canApprove = useHrCan(PAYROLL_CODES.approve);
  const [reopening, setReopening] = useState(false);
  if (waitsForApproval(run))
    return canApprove && !run.calculatedByMe ? null : (
      <p
        className="flex flex-wrap items-center gap-x-2 text-sm leading-6 text-text"
        data-testid="hr-pay-waiting"
      >
        <LockKeyhole aria-hidden="true" className="size-4 shrink-0" />
        {t("waiting")}
        {canApprove ? (
          <span className="text-muted">{t("notYourOwn")}</span>
        ) : null}
      </p>
    );
  if (!isApproved(run) || run.work !== null) return null;
  if (reopening)
    return (
      <PayReason
        label={t("reopenWhy")}
        action={t("reopen")}
        work={work}
        {...(bankFileOut(run)
          ? {
              confirm: {
                label: t("bankDidNotPay"),
                missing: t("bankDidPay"),
              },
            }
          : {})}
        onSend={async (reason) =>
          (await work.giveBack(run, reason)).kind === "SAVED"
        }
        onCancel={() => setReopening(false)}
      />
    );
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-2">
      <p className="flex min-w-0 items-center gap-2 text-sm leading-6 text-text">
        <CircleCheck
          aria-hidden="true"
          className="size-4 shrink-0 text-success"
        />
        {run.confirmedByMe
          ? t("byYou")
          : run.confirmedBy
            ? t("by", { name: run.confirmedBy })
            : t("approved")}
      </p>
      {/* A payment or a later month closes this way back for good. */}
      {canApprove && run.totals.paid === 0 ? (
        <Button
          type="button"
          variant="ghost"
          className="ml-auto"
          disabled={work.locked}
          onClick={() => setReopening(true)}
          data-testid="hr-pay-reopen"
        >
          {t("reopen")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The total and, for the approver, the one tap that asks before it approves.
 * Beside it is the way back to whoever calculated.
 */
export function TotalAndApproval({
  run,
  work,
  net,
  until,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
  readonly net: number;
  readonly until: number;
}) {
  const t = useTranslations("Hr.payRun.approval");
  const locale = useLocale();
  const canApprove = useHrCan(PAYROLL_CODES.approve);
  const [asking, setAsking] = useState<"APPROVE" | "BACK" | null>(null);
  const mine = canApprove && waitsForApproval(run) && !run.calculatedByMe;
  const amount = formatBaht(net, locale);
  if (mine && asking === "BACK")
    return (
      <PayReason
        label={t("backWhy")}
        action={t("back")}
        work={work}
        onSend={async (reason) =>
          (await work.giveBack(run, reason)).kind === "SAVED"
        }
        onCancel={() => setAsking(null)}
      />
    );
  if (mine && asking === "APPROVE")
    return (
      <div className="border-y border-border py-2" data-testid="hr-pay-ask">
        <InlineAsk question={t("ask", { amount, count: run.totals.employees })}>
          <IconButton
            label={t("notNow")}
            disabled={work.pending}
            onClick={() => setAsking(null)}
          >
            <X aria-hidden="true" />
          </IconButton>
          <Button
            type="button"
            variant="ghost"
            disabled={work.locked}
            onClick={() => setAsking("BACK")}
            data-testid="hr-pay-send-back"
          >
            {t("back")}
          </Button>
          <Button
            type="button"
            pending={work.pending}
            disabled={work.locked}
            onClick={() => void work.approve(run).then(() => setAsking(null))}
            data-testid="hr-pay-approve-yes"
          >
            {t("yes")}
          </Button>
        </InlineAsk>
      </div>
    );
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-xl leading-7 font-semibold text-text tabular-nums">
        {amount}
      </span>
      <ShownUntil until={until} />
      {mine ? (
        <Button
          type="button"
          className="ml-auto"
          disabled={work.locked}
          onClick={() => setAsking("APPROVE")}
          data-testid="hr-pay-approve"
        >
          <Stamp aria-hidden="true" />
          {t("approve")}
        </Button>
      ) : null}
    </div>
  );
}
