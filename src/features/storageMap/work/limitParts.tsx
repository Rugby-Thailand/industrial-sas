"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import { NumberBox } from "../parts/NumberBox";
import { useWords } from "../parts/useWords";
import { HEIGHT_MM, SIDE_MM } from "./limits";

/** The conditions goods can ask for. */
const CONDITIONS = ["DRY", "COOL", "AMBIENT"] as const;

export interface Size {
  readonly w: number | null;
  readonly d: number | null;
  readonly h: number | null;
}
const FIELDS = {
  w: ["palletWidthMm", SIDE_MM],
  d: ["palletDepthMm", SIDE_MM],
  h: ["palletHeightMm", HEIGHT_MM],
} as const;

export const sizeIsRight = (size: Size) =>
  (["w", "d", "h"] as const).every((key) => {
    const value = size[key];
    const { min, max } = FIELDS[key][1];
    return value !== null && value >= min && value <= max;
  });

/** Pallet size with its load. People type metres; whole mm are kept. */
export function SizeFields({
  size,
  onChange,
  tried,
  errorOf,
}: {
  readonly size: Size;
  /** Only the side that was typed. */
  readonly onChange: (part: Partial<Size>) => void;
  /** Somebody pressed the button: an empty field is wrong now. */
  readonly tried: boolean;
  readonly errorOf: (field: string) => string | undefined;
}) {
  const t = useTranslations("StockWork.limits");
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs leading-[1.125rem] font-medium">
        {t("size")}
      </legend>
      {/* The unit is one letter: the figure needs the room on a small phone. */}
      <div className="grid grid-cols-3 gap-2 [&_input]:pr-7">
        {(["w", "d", "h"] as const).map((key) => {
          const [field, { min, max }] = FIELDS[key];
          const value = size[key];
          return (
            <NumberBox
              key={key}
              label={t(`sides.${key}`)}
              unit={t("metres")}
              whole={false}
              min={min / 1000}
              max={max / 1000}
              value={value === null ? null : value / 1000}
              onChange={(metres) =>
                onChange({
                  [key]: metres === null ? null : Math.round(metres * 1000),
                })
              }
              error={tried && value === null ? t("enterSize") : errorOf(field)}
            />
          );
        })}
      </div>
    </fieldset>
  );
}

export function ClosedReason({
  value,
  onChange,
  error,
}: {
  readonly value: string;
  readonly onChange: (reason: string) => void;
  readonly error: string | undefined;
}) {
  const t = useTranslations("StockWork.limits");
  const id = useId();
  return (
    <FormField id={id} label={t("reason")} required error={error}>
      {(control) => (
        <Input
          {...control}
          value={value}
          maxLength={120}
          autoComplete="off"
          placeholder={t("reasonExample")}
          className="min-h-9 py-1"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}

/** `first` is what "" stands for: the plan's value, or no change. */
export function ConditionField({
  value,
  onChange,
  first,
  error,
}: {
  readonly value: string;
  readonly onChange: (condition: string) => void;
  readonly first: string;
  readonly error: string | undefined;
}) {
  const t = useTranslations("StockWork.limits");
  const words = useWords();
  const id = useId();
  const own =
    value === "" || value === "ANY" || CONDITIONS.some((one) => one === value)
      ? []
      : [value];
  return (
    <FormField
      id={id}
      label={t("condition")}
      hint={t("conditionHint")}
      error={error}
    >
      {(control) => (
        <SelectControl
          id={control.id}
          {...(control["aria-describedby"] === undefined
            ? {}
            : { describedBy: control["aria-describedby"] })}
          invalid={control["aria-invalid"] === true}
          className="min-h-10 py-1"
          value={value}
          placeholder={first}
          emptyLabel={first}
          options={[
            { value: "", label: first },
            ...[...CONDITIONS, ...own].map((code) => ({
              value: code,
              label: words.condition(code),
            })),
            { value: "ANY", label: t("anything") },
          ]}
          onValueChange={onChange}
        />
      )}
    </FormField>
  );
}
