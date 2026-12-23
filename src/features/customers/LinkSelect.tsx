"use client";

import { FormSelect } from "@/components/ui/FormSelect";

interface LinkOption {
  readonly value: string;
  readonly label: string;
}

/** A link to another record, by ID, that points at none of the choices left. */
export const isRemovedLink = (value: string, options: readonly LinkOption[]) =>
  value !== "" && !options.some((option) => option.value === value);

/**
 * Links a record to another one of the customer's. Hidden when there is
 * nothing to choose. A linked record that was removed keeps its place in the
 * list, so the link is never dropped without the person seeing it.
 */
export function LinkSelect({
  label,
  none,
  hint,
  value,
  onChange,
  error,
  current,
  options,
}: {
  readonly label: string;
  readonly none: string;
  readonly hint?: string | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error: string | undefined;
  /** The linked record's name, for when it is not among the options any more. */
  readonly current: string | undefined;
  readonly options: readonly LinkOption[];
}) {
  if (!options.length && !value) return null;
  return (
    <FormSelect
      label={label}
      hint={hint}
      placeholder={none}
      emptyLabel={none}
      value={value}
      onValueChange={onChange}
      error={error}
      options={[
        { value: "", label: none },
        ...options,
        ...(isRemovedLink(value, options)
          ? [{ value, label: current || none }]
          : []),
      ]}
    />
  );
}
