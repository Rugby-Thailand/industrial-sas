"use client";

import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { AppliedFilterChip } from "@/components/system/FilterActions";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { tagDotClass, type CustomerTag } from "./CustomerTags";
import {
  isReady,
  MAX_CONDITIONS,
  newCondition,
  type CustomerFilterState,
  type FilterCondition,
  type FilterField,
} from "./customerFilterState";
import { cn } from "@/lib/utils";

const OPS: Record<FilterField, readonly string[]> = {
  tags: ["any", "all", "none"],
  province: ["contains", "empty"],
  contact: ["set", "empty"],
  phone: ["set", "empty"],
  address: ["set", "empty"],
  taxId: ["set", "empty"],
  notes: ["set", "empty"],
};

/** One line describing a finished condition, for its chip. */
export function useDescribeCondition(tags: ReadonlyMap<string, CustomerTag>) {
  const t = useTranslations("Customers.filters");
  return (condition: FilterCondition) => {
    const field = t(`field.${condition.field}`);
    const op = t(
      `op.${condition.field === "tags" || condition.field === "province" ? condition.field : "presence"}.${condition.op}`,
    );
    if (condition.field === "tags")
      return `${field} ${op} ${condition.tagIds
        .map((id) => tags.get(id)?.name ?? "?")
        .join(", ")}`;
    if (condition.field === "province" && condition.op === "contains")
      return `${field} ${op} “${condition.text.trim()}”`;
    return `${field} ${op}`;
  };
}

/** The applied filters as chips: press one to edit, × to remove it. */
export function AppliedCustomerFilters({
  filters,
  tags,
  onEdit,
  onChange,
}: {
  readonly filters: CustomerFilterState;
  readonly tags: ReadonlyMap<string, CustomerTag>;
  readonly onEdit: () => void;
  readonly onChange: (next: CustomerFilterState) => void;
}) {
  const t = useTranslations("Customers.filters");
  const describe = useDescribeCondition(tags);
  const ready = filters.conditions.filter(isReady);
  if (ready.length === 0) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      data-testid="customer-filter-chips"
    >
      {ready.map((condition, index) => {
        const label = describe(condition);
        return (
          <span key={index} className="inline-flex items-center gap-1.5">
            {index > 0 ? (
              <span className="text-xs text-muted">
                {t(filters.match === "all" ? "and" : "or")}
              </span>
            ) : null}
            <AppliedFilterChip
              label={label}
              editLabel={t("editChip", { label })}
              removeLabel={t("removeChip", { label })}
              onEdit={onEdit}
              onRemove={() =>
                onChange({
                  ...filters,
                  conditions: filters.conditions.filter((c) => c !== condition),
                })
              }
            />
          </span>
        );
      })}
      <Button
        type="button"
        variant="link"
        size="sm"
        onClick={() => onChange({ ...filters, conditions: [] })}
      >
        {t("clear")}
      </Button>
    </div>
  );
}

/**
 * The filter builder. Edits are a draft until Apply, so the list and its
 * history entry change once.
 */
export function CustomerFilterSheet({
  open,
  onOpenChange,
  filters,
  onApply,
  tags,
  fields,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly filters: CustomerFilterState;
  readonly onApply: (next: CustomerFilterState) => void;
  readonly tags: readonly CustomerTag[];
  readonly fields: readonly FilterField[];
}) {
  const t = useTranslations("Customers.filters");
  const phone = useMediaQuery("(max-width: 639px)");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={phone ? "bottom" : "right"}
        closeLabel={t("close")}
        className={cn(
          "gap-0 p-0",
          phone ? "max-h-[85dvh] rounded-t-xl" : "w-full sm:max-w-md",
        )}
        data-testid="customer-filter-sheet"
      >
        <SheetHeader className="shrink-0 border-b border-border pe-14">
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>
        {open ? (
          <FilterDraft
            initial={filters}
            tags={tags}
            fields={fields}
            onApply={(next) => {
              onApply(next);
              onOpenChange(false);
            }}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function FilterDraft({
  initial,
  tags,
  fields,
  onApply,
  onCancel,
}: {
  readonly initial: CustomerFilterState;
  readonly tags: readonly CustomerTag[];
  readonly fields: readonly FilterField[];
  readonly onApply: (next: CustomerFilterState) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations("Customers.filters");
  const matchId = useId();
  const [draft, setDraft] = useState<CustomerFilterState>(() =>
    initial.conditions.length
      ? initial
      : { ...initial, conditions: [newCondition(fields[0] ?? "tags")] },
  );
  const replace = (index: number, next: FilterCondition) =>
    setDraft({
      ...draft,
      conditions: draft.conditions.map((c, i) => (i === index ? next : c)),
    });
  const unused = fields.find(
    (field) => !draft.conditions.some((c) => c.field === field),
  );
  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {draft.conditions.length > 1 ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor={matchId}>{t("matchLabel")}</label>
            <SelectControl
              id={matchId}
              size="compact"
              value={draft.match}
              placeholder={t("matchLabel")}
              emptyLabel={t("matchLabel")}
              options={[
                { value: "all", label: t("matchAll") },
                { value: "any", label: t("matchAny") },
              ]}
              onValueChange={(match) =>
                setDraft({ ...draft, match: match === "any" ? "any" : "all" })
              }
              className="w-auto"
            />
          </div>
        ) : null}
        {draft.conditions.map((condition, index) => (
          <ConditionRow
            key={index}
            condition={condition}
            fields={fields}
            tags={tags}
            onChange={(next) => replace(index, next)}
            onRemove={() =>
              setDraft({
                ...draft,
                conditions: draft.conditions.filter((_, i) => i !== index),
              })
            }
          />
        ))}
        {draft.conditions.length < MAX_CONDITIONS ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              setDraft({
                ...draft,
                conditions: [
                  ...draft.conditions,
                  newCondition(unused ?? fields[0] ?? "tags"),
                ],
              })
            }
          >
            <Plus aria-hidden="true" />
            {t("add")}
          </Button>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {draft.conditions.length ? (
          <Button
            type="button"
            variant="link"
            className="me-auto"
            onClick={() => setDraft({ ...draft, conditions: [] })}
          >
            {t("clear")}
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button
          type="button"
          onClick={() =>
            onApply({
              ...draft,
              conditions: draft.conditions.filter(isReady),
            })
          }
        >
          {t("apply")}
        </Button>
      </div>
    </>
  );
}

function ConditionRow({
  condition,
  fields,
  tags,
  onChange,
  onRemove,
}: {
  readonly condition: FilterCondition;
  readonly fields: readonly FilterField[];
  readonly tags: readonly CustomerTag[];
  readonly onChange: (next: FilterCondition) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("Customers.filters");
  const opGroup =
    condition.field === "tags" || condition.field === "province"
      ? condition.field
      : "presence";
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-3">
      <legend className="sr-only">{t(`field.${condition.field}`)}</legend>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
        <SelectControl
          size="compact"
          label={t("fieldLabel")}
          value={condition.field}
          placeholder={t("fieldLabel")}
          emptyLabel={t("fieldLabel")}
          options={fields.map((field) => ({
            value: field,
            label: t(`field.${field}`),
          }))}
          onValueChange={(field) =>
            onChange(newCondition(field as FilterField))
          }
        />
        <SelectControl
          size="compact"
          label={t("opLabel")}
          value={condition.op}
          placeholder={t("opLabel")}
          emptyLabel={t("opLabel")}
          options={OPS[condition.field].map((op) => ({
            value: op,
            label: t(`op.${opGroup}.${op}`),
          }))}
          onValueChange={(op) =>
            onChange({ ...condition, op } as FilterCondition)
          }
        />
        <IconButton
          label={t("removeCondition", { field: t(`field.${condition.field}`) })}
          variant="ghost"
          onClick={onRemove}
        >
          <X aria-hidden="true" />
        </IconButton>
      </div>
      {condition.field === "tags" ? (
        tags.length === 0 ? (
          <p className="text-sm text-muted">{t("noTags")}</p>
        ) : (
          <div className="grid grid-cols-2 gap-x-3">
            {tags.map((tag) => (
              <CheckboxField
                key={tag.tagId}
                label={
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        tagDotClass(tag.colour),
                      )}
                    />
                    <span className="truncate">{tag.name}</span>
                  </span>
                }
                checked={condition.tagIds.includes(tag.tagId)}
                onChange={() =>
                  onChange({
                    ...condition,
                    tagIds: condition.tagIds.includes(tag.tagId)
                      ? condition.tagIds.filter((id) => id !== tag.tagId)
                      : [...condition.tagIds, tag.tagId as Id<"customerTags">],
                  })
                }
              />
            ))}
          </div>
        )
      ) : condition.field === "province" && condition.op === "contains" ? (
        <Input
          value={condition.text}
          maxLength={200}
          aria-label={t("provinceText")}
          placeholder={t("provinceText")}
          onChange={(event) =>
            onChange({ ...condition, text: event.target.value })
          }
        />
      ) : null}
    </fieldset>
  );
}
