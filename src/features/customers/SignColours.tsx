"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SIGN_COLOURS } from "../../../convex/model/customers/signs";

/** The fifteen sticker colours as native radios: one tab stop, arrows choose. */
export function SignColours({
  legend,
  value,
  onValueChange,
  label,
  mark,
  note,
}: {
  readonly legend: string;
  readonly value: number | null;
  readonly onValueChange: (colour: number) => void;
  /** The spoken name of one colour. */
  readonly label: (colour: number) => string;
  readonly mark: (colour: number) => ReactNode;
  /** A word under a colour, such as who has it. */
  readonly note?: (colour: number) => string | undefined;
}) {
  const t = useTranslations("Signs");
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-2 text-xs font-medium">{legend}</legend>
      <div className="grid grid-cols-5 gap-1">
        {SIGN_COLOURS.map((colour) => (
          <label
            key={colour}
            title={t(`colours.${colour}` as never)}
            className={cn(
              "relative flex min-h-touch min-w-0 cursor-pointer flex-col items-center gap-0.5 rounded-md border-2 border-transparent p-1 hover:bg-raised has-checked:border-link has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-ring",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={colour}
              checked={value === colour}
              aria-label={label(colour)}
              onChange={() => onValueChange(colour)}
            />
            {mark(colour)}
            {value === colour ? (
              <Check
                aria-hidden="true"
                className="absolute top-0 right-0 size-4 text-link"
              />
            ) : null}
            {note ? (
              <span
                aria-hidden="true"
                className="w-full truncate text-center text-[0.6875rem] leading-4 text-muted"
              >
                {note(colour) ?? "\u00a0"}
              </span>
            ) : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
