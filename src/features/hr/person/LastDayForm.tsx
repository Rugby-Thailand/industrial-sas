"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { FormField } from "@/components/ui/FormField";
import { Textarea } from "@/components/ui/textarea";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { addDays, formatBusinessDate } from "../format";
import { RadioFieldset, useRefusalFields } from "../HrOrgShared";
import { useHrError } from "../HrShared";
import type { HrWriteState } from "../useHrWrite";
import { useLeavingEffects } from "./leavingData";
import { LeavingEffectList } from "./LeavingEffectList";
import {
  FormActions,
  TextField,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import type { PersonRecord } from "./personData";
import type { Lifecycle } from "./PersonLifecycle";

/** The furthest day the server keeps a leaving for. */
const DAYS_AHEAD = 364;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The last day of somebody who leaves. A day that has passed is saved at once;
 * today or later waits for its day and can be taken back.
 */
export function LastDayForm({
  person,
  opened,
  onPending,
  onSaved,
}: DialogForm & {
  readonly person: PersonRecord;
  readonly opened: Lifecycle;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const words = useTranslations("Hr.leaving");
  const locale = useLocale();
  const id = useId();
  const refusal = useRefusalFields();
  const message = useHrError();
  const record = useMutation(hrRefs.recordEmploymentEvent);
  const [subject] = useState(opened);
  const today = subject.today ?? "";
  const { leaving, employmentEndDate } = person;
  const min = [
    subject.employmentStartDate,
    subject.latestEffectiveDate ?? subject.employmentStartDate,
  ]
    .sort()
    .at(-1)!;
  const max = addDays(today, DAYS_AHEAD);
  const { write, draft, setDraft, errors, setErrors, guard } = useDialogForm(
    `employee-lifecycle:${person.id}`,
    {
      date:
        leaving?.lastDay ??
        (employmentEndDate !== undefined && employmentEndDate < today
          ? employmentEndDate
          : today),
      separationType: leaving?.type ?? ("RESIGNATION" as const),
      reason: "",
    },
    onPending,
    subject.version,
  );
  const valid =
    ISO_DATE.test(draft.date) && draft.date >= min && draft.date <= max;
  const effects = useLeavingEffects(person.id, valid ? draft.date : null);
  const finish = (result: HrWriteState<unknown>) => {
    const refused = refusal(result);
    // The server reports the date as `effectiveDate`.
    setErrors(
      refused.effectiveDate === undefined
        ? refused
        : { ...refused, date: refused.effectiveDate },
    );
    if (result.kind === "SAVED")
      guard.settle(onSaved, { foregroundOnly: true });
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (draft.date === "") next.date = t("required");
    else if (draft.date > max) next.date = words("tooFar");
    else if (draft.date < min)
      next.date = t("dateTooEarly", { date: formatBusinessDate(min, locale) });
    if (draft.reason.trim().length < 3) next.reason = t("reasonRequired");
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    void write
      .submit((requestId) =>
        record({
          requestId,
          employeeId: person.id as never,
          expectedVersion: subject.version,
          kind: "OFFBOARD",
          effectiveDate: draft.date,
          separationType: draft.separationType,
          reason: draft.reason.trim(),
        }),
      )
      .then(finish);
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <fieldset disabled={write.locked} className="grid gap-5">
        <TextField
          id={id}
          name="date"
          type="date"
          label={t("lastWorkingDay")}
          value={draft.date}
          error={
            errors.date ??
            (valid && effects?.blocked !== undefined
              ? message(effects.blocked)
              : undefined)
          }
          min={min}
          max={max}
          onChange={(date) => setDraft((now) => ({ ...now, date }))}
        />
        <RadioFieldset
          id={`${id}-type`}
          legend={t("separationType")}
          value={draft.separationType}
          options={(["RESIGNATION", "TERMINATION"] as const).map((value) => ({
            value,
            label: t(`separation.${value}`),
          }))}
          onChange={(separationType) =>
            setDraft((now) => ({ ...now, separationType }))
          }
          error={errors.separationType}
        />
        <FormField
          id={`${id}-reason`}
          label={t("reason")}
          required
          error={errors.reason}
        >
          {(field) => (
            <Textarea
              {...field}
              value={draft.reason}
              maxLength={500}
              rows={2}
              onChange={(event) =>
                setDraft((now) => ({ ...now, reason: event.target.value }))
              }
            />
          )}
        </FormField>
      </fieldset>
      {valid && effects !== undefined ? (
        <section aria-label={words("whatHappens")} className="grid gap-2">
          <h3 className="text-xs font-medium text-muted">
            {words("whatHappens")}
          </h3>
          <LeavingEffectList effects={effects} />
        </section>
      ) : null}
      <FormActions
        locked={write.locked}
        pending={write.pending}
        state={write.state}
        onRetry={() => void write.retry().then(finish)}
      />
    </form>
  );
}
