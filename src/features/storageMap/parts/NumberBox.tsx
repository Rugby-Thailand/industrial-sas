"use client";

import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Digits as people type them: Thai digits, "1,200" and a decimal comma. */
export function readNumber(text: string, whole: boolean): number | null {
  const plain = text
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50))
    .replace(/[\s,](?=\d{3}(?:\D|$))/g, "")
    .replace(",", ".")
    .trim();
  if (!/^\d*\.?\d*$/.test(plain) || !/\d/.test(plain)) return null;
  const value = Number(plain);
  return whole ? Math.round(value) : value;
}

/**
 * A number with its unit. It keeps what is typed until the field is left, so
 * "1." does not jump. `null` means the field is empty or not a number.
 */
export function NumberBox({
  label,
  value,
  onChange,
  unit,
  hint,
  error,
  whole = true,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  steps = false,
  required = false,
  disabled = false,
  placeholder,
  className,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
  readonly unit?: string;
  readonly hint?: string;
  readonly error?: string | undefined;
  /** False for sizes and money. */
  readonly whole?: boolean;
  readonly min?: number;
  readonly max?: number;
  /** One less and one more, for counting by thumb. */
  readonly steps?: boolean;
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly className?: string;
}) {
  const t = useTranslations("StockMap.number");
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  const outside = value !== null && (value < min || value > max);
  const step = (by: number) => {
    setTyped(null);
    onChange(clamp((value ?? (by > 0 ? min - 1 : min + 1)) + by));
  };
  return (
    <FormField
      id={id}
      label={label}
      hint={hint}
      required={required}
      error={
        error ??
        (outside
          ? max === Number.MAX_SAFE_INTEGER
            ? t("atLeast", { min })
            : t("between", { min, max })
          : undefined)
      }
      {...(className === undefined ? {} : { className })}
    >
      {(control) => (
        <div className="flex items-center gap-1.5 [--button-height:2.25rem]">
          {steps ? (
            <IconButton
              label={t("less", { label })}
              disabled={disabled || (value !== null && value <= min)}
              onClick={() => step(-1)}
            >
              <Minus aria-hidden="true" />
            </IconButton>
          ) : null}
          <div className="relative min-w-0 flex-1">
            <Input
              {...control}
              inputMode={whole ? "numeric" : "decimal"}
              autoComplete="off"
              disabled={disabled}
              placeholder={placeholder}
              className={cn(
                "min-h-9 py-1 tabular-nums",
                steps && "text-center",
                unit && "pr-16",
              )}
              value={typed ?? (value === null ? "" : String(value))}
              onChange={(event) => {
                setTyped(event.target.value);
                onChange(readNumber(event.target.value, whole));
              }}
              onBlur={() => setTyped(null)}
            />
            {unit ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted"
              >
                {unit}
              </span>
            ) : null}
          </div>
          {steps ? (
            <IconButton
              label={t("more", { label })}
              disabled={disabled || (value !== null && value >= max)}
              onClick={() => step(1)}
            >
              <Plus aria-hidden="true" />
            </IconButton>
          ) : null}
        </div>
      )}
    </FormField>
  );
}
