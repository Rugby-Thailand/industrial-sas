"use client";

import { CircleAlert, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { formatDateTime } from "../format";
import { InlineAsk } from "../parts/InlineAsk";
import type { PayRun } from "./payRun";
import type { RunWork } from "./useRunWork";

type BankFiles = PayRun["bankFiles"];

/** “26 ธ.ค. 10:20”, where the company is. */
export function useMoment() {
  const locale = useLocale();
  const { timezone } = useHrAccess();
  return (at: number) => formatDateTime(at, locale, timezone ?? "UTC");
}

/** Every bank file made from a run; a withdrawn one says so, and why. */
export function MadeBankFiles({ files }: { readonly files: BankFiles }) {
  const t = useTranslations("Hr.payRun.bankFile");
  const moment = useMoment();
  if (files.length === 0) return null;
  return (
    <section aria-label={t("made")}>
      <h3 className="text-[0.8125rem] leading-6 text-muted">{t("made")}</h3>
      <ul className="space-y-1 text-sm leading-6 text-text">
        {files.map((file) => (
          <li key={file.id} data-testid="hr-pay-bank-file">
            <span className={file.withdrawn ? "line-through" : undefined}>
              {[
                moment(file.at),
                ...(file.by === null ? [] : [file.by]),
                t("people", { count: file.people }),
                ...(file.whole ? [] : [t("broken")]),
              ].join(" · ")}
            </span>
            {file.withdrawn === null ? null : (
              <span className="flex items-start gap-2">
                <Undo2
                  aria-hidden="true"
                  className="mt-1 size-4 shrink-0 text-warning"
                />
                <span className="min-w-0 wrap-anywhere">
                  {t("withdrawn")}{" "}
                  <span className="text-muted">
                    {[
                      file.withdrawn.reason,
                      ...(file.withdrawn.by === null
                        ? []
                        : [file.withdrawn.by]),
                      moment(file.withdrawn.at),
                    ].join(" · ")}
                  </span>
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Before the next approval: the last file, and who said it was not paid. */
export function WithdrawnBankFile({ files }: { readonly files: BankFiles }) {
  const t = useTranslations("Hr.payRun.bankFile");
  const moment = useMoment();
  const last = files.find((file) => file.withdrawn !== null)?.withdrawn;
  if (!last) return null;
  return (
    <Notice
      tone="warning"
      role="status"
      title={t("withdrawn")}
      body={[
        ...(last.by === null ? [] : [last.by]),
        moment(last.at),
        last.reason,
      ].join(" · ")}
      testId="hr-pay-withdrawn"
    />
  );
}

/**
 * Asked before another bank file: a new one pays everybody again who is not
 * recorded as paid, and the bank may have the first.
 */
export function AnotherBankFile({
  file,
  onYes,
  onNo,
}: {
  readonly file: BankFiles[number];
  readonly onYes: () => void;
  readonly onNo: () => void;
}) {
  const t = useTranslations("Hr.payRun.bankFile");
  const moment = useMoment();
  return (
    <div className="pb-2" data-testid="hr-pay-another-file">
      <InlineAsk
        question={t("exists", {
          what: [moment(file.at), ...(file.by === null ? [] : [file.by])].join(
            " · ",
          ),
        })}
      >
        <Button type="button" variant="ghost" onClick={onNo}>
          {t("cancel")}
        </Button>
        <Button type="button" onClick={onYes}>
          {t("another")}
        </Button>
      </InlineAsk>
    </div>
  );
}

interface Accounts {
  readonly run: PayRun;
  readonly work: RunWork;
}

/**
 * Whose account changed after the run was approved. The bank file leaves them
 * out until an approver, not anybody who changed it, has looked at them again.
 */
export const ChangedAccounts = (props: Accounts) => (
  <AccountsPage {...props} titled />
);

/** One page of accounts; one that names nobody only leads to the next. */
function AccountsPage({
  run,
  work,
  cursor,
  titled = false,
}: Accounts & {
  readonly cursor?: string;
  /** Nobody was named before it, so it brings the title. */
  readonly titled?: boolean;
}) {
  const t = useTranslations("Hr.payRun.bankFile");
  const moment = useMoment();
  const [more, setMore] = useState(false);
  const canApprove = useHrCan(PAYROLL_CODES.approve) && !run.calculatedByMe;
  const outcome = useQuery(payrollRefs.changedAccounts, {
    runId: run._id,
    ...(cursor === undefined ? {} : { cursor }),
  });
  const value = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  if (value === undefined) return null;
  const { items, nextCursor } = value;
  if (items.length === 0)
    return nextCursor === null ? null : (
      <AccountsPage run={run} work={work} cursor={nextCursor} titled={titled} />
    );
  const rows = (
    <>
      <RowList flush>
        {items.map((one) => (
          <ListRow
            key={one.employeeId}
            title={one.name}
            facts={[
              ...(one.by === null ? [] : [t("changedBy", { name: one.by })]),
              moment(one.at),
            ].join(" · ")}
            actions={
              canApprove && !one.byMe ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={work.locked}
                  aria-label={t("approveName", { name: one.name })}
                  onClick={() =>
                    void work.approveAccounts(run, [
                      { employeeId: one.employeeId, version: one.version },
                    ])
                  }
                >
                  {t("approve")}
                </Button>
              ) : undefined
            }
          />
        ))}
      </RowList>
      {nextCursor === null ? null : more ? (
        <AccountsPage run={run} work={work} cursor={nextCursor} />
      ) : (
        <Button type="button" variant="ghost" onClick={() => setMore(true)}>
          {t("more")}
        </Button>
      )}
    </>
  );
  if (!titled) return rows;
  return (
    <section
      aria-label={t("changed")}
      className="space-y-1 pb-2"
      data-testid="hr-pay-accounts"
    >
      <h3 className="flex items-center gap-2 text-sm leading-6 font-medium text-text">
        <CircleAlert
          aria-hidden="true"
          className="size-4 shrink-0 text-warning"
        />
        {t("changed")}
      </h3>
      <p className="text-xs leading-5 text-muted">{t("changedHint")}</p>
      {rows}
    </section>
  );
}
