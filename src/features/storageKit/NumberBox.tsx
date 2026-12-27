"use client";

import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { readNumber } from "../../../convex/model/stock/amounts";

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
  big = false,
  labelHidden = big,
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
  /** The one number of a screen: very large, its unit under it, no box. */
  readonly big?: boolean;
  /** Only read out, where what it counts is written beside it. */
  readonly labelHidden?: boolean;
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
      srOnlyLabel={labelHidden}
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
                big &&
                  "border-transparent bg-transparent p-0 text-6xl leading-none font-semibold tracking-tight disabled:border-transparent disabled:bg-transparent dense:py-0 dense:text-6xl",
              )}
              style={
                unit && !big
                  ? { paddingRight: `${1.1 + unit.length * 0.5}rem` }
                  : {}
              }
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
                className={cn(
                  "pointer-events-none text-muted",
                  big
                    ? "block text-center text-sm"
                    : "absolute inset-y-0 right-3 flex items-center text-xs",
                )}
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
