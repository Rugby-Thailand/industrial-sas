"use client";

import { Banknote, FileWarning } from "lucide-react";
import { useId, useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Segmented } from "@/components/ui/Segmented";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";

import { documentNumber } from "../../../../convex/model/hr/requests";
import { HrQueryState, useHrError } from "../HrShared";
import { KIND_ICON } from "../parts/requestKinds";
import { RangeControl } from "./RangeControl";
import {
  RecordActions,
  RecordDialog,
  useRecordForm,
  type RecordSettle,
} from "./RecordEditor";
import { sameValue } from "./ruleVersions";
import { useSettingsWords } from "./useSettingsWords";

const ICONS = {
  OVERTIME: KIND_ICON.OVERTIME,
  OFFSITE: KIND_ICON.OFFSITE,
  HOLIDAY_CHANGE: KIND_ICON.HOLIDAY_CHANGE,
  SHIFT_CHANGE: KIND_ICON.SHIFT_CHANGE,
  SHIFT_SWAP: KIND_ICON.SHIFT_SWAP,
  EXPENSE: KIND_ICON.EXPENSE,
  ADVANCE: KIND_ICON.ADVANCE,
  WARNING: FileWarning,
  PAYROLL_RUN: Banknote,
} as const;
const PERIODS = ["MONTH", "YEAR", "NONE"] as const;
const DIGITS = [3, 4, 5, 6, 7, 8];

interface Format {
  readonly docType: keyof typeof ICONS;
  readonly prefix: string;
  readonly period: (typeof PERIODS)[number];
  readonly digits: number;
  readonly version: number;
}

/** How the number of every document looks. */
export function DocumentNumbers() {
  const { t } = useSettingsWords();
  // A request keeps the name it has everywhere else in settings.
  const nameOf = (docType: Format["docType"]) =>
    docType === "WARNING" || docType === "PAYROLL_RUN"
      ? t(`document.${docType}`)
      : t(`kind.${docType}`);
  // The day only fills in the example; any day shows the same shape.
  const today = useHrAccess().today ?? "2026-01-01";
  const outcome = useQuery(hrRefs.documentFormats, {}) as
    | undefined
    | { readonly ok: false; readonly requestId: string }
    | { readonly ok: true; readonly value: readonly Format[] };
  const [editing, setEditing] = useState<Format["docType"] | null>(null);
  // Forward opens the document this history entry belonged to.
  const last = useRef<Format["docType"] | null>(null);
  const formats = outcome?.ok ? outcome.value : [];
  const edited = formats.find((format) => format.docType === editing);
  return (
    <HrQueryState outcome={outcome}>
      {() => (
        <div className="max-w-3xl space-y-3">
          <RowList flush aria-label={t("row.documents")}>
            {formats.map((format) => {
              const Icon = ICONS[format.docType];
              return (
                <ListRow
                  key={format.docType}
                  leading={
                    <Icon
                      aria-hidden="true"
                      className="size-5 shrink-0 text-muted"
                    />
                  }
                  title={nameOf(format.docType)}
                  value={documentNumber(format, today, 1)}
                  onOpen={() => {
                    last.current = format.docType;
                    setEditing(format.docType);
                  }}
                />
              );
            })}
          </RowList>
          <RecordDialog
            open={edited !== undefined}
            onOpenChange={(next) => setEditing(next ? last.current : null)}
            title={edited === undefined ? "" : nameOf(edited.docType)}
          >
            {(settle) =>
              edited === undefined ? null : (
                <FormatForm {...settle} format={edited} today={today} />
              )
            }
          </RecordDialog>
        </div>
      )}
    </HrQueryState>
  );
}

function FormatForm({
  format,
  today,
  ...settle
}: RecordSettle & { readonly format: Format; readonly today: string }) {
  const { t } = useSettingsWords();
  const message = useHrError();
  const id = useId();
  const save = useMutation(hrRefs.saveDocumentFormat);
  // The version this editor opened; a change made meanwhile is refused.
  const [{ docType, version, ...initial }] = useState(format);
  const [draft, setDraft] = useState(initial);
  const dirty = !sameValue(draft, initial);
  const form = useRecordForm({
    ...settle,
    target: `document-format:${docType}`,
    version,
    dirty,
    discard: () => setDraft(initial),
  });
  const { write, errors, setErrors } = form;
  const change = (next: Partial<typeof initial>) => {
    form.touch();
    setErrors({});
    setDraft({ ...draft, ...next });
  };
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.prefix === "") {
          setErrors({ prefix: message("DOCUMENT_PREFIX_INVALID") });
          document.getElementById(`${id}-prefix`)?.focus();
          return;
        }
        if (dirty)
          form.send((requestId) =>
            save({
              requestId,
              docType,
              ...draft,
              expectedVersion: version,
            } as never),
          );
      }}
    >
      <output
        aria-label={t("document.example")}
        className="sticky top-0 z-10 block rounded-md bg-raised px-3 py-5 text-center text-xl leading-8 font-semibold wrap-anywhere text-text tabular-nums [@media(max-height:30rem)]:py-2"
      >
        {documentNumber(draft, today, 1)}
      </output>
      <FormField
        id={`${id}-prefix`}
        label={t("document.prefix")}
        required
        error={errors.prefix}
      >
        {(field) => (
          <Input
            {...field}
            value={draft.prefix}
            maxLength={8}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={write.locked}
            onChange={(event) =>
              change({
                prefix: event.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, ""),
              })
            }
          />
        )}
      </FormField>
      <div className="grid gap-1.5">
        <span aria-hidden="true" className="text-xs font-medium text-text">
          {t("document.restart")}
        </span>
        <Segmented
          fill
          label={t("document.restart")}
          value={draft.period}
          disabled={write.locked}
          options={PERIODS.map((value) => ({
            value,
            label: t(`document.period.${value}`),
          }))}
          onValueChange={(period) => change({ period })}
        />
      </div>
      <RangeControl
        label={t("document.digits")}
        steps={DIGITS}
        value={draft.digits}
        format={(amount) => t("document.digitCount", { amount })}
        disabled={write.locked}
        onChange={(digits) => change({ digits })}
      />
      <p className="text-xs leading-5 text-muted">{t("document.newOnly")}</p>
      <RecordActions form={form} disabled={!dirty} />
    </form>
  );
}
