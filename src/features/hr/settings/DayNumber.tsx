"use client";

import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";

/** One whole number with a step down and up; it can be typed as well. */
export function DayNumber({
  label,
  value,
  least,
  most,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly least: number;
  readonly most: number;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}) {
  const t = useTranslations("Hr.leaveSettings");
  const known = Number.isFinite(value);
  return (
    <span className="flex items-center gap-0.5">
      <IconButton
        label={t("less", { what: label })}
        disabled={disabled || !known || value <= least}
        onClick={() => onChange(Math.min(most, value - 1))}
      >
        <Minus aria-hidden="true" />
      </IconButton>
      <Input
        type="number"
        inputMode="numeric"
        aria-label={label}
        min={least}
        max={most}
        step={1}
        value={known ? value : ""}
        disabled={disabled}
        aria-invalid={!known || value < least || value > most}
        className="min-h-9 w-13 [appearance:textfield] px-1 py-1 text-center font-semibold tabular-nums [&::-webkit-inner-spin-button]:appearance-none"
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
      <IconButton
        label={t("more", { what: label })}
        disabled={disabled || !known || value >= most}
        onClick={() => onChange(Math.max(least, value + 1))}
      >
        <Plus aria-hidden="true" />
      </IconButton>
    </span>
  );
}
