"use client";

import {
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";

export function CollectionToolbar({
  value,
  onValueChange,
  searchLabel,
  placeholder = searchLabel,
  clearLabel,
  actions,
  className,
  searchType = "search",
  inputRef,
  activeFilters,
}: {
  value: string;
  onValueChange: (value: string) => void;
  searchLabel: string;
  placeholder?: string;
  clearLabel: string;
  actions?: ReactNode;
  className?: string;
  searchType?: "search" | "text";
  /** Lets a caller return focus to search, e.g. after Clear filters. */
  inputRef?: Ref<HTMLInputElement>;
  /** The criteria now narrowing the list, shown under the search. */
  activeFilters?: ActiveFilters | undefined;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  useImperativeHandle(inputRef, () => searchInput.current!, []);
  // Set by a summary removal: a condition id to focus next, or null for
  // search. Owned here because the summary unmounts with its last condition.
  const pendingFocus = useRef<string | null | undefined>(undefined);
  const chips = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === undefined) return;
    pendingFocus.current = undefined;
    const chip = target === null ? undefined : chips.current.get(target);
    if (chip) chip.focus();
    else searchInput.current?.focus();
  });
  const summary =
    activeFilters === undefined ||
    activeFilters.conditions.length === 0 ? null : (
      <ActiveFilterSummary
        {...activeFilters}
        chipsRef={chips}
        pendingFocusRef={pendingFocus}
      />
    );
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <div className="relative min-w-40 flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
        />
        <Input
          ref={searchInput}
          type={searchType}
          aria-label={searchLabel}
          placeholder={placeholder}
          className="pr-12 pl-9 dense:pr-10 [&::-webkit-search-cancel-button]:appearance-none"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
        {value ? (
          <IconButton
            label={clearLabel}
            variant="ghost"
            className="absolute inset-y-0 right-0 z-10 my-auto"
            onClick={() => {
              onValueChange("");
              searchInput.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {actions}
      {summary}
    </div>
  );
}

export interface ActiveFilterCondition {
  /** Stable identity, e.g. "status". */
  readonly id: string;
  /** "Status: Archived"; long values truncate and show in full on hover. */
  readonly label: string;
  /** "Remove Status: Archived". */
  readonly removeLabel: string;
  readonly onRemove: () => void;
}

export interface ActiveFilters {
  readonly conditions: readonly ActiveFilterCondition[];
  /** "Filters · 2", already counted by the caller's locale. */
  readonly summaryLabel: string;
  readonly clearAllLabel: string;
  readonly onClearAll: () => void;
}

/**
 * One line anchored under the search: how many conditions narrow the list,
 * each removable on its own, and Clear all once there are two or more (the
 * search keeps its own clear button). Removing one keeps the rest;
 * focus moves to the next condition, or back to search when none remain.
 */
function ActiveFilterSummary({
  conditions,
  summaryLabel,
  clearAllLabel,
  onClearAll,
  chipsRef,
  pendingFocusRef,
}: ActiveFilters & {
  readonly chipsRef: RefObject<Map<string, HTMLButtonElement>>;
  readonly pendingFocusRef: RefObject<string | null | undefined>;
}) {
  return (
    <div
      role="group"
      aria-label={summaryLabel}
      // A full-width row of the toolbar, so search keeps its element.
      className="flex basis-full flex-wrap items-center gap-1.5 text-sm"
      data-testid="active-filters"
    >
      <span aria-hidden="true" className="me-1 text-xs font-medium text-muted">
        {summaryLabel}
      </span>
      {conditions.map((condition, index) => (
        <button
          key={condition.id}
          type="button"
          ref={(node) => {
            if (node) chipsRef.current.set(condition.id, node);
            else chipsRef.current.delete(condition.id);
          }}
          aria-label={condition.removeLabel}
          title={condition.label}
          onClick={() => {
            const next = conditions[index + 1] ?? conditions[index - 1];
            pendingFocusRef.current = next?.id ?? null;
            condition.onRemove();
          }}
          className="inline-flex min-h-touch max-w-full items-center gap-1 rounded-full border border-border bg-raised px-2.5 text-xs font-medium text-text focus-ring hover:border-border-strong dense:min-h-8"
        >
          <span className="max-w-[16rem] truncate">{condition.label}</span>
          <X aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
        </button>
      ))}
      {conditions.length < 2 ? null : (
        <button
          type="button"
          onClick={() => {
            pendingFocusRef.current = null;
            onClearAll();
          }}
          className="inline-flex min-h-touch items-center px-1.5 text-xs font-medium text-link underline-offset-2 focus-ring hover:underline dense:min-h-8"
        >
          {clearAllLabel}
        </button>
      )}
    </div>
  );
}
