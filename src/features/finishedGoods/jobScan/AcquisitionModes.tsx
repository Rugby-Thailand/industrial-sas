"use client";

import { useId } from "react";
import { X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface AcquisitionMode {
  readonly key: string;
  readonly label: string;
  /** Fuller name when the visible label is short; must contain the label. */
  readonly accessibleLabel?: string;
  readonly icon: LucideIcon;
  /** Omitted for a one-shot action that opens no panel. */
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly primary?: boolean;
  readonly onSelect: () => void;
}

/** One row of ways to acquire a value; at most one mode panel is pressed. */
export function AcquisitionModes({
  label,
  modes,
  hint,
}: {
  label: string;
  modes: readonly AcquisitionMode[];
  /** Short guidance on which mode to choose, shown below the row. */
  hint?: string | undefined;
}) {
  const hintId = useId();
  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        className={cn(
          "grid gap-2",
          modes.length >= 3
            ? "grid-cols-[1.2fr_1.2fr_1fr] sm:grid-cols-3"
            : "grid-cols-2",
        )}
      >
        {modes.map(
          ({
            key,
            label: name,
            accessibleLabel,
            icon: Icon,
            pressed,
            onSelect,
            disabled,
            primary,
          }) => (
            <Button
              key={key}
              type="button"
              variant={pressed ? "active" : primary ? "default" : "outline"}
              aria-expanded={pressed}
              aria-label={accessibleLabel}
              style={{ minHeight: 48 }}
              className={cn(
                "min-h-12 min-w-0 gap-1 px-1 py-1 text-sm leading-5 whitespace-normal sm:gap-2 sm:px-3",
                pressed && "border border-primary",
              )}
              onClick={onSelect}
              disabled={disabled}
            >
              {pressed ? (
                <X className="size-4 shrink-0" aria-hidden="true" />
              ) : (
                <Icon className="size-4 shrink-0" aria-hidden="true" />
              )}
              {name}
            </Button>
          ),
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
