"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { FormField } from "@/components/ui/FormField";
import { Notice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { addDays, formatBusinessDate } from "../format";
import { useRefusalFields } from "../HrOrgShared";
import type { HrWriteState } from "../useHrWrite";
import {
  FormActions,
  TextField,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import type { Lifecycle, LifecycleKind } from "./PersonLifecycle";

/** Confirming probation or coming back; `LastDayForm` is for leaving. */
export function LifecycleForm({
  kind,
  employeeId,
  opened,
  onPending,
  onSaved,
}: DialogForm & {
  readonly kind: Exclude<LifecycleKind, "OFFBOARD">;
  readonly employeeId: string;
  readonly opened: Lifecycle;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const locale = useLocale();
  const id = useId();
  const refusal = useRefusalFields();
  const record = useMutation(hrRefs.recordEmploymentEvent);
  const [subject] = useState(opened);
  const today = subject.today ?? "";
  // Recorded as it happens: never a date ahead.
  const max = today;
  const min = [
    kind === "REINSTATE" && subject.separation
      ? addDays(subject.separation.lastWorkingDate, 1)
      : subject.employmentStartDate,
    subject.latestEffectiveDate ?? subject.employmentStartDate,
  ]
    .sort()
    .at(-1)!;
  const { write, draft, setDraft, errors, setErrors, guard } = useDialogForm(
    // One unknown lifecycle command blocks every lifecycle action for this
    // employee until it is checked, whichever action the new state offers.
    `employee-lifecycle:${employeeId}`,
    { date: today, reason: "" },
    onPending,
    subject.version,
  );
  const finish = (result: HrWriteState<unknown>) => {
    const refused = refusal(result);
    // The server reports the date as `effectiveDate`.
    setErrors(
      refused.effectiveDate === undefined
        ? refused
        : { ...refused, date: refused.effectiveDate },
    );
    if (result.kind === "SAVED") {
      // Serialize buffer removal before the Dialog leaves its history entry.
      guard.settle(onSaved, { foregroundOnly: true });
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (draft.date === "") next.date = t("required");
    else if (draft.date > max) next.date = t("dateFuture");
    else if (draft.date < min)
      next.date = t("dateTooEarly", { date: formatBusinessDate(min, locale) });
    if (kind !== "CONFIRM_PROBATION" && draft.reason.trim().length < 3)
      next.reason = t("reasonRequired");
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    void write
      .submit((requestId) =>
        record({
          requestId,
          employeeId: employeeId as never,
          expectedVersion: subject.version,
          kind,
          effectiveDate: draft.date,
          ...(kind === "CONFIRM_PROBATION"
            ? {}
            : { reason: draft.reason.trim() }),
        }),
      )
      .then(finish);
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      {kind === "REINSTATE" ? (
        <Notice tone="neutral" title={t("reinstateAssignments")} />
      ) : null}
      <fieldset disabled={write.locked} className="grid gap-5">
        <TextField
          id={id}
          name="date"
          type="date"
          label={t(`dateLabel.${kind}`)}
          value={draft.date}
          error={errors.date}
          hint={t(`dateHint.${kind}`)}
          min={min}
          max={max}
          onChange={(value) =>
            setDraft((current) => ({ ...current, date: value }))
          }
        />
        {kind === "CONFIRM_PROBATION" ? null : (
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
                rows={3}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    reason: event.target.value,
                  }))
                }
              />
            )}
          </FormField>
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
