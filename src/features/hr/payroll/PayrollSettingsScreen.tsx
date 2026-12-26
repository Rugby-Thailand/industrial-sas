"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/PageHeader";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { formatBusinessDate } from "../format";
import {
  HrGate,
  HrInlineError,
  HrQueryState,
  useHrBack,
  useHrError,
  WriteFeedback,
} from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { NextPay } from "./PayDates";
import {
  CUT_OFF_DAYS,
  MONTH_END,
  needsPayDay,
  PAY_DATE_RULES,
  rulesDraft,
  rulesFrom,
  type PayRulesDraft,
  type PayRulesField,
  type PaySettings,
} from "./payRules";

/** How the company pays. Unanswered questions stay visibly unanswered. */
export function HrPayrollSettingsScreen() {
  const t = useTranslations("Hr.payRules");
  const back = useHrBack();
  const canRead = useHrCan(PAYROLL_CODES.read);
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const outcome = useQuery(payrollRefs.settings, canRead ? {} : "skip");
  return (
    <>
      <PageHeader title={t("title")} compact {...back} />
      <HrGate code={PAYROLL_CODES.read}>
        <HrQueryState outcome={outcome}>
          {() => {
            if (!outcome?.ok) return null;
            const { value } = outcome;
            if (!value.ok) return <HrInlineError code={value.code} />;
            return (
              <div className="max-w-3xl space-y-6">
                {canManage ? (
                  <RulesForm
                    settings={value.settings}
                    version={value.version}
                  />
                ) : (
                  <Rules settings={value.settings} />
                )}
                <Fixed workRulesFrom={value.workRulesFrom} />
              </div>
            );
          }}
        </HrQueryState>
      </HrGate>
    </>
  );
}

const cutOffName = (
  day: number,
  t: ReturnType<typeof useTranslations<"Hr.payRules">>,
) => (day === MONTH_END ? t("monthEnd") : t("day", { day }));

function RulesForm({
  settings,
  version,
}: {
  readonly settings: PaySettings | null;
  readonly version: number;
}) {
  const t = useTranslations("Hr.payRules");
  const saved = useTranslations("Hr.write");
  const message = useHrError();
  const id = useId();
  const save = useMutation(payrollRefs.saveSettings);
  const write = useHrWrite("pay-settings");
  // The version the answers were changed from, so a change by somebody else
  // in the meantime is refused and not overwritten.
  const [edit, setEdit] = useState<{
    readonly draft: PayRulesDraft;
    readonly version: number;
  } | null>(null);
  const [errors, setErrors] = useState<Partial<Record<PayRulesField, string>>>(
    {},
  );
  const draft = edit?.draft ?? rulesDraft(settings);
  const guard = useDraftGuard(
    write.state.kind !== "SAVED" && edit !== null,
    () => {
      setEdit(null);
      setErrors({});
    },
    write.pending,
  );
  const set = (field: PayRulesField, value: string) => {
    if (write.state.kind === "SAVED") write.reset();
    setEdit({
      draft: { ...draft, [field]: value },
      version: edit?.version ?? version,
    });
    setErrors(({ [field]: _, ...others }) => others);
  };
  const finish = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") {
      guard.settle(() => setEdit(null));
      return;
    }
    if (result.kind !== "REFUSED") return;
    const field = result.field as PayRulesField | undefined;
    if (field !== undefined && field in draft)
      setErrors({ [field]: message(result.code) });
  };
  const send = async () => {
    const answer = rulesFrom(draft);
    if ("missing" in answer) {
      setErrors(
        Object.fromEntries(
          answer.missing.map((field) => [field, t(`need.${field}`)]),
        ),
      );
      return;
    }
    setErrors({});
    finish(
      await write.submit((requestId) =>
        save({
          requestId,
          expectedVersion: edit?.version ?? version,
          settings: answer.settings,
        }),
      ),
    );
  };
  const select = (
    field: PayRulesField,
    label: string,
    options: readonly { readonly value: string; readonly label: string }[],
  ) => (
    <FormSelect
      id={`${id}-${field}`}
      label={label}
      required
      value={draft[field]}
      onValueChange={(value) => set(field, value)}
      placeholder={t("notSet")}
      emptyLabel={t("notSet")}
      error={errors[field]}
      options={options}
    />
  );
  const number = (
    field: PayRulesField,
    label: string,
    inputMode: "numeric" | "decimal",
    hint?: string,
  ) => (
    <FormField
      id={`${id}-${field}`}
      label={label}
      required
      hint={hint}
      error={errors[field]}
    >
      {(props) => (
        <Input
          {...props}
          inputMode={inputMode}
          autoComplete="off"
          maxLength={5}
          placeholder={t("notSet")}
          value={draft[field]}
          onChange={(event) => set(field, event.target.value)}
        />
      )}
    </FormField>
  );
  const days = CUT_OFF_DAYS.map((day) => ({
    value: String(day),
    label: cutOffName(day, t),
  }));
  return (
    <form
      noValidate
      aria-label={t("title")}
      className="space-y-4"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send();
      }}
      data-testid="hr-pay-rules-form"
    >
      <fieldset
        disabled={write.locked}
        className="grid gap-x-4 gap-y-4 sm:grid-cols-2"
      >
        {select(
          "frequency",
          t("frequency"),
          (["ONCE", "TWICE"] as const).map((value) => ({
            value,
            label: t(value),
          })),
        )}
        {select("cutOffDay", t("cutOff"), days)}
        {draft.frequency === "TWICE"
          ? select(
              "midCutOffDay",
              t("midCutOff"),
              days.filter(({ value }) => value !== String(MONTH_END)),
            )
          : null}
        {select(
          "payDate",
          t("payDate"),
          PAY_DATE_RULES.map((value) => ({ value, label: t(value) })),
        )}
        {needsPayDay(draft.payDate)
          ? number("payDay", t("payDay"), "numeric")
          : null}
        <div className="empty:hidden sm:col-span-2">
          <NextPay draft={draft} />
        </div>
        {number("monthDays", t("monthDays"), "numeric", t("monthDaysHint"))}
        {number("hoursPerDay", t("hours"), "numeric", t("hoursHint"))}
        {select(
          "fund",
          t("fund"),
          (["NONE", "SOME"] as const).map((value) => ({
            value,
            label: t(value),
          })),
        )}
        {draft.fund === "SOME" ? (
          <>
            {number("pvdEmployeeBasisPoints", t("fundEmployee"), "decimal")}
            {number("pvdEmployerBasisPoints", t("fundEmployer"), "decimal")}
          </>
        ) : null}
      </fieldset>
      <WriteFeedback
        state={write.state}
        saved={saved("saved")}
        onRetry={() => void write.retry().then(finish)}
      />
      <div className="flex justify-end">
        <Button
          type="submit"
          pending={write.pending}
          disabled={write.locked || edit === null}
        >
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

/** The same answers for whoever may see them and not change them. */
function Rules({ settings }: { readonly settings: PaySettings | null }) {
  const t = useTranslations("Hr.payRules");
  const draft = rulesDraft(settings);
  const mid = settings?.midCutOffDay;
  const known = <Value,>(read: (settings: PaySettings) => Value) =>
    settings === null ? t("notSet") : read(settings);
  return (
    <div className="space-y-3">
      <DescriptionList
        testId="hr-pay-rules"
        items={[
          {
            label: t("frequency"),
            value: known(({ frequency }) => t(frequency)),
          },
          {
            label: t("cutOff"),
            value: known(({ cutOffDay }) => cutOffName(cutOffDay, t)),
          },
          ...(mid === undefined
            ? []
            : [{ label: t("midCutOff"), value: cutOffName(mid, t) }]),
          {
            label: t("payDate"),
            value: known(({ payDate }) => t(payDate.rule)),
          },
          ...(settings !== null && "day" in settings.payDate
            ? [{ label: t("payDay"), value: settings.payDate.day }]
            : []),
          { label: t("monthDays"), value: known((one) => one.monthDays) },
          { label: t("hours"), value: known((one) => one.hoursPerDay) },
          {
            label: t("fund"),
            value: known(() =>
              draft.fund === "NONE"
                ? t("NONE")
                : t("fundRates", {
                    employee: draft.pvdEmployeeBasisPoints,
                    employer: draft.pvdEmployerBasisPoints,
                  }),
            ),
          },
        ]}
      />
      <p className="text-sm text-muted">{t("readOnly")}</p>
    </div>
  );
}

/** What no company may change here, and what is answered somewhere else. */
function Fixed({ workRulesFrom }: { readonly workRulesFrom: string | null }) {
  const t = useTranslations("Hr.payRules");
  const locale = useLocale();
  return (
    <section
      aria-label={t("fixed")}
      className="space-y-2 border-t border-border pt-4 text-sm leading-6 text-muted"
    >
      <p>{t("approver")}</p>
      <p>{t("release")}</p>
      <DescriptionList
        items={[
          {
            label: t("timeRules"),
            value:
              workRulesFrom === null
                ? t("notSet")
                : t("timeRulesFrom", {
                    date: formatBusinessDate(workRulesFrom, locale),
                  }),
          },
        ]}
      />
    </section>
  );
}
