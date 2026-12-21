"use client";

import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { MAX_FILTER_PROVINCE_LENGTH } from "../../../convex/model/customers/customerFilters";
import { AppliedFilterChip } from "@/components/system/FilterActions";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { TagDot, type CustomerTag } from "./CustomerTags";
import {
  changeConditionOp,
  FILTER_OPS,
  isFilterField,
  isReady,
  MAX_CONDITIONS,
  newCondition,
  type CustomerFilterState,
  type FilterCondition,
  type FilterField,
} from "./customerFilterState";

interface DraftCondition {
  readonly id: number;
  readonly condition: FilterCondition;
}

/** One line describing a finished condition, for its chip. */
function useDescribeCondition(tags: ReadonlyMap<string, CustomerTag>) {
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
          <span
            key={`${condition.field}:${condition.op}:${index}`}
            className="inline-flex items-center gap-1.5"
          >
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
 * history entry change once after the sheet's foreground entry is consumed.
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
  const completion = useRef<SheetCompletionHandle | null>(null);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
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
            onApply={(next) =>
              completion.current?.complete(() => onApply(next))
            }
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
}: {
  readonly initial: CustomerFilterState;
  readonly tags: readonly CustomerTag[];
  readonly fields: readonly FilterField[];
  readonly onApply: (next: CustomerFilterState) => void;
}) {
  const t = useTranslations("Customers.filters");
  const matchId = useId();
  const nextId = useRef(Math.max(initial.conditions.length, 1));
  const allocate = (condition: FilterCondition): DraftCondition => ({
    id: ++nextId.current,
    condition,
  });
  const [match, setMatch] = useState<"all" | "any">(initial.match);
  const [rows, setRows] = useState<readonly DraftCondition[]>(() =>
    (initial.conditions.length
      ? initial.conditions
      : [newCondition(fields[0] ?? "tags")]
    ).map((condition, index) => ({ id: index + 1, condition })),
  );

  const replace = (id: number, next: FilterCondition) =>
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, condition: next } : row)),
    );
  const remove = (id: number) =>
    setRows((current) => current.filter((row) => row.id !== id));
  const unused = fields.find(
    (field) => !rows.some((row) => row.condition.field === field),
  );
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        onApply({
          match,
          conditions: rows.map((row) => row.condition).filter(isReady),
        });
      }}
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {rows.length > 1 ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor={matchId}>{t("matchLabel")}</label>
            <SelectControl
              id={matchId}
              size="compact"
              value={match}
              placeholder={t("matchLabel")}
              emptyLabel={t("matchLabel")}
              options={[
                { value: "all", label: t("matchAll") },
                { value: "any", label: t("matchAny") },
              ]}
              onValueChange={(value) =>
                setMatch(value === "any" ? "any" : "all")
              }
              className="w-auto"
            />
          </div>
        ) : null}
        {rows.map((row) => (
          <ConditionRow
            key={row.id}
            condition={row.condition}
            fields={fields}
            tags={tags}
            onChange={(next) => replace(row.id, next)}
            onRemove={() => remove(row.id)}
          />
        ))}
        {rows.length < MAX_CONDITIONS ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              setRows((current) => [
                ...current,
                allocate(newCondition(unused ?? fields[0] ?? "tags")),
              ])
            }
          >
            <Plus aria-hidden="true" />
            {t("add")}
          </Button>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {rows.length ? (
          <Button
            type="button"
            variant="link"
            className="me-auto"
            onClick={() => setRows([])}
          >
            {t("clear")}
          </Button>
        ) : null}
        <SheetClose asChild>
          <Button type="button" variant="outline">
            {t("cancel")}
          </Button>
        </SheetClose>
        <Button type="submit">{t("apply")}</Button>
      </div>
    </form>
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
          onValueChange={(field) => {
            if (isFilterField(field)) onChange(newCondition(field));
          }}
        />
        <SelectControl
          size="compact"
          label={t("opLabel")}
          value={condition.op}
          placeholder={t("opLabel")}
          emptyLabel={t("opLabel")}
          options={FILTER_OPS[condition.field].map((op) => ({
            value: op,
            label: t(`op.${opGroup}.${op}`),
          }))}
          onValueChange={(op) => onChange(changeConditionOp(condition, op))}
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
                    <TagDot colour={tag.colour} />
                    <span className="truncate">{tag.name}</span>
                  </span>
                }
                checked={condition.tagIds.includes(tag.tagId)}
                onChange={() =>
                  onChange({
                    ...condition,
                    tagIds: condition.tagIds.includes(tag.tagId)
                      ? condition.tagIds.filter((id) => id !== tag.tagId)
                      : [...condition.tagIds, tag.tagId],
                  })
                }
              />
            ))}
          </div>
        )
      ) : condition.field === "province" && condition.op === "contains" ? (
        <Input
          value={condition.text}
          maxLength={MAX_FILTER_PROVINCE_LENGTH}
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
