"use client";

import { useId, type ReactNode } from "react";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

interface FieldProps {
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
}

/** Two fields beside each other, unless a date would be cut off (320 px). */
export const PAIR =
  "grid grid-cols-[repeat(auto-fill,minmax(max(9.5rem,40%),1fr))] items-start gap-3";

/** An ISO day, or "" while it is empty. */
export function DayField({
  label,
  value,
  onValueChange,
  hint,
  error,
  min,
  max,
}: FieldProps & { readonly min?: string; readonly max?: string }) {
  const id = useId();
  return (
    <FormField
      id={id}
      label={label}
      hint={hint}
      error={error}
      className="min-w-0"
    >
      {(control) => (
        <Input
          {...control}
          type="date"
          value={value}
          min={min}
          max={max}
          className="min-h-9 py-1"
          onChange={(event) => onValueChange(event.target.value)}
        />
      )}
    </FormField>
  );
}

export function TextLine({
  label,
  value,
  onValueChange,
  hint,
  error,
  maxLength = 80,
  code = false,
  suggestions = NONE,
}: FieldProps & {
  readonly maxLength?: number;
  /** A code from a label: capitals, and no spelling help. */
  readonly code?: boolean;
  /** Offered by the browser while somebody types. */
  readonly suggestions?: readonly string[];
}) {
  const id = useId();
  return (
    <FormField
      id={id}
      label={label}
      hint={hint}
      error={error}
      className="min-w-0"
    >
      {(control) => (
        <>
          <Input
            {...control}
            value={value}
            maxLength={maxLength}
            autoComplete="off"
            {...(code
              ? { autoCapitalize: "characters", spellCheck: false }
              : {})}
            {...(suggestions.length ? { list: `${id}-list` } : {})}
            className="min-h-9 py-1"
            onChange={(event) => onValueChange(event.target.value)}
          />
          {suggestions.length ? (
            <datalist id={`${id}-list`}>
              {suggestions.map((text) => (
                <option key={text} value={text} />
              ))}
            </datalist>
          ) : null}
        </>
      )}
    </FormField>
  );
}
const NONE: readonly string[] = [];
