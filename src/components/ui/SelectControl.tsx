"use client";

import { useId, type ReactNode } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface SelectControlOption {
  readonly value: string;
  readonly label: string;
  /** A fact beside the name in the open list, such as what is left. */
  readonly detail?: string | undefined;
  readonly disabled?: boolean;
}

// Radix reserves an empty string for “no selection”; use a sentinel value.
const BLANK = "__blank__";

const fromInternal = (value: string): string => (value === BLANK ? "" : value);

export interface SelectControlProps {
  readonly id?: string;

  readonly name?: string;
  readonly value: string;
  readonly options: readonly SelectControlOption[];
  readonly onValueChange: (value: string) => void;

  readonly placeholder: string;

  readonly emptyLabel: string;
  readonly disabled?: boolean;

  readonly pending?: boolean;
  readonly required?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string;

  readonly label?: string;
  /** Decorative glyph displayed within the field, before its selected value. */
  readonly leadingIcon?: ReactNode;
  readonly size?: "default" | "compact";
  readonly className?: string;
  readonly testId?: string;
}

export function SelectControl({
  id,
  name,
  value,
  options,
  onValueChange,
  placeholder,
  emptyLabel,
  disabled = false,
  pending = false,
  required = false,
  invalid = false,
  describedBy,
  label,
  leadingIcon,
  size = "default",
  className,
  testId,
}: SelectControlProps) {
  const emptyId = useId();
  const isEmpty = options.length === 0;

  const closed = disabled || pending || isEmpty;

  const offersBlank = options.some((option) => option.value === "");
  const toInternal = (candidate: string): string =>
    candidate === "" && offersBlank ? BLANK : candidate;

  return (
    <Select
      value={toInternal(value)}
      onValueChange={(next) => {
        // Radix emits "" when the controlled value is not in the loaded options yet.
        if (next === "") return;
        onValueChange(fromInternal(next));
      }}
      disabled={closed}
      required={required}
      {...(name === undefined ? {} : { name })}
    >
      <SelectTrigger
        {...(id === undefined ? {} : { id })}
        {...(label === undefined ? {} : { "aria-label": label })}
        {...(describedBy === undefined || describedBy === ""
          ? {}
          : { "aria-describedby": describedBy })}
        aria-invalid={invalid ? true : undefined}
        aria-required={required ? true : undefined}
        aria-busy={pending ? true : undefined}
        className={cn(
          size === "compact" &&
            "min-h-touch px-3 py-2 text-sm dense:min-h-control dense:py-1.5",
          // The value takes no class of its own.
          leadingIcon !== undefined && "*:data-[slot=select-value]:flex-1",
          className,
        )}
        {...(testId === undefined ? {} : { "data-testid": testId })}
      >
        {leadingIcon === undefined ? null : (
          <span
            aria-hidden="true"
            className="flex shrink-0 items-center text-muted"
          >
            {leadingIcon}
          </span>
        )}
        <SelectValue placeholder={isEmpty ? emptyLabel : placeholder} />
      </SelectTrigger>
      <SelectContent>
        {isEmpty ? (
          <p id={emptyId} className="px-3 py-2 text-sm text-muted">
            {emptyLabel}
          </p>
        ) : (
          options.map((option) => (
            <SelectItem
              key={option.value}
              value={toInternal(option.value)}
              disabled={option.disabled === true}
              detail={option.detail}

              data-value={option.value}
            >
              {option.label}
            </SelectItem>
          ))
        )}
      </SelectContent>
    </Select>
  );
}
