"use client";

import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useSlidingMark } from "./useSlidingMark";

export interface SegmentedOption<Value extends string> {
  readonly value: Value;
  readonly label: ReactNode;
  readonly disabled?: boolean;
}

/**
 * Pick one of two to five short options: a view, a quick filter, a unit.
 * These are native radio buttons, so arrow keys and forms work. For a longer
 * list use SelectControl, or FilterRadios inside a filter sheet.
 */
export function Segmented<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  disabled = false,
  fill = false,
  id,
  className,
  describedBy,
  testId,
}: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly SegmentedOption<Value>[];
  readonly onValueChange: (value: Value) => void;
  readonly disabled?: boolean;
  /** Stretch across the row with equal segments, such as in a form. */
  readonly fill?: boolean;
  /** Placed on the first radio, for a label or a focus target. */
  readonly id?: string;
  readonly className?: string;
  readonly describedBy?: string | undefined;
  readonly testId?: string;
}) {
  const name = useId();
  const mark = useSlidingMark(value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-describedby={describedBy}
      className={cn(
        "isolate max-w-full items-stretch rounded-md border border-border-strong/40 bg-surface",
        fill ? "flex w-full" : "inline-flex",
        className,
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {options.map((option, index) => {
        const off = disabled || option.disabled === true;
        return (
          <label
            key={option.value}
            className={cn(
              "relative inline-flex min-h-[calc(var(--button-height,2.5rem)-2px)] min-w-0 cursor-pointer items-center justify-center gap-1.5 border-l border-border px-3 text-center text-sm leading-5 text-text transition-colors first:rounded-l-[5px] first:border-l-0 last:rounded-r-[5px] hover:not-has-checked:bg-raised has-checked:font-semibold has-checked:text-link has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:text-muted/55 forced-colors:has-checked:outline-2",
              "after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-[''] dense:min-h-[1.875rem] dense:px-2.5 dense:text-[0.8125rem] dense:after:hidden [&_svg]:size-4 [&_svg]:shrink-0",
              fill && "flex-1",
            )}
          >
            <span
              ref={option.value === value ? mark : undefined}
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-0 -z-10 rounded-[5px] bg-selected inset-ring inset-ring-link transition-none",
                option.value !== value && "invisible",
              )}
            />
            <input
              type="radio"
              className="sr-only"
              name={name}
              id={index === 0 ? id : undefined}
              value={option.value}
              checked={option.value === value}
              disabled={off}
              onChange={() => onValueChange(option.value)}
            />
            {option.label}
          </label>
        );
      })}
    </div>
  );
}
