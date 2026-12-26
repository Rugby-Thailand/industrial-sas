"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ComponentProps, type FormEvent } from "react";

import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { RadioFieldset, useRefusalFields } from "../HrOrgShared";
import type { HrWriteState } from "../useHrWrite";
import { KeptField, ReplacedField } from "./KeptField";
import {
  FormActions,
  TextField,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import {
  changedOnly,
  startOf,
  type Kept,
  type PaymentAnswer,
} from "./privateFields";

const BANK = [
  "bankName",
  "accountNumber",
  "accountName",
  "bankBranchCode",
] as const;
type BankKey = (typeof BANK)[number];
type Draft = Record<BankKey, Kept> & { readonly method: "BANK" | "CASH" };

/** How the person is paid. The stored account shows as dots until replaced. */
export function PaymentForm({
  employeeId,
  opened,
  onPending,
  onSaved,
}: DialogForm & {
  readonly employeeId: string;
  readonly opened: PaymentAnswer;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const id = useId();
  const refusal = useRefusalFields();
  const save = useMutation(hrRefs.saveEmployeePayment);
  const [start] = useState(opened);
  const { write, baseline, draft, setDraft, errors, setErrors, guard } =
    useDialogForm<Draft>(
      `employee-payment:${employeeId}`,
      {
        method: start.payment?.method ?? "BANK",
        ...startOf(BANK, start.payment ?? {}, start.masked),
      },
      onPending,
      start.version,
    );
  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  // Serialize buffer removal before the Dialog leaves its history entry.
  const close = () => guard.settle(onSaved, { foregroundOnly: true });
  const finish = (result: HrWriteState<unknown>) => {
    setErrors(refusal(result));
    if (result.kind === "SAVED") close();
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (draft.method === "BANK") {
      if (draft.bankName?.trim() === "") next.bankName = t("required");
      if (
        draft.accountNumber !== null &&
        !/^\d{6,20}$/.test(draft.accountNumber.replace(/[\s-]/g, ""))
      )
        next.accountNumber = t("accountInvalid");
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    // Only what changed is sent; the server keeps the rest, also an account
    // that was never shown here. Cash clears the stored bank details.
    const changes =
      draft.method === "BANK" ? changedOnly(BANK, baseline, draft) : {};
    if (
      start.payment !== null &&
      draft.method === baseline.method &&
      Object.keys(changes).length === 0
    ) {
      close();
      return;
    }
    void write
      .submit((requestId) =>
        save({
          requestId,
          employeeId: employeeId as never,
          expectedVersion: start.version,
          method: draft.method,
          ...changes,
        }),
      )
      .then(finish);
  };
  const field = (
    key: BankKey,
    extra: Partial<ComponentProps<typeof TextField>> = {},
  ) => {
    const label = t(`field.${key}`);
    const value = draft[key];
    if (value === null)
      return (
        <KeptField
          label={label}
          dots={start.payment?.[key] ?? ""}
          error={errors[key]}
          onChange={() => set({ [key]: "" })}
        />
      );
    const replacing = baseline[key] === null;
    const input = (
      <TextField
        id={id}
        name={key}
        label={label}
        value={value}
        error={errors[key]}
        autoFocus={replacing}
        onChange={(next) => set({ [key]: next })}
        {...extra}
        {...(replacing && key !== "accountNumber"
          ? { hint: t("replaceHint") }
          : {})}
      />
    );
    return replacing ? (
      <ReplacedField label={label} onKeep={() => set({ [key]: null })}>
        {input}
      </ReplacedField>
    ) : (
      input
    );
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <fieldset disabled={write.locked} className="grid gap-5">
        <RadioFieldset
          id={`${id}-method`}
          legend={t("field.method")}
          value={draft.method}
          options={(["BANK", "CASH"] as const).map((value) => ({
            value,
            label: t(`method.${value}`),
          }))}
          onChange={(method) => set({ method })}
        />
        {draft.method === "CASH" ? (
          start.payment?.method === "BANK" ? (
            <p className="text-sm leading-6 text-muted">{t("cashHint")}</p>
          ) : null
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {field("bankName", { required: true })}
            {field("accountNumber", {
              required: true,
              hint: t("accountHint"),
              inputMode: "numeric",
            })}
            {field("accountName")}
            {field("bankBranchCode")}
          </div>
        )}
      </fieldset>
      <FormActions
        locked={write.locked}
        pending={write.pending}
        state={write.state}
        onRetry={() => void write.retry().then(finish)}
      />
    </form>
  );
}
