"use client";

import { Check } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One of a few answers under each other, each with a line that says more.
 * Nothing is chosen before somebody taps.
 */
export function ChooseOne({
  label,
  value,
  options,
  error,
  disabled = false,
  onValueChange,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly options: readonly {
    readonly value: string;
    readonly title: ReactNode;
    readonly facts?: string;
  }[];
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  readonly onValueChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <fieldset
      className="min-w-0 space-y-1.5"
      disabled={disabled}
      aria-describedby={error ? `${id}-error` : undefined}
    >
      <legend className="text-base font-semibold">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "flex min-h-12 cursor-pointer items-center gap-3 rounded-md border bg-surface px-3 py-1.5 transition-colors hover:bg-raised has-checked:border-link has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-ring has-disabled:cursor-not-allowed forced-colors:has-checked:outline-2",
            error ? "border-danger" : "border-border-strong/40",
          )}
        >
          <input
            type="radio"
            className="peer sr-only"
            name={id}
            value={option.value}
            checked={option.value === value}
            onChange={() => onValueChange(option.value)}
          />
          <span className="min-w-0 flex-1">
            <span className="block font-medium wrap-anywhere">
              {option.title}
            </span>
            {option.facts ? (
              <span className="block text-sm text-muted">{option.facts}</span>
            ) : null}
          </span>
          <Check
            aria-hidden="true"
            className="size-5 shrink-0 text-link opacity-0 peer-checked:opacity-100"
          />
        </label>
      ))}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
