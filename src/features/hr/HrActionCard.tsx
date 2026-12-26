"use client";

import type { LucideIcon } from "lucide-react";

import { panelClassName } from "@/components/ui/Panel";
import { cn } from "@/lib/utils";

/** An attendance total that narrows the list under it to its own days. */
export function HrActionCard({
  icon: Icon,
  label,
  value,
  selected,
  onClick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly value: number;
  readonly selected: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        panelClassName({ padding: "compact" }),
        "flex min-h-touch w-full items-center gap-3 text-left focus-ring transition-colors hover:bg-raised max-sm:gap-1.5 max-sm:p-2",
        selected &&
          "bg-accent-surface text-selected-foreground hover:bg-accent-surface",
      )}
      aria-pressed={selected}
      onClick={onClick}
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-raised text-link max-sm:size-7 max-[24rem]:hidden"
      >
        <Icon className="size-5 max-sm:size-4" />
      </span>
      <span className="min-w-0 flex-1 text-sm font-semibold wrap-anywhere text-text">
        {label}
      </span>
      <span className="shrink-0 text-lg font-semibold text-text tabular-nums max-sm:text-base">
        {value}
      </span>
    </button>
  );
}
