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
import { useMoment } from "./BankFiles";
import { PayPeople } from "./PayPeople";
import { PayReason } from "./PayReason";
import { wholeFiles, type PayRow, type PayRun } from "./payRun";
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

type BankFile = PayRun["bankFiles"][number];
interface Group {
  readonly key: string;
  readonly how:
    | { readonly file: BankFile }
    | { readonly via: "FILE" | "BANK" | "NOT_IN_FILE" | "CASH" }
    | { readonly via: "NO_ACCOUNT" | "NOTHING" };
  readonly rows: readonly PayRow[];
  /** Whom it names; everybody else is only counted. */
  readonly names: readonly PayRow[];
}
/**
 * People still to be paid, by how they get it: what the bank did with its file
 * says nothing about cash or about somebody the file left out. With more than
 * one file each is a line of its own, because only the reader knows which one
 * the bank was given; somebody in two of them stands on both. A transfer that
 * failed is settled on its own, never with the others.
 */
function groupsOf(
  everybody: readonly PayRow[],
  files: readonly BankFile[],
): readonly Group[] {
  const waiting = everybody.filter((row) => row.payment.status === "UNPAID");
  const isIn = (row: PayRow, file: BankFile) =>
    row.files?.includes(file.id) ?? false;
  const groups: Group[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const rows = waiting.filter((row) => isIn(row, file));
    // A file with the same people as a newer one says nothing more.
    const who = rows.map((row) => row._id).join();
    if (rows.length === 0 || seen.has(who)) continue;
    seen.add(who);
    groups.push({
      key: `FILE:${file.id}`,
      how: files.length === 1 ? { via: "FILE" } : { file },
      rows,
      names: rows.filter((row) => files.some((other) => !isIn(row, other))),
    });
  }
  const others = waiting.filter(
    (row) => !files.some((file) => isIn(row, file)),
  );
  const byBank = files.length === 0 ? "BANK" : "NOT_IN_FILE";
  for (const via of [byBank, "CASH", "NO_ACCOUNT", "NOTHING"] as const) {
    const rows = others.filter((row) =>
      // One that broke off halfway put nobody into a file.
      via === byBank
        ? row.via === "BANK" || row.via === "FILE"
        : row.via === via,
    );
    if (rows.length > 0)
      groups.push({
        key: via,
        how: { via },
        rows,
        names: via === "BANK" ? [] : rows,
      });
  }
  return groups;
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
  const moment = useMoment();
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
      {groups.filter(({ how }) => "file" in how).length > 0 ? (
        <p className="text-xs leading-5 text-muted">{t("whichFile")}</p>
      ) : null}
      <RowList flush>
        {groups.map(({ key, how, rows, names }) => {
          const what = t("group", {
            how:
              "file" in how
                ? t("fileAt", { when: moment(how.file.at) })
                : t(`via.${how.via}`),
            count: rows.length,
          });
          const named = names
            .slice(0, NAMES)
            .map((row) => shortName(row.employeeName))
            .join(", ");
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
                  {"file" in how ? t("someFiles", { names: named }) : named}
                  {names.length > NAMES ? ` +${names.length - NAMES}` : null}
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
  /* Which files there were when everybody was last read. */
  const now = run.bankFiles.map((file) => file.id).join();
  const [readWith, setReadWith] = useState<string | null>(null);
  if (!canPay || run.work !== null) return null;
  const { everybody } = shown.value;
  const read = () => {
    setReadWith(now);
    return access.open(openEverybody(run._id, shown), { keep: true });
  };
  const record = async (results: readonly PaymentResult[]) => {
    const done = (await work.recordPayments(run, results)).kind === "SAVED";
    // Read again either way: what the server has is what stands here.
    void read();
    return done;
  };
  const left = run.totals.employees - run.totals.paid;
  // Read before the newest file, they would stand in the wrong one.
  const groups =
    everybody === null || readWith !== now
      ? null
      : groupsOf(everybody, wholeFiles(run));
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
            if (groups === null) void read();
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
          if (open && everybody === null) void read();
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
