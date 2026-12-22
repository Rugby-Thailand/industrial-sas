"use client";

import { Funnel, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/CountBadge";
import { cn } from "@/lib/utils";

type IconActionProps = Omit<ComponentProps<typeof IconButton>, "children">;

/** Opens a list's filters: an icon on phones, the word beside it on desktop. */
export function FilterTrigger({
  label,
  count,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "size" | "aria-label"> & {
  readonly label: string;
  readonly count: number;
}) {
  const name = count ? `${label} (${count})` : label;
  return (
    <Button
      type="button"
      variant="outline"
      {...props}
      aria-label={name}
      title={name}
      className={cn("relative max-md:min-w-button max-md:px-0", className)}
    >
      <Funnel aria-hidden="true" />
      <span className="max-md:hidden">{label}</span>
      {count > 0 && (
        <CountBadge
          count={count}
          tone="accent"
          className="pointer-events-none max-md:absolute max-md:-top-1.5 max-md:-right-1.5"
        />
      )}
    </Button>
  );
}

export function ClearFilterButton(props: IconActionProps) {
  return (
    <IconButton {...props} variant="ghost">
      <X aria-hidden="true" />
    </IconButton>
  );
}

export function AppliedFilterChip({
  label,
  editLabel,
  removeLabel,
  onEdit,
  onRemove,
}: {
  label: ReactNode;
  editLabel: string;
  removeLabel: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <span className="inline-flex max-w-full items-stretch rounded-md border border-border bg-accent-surface">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={editLabel}
        title={editLabel}
        onClick={onEdit}
        className="min-w-0 shrink rounded-r-none text-left wrap-anywhere whitespace-normal"
      >
        {label}
      </Button>
      <ClearFilterButton
        label={removeLabel}
        onClick={onRemove}
        className="rounded-l-none border-l-border"
      />
    </span>
  );
}
