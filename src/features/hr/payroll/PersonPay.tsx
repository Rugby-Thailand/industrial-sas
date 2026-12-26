"use client";

import {
  Banknote,
  CalendarClock,
  History,
  Landmark,
  Minus,
  Plus,
  ReceiptText,
  ShieldCheck,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useMutation } from "@/lib/convex/react";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { formatBusinessDate } from "../format";
import { WriteFeedback } from "../HrShared";
import { InlineAsk } from "../parts/InlineAsk";
import { PayLock, ShownUntil } from "../parts/PayLock";
import type { FreshAccess, FreshClient, Shown } from "../useFreshAccess";
import { useHrWrite } from "../useHrWrite";
import { formatBaht } from "./money";
import { PayProfileForm } from "./PayProfileForm";
import { SalaryForm } from "./SalaryForm";

export type PersonPayValue = Extract<
  RefValue<typeof payrollRefs.employeePay>,
  { written: true }
>;
export type SalaryChange = PersonPayValue["salaries"][number];

/** Asks for one person's pay; the look is recorded on the server. */
export const personPay =
  (employeeId: string) =>
  async ({ ask }: FreshClient): Promise<Shown<PersonPayValue>> => {
    const value = await ask(payrollRefs.employeePay, { employeeId });
    return { value, until: value.expiresAt };
  };

function PayRow({
  icon: Icon,
  title,
  facts,
  value,
  actions,
}: {
  readonly icon: LucideIcon;
  readonly title: ReactNode;
  readonly facts?: ReactNode;
  readonly value?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <ListRow
      leading={
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted" />
      }
      title={<span className="font-normal">{title}</span>}
      facts={facts}
      value={value}
      actions={actions}
    />
  );
}

/**
 * One person's pay: the salary, what comes with it every month, and how tax
 * and social security are taken. Whoever may manage payroll changes it here.
 */
export function PersonPay({
  employeeId,
  access,
  onSaved,
}: {
  readonly employeeId: string;
  readonly access: FreshAccess<PersonPayValue>;
  readonly onSaved?: (() => void) | undefined;
}) {
  const open = (keep = false) =>
    void access.open(personPay(employeeId), { keep, replace: true });
  // The answer may be about the person who was open a moment ago.
  const shown =
    access.shown?.value.employee.id === employeeId ? access.shown : null;
  if (shown === null) return <PayLock access={access} onOpen={() => open()} />;
  return (
    <Opened
      key={employeeId}
      pay={shown.value}
      until={shown.until}
      onSaved={() => {
        open(true);
        onSaved?.();
      }}
    />
  );
}

function Opened({
  pay,
  until,
  onSaved,
}: {
  readonly pay: PersonPayValue;
  readonly until: number;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("Hr.pay");
  const locale = useLocale();
  const { today = "" } = useHrAccess();
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const [editing, setEditing] = useState<"SALARY" | "PROFILE" | null>(null);
  const date = (value: string) => formatBusinessDate(value, locale);
  const started = pay.salaries.filter((row) => row.effectiveDate <= today);
  const current = started.at(-1);
  const upcoming = pay.salaries.filter((row) => row.effectiveDate > today);
  const earlier = started.slice(0, -1).reverse();
  const { profile, provident } = pay;
  const done = () => {
    setEditing(null);
    onSaved();
  };
  const removable = (row: SalaryChange) =>
    canManage &&
    (pay.paidThrough === null || row.effectiveDate > pay.paidThrough)
      ? row
      : undefined;
  const name = (row: SalaryChange) =>
    `${t(row.payType === "MONTHLY" ? "salary" : "wage")} · ${t(`type.${row.payType}`)}`;
  return (
    <div className="space-y-3" data-testid="hr-person-pay">
      <RowList flush>
        <PayRow
          icon={Banknote}
          title={current ? name(current) : t("salary")}
          facts={
            current
              ? `${t("since", { date: date(current.effectiveDate) })} · ${current.reason}`
              : undefined
          }
          value={
            current ? (
              formatBaht(current.amountSatang, locale)
            ) : (
              <NotSet label={t("notSet")} />
            )
          }
          actions={
            current && <Remove row={removable(current)} onDone={onSaved} />
          }
        />
        {upcoming.map((row) => (
          <PayRow
            key={row.effectiveDate}
            icon={CalendarClock}
            title={t("from", { date: date(row.effectiveDate) })}
            facts={`${t(`type.${row.payType}`)} · ${row.reason}`}
            value={formatBaht(row.amountSatang, locale)}
            actions={<Remove row={removable(row)} onDone={onSaved} />}
          />
        ))}
        {pay.items.map((item) => (
          <PayRow
            key={item.id}
            icon={item.direction === "EARNING" ? Plus : Minus}
            title={item.name}
            value={formatBaht(item.amountSatang, locale)}
          />
        ))}
        <PayRow
          icon={ReceiptText}
          title={t("tax")}
          facts={profile ? t(`taxMode.${profile.tax.mode}`) : undefined}
          value={
            profile === null ? (
              <NotSet label={t("notSet")} />
            ) : profile.tax.mode === "FIXED" ? (
              formatBaht(profile.tax.amountSatang, locale)
            ) : undefined
          }
        />
        <PayRow
          icon={ShieldCheck}
          title={t("sso")}
          facts={
            profile
              ? t(profile.ssoMember ? "member" : "notMember") +
                (profile.ssoNumber ? ` · ${profile.ssoNumber}` : "")
              : undefined
          }
          value={profile === null ? <NotSet label={t("notSet")} /> : undefined}
        />
        {provident ? (
          <PayRow
            icon={Landmark}
            title={t("provident")}
            facts={t("providentSince", { date: date(provident.joinDate) })}
            value={formatBaht(
              provident.balance.employeeSatang +
                provident.balance.employerSatang,
              locale,
            )}
          />
        ) : null}
      </RowList>
      {editing === "SALARY" ? (
        <SalaryForm
          employeeId={pay.employee.id}
          salaries={pay.salaries}
          paidThrough={pay.paidThrough}
          onCancel={() => setEditing(null)}
          onSaved={done}
        />
      ) : editing === "PROFILE" ? (
        <PayProfileForm
          employeeId={pay.employee.id}
          profile={profile}
          today={today}
          onCancel={() => setEditing(null)}
          onSaved={done}
        />
      ) : canManage ? (
        <div className="-ml-2 flex flex-wrap gap-x-3">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setEditing("SALARY")}
          >
            {t(current || upcoming.length > 0 ? "change" : "set")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setEditing("PROFILE")}
          >
            {t(profile ? "changeTax" : "setTax")}
          </Button>
        </div>
      ) : null}
      {earlier.length > 0 ? (
        <Disclosure plain label={t("earlier")} badge={earlier.length}>
          <RowList flush>
            {earlier.map((row) => (
              <PayRow
                key={row.effectiveDate}
                icon={Banknote}
                title={t("from", { date: date(row.effectiveDate) })}
                facts={`${t(`type.${row.payType}`)} · ${row.reason}`}
                value={formatBaht(row.amountSatang, locale)}
                actions={<Remove row={removable(row)} onDone={onSaved} />}
              />
            ))}
          </RowList>
        </Disclosure>
      ) : null}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-5 text-muted">
        <span className="inline-flex items-center gap-1">
          <History aria-hidden="true" className="size-3.5 shrink-0" />
          {t("recorded")}
        </span>
        <ShownUntil until={until} />
      </p>
    </div>
  );
}

export function NotSet({ label }: { readonly label: string }) {
  return (
    <span className="text-[0.8125rem] font-normal text-badge-warning">
      {label}
    </span>
  );
}

/** Takes back a salary no confirmed payroll has used. */
function Remove({
  row,
  onDone,
}: {
  readonly row: SalaryChange | undefined;
  readonly onDone: () => void;
}) {
  const t = useTranslations("Hr.pay");
  const locale = useLocale();
  const remove = useMutation(payrollRefs.removeSalary);
  const write = useHrWrite(`salary-remove:${row?._id ?? ""}`);
  const [asking, setAsking] = useState(false);
  usePendingGuard(write.pending);
  if (row === undefined) return null;
  const date = formatBusinessDate(row.effectiveDate, locale);
  if (!asking)
    return (
      <IconButton label={t("remove", { date })} onClick={() => setAsking(true)}>
        <Trash2 aria-hidden="true" />
      </IconButton>
    );
  const send = async () => {
    const result = await write.submit((requestId) =>
      remove({ requestId, id: row._id, expectedVersion: row.version }),
    );
    if (result.kind === "SAVED") onDone();
  };
  return (
    <div className="max-w-64 space-y-2 py-2">
      <InlineAsk question={t("removeAsk", { date })}>
        <Button
          type="button"
          variant="ghost"
          disabled={write.pending}
          onClick={() => setAsking(false)}
        >
          {t("form.cancel")}
        </Button>
        <Button
          type="button"
          variant="destructive"
          autoFocus
          pending={write.pending}
          disabled={write.locked}
          onClick={() => void send()}
        >
          {t("removeNow")}
        </Button>
      </InlineAsk>
      <WriteFeedback
        state={write.state}
        saved={null}
        onRetry={() => void write.retry()}
      />
    </div>
  );
}
