"use client";

import { X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface AcquisitionMode {
  readonly key: string;
  readonly label: string;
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
}: {
  label: string;
  modes: readonly AcquisitionMode[];
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "grid gap-2",
        modes.length >= 3
          ? modes[1]?.pressed
            ? "grid-cols-[1fr_1.4fr_1.1fr] sm:grid-cols-3"
            : "grid-cols-[1.4fr_1fr_1.1fr] sm:grid-cols-3"
          : "grid-cols-2",
      )}
    >
      {modes.map(
        ({
          key,
          label: name,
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
            className={cn(
              "min-h-12 min-w-0 gap-1 px-1 text-sm leading-5 whitespace-normal sm:gap-2 sm:px-3 dense:min-h-12",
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
  );
}
