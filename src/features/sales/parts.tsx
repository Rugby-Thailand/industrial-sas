"use client";

import { ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { ActionMenu, type MenuAction } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Drawn 36 px high on a phone; a tap counts 6 px further. */
export const LOW = "min-h-9 min-w-9 after:-inset-y-1.5";
export const LOW_FIELD = "min-h-9 py-1.5";

/** A small choice or an extra, beside the page's one main button. */
export function Chip({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      {...props}
      className={cn(LOW, "rounded-full", className)}
    />
  );
}

/** The page's main button in the usual way, with the other ways beside it. */
export function SplitButton({
  others,
  othersLabel,
  disabled,
  children,
  ...props
}: ComponentProps<typeof Button> & {
  readonly others: readonly MenuAction[];
  readonly othersLabel: string;
}) {
  return (
    <span className="inline-flex">
      <Button
        type="button"
        disabled={disabled}
        {...props}
        className={cn(LOW, "rounded-r-none")}
      >
        {children}
      </Button>
      <ActionMenu actions={others}>
        <Button
          type="button"
          className={cn(
            LOW,
            "rounded-l-none border-l border-l-surface/40 px-2",
          )}
          aria-label={othersLabel}
          disabled={disabled}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      </ActionMenu>
    </span>
  );
}

/** What a group of fields is about. */
export function Lead({ children }: { readonly children: ReactNode }) {
  return (
    <h2 className="text-xs leading-[1.125rem] font-medium text-muted">
      {children}
    </h2>
  );
}

/** A name above one field, for fields that share a problem line. */
export function Named({
  id,
  label,
  className,
  children,
}: {
  readonly id: string;
  readonly label: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <Label
        htmlFor={id}
        className="mb-label text-xs leading-[1.125rem] font-medium text-text"
      >
        {label}
      </Label>
      {children}
    </div>
  );
}

/** A figure and what it is, at the left of the bottom bar. */
export function BarFigure({
  value,
  label,
  bad = false,
}: {
  readonly value: string;
  readonly label: string;
  readonly bad?: boolean;
}) {
  return (
    <div className="min-w-0 leading-tight">
      <div className="text-lg font-semibold tracking-tight tabular-nums">
        {value}
      </div>
      <div className={cn("text-xs", bad ? "text-danger" : "text-muted")}>
        {label}
      </div>
    </div>
  );
}
