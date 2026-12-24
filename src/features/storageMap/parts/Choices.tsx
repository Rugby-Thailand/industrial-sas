"use client";

import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Choice<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** Why to choose it, on a second line. */
  readonly help?: ReactNode;
  /** A figure or a small action at the end. */
  readonly side?: ReactNode;
  readonly disabled?: boolean;
}

/** One of a few, each with its reason. For two to five words use Segmented. */
export function Choices<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  hideLabel = false,
  error,
}: {
  readonly label: string;
  readonly value: Value | null;
  readonly options: readonly Choice<Value>[];
  readonly onValueChange: (value: Value) => void;
  readonly hideLabel?: boolean;
  readonly error?: string | undefined;
}) {
  const id = useId();
  return (
    <fieldset
      className="min-w-0 space-y-1.5"
      aria-describedby={error ? `${id}-error` : undefined}
    >
      <legend
        className={cn(
          "text-xs leading-[1.125rem] font-medium text-text",
          hideLabel && "sr-only",
        )}
      >
        {label}
      </legend>
      <div className="divide-y divide-border rounded-lg border border-border bg-surface">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1.5 first:rounded-t-[7px] last:rounded-b-[7px] hover:bg-raised has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:opacity-60 dense:min-h-10"
          >
            <input
              type="radio"
              name={id}
              value={option.value}
              checked={option.value === value}
              disabled={option.disabled}
              onChange={() => onValueChange(option.value)}
              className="size-4 shrink-0 accent-link"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm leading-5 font-medium wrap-anywhere text-text">
                {option.label}
              </span>
              {option.help ? (
                <span className="block text-xs leading-4 wrap-anywhere text-muted">
                  {option.help}
                </span>
              ) : null}
            </span>
            {option.side ? (
              <span className="shrink-0 text-sm tabular-nums">
                {option.side}
              </span>
            ) : null}
          </label>
        ))}
      </div>
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-xs leading-relaxed text-danger"
        >
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
