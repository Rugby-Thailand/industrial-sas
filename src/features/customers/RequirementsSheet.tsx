"use client";

import { useMutation } from "@/lib/convex/react";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { Textarea } from "@/components/ui/textarea";
import {
  PALLET_TYPES,
  REQUIREMENT_LIMITS,
  RULE_SCOPES,
  SHIPPING_DOCUMENTS,
  type PalletType,
  type RuleScope,
  type ShippingDocument,
} from "../../../convex/model/customers/requirements";
import {
  CustomerRecordSheet,
  RecordForm,
  useRecordDraft,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import {
  documentLabel,
  type CustomerDocument,
  type SavedRequirements,
} from "./customerRecords";
import { LinkSelect } from "./LinkSelect";
import { useCustomerCommand } from "./useCustomerCommand";

type Choice = "UNSET" | "YES" | "NO";
interface Form {
  readonly palletType: string;
  readonly stackHeight: string;
  readonly mixedLots: Choice;
  readonly partialDelivery: Choice;
  readonly documents: readonly ShippingDocument[];
  readonly labelNote: string;
  readonly rules: readonly {
    readonly key: string;
    readonly text: string;
    readonly appliesTo: RuleScope;
  }[];
  readonly source: string;
}
type Row = Partial<SavedRequirements> & { readonly version: number };

const choiceOf = (value: boolean | undefined): Choice =>
  value === undefined ? "UNSET" : value ? "YES" : "NO";
const toForm = (row: Row): Form => ({
  palletType: row.palletType ?? "",
  stackHeight:
    row.maxStackHeightMm === undefined
      ? ""
      : String(row.maxStackHeightMm / 1000),
  mixedLots: choiceOf(row.mixedLotsAllowed),
  partialDelivery: choiceOf(row.partialDeliveryAllowed),
  documents: row.documents ?? [],
  labelNote: row.labelNote ?? "",
  rules: (row.rules ?? []).map(({ text, appliesTo }, index) => ({
    key: `saved-${index}`,
    text,
    appliesTo,
  })),
  source: row.source?.documentId ?? "",
});

/** Metres as typed, in the millimetres that are saved. */
const stackHeightMm = (metres: string) => Math.round(Number(metres) * 1000);
const isStackHeight = (metres: string) => {
  const height = stackHeightMm(metres);
  const { min, max } = REQUIREMENT_LIMITS.stackHeightMm;
  return Number.isFinite(height) && height >= min && height <= max;
};

/** Absent fields clear what was saved; an empty rule line is left out. */
const fromForm = (form: Form) => ({
  ...(form.palletType ? { palletType: form.palletType as PalletType } : {}),
  ...(form.stackHeight.trim()
    ? { maxStackHeightMm: stackHeightMm(form.stackHeight) }
    : {}),
  ...(form.mixedLots === "UNSET"
    ? {}
    : { mixedLotsAllowed: form.mixedLots === "YES" }),
  ...(form.partialDelivery === "UNSET"
    ? {}
    : { partialDeliveryAllowed: form.partialDelivery === "YES" }),
  ...(form.documents.length ? { documents: [...form.documents] } : {}),
  ...(form.labelNote.trim() ? { labelNote: form.labelNote } : {}),
  rules: form.rules
    .filter((rule) => rule.text.trim())
    .map(({ text, appliesTo }) => ({ text, appliesTo })),
  ...(form.source
    ? { sourceDocumentId: form.source as Id<"customerDocuments"> }
    : {}),
});

export function RequirementsSheet({
  control,
  ...form
}: RecordSheetProps<FormProps>) {
  const t = useTranslations("CustomerProfile.requirements");
  return (
    <CustomerRecordSheet
      {...control}
      title={t("title")}
      description={t("sheetHint")}
    >
      <RequirementsForm {...form} />
    </CustomerRecordSheet>
  );
}

interface FormProps {
  readonly customerId: Id<"customers">;
  readonly requirements: SavedRequirements | null;
  readonly documents: readonly CustomerDocument[];
}

function RequirementsForm({ customerId, requirements, documents }: FormProps) {
  const t = useTranslations("CustomerProfile.requirements");
  const work = useTranslations("CustomerWork");
  const id = useId();
  const save = useMutation(api.customers.requirements.saveCustomerRequirements);
  const command = useCustomerCommand(`requirements:${customerId}`);
  const draft = useRecordDraft<Row, Form>(
    requirements ?? { version: 0 },
    toForm,
  );
  const { form, set, dirty, version, reset } = draft;
  const added = useRef(0);
  const heightInvalid =
    form.stackHeight.trim() !== "" && !isStackHeight(form.stackHeight);
  // Rule lines that are still blank are not saved, so alone change nothing.
  const changed =
    JSON.stringify(fromForm(form)) !== JSON.stringify(fromForm(draft.saved));
  const error = (field: string) =>
    command.failure?.field === field
      ? t(`fieldErrors.${field as "labelNote"}`)
      : undefined;
  // “rules” or “rules.3”; the server counts only the lines that hold text.
  const [list, failedIndex] = command.failure?.field?.split(".") ?? [];
  const failedRule = form.rules.filter((rule) => rule.text.trim())[
    Number(failedIndex)
  ]?.key;
  const choice = (field: "mixedLots" | "partialDelivery") => (
    <div className="space-y-1.5">
      <p className="text-xs font-medium">{t(field)}</p>
      <Segmented
        fill
        label={t(field)}
        value={form[field]}
        onValueChange={(value) => set({ [field]: value })}
        options={[
          { value: "UNSET", label: t("unset") },
          { value: "YES", label: t("allowed") },
          { value: "NO", label: t("notAllowed") },
        ]}
      />
    </div>
  );
  return (
    <RecordForm
      dirty={dirty}
      discard={reset}
      command={command}
      latest={draft}
      savable={changed && !heightInvalid}
      onSubmit={(done) => {
        const args = {
          customerId,
          expectedVersion: version,
          ...fromForm(form),
        };
        command.run(args, (requestId) => save({ ...args, requestId }), done);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormSelect
          label={t("pallet")}
          placeholder={t("unset")}
          emptyLabel={t("unset")}
          value={form.palletType}
          onValueChange={(palletType) => set({ palletType })}
          options={[
            { value: "", label: t("unset") },
            ...PALLET_TYPES.map((value) => ({
              value,
              label: t(`palletType.${value}`),
            })),
          ]}
        />
        <FormField
          id={`${id}-height`}
          label={t("stackHeightMetres")}
          error={
            heightInvalid
              ? t("fieldErrors.maxStackHeightMm")
              : error("maxStackHeightMm")
          }
        >
          {(field) => (
            <Input
              {...field}
              inputMode="decimal"
              autoComplete="off"
              value={form.stackHeight}
              onChange={(event) => set({ stackHeight: event.target.value })}
            />
          )}
        </FormField>
      </div>
      {choice("mixedLots")}
      {choice("partialDelivery")}
      <div role="group" aria-label={t("documents")}>
        <p className="text-xs font-medium">{t("documents")}</p>
        {SHIPPING_DOCUMENTS.map((document) => (
          <CheckboxField
            key={document}
            label={work(`document.${document}`)}
            checked={form.documents.includes(document)}
            onChange={(event) =>
              set({
                documents: event.target.checked
                  ? [...form.documents, document]
                  : form.documents.filter((entry) => entry !== document),
              })
            }
          />
        ))}
      </div>
      <FormField
        id={`${id}-label`}
        label={t("label")}
        hint={t("labelHint")}
        error={error("labelNote")}
      >
        {(field) => (
          <Textarea
            {...field}
            maxLength={REQUIREMENT_LIMITS.labelNote}
            value={form.labelNote}
            onChange={(event) => set({ labelNote: event.target.value })}
          />
        )}
      </FormField>
      <div className="space-y-2">
        <p className="text-xs font-medium">{t("rules")}</p>
        <p className="text-xs text-muted">{t("rulesHint")}</p>
        <ul className="space-y-3">
          {form.rules.map((rule, index) => (
            <li key={rule.key} className="flex items-start gap-2">
              <div className="grid min-w-0 flex-1 gap-2">
                <Textarea
                  rows={1}
                  aria-label={t("ruleText", { number: index + 1 })}
                  aria-invalid={failedRule === rule.key || undefined}
                  maxLength={REQUIREMENT_LIMITS.ruleText}
                  value={rule.text}
                  onChange={(event) =>
                    set({
                      rules: form.rules.map((entry) =>
                        entry.key === rule.key
                          ? { ...entry, text: event.target.value }
                          : entry,
                      ),
                    })
                  }
                />
                <SelectControl
                  size="compact"
                  label={t("ruleScope", { number: index + 1 })}
                  placeholder={t("ruleScope", { number: index + 1 })}
                  emptyLabel=""
                  value={rule.appliesTo}
                  onValueChange={(appliesTo) =>
                    set({
                      rules: form.rules.map((entry) =>
                        entry.key === rule.key
                          ? { ...entry, appliesTo: appliesTo as RuleScope }
                          : entry,
                      ),
                    })
                  }
                  options={RULE_SCOPES.map((scope) => ({
                    value: scope,
                    label: t(`scope.${scope}`),
                  }))}
                />
              </div>
              <IconButton
                variant="ghost"
                label={t("removeRule", { number: index + 1 })}
                onClick={() =>
                  set({
                    rules: form.rules.filter((entry) => entry.key !== rule.key),
                  })
                }
              >
                <Trash2 aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
        {list === "rules" ? (
          <p className="text-xs text-danger" role="alert">
            {t("fieldErrors.rules")}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={form.rules.length >= REQUIREMENT_LIMITS.rules}
          onClick={() => {
            added.current += 1;
            set({
              rules: [
                ...form.rules,
                {
                  key: `new-${added.current}`,
                  text: "",
                  appliesTo: "SHIPPING",
                },
              ],
            });
          }}
        >
          <Plus aria-hidden="true" />
          {t("addRule")}
        </Button>
      </div>
      <LinkSelect
        label={t("sourceField")}
        none={t("sourceNone")}
        hint={t("sourceHint")}
        value={form.source}
        onChange={(source) => set({ source })}
        error={undefined}
        current={requirements?.source && documentLabel(requirements.source)}
        options={documents
          .filter(
            (document) =>
              !document.superseded || document.documentId === form.source,
          )
          .map((document) => ({
            value: document.documentId,
            label: documentLabel(document),
          }))}
      />
    </RecordForm>
  );
}
