"use client";

import { Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useLayoutEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { FormField } from "@/components/ui/FormField";
import { Label } from "@/components/ui/label";
import { SelectControl } from "@/components/ui/SelectControl";
import { Textarea } from "@/components/ui/textarea";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { formatBusinessDate } from "../format";
import { optionalText, useRefusalFields } from "../HrOrgShared";
import { WriteFeedback } from "../HrShared";
import { InlineAsk } from "../parts/InlineAsk";
import { useUploads, type UploadedFile } from "../parts/useUploads";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { AddFiles } from "./AddFiles";
import { FileLinks } from "./FileLinks";
import {
  FormActions,
  TextField,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import type { FileRef } from "./useSignedFile";

const TYPES = [
  "EMPLOYMENT_CONTRACT",
  "ID_CARD",
  "HOUSE_REGISTRATION",
  "LICENCE",
  "CERTIFICATE",
  "WORK_PERMIT",
  "VISA",
  "PASSPORT",
  "MEDICAL",
  "OTHER",
] as const;

export interface PersonFile {
  readonly id: string;
  readonly type: (typeof TYPES)[number];
  readonly title: string;
  readonly issuedDate?: string;
  readonly expiresDate?: string;
  readonly note?: string;
  readonly attachments: readonly FileRef[];
  readonly visibleToEmployee: boolean;
  readonly version: number;
}

const useSign = (documentId: string) => {
  const open = useMutation(hrRefs.openEmployeeDocument);
  return (attachmentId: string, requestId: string) =>
    open({
      requestId,
      documentId: documentId as never,
      attachmentId: attachmentId as never,
    });
};

/** One document for somebody who may read it but not change it. */
export function FileDetails({ file }: { readonly file: PersonFile }) {
  const t = useTranslations("Hr.person.files");
  const locale = useLocale();
  const sign = useSign(file.id);
  const date = (value: string | undefined) =>
    value === undefined ? undefined : formatBusinessDate(value, locale);
  const facts = [
    ["kind", t(`kinds.${file.type}`)],
    ["issued", date(file.issuedDate)],
    ["until", date(file.expiresDate)],
    ["note", file.note],
  ] as const;
  return (
    <div className="space-y-4">
      <DescriptionList
        items={facts.flatMap(([id, value]) =>
          value ? [{ id, label: t(id), value }] : [],
        )}
      />
      <FileLinks files={file.attachments} sign={sign} />
    </div>
  );
}

/** Add a document, change one, or take it away. */
export function FileForm({
  employeeId,
  opened,
  onPending,
  onSaved,
}: DialogForm & {
  readonly employeeId: string;
  readonly opened: PersonFile | null;
}) {
  const t = useTranslations("Hr.person.files");
  const id = useId();
  const refusal = useRefusalFields();
  const save = useMutation(hrRefs.saveEmployeeDocument);
  const [file] = useState(opened);
  const sign = useSign(file?.id ?? "");
  const uploads = useUploads("EMPLOYEE_DOCUMENT");
  const { write, draft, setDraft, errors, setErrors, guard } = useDialogForm(
    `employee-document:${employeeId}:${file?.id ?? "new"}`,
    {
      type: (file?.type ?? "EMPLOYMENT_CONTRACT") as PersonFile["type"],
      title: file?.title ?? "",
      issuedDate: file?.issuedDate ?? "",
      expiresDate: file?.expiresDate ?? "",
      note: file?.note ?? "",
      visibleToEmployee: file?.visibleToEmployee ?? false,
      files: [] as readonly UploadedFile[],
    },
    onPending,
    file?.version ?? 0,
    !uploads.settled,
  );
  const set = (patch: Partial<typeof draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const [asking, setAsking] = useState(false);
  // Serialize buffer removal before the Dialog leaves its history entry.
  const close = () => guard.settle(onSaved, { foregroundOnly: true });
  const finish = (result: HrWriteState<unknown>) => {
    setErrors(refusal(result));
    if (result.kind === "SAVED") close();
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!uploads.settled) return;
    // An untitled document is called by its kind.
    const title = draft.title.trim() || t(`kinds.${draft.type}`);
    void write
      .submit((requestId) =>
        save({
          requestId,
          employeeId: employeeId as never,
          ...(file === null ? {} : { documentId: file.id as never }),
          expectedVersion: file?.version ?? 0,
          type: draft.type,
          title,
          ...Object.fromEntries(
            (["issuedDate", "expiresDate", "note"] as const).flatMap((key) => {
              const value = optionalText(draft[key]);
              return value === undefined ? [] : [[key, value]];
            }),
          ),
          // Saving never drops a file that is already there.
          attachmentIds: [...(file?.attachments ?? []), ...draft.files].map(
            ({ id }) => id as never,
          ),
          visibleToEmployee: draft.visibleToEmployee,
        }),
      )
      .then(finish);
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <div>
        {file === null ? null : (
          <FileLinks files={file.attachments} sign={sign} />
        )}
        <AddFiles
          files={draft.files}
          saved={file?.attachments.length ?? 0}
          uploads={uploads}
          disabled={write.locked || asking}
          onChange={(change) =>
            setDraft((now) => ({ ...now, files: change(now.files) }))
          }
        />
      </div>
      <fieldset
        disabled={write.locked || asking}
        className="grid gap-4 sm:grid-cols-2 sm:items-start"
      >
        <div className="grid min-w-0 content-start">
          <Label htmlFor={`${id}-type`} className="mb-label text-xs">
            {t("kind")}
          </Label>
          <SelectControl
            id={`${id}-type`}
            value={draft.type}
            onValueChange={(type) => set({ type: type as PersonFile["type"] })}
            placeholder={t("kind")}
            emptyLabel={t("kind")}
            options={TYPES.map((value) => ({
              value,
              label: t(`kinds.${value}`),
            }))}
          />
        </div>
        <TextField
          id={id}
          name="title"
          label={t("name")}
          value={draft.title}
          error={errors.title}
          maxLength={200}
          onChange={(title) => set({ title })}
        />
        <TextField
          id={id}
          name="issuedDate"
          type="date"
          label={t("issued")}
          value={draft.issuedDate}
          error={errors.issuedDate}
          onChange={(issuedDate) => set({ issuedDate })}
        />
        <TextField
          id={id}
          name="expiresDate"
          type="date"
          label={t("until")}
          value={draft.expiresDate}
          error={errors.expiresDate}
          onChange={(expiresDate) => set({ expiresDate })}
        />
        <FormField
          id={`${id}-note`}
          label={t("note")}
          error={errors.note}
          className="sm:col-span-2"
        >
          {(field) => (
            <Textarea
              {...field}
              value={draft.note}
              maxLength={1000}
              rows={2}
              onChange={(event) => set({ note: event.target.value })}
            />
          )}
        </FormField>
        <label className="flex min-h-touch items-center gap-2 text-sm leading-6 text-text sm:col-span-2">
          <CheckboxControl
            checked={draft.visibleToEmployee}
            onChange={(event) =>
              set({ visibleToEmployee: event.target.checked })
            }
          />
          {t("shared")}
        </label>
      </fieldset>
      {file === null ? null : (
        <RemoveFile
          file={file}
          asking={asking}
          onAsk={setAsking}
          onPending={onPending}
          onRemoved={close}
        />
      )}
      {asking ? null : (
        <FormActions
          locked={write.locked || !uploads.settled}
          pending={write.pending}
          state={write.state}
          onRetry={() => void write.retry().then(finish)}
        />
      )}
    </form>
  );
}

/** Asks once, with the name: a removed document does not come back. */
function RemoveFile({
  file,
  asking,
  onAsk,
  onPending,
  onRemoved,
}: {
  readonly file: PersonFile;
  readonly asking: boolean;
  readonly onAsk: (asking: boolean) => void;
  readonly onPending: (pending: boolean) => void;
  readonly onRemoved: () => void;
}) {
  const t = useTranslations("Hr.person.files");
  const form = useTranslations("Hr.form");
  const remove = useMutation(hrRefs.removeEmployeeDocument);
  const write = useHrWrite(
    `employee-document-remove:${file.id}`,
    undefined,
    file.version,
  );
  useLayoutEffect(() => {
    if (!write.pending) return;
    onPending(true);
    return () => onPending(false);
  }, [onPending, write.pending]);
  const finish = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") onRemoved();
  };
  const send = () =>
    write
      .submit((requestId) =>
        remove({
          requestId,
          documentId: file.id as never,
          expectedVersion: file.version,
        }),
      )
      .then(finish);
  return (
    <div className="grid gap-2">
      {asking ? (
        <InlineAsk question={t("removeAsk", { name: file.title })}>
          <Button
            type="button"
            variant="outline"
            disabled={write.locked}
            onClick={() => onAsk(false)}
          >
            {form("cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={write.locked}
            onClick={() => void send()}
          >
            {t("remove")}
          </Button>
        </InlineAsk>
      ) : (
        <Button
          type="button"
          variant="ghost"
          className="-ml-3 justify-self-start text-danger dense:-ml-2.5"
          onClick={() => onAsk(true)}
        >
          <Trash2 aria-hidden="true" />
          {t("remove")}
        </Button>
      )}
      <WriteFeedback
        state={write.state}
        onRetry={() => void write.retry().then(finish)}
      />
    </div>
  );
}
