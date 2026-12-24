"use client";

import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** "1,200" and "1 200 000", with a decimal point or without. */
const THOUSANDS = /^[1-9]\d{0,2}(?:([ ,])\d{3})(?:\1\d{3})*(?:\.\d*)?$/;
/** "12", "1.25", ".5" and "1.". */
const PLAIN = /^(?:\d+\.?\d*|\.\d+)$/;
/** "0,125" and "1,5": here the comma can only be the decimal mark. */
const DECIMAL_COMMA = /^(?:0,\d*|\d+,\d{0,2})$/;

/**
 * Digits as people type them, also Thai ones. Null for anything that can be
 * read in two ways, such as "1,2000": a wrong number is worse than a question.
 */
export function readNumber(text: string, whole: boolean): number | null {
  const plain = text
    .trim()
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));
  const digits = THOUSANDS.test(plain)
    ? plain.replace(/[ ,]/g, "")
    : !whole && DECIMAL_COMMA.test(plain)
      ? plain.replace(",", ".")
      : plain;
  if (!PLAIN.test(digits)) return null;
  const value = Number(digits);
  return whole && !Number.isInteger(value) ? null : value;
}

/**
 * A number with its unit. It keeps what is typed until the field is left, so
 * "1." does not jump. `null` means the field is empty or cannot be read. In
 * that case the text stays with a message, and `PanelPage` does not send it.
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
  const [typed, setTyped] = useState<{
    readonly text: string;
    /** What it was read as. Another value came from somewhere else. */
    readonly value: number | null;
  } | null>(null);
  const [left, setLeft] = useState(false);
  const text = typed?.value === value ? typed.text : null;
  const unclear = text !== null && text.trim() !== "" && value === null;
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
        (unclear
          ? left
            ? t(whole ? "unclearWhole" : "unclear")
            : undefined
          : outside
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
              value={text ?? (value === null ? "" : String(value))}
              {...(unclear ? { "data-unclear": "" } : {})}
              onChange={(event) => {
                const next = readNumber(event.target.value, whole);
                setTyped({ text: event.target.value, value: next });
                onChange(next);
              }}
              onKeyDown={(event) => {
                const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
                if (by === undefined || !whole) return;
                event.preventDefault();
                step(by);
              }}
              onFocus={() => {
                if (!unclear) setLeft(false);
              }}
              onBlur={() => {
                setLeft(true);
                if (!unclear) setTyped(null);
              }}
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
