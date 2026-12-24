"use client";

import { useId } from "react";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

export function DayField({
  label,
  value,
  min,
  onValueChange,
  error,
}: {
  readonly label: string;
  /** ISO day, or "" while it is empty. */
  readonly value: string;
  readonly min?: string;
  readonly onValueChange: (day: string) => void;
  readonly error?: string | undefined;
}) {
  const id = useId();
  return (
    <FormField id={id} label={label} error={error} className="min-w-0">
      {(control) => (
        <Input
          {...control}
          type="date"
          value={value}
          min={min}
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
  maxLength = 80,
  error,
}: {
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (text: string) => void;
  readonly maxLength?: number;
  readonly error?: string | undefined;
}) {
  const id = useId();
  return (
    <FormField id={id} label={label} error={error} className="min-w-0">
      {(control) => (
        <Input
          {...control}
          value={value}
          maxLength={maxLength}
          autoComplete="off"
          className="min-h-9 py-1"
          onChange={(event) => onValueChange(event.target.value)}
        />
      )}
    </FormField>
  );
}
