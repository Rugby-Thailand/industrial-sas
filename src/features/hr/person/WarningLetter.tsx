"use client";

import { Ban } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { FormField } from "@/components/ui/FormField";
import { Textarea } from "@/components/ui/textarea";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";

import { formatBusinessDate, formatDateTime } from "../format";
import { useRefusalFields } from "../HrOrgShared";
import { HrInlineError, HrQueryState } from "../HrShared";
import type { HrWriteState } from "../useHrWrite";
import { FileLinks } from "./FileLinks";
import { answer } from "./personData";
import { FormActions, useDialogForm, type DialogForm } from "./PersonDialog";
import type { FileRef } from "./useSignedFile";
import { forLetter } from "./warningWords";

export type LetterStatus = "ISSUED" | "ACKNOWLEDGED" | "CANCELLED";

interface LetterDetail {
  readonly id: string;
  readonly number: string;
  readonly level: string;
  readonly subject: string;
  readonly details: string;
  readonly incidentDate: string;
  readonly issuedDate: string;
  readonly validUntil: string;
  readonly witness?: string;
  readonly suspension?: { readonly from: string; readonly to: string };
  readonly status: LetterStatus;
  readonly acknowledgedAt?: number;
  readonly employeeStatement?: string;
  readonly cancelledReason?: string;
  readonly issuedBy: string | null;
  readonly attachments: readonly FileRef[];
  readonly earlier: readonly { readonly id: string; readonly number: string }[];
  readonly version: number;
}

/** One letter in full. It is never edited, only cancelled with a reason. */
export function WarningLetter({
  warningId,
  ...form
}: DialogForm & { readonly warningId: string }) {
  const outcome = useQuery(hrRefs.warningDetail, {
    warningId: warningId as never,
  });
  const letter = answer<LetterDetail>(outcome);
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        letter === undefined ? (
          <HrInlineError code="NOT_FOUND" />
        ) : (
          <Letter letter={letter} {...form} />
        )
      }
    </HrQueryState>
  );
}

function Letter({
  letter,
  ...form
}: DialogForm & { readonly letter: LetterDetail }) {
  const t = useTranslations("Hr.person.warnings");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  const open = useMutation(hrRefs.openWarningFile);
  const [cancelling, setCancelling] = useState(false);
  const date = (value: string) =>
    formatBusinessDate(value, locale, { short: true });
  const { suspension } = letter;
  const facts = [
    ["number", letter.number],
    ["kind", t(`level.${letter.level}`)],
    ["incident", date(letter.incidentDate)],
    [
      "issued",
      letter.issuedBy
        ? `${date(letter.issuedDate)} · ${letter.issuedBy}`
        : date(letter.issuedDate),
    ],
    ["counts", date(letter.validUntil)],
    [
      "suspended",
      suspension && `${date(suspension.from)} – ${date(suspension.to)}`,
    ],
    ["witness", letter.witness],
    ["earlier", letter.earlier.map(({ number }) => number).join(" · ")],
    [
      "acknowledged",
      letter.acknowledgedAt === undefined
        ? letter.status === "ISSUED" && t("status.ISSUED")
        : formatDateTime(letter.acknowledgedAt, locale, timezone),
    ],
    ["statement", letter.employeeStatement],
    ["cancelReason", letter.cancelledReason],
  ] as const;
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-base leading-6 font-semibold wrap-anywhere text-text">
          {letter.subject}
        </h3>
        <p className="text-sm leading-6 wrap-anywhere whitespace-pre-line text-text">
          {letter.details}
        </p>
      </div>
      <DescriptionList
        items={facts.flatMap(([id, value]) =>
          value ? [{ id, label: t(id), value }] : [],
        )}
      />
      <FileLinks
        files={letter.attachments}
        sign={(attachmentId, requestId) =>
          open({
            requestId,
            warningId: letter.id as never,
            attachmentId: attachmentId as never,
          })
        }
      />
      {/* The form stays until its own answer closes the Dialog. */}
      {cancelling ? (
        <CancelLetter letter={letter} {...form} />
      ) : letter.status === "CANCELLED" ? null : (
        <Button
          type="button"
          variant="ghost"
          className="-ml-3 text-danger dense:-ml-2.5"
          onClick={() => setCancelling(true)}
        >
          <Ban aria-hidden="true" />
          {t("cancel")}
        </Button>
      )}
    </div>
  );
}

function CancelLetter({
  letter,
  onPending,
  onSaved,
}: DialogForm & { readonly letter: LetterDetail }) {
  const t = useTranslations("Hr.person.warnings");
  const life = useTranslations("Hr.employeeProfile");
  const id = useId();
  const refusal = useRefusalFields();
  const cancel = useMutation(hrRefs.cancelWarning);
  const [opened] = useState(letter);
  const { write, draft, setDraft, errors, setErrors, guard } = useDialogForm(
    `warning-cancel:${opened.id}`,
    { reason: "" },
    onPending,
    opened.version,
  );
  const finish = (result: HrWriteState<unknown>) => {
    setErrors(refusal(forLetter(result)));
    if (result.kind === "SAVED") {
      // Serialize buffer removal before the Dialog leaves its history entry.
      guard.settle(onSaved, { foregroundOnly: true });
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const reason = draft.reason.trim();
    if (reason.length < 3) {
      setErrors({ reason: life("reasonRequired") });
      return;
    }
    setErrors({});
    void write
      .submit((requestId) =>
        cancel({
          requestId,
          warningId: opened.id as never,
          expectedVersion: opened.version,
          reason,
        }),
      )
      .then(finish);
  };
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="grid gap-4 border-t border-border pt-4"
    >
      <FormField
        id={`${id}-reason`}
        label={t("cancelWhy", { number: opened.number })}
        required
        error={errors.reason}
      >
        {(field) => (
          <Textarea
            {...field}
            value={draft.reason}
            maxLength={500}
            rows={2}
            disabled={write.locked}
            onChange={(event) => setDraft({ reason: event.target.value })}
          />
        )}
      </FormField>
      <FormActions
        locked={write.locked}
        pending={write.pending}
        state={forLetter(write.state)}
        onRetry={() => void write.retry().then(finish)}
        submitLabel={t("cancel")}
        cancelLabel={life("close")}
      />
    </form>
  );
}
