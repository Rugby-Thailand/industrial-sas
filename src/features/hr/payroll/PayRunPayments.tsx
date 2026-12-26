"use client";

import { CircleCheck, Info, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { keepWords } from "../parts/keepWords";
import { PayMark } from "../parts/PayMark";
import { shortName } from "../parts/shortName";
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

const VIAS = ["FILE", "BANK", "CASH", "NO_ACCOUNT", "NOTHING"] as const;
interface Group {
  readonly key: (typeof VIAS)[number] | "NOT_IN_FILE";
  readonly rows: readonly PayRow[];
}
/**
 * People still to be paid, by how they get it: what the bank did with its file
 * says nothing about cash or about somebody the file left out. A transfer that
 * failed is settled on its own, never with the others.
 */
function groupsOf(everybody: readonly PayRow[]): readonly Group[] {
  const fileMade = everybody.some((row) => row.via === "FILE");
  return VIAS.map((via) => ({
    key: via === "BANK" && fileMade ? ("NOT_IN_FILE" as const) : via,
    rows: everybody.filter(
      (row) => row.via === via && row.payment.status === "UNPAID",
    ),
  })).filter(({ rows }) => rows.length > 0);
}

/** Names a group shows before it only counts. */
const NAMES = 12;

/** One line for each way of paying, each recorded with a tap of its own. */
function Groups({
  groups,
  work,
  onRecord,
  onClose,
}: {
  readonly groups: readonly Group[];
  readonly work: RunWork;
  readonly onRecord: (results: readonly PaymentResult[]) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const t = useTranslations("Hr.payRun.payments");
  return (
    <section aria-label={t("record")}>
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h2 className="text-sm leading-6 font-semibold text-text">
          {t("record")}
        </h2>
        <IconButton
          label={t("close")}
          disabled={work.pending}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <RowList flush>
        {groups.map(({ key, rows }) => {
          const what = t("group", {
            how: t(`via.${key}`),
            count: rows.length,
          });
          const names =
            key === "FILE" || key === "BANK"
              ? []
              : rows.slice(0, NAMES).map((row) => shortName(row.employeeName));
          return (
            <ListRow
              key={key}
              title={<span className="font-normal">{what}</span>}
              actions={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={work.locked}
                  aria-label={t("paidGroup", { what })}
                  onClick={() =>
                    void onRecord(
                      rows.map((row) => ({ rowId: row._id, status: "PAID" })),
                    )
                  }
                  data-testid={`hr-pay-paid-${key}`}
                >
                  {t("paid")}
                </Button>
              }
            >
              {names.length === 0 ? null : (
                <span className="block text-xs leading-5 text-muted">
                  {names.join(", ")}
                  {rows.length > names.length
                    ? ` +${rows.length - names.length}`
                    : null}
                </span>
              )}
            </ListRow>
          );
        })}
      </RowList>
    </section>
  );
}

/**
 * Writing down who was paid, for whoever records payments: the people of the
 * bank file, then everybody it left out by name, or one person whose transfer
 * failed or came back.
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
  const left = run.totals.employees - run.totals.paid;
  const groups = everybody === null ? null : groupsOf(everybody);
  return (
    <div className="space-y-2" data-testid="hr-pay-payments">
      {asking && groups !== null && groups.length > 0 ? (
        <Groups
          groups={groups}
          work={work}
          onRecord={record}
          onClose={() => setAsking(false)}
        />
      ) : left > 0 && groups?.length !== 0 ? (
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
  return <PayMark paid={paid} label={t(paid ? "paid" : "failed")} />;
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
