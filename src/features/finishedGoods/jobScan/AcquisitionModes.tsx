"use client";

import type { MouseEventHandler } from "react";
import type { LucideIcon } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface AcquisitionMode {
  readonly key: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly variant?: ButtonProps["variant"];
  /** Omitted for a one-shot action that opens no panel. */
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: MouseEventHandler<HTMLButtonElement>;
}

/** One row of ways to acquire a value; at most one mode panel is pressed. */
export function AcquisitionModes({
  label,
  modes,
  layout = "equal",
}: {
  label: string;
  modes: readonly AcquisitionMode[];
  layout?: "equal" | "intake";
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "grid gap-2",
        layout === "intake"
          ? "grid-cols-2 sm:grid-cols-[1.3fr_1fr_auto]"
          : modes.length >= 3
            ? "grid-cols-3"
            : "grid-cols-2",
      )}
    >
      {modes.map(
        ({
          key,
          label: name,
          icon: Icon,
          variant,
          pressed,
          onSelect,
          disabled,
        }) => (
          <Button
            key={key}
            type="button"
            variant={
              pressed && variant !== "default"
                ? "active"
                : (variant ?? "outline")
            }
            aria-pressed={pressed}
            className={cn(
              "min-h-12 min-w-0 gap-2 px-2 text-center whitespace-normal",
              layout === "intake" &&
                variant === "ghost" &&
                "col-span-2 justify-self-start text-link sm:col-span-1",
              layout === "equal" &&
                "min-h-14 flex-col gap-1 px-1 text-xs sm:min-h-12 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
            )}
            onClick={onSelect}
            disabled={disabled}
          >
            <Icon className="size-5 sm:size-4" aria-hidden="true" />
            {name}
          </Button>
        ),
      )}
    </div>
  );
}
