"use client";

import { Check, type LucideIcon } from "lucide-react";
import { Fragment, useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Choice<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly icon?: LucideIcon;
  /** Why to choose it: under the options once it is chosen. */
  readonly help?: string | undefined;
  /** A small figure after the words. */
  readonly figure?: ReactNode;
  readonly disabled?: boolean;
}

/** 36 px high, and it answers a tap 4 px above and below. */
const CHIP =
  "relative inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-border-strong/40 bg-surface px-3 py-1 text-text transition-colors after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] hover:bg-raised has-checked:border-link has-checked:bg-selected has-checked:text-link has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:opacity-60 forced-colors:has-checked:outline-2 dense:min-h-8 dense:after:hidden";

/**
 * One of a few, beside each other, with the reason of the chosen one below.
 * For two or three single words use Segmented.
 */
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
  const reason = options.find((option) => option.value === value)?.help;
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
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={option.value} title={option.help} className={CHIP}>
            <input
              type="radio"
              name={id}
              value={option.value}
              checked={option.value === value}
              disabled={option.disabled}
              onChange={() => onValueChange(option.value)}
              className="sr-only"
            />
            {option.icon ? (
              <option.icon aria-hidden="true" className="size-4 shrink-0" />
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="block text-sm leading-5 font-medium wrap-anywhere">
                {option.label}
              </span>
            </span>
            {option.figure === undefined ? null : (
              <span className="text-xs text-muted tabular-nums">
                {option.figure}
              </span>
            )}
          </label>
        ))}
      </div>
      {reason ? <p className="text-xs leading-4 text-muted">{reason}</p> : null}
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

/** Things to switch on or off, beside each other. */
export function Toggles({
  label,
  hideLabel = false,
  options,
}: {
  readonly label: string;
  readonly hideLabel?: boolean;
  readonly options: readonly {
    readonly label: string;
    readonly icon?: LucideIcon;
    /** What it does, on hover and for a screen reader. */
    readonly help?: string;
    readonly on: boolean;
    readonly disabled?: boolean;
    readonly onChange: (on: boolean) => void;
  }[];
}) {
  const id = useId();
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend
        className={cn(
          "text-xs leading-[1.125rem] font-medium text-text",
          hideLabel && "sr-only",
        )}
      >
        {label}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map(({ icon: Icon = Check, help, ...option }, i) => (
          <Fragment key={option.label}>
            <label title={help} className={CHIP}>
              <input
                type="checkbox"
                checked={option.on}
                disabled={option.disabled}
                aria-describedby={help ? `${id}-${i}` : undefined}
                onChange={(event) => option.onChange(event.target.checked)}
                className="peer sr-only"
              />
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted opacity-40 peer-checked:text-link peer-checked:opacity-100"
              />
              <span className="min-w-0 text-sm leading-5 font-medium wrap-anywhere">
                {option.label}
              </span>
            </label>
            {help ? (
              <span id={`${id}-${i}`} className="sr-only">
                {help}
              </span>
            ) : null}
          </Fragment>
        ))}
      </div>
    </fieldset>
  );
}
