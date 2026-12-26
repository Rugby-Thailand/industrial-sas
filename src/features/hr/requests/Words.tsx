"use client";

import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** One of a few choices, as words with an underline under the chosen one. */
export function Words({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: ReactNode;
  }[];
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-wrap gap-x-5"
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "inline-flex min-h-touch cursor-pointer items-center gap-1.5 border-b-2 border-transparent text-sm leading-6 text-muted transition-colors hover:text-text dense:min-h-control",
            "has-checked:border-link has-checked:font-semibold has-checked:text-text has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed",
          )}
        >
          <input
            type="radio"
            className="sr-only"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
