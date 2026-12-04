"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CollectionToolbar } from "@/components/system/CollectionToolbar";
import { ClearFilterButton } from "@/components/system/FilterActions";
import { FilterRadios } from "@/components/system/FilterRadios";
import {
  SelectControl,
  type SelectControlOption,
} from "@/components/ui/SelectControl";
import type { LocationCatalogueState } from "./useLocationCatalogueState";

export function StorageCatalogueSearch({
  label,
  placeholder,
  value,
  onChange,
  action,
  clearLabel,
  searchId,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  action?: ReactNode;
  clearLabel?: string;
  searchId?: string | undefined;
}) {
  const t = useTranslations("StorageLayouts");
  return (
    <CollectionToolbar
      value={value}
      onValueChange={onChange}
      searchLabel={label}
      placeholder={placeholder}
      clearLabel={clearLabel ?? t("clearSearch")}
      actions={action}
      searchType="text"
      searchId={searchId}
      className="min-w-0 flex-wrap sm:flex-nowrap [&>div]:min-w-44 sm:[&>div]:min-w-0"
    />
  );
}

const statuses = ["ALL", "ACTIVE", "DRAFT", "ARCHIVED"] as const;

export function StorageCatalogueStatuses({
  id: fieldId,
  value,
  onChange,
}: {
  id?: string;
  value: LocationCatalogueState["status"];
  onChange: (value: LocationCatalogueState["status"]) => void;
}) {
  const t = useTranslations("StorageLayouts");
  const generatedId = useId();
  const id = fieldId ?? generatedId;
  const labels = [t("allStatuses"), t("active"), t("draft"), t("archived")];
  return (
    <div className="flex flex-wrap items-center gap-1">
      <FilterRadios
        id={id}
        label={t("statusFilter")}
        value={value}
        options={statuses.map((status, index) => ({
          value: status,
          label: labels[index]!,
        }))}
        onChange={(next) => {
          const status = statuses.find((candidate) => candidate === next);
          if (status) onChange(status);
        }}
        wrap
      />
      {value !== "ALL" ? (
        <ClearFilterButton
          label={t("clearCondition", { field: t("locationStatus") })}
          onClick={() => {
            onChange("ALL");
            document.getElementById(id)?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

export function StorageCatalogueDimension({
  label,
  value,
  options,
  onChange,
  onClear,
  more,
}: {
  label: string;
  value: string;
  options: readonly SelectControlOption[];
  onChange: (value: string) => void;
  onClear: () => void;
  more?: ReactNode;
}) {
  const t = useTranslations("StorageLayouts");
  const id = useId();
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const matchesSearch = (option: SelectControlOption) =>
    option.label.toLocaleLowerCase().includes(query);
  const hasMatches = options.some(
    (option) => option.value !== "ALL" && matchesSearch(option),
  );
  const visible = options.filter(
    (option) =>
      option.value === "ALL" || option.value === value || matchesSearch(option),
  );
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center gap-1">
        <label className="text-sm font-medium text-text" htmlFor={id}>
          {label}
        </label>
        {value !== "ALL" ? (
          <ClearFilterButton
            label={t("clearCondition", { field: label })}
            onClick={() => {
              onClear();
              document.getElementById(id)?.focus();
            }}
          />
        ) : null}
      </div>
      {options.length > 11 ? (
        <details className="group rounded-md border border-border bg-surface">
          <summary
            id={id}
            aria-label={label}
            className="flex min-h-control cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm focus-ring"
          >
            <span className="min-w-0 truncate">
              {options.find((option) => option.value === value)?.label ?? label}
            </span>
            <ChevronDown
              className="size-4 shrink-0 text-muted group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="space-y-2 border-t border-border p-2">
            <StorageCatalogueSearch
              label={t("searchChoices", { field: label })}
              placeholder={t("searchChoices", { field: label })}
              value={search}
              onChange={setSearch}
              clearLabel={t("clearChoiceSearch", { field: label })}
            />
            <div className="max-h-44 overflow-y-auto rounded-md border border-border p-1">
              <FilterRadios
                id={`${id}-choices`}
                label={label}
                value={value}
                options={visible}
                onChange={onChange}
              />
            </div>
            {!hasMatches ? (
              <p className="text-xs text-muted" role="status">
                {t("noMatchingChoices")}
              </p>
            ) : null}
            {more}
          </div>
        </details>
      ) : (
        <>
          <SelectControl
            id={id}
            value={value}
            label={label}
            onValueChange={onChange}
            options={options}
            placeholder={label}
            emptyLabel={label}
          />
          {more}
        </>
      )}
    </div>
  );
}
