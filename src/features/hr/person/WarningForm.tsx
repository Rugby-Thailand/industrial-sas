"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { FormField } from "@/components/ui/FormField";
import { Textarea } from "@/components/ui/textarea";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { optionalText, RadioFieldset, useRefusalFields } from "../HrOrgShared";
import { useUploads, type UploadedFile } from "../parts/useUploads";
import type { HrWriteState } from "../useHrWrite";
import { AddFiles } from "./AddFiles";
import {
  FormActions,
  TextField,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import { forLetter } from "./warningWords";

const LEVELS = [
  "VERBAL",
  "WRITTEN",
  "SUSPENSION",
  "TERMINATION",
  "OTHER",
] as const;

/** A new letter. It is numbered and sent at once, and never edited after. */
export function WarningForm({
  employeeId,
  onPending,
  onSaved,
}: DialogForm & { readonly employeeId: string }) {
  const t = useTranslations("Hr.person.warnings");
  const required = useTranslations("Hr.employeeProfile")("required");
  const id = useId();
  const refusal = useRefusalFields();
  const issue = useMutation(hrRefs.issueWarning);
  const today = useHrAccess().today ?? "";
  const [firstDay] = useState(today);
  const uploads = useUploads("WARNING");
  const { write, draft, setDraft, errors, setErrors, guard } = useDialogForm(
    `warning-issue:${employeeId}`,
    {
      level: "WRITTEN" as (typeof LEVELS)[number],
      incidentDate: firstDay,
      subject: "",
      details: "",
      witness: "",
      from: "",
      to: "",
      files: [] as readonly UploadedFile[],
    },
    onPending,
    0,
    !uploads.settled,
  );
  const set = (patch: Partial<typeof draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const suspended = draft.level === "SUSPENSION";
  const finish = (result: HrWriteState<unknown>) => {
    const { suspension, ...rest } = refusal(forLetter(result));
    setErrors(suspension === undefined ? rest : { ...rest, from: suspension });
    if (result.kind === "SAVED") {
      // Serialize buffer removal before the Dialog leaves its history entry.
      guard.settle(onSaved, { foregroundOnly: true });
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!uploads.settled) return;
    const next: Record<string, string> = {};
    if (draft.incidentDate === "") next.incidentDate = required;
    else if (draft.incidentDate > today) next.incidentDate = t("notYet");
    if (draft.subject.trim() === "") next.subject = required;
    if (draft.details.trim().length < 3) next.details = t("detailsShort");
    if (suspended) {
      if (draft.from === "") next.from = required;
      if (draft.to === "") next.to = required;
      else if (draft.to < draft.from) next.to = t("endBeforeStart");
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const witness = optionalText(draft.witness);
    void write
      .submit((requestId) =>
        issue({
          requestId,
          employeeId: employeeId as never,
          level: draft.level,
          incidentDate: draft.incidentDate,
          subject: draft.subject.trim(),
          details: draft.details.trim(),
          ...(witness === undefined ? {} : { witness }),
          ...(suspended
            ? { suspension: { from: draft.from, to: draft.to } }
            : {}),
          attachmentIds: draft.files.map(({ id: file }) => file as never),
        }),
      )
      .then(finish);
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <fieldset disabled={write.locked} className="grid gap-4">
        <RadioFieldset
          id={`${id}-level`}
          legend={t("kind")}
          value={draft.level}
          options={LEVELS.map((value) => ({
            value,
            label: t(`level.${value}`),
          }))}
          onChange={(level) => set({ level })}
        />
        <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
          <TextField
            id={id}
            name="incidentDate"
            type="date"
            label={t("incident")}
            required
            value={draft.incidentDate}
            error={errors.incidentDate}
            max={today}
            onChange={(incidentDate) => set({ incidentDate })}
          />
          <TextField
            id={id}
            name="witness"
            label={t("witness")}
            value={draft.witness}
            error={errors.witness}
            maxLength={200}
            onChange={(witness) => set({ witness })}
          />
          {suspended ? (
            <>
              <TextField
                id={id}
                name="from"
                type="date"
                label={t("suspendedFrom")}
                required
                value={draft.from}
                error={errors.from}
                min={draft.incidentDate}
                onChange={(from) => set({ from })}
              />
              <TextField
                id={id}
                name="to"
                type="date"
                label={t("suspendedTo")}
                required
                value={draft.to}
                error={errors.to}
                min={draft.from || draft.incidentDate}
                onChange={(to) => set({ to })}
              />
            </>
          ) : null}
        </div>
        <TextField
          id={id}
          name="subject"
          label={t("subject")}
          required
          value={draft.subject}
          error={errors.subject}
          maxLength={200}
          onChange={(subject) => set({ subject })}
        />
        <FormField
          id={`${id}-details`}
          label={t("details")}
          required
          error={errors.details}
        >
          {(field) => (
            <Textarea
              {...field}
              value={draft.details}
              maxLength={5000}
              rows={4}
              onChange={(event) => set({ details: event.target.value })}
            />
          )}
        </FormField>
      </fieldset>
      <AddFiles
        files={draft.files}
        uploads={uploads}
        disabled={write.locked}
        onChange={(change) =>
          setDraft((now) => ({ ...now, files: change(now.files) }))
        }
      />
      <p className="text-xs leading-5 text-muted">{t("sentAtOnce")}</p>
      <FormActions
        locked={write.locked || !uploads.settled}
        pending={write.pending}
        state={forLetter(write.state)}
        onRetry={() => void write.retry().then(finish)}
        submitLabel={t("send")}
      />
    </form>
  );
}
