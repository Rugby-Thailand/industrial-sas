"use client";

import type { ReactNode } from "react";
import { SearchField } from "@/components/ui/SearchField";
import { cn } from "@/lib/utils";

/** A list's search box with its filters and actions on the same row. */
export function CollectionToolbar({
  value,
  onValueChange,
  searchLabel,
  placeholder = searchLabel,
  clearLabel,
  actions,
  className,
  searchType = "search",
  searchId,
}: {
  value: string;
  onValueChange: (value: string) => void;
  searchLabel: string;
  placeholder?: string;
  clearLabel: string;
  actions?: ReactNode;
  className?: string;
  searchType?: "search" | "text";
  /** Lets a clear action elsewhere return focus to the search field. */
  searchId?: string | undefined;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <SearchField
        id={searchId}
        type={searchType}
        className="min-w-40 flex-1"
        label={searchLabel}
        placeholder={placeholder}
        clearLabel={clearLabel}
        value={value}
        onValueChange={onValueChange}
      />
      {actions}
    </div>
  );
}
