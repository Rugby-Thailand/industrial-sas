"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useMutation } from "@/lib/convex/react";

import { addDays } from "../format";
import { useHrError, WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { parseBaht } from "./money";
import type { SalaryChange } from "./PersonPay";

const EMPTY = { payType: "", amount: "", from: "", reason: "" };
type Draft = typeof EMPTY;
type Errors = Partial<Record<keyof Draft, string>>;
const FIELDS: Readonly<Record<string, keyof Draft>> = {
  amountSatang: "amount",
  effectiveDate: "from",
  reason: "reason",
  payType: "payType",
};

/**
 * A salary from a date on. Nothing is filled in beforehand: whether somebody
 * is paid by the month or the day is the company's answer.
 */
export function SalaryForm({
  employeeId,
  salaries,
  paidThrough,
  onCancel,
  onSaved,
}: {
  readonly employeeId: string;
  readonly salaries: readonly SalaryChange[];
  /** The last day a confirmed payroll paid for. */
  readonly paidThrough: string | null;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("Hr.pay.form");
  const type = useTranslations("Hr.pay.type");
  const message = useHrError();
  const id = useId();
  const save = useMutation(payrollRefs.saveSalaries);
  const write = useHrWrite(`salary:${employeeId}`);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const guard = useDraftGuard(
    write.state.kind !== "SAVED" &&
      Object.values(draft).some((value) => value !== ""),
    () => {
      setDraft(EMPTY);
      setErrors({});
    },
    write.pending,
  );
  const set = (key: keyof Draft, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors(({ [key]: _, ...others }) => others);
  };
  const finish = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") {
      guard.settle(onSaved);
      return;
    }
    // "rows.0.amountSatang" belongs to the field with the amount.
    const field =
      result.kind === "REFUSED"
        ? FIELDS[result.field?.split(".").at(-1) ?? ""]
        : undefined;
    setErrors(
      field && result.kind === "REFUSED"
        ? { [field]: message(result.code) }
        : {},
    );
  };
  const send = async () => {
    const amountSatang = parseBaht(draft.amount);
    const next: Errors = {};
    if (draft.payType !== "MONTHLY" && draft.payType !== "DAILY")
      next.payType = t("needType");
    if (amountSatang === null || amountSatang === 0)
      next.amount = t("needAmount");
    if (draft.from === "") next.from = t("needDate");
    if (draft.reason.trim() === "") next.reason = t("needReason");
    setErrors(next);
    if (Object.keys(next).length > 0 || amountSatang === null) return;
    const before = salaries.find((row) => row.effectiveDate === draft.from);
    finish(
      await write.submit((requestId) =>
        save({
          requestId,
          rows: [
            {
              employeeId,
              effectiveDate: draft.from,
              payType: draft.payType as SalaryChange["payType"],
              amountSatang,
              reason: draft.reason.trim(),
              expectedVersion: before?.version ?? 0,
            },
          ],
        }),
      ),
    );
  };
  return (
    <form
      noValidate
      className="space-y-4 py-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send();
      }}
      data-testid="hr-salary-form"
    >
      <fieldset
        disabled={write.locked}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <FormSelect
          id={`${id}-type`}
          label={t("payType")}
          required
          value={draft.payType}
          onValueChange={(value) => set("payType", value)}
          placeholder={t("choose")}
          emptyLabel={t("choose")}
          error={errors.payType}
          options={(["MONTHLY", "DAILY"] as const).map((value) => ({
            value,
            label: type(value),
          }))}
        />
        <FormField
          id={`${id}-amount`}
          label={t("amount")}
          required
          error={errors.amount}
        >
          {(field) => (
            <Input
              {...field}
              inputMode="decimal"
              autoComplete="off"
              maxLength={16}
              value={draft.amount}
              onChange={(event) => set("amount", event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id={`${id}-from`}
          label={t("from")}
          required
          error={errors.from}
        >
          {(field) => (
            <Input
              {...field}
              type="date"
              min={
                paidThrough === null ? "1980-01-01" : addDays(paidThrough, 1)
              }
              max="2200-12-31"
              value={draft.from}
              onChange={(event) => set("from", event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id={`${id}-reason`}
          label={t("reason")}
          required
          error={errors.reason}
        >
          {(field) => (
            <Input
              {...field}
              maxLength={300}
              autoComplete="off"
              value={draft.reason}
              onChange={(event) => set("reason", event.target.value)}
            />
          )}
        </FormField>
      </fieldset>
      <WriteFeedback
        state={write.state}
        saved={null}
        onRetry={() => void write.retry().then(finish)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={write.pending}
          onClick={() => {
            setDraft(EMPTY);
            guard.settle(onCancel);
          }}
        >
          {t("cancel")}
        </Button>
        <Button type="submit" pending={write.pending} disabled={write.locked}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
