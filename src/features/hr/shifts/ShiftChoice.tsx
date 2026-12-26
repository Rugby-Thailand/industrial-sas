"use client";

import { Minus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { hoursText } from "./dates";
import { ShiftIcon } from "./ShiftIcon";
import type { ShiftRow } from "./types";

/** One shift or a day off, as native radio buttons that show their icon. */
export function ShiftChoice({
  label,
  value,
  shifts,
  disabled,
  onChange,
}: {
  readonly label: string;
  /** A shift's id, "OFF", or "" while nothing is chosen. */
  readonly value: string;
  readonly shifts: readonly ShiftRow[];
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  const t = useTranslations("Hr.shifts.week");
  const name = useId();
  const options = [
    ...shifts.map((shift) => ({
      value: shift.id,
      icon: <ShiftIcon startTime={shift.startTime} color={shift.color} />,
      label: shift.name,
      hours: hoursText(shift),
    })),
    {
      value: "OFF",
      icon: <Minus aria-hidden="true" className="size-4 shrink-0" />,
      label: t("off"),
      hours: null,
    },
  ];
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium text-text">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="relative flex min-h-touch cursor-pointer items-center gap-2 rounded-md border border-border-strong/40 bg-surface px-3 py-1.5 text-sm leading-snug text-text transition-colors hover:bg-raised has-checked:border-link has-checked:bg-selected has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:text-muted/55 forced-colors:has-checked:outline-2 dense:min-h-control"
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.icon}
            <span>
              {option.label}
              {option.hours === null ? null : (
                <span className="block text-xs font-normal text-muted tabular-nums">
                  {option.hours}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
