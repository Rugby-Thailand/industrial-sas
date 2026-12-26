"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useMutation } from "@/lib/convex/react";

import { useHrError, WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { bahtInput, parseBaht } from "./money";
import type { PersonPayValue } from "./PersonPay";

type Profile = PersonPayValue["profile"];
const TAX_MODES = ["AUTOMATIC", "FIXED", "NONE"] as const;
type TaxMode = (typeof TAX_MODES)[number];
const OPENING = ["income", "tax", "sso", "pvd"] as const;
const OPENING_LABELS = {
  income: "openingIncome",
  tax: "openingTax",
  sso: "openingSso",
  pvd: "openingPvd",
} as const;

const draftOf = (profile: Profile, year: string) => ({
  taxMode: (profile?.tax.mode ?? "") as TaxMode | "",
  allowances:
    profile?.tax.mode === "AUTOMATIC"
      ? bahtInput(profile.tax.allowancesSatang)
      : "",
  fixedTax:
    profile?.tax.mode === "FIXED" ? bahtInput(profile.tax.amountSatang) : "",
  sso: profile === null ? "" : profile.ssoMember ? "YES" : "NO",
  ssoNumber: profile?.ssoNumber ?? "",
  year: profile?.opening?.taxYear ?? year,
  income: bahtInput(profile?.opening?.incomeSatang),
  tax: bahtInput(profile?.opening?.taxSatang),
  ssoPaid: bahtInput(profile?.opening?.ssoSatang),
  pvd: bahtInput(profile?.opening?.pvdSatang),
});
type Draft = ReturnType<typeof draftOf>;
const openingKey = (key: (typeof OPENING)[number]) =>
  key === "sso" ? ("ssoPaid" as const) : key;

/** How tax and social security are taken; both start without an answer. */
export function PayProfileForm({
  employeeId,
  profile,
  today,
  onCancel,
  onSaved,
}: {
  readonly employeeId: string;
  readonly profile: Profile;
  readonly today: string;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("Hr.pay.form");
  const pay = useTranslations("Hr.pay");
  const message = useHrError();
  const id = useId();
  const save = useMutation(payrollRefs.savePayProfile);
  const write = useHrWrite(`pay-profile:${employeeId}`);
  const [initial] = useState(() => draftOf(profile, today.slice(0, 4)));
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>(
    {},
  );
  const guard = useDraftGuard(
    write.state.kind !== "SAVED" &&
      JSON.stringify(draft) !== JSON.stringify(initial),
    () => {
      setDraft(initial);
      setErrors({});
    },
    write.pending,
  );
  const set = (key: keyof Draft, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors(({ [key]: _, ...others }) => others);
  };
  const finish = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") guard.settle(onSaved);
    else if (result.kind === "REFUSED")
      setErrors(
        result.field === "ssoNumber"
          ? { ssoNumber: message(result.code) }
          : result.field === "opening"
            ? { year: message(result.code) }
            : {},
      );
  };
  const send = async () => {
    const next: typeof errors = {};
    const amount = (key: keyof Draft, required = false): number => {
      if (draft[key].trim() === "" && !required) return 0;
      const satang = parseBaht(draft[key]);
      if (satang === null) next[key] = t("needAmount");
      return satang ?? 0;
    };
    const { taxMode } = draft;
    if (taxMode === "") next.taxMode = t("needTax");
    if (draft.sso === "") next.sso = t("needSso");
    const allowances = taxMode === "AUTOMATIC" ? amount("allowances") : 0;
    const fixed = taxMode === "FIXED" ? amount("fixedTax", true) : 0;
    const opening = {
      taxYear: draft.year.trim(),
      incomeSatang: amount("income"),
      taxSatang: amount("tax"),
      ssoSatang: amount("ssoPaid"),
      pvdSatang: amount("pvd"),
    };
    const paidBefore = OPENING.some(
      (key) => draft[openingKey(key)].trim() !== "",
    );
    setErrors(next);
    if (Object.keys(next).length > 0 || taxMode === "") return;
    finish(
      await write.submit((requestId) =>
        save({
          requestId,
          employeeId,
          expectedVersion: profile?.version ?? 0,
          profile: {
            tax:
              taxMode === "FIXED"
                ? { mode: taxMode, amountSatang: fixed }
                : taxMode === "AUTOMATIC" && draft.allowances.trim() !== ""
                  ? { mode: taxMode, allowancesSatang: allowances }
                  : { mode: taxMode },
            ssoMember: draft.sso === "YES",
            ...(draft.sso === "YES" && draft.ssoNumber.trim() !== ""
              ? { ssoNumber: draft.ssoNumber.trim() }
              : {}),
            ...(paidBefore ? { opening } : {}),
          },
        }),
      ),
    );
  };
  const text = (
    key: keyof Draft,
    label: string,
    numeric: "decimal" | "numeric" = "decimal",
  ) => (
    <FormField id={`${id}-${key}`} label={label} error={errors[key]}>
      {(field) => (
        <Input
          {...field}
          inputMode={numeric}
          autoComplete="off"
          maxLength={20}
          value={draft[key]}
          onChange={(event) => set(key, event.target.value)}
        />
      )}
    </FormField>
  );
  return (
    <form
      noValidate
      className="space-y-4 py-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send();
      }}
      data-testid="hr-pay-profile-form"
    >
      <fieldset disabled={write.locked} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormSelect
            id={`${id}-tax`}
            label={pay("tax")}
            required
            value={draft.taxMode}
            onValueChange={(value) => set("taxMode", value)}
            placeholder={t("choose")}
            emptyLabel={t("choose")}
            error={errors.taxMode}
            options={TAX_MODES.map((value) => ({
              value,
              label: pay(`taxMode.${value}`),
            }))}
          />
          {draft.taxMode === "AUTOMATIC"
            ? text("allowances", t("allowances"))
            : draft.taxMode === "FIXED"
              ? text("fixedTax", t("fixedTax"))
              : null}
          <FormSelect
            id={`${id}-sso`}
            label={pay("sso")}
            required
            value={draft.sso}
            onValueChange={(value) => set("sso", value)}
            placeholder={t("choose")}
            emptyLabel={t("choose")}
            error={errors.sso}
            options={[
              { value: "YES", label: pay("member") },
              { value: "NO", label: pay("notMember") },
            ]}
          />
          {draft.sso === "YES"
            ? text("ssoNumber", t("ssoNumber"), "numeric")
            : null}
        </div>
        <Disclosure plain keepMounted label={t("opening")}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {text("year", t("openingYear"), "numeric")}
            {OPENING.map((key) => (
              <div key={key}>
                {text(openingKey(key), t(OPENING_LABELS[key]))}
              </div>
            ))}
          </div>
        </Disclosure>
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
            setDraft(initial);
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
