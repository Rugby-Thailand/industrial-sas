"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { useStockTexts } from "../data/useStockTexts";
import { Choices } from "./Choices";

const OTHER = "OTHER_TYPED";

/**
 * One reason of a list in `convex/model/stock/reasons.ts`, or what somebody
 * types. `value` is the code, or the typed text; "" while nothing is typed.
 */
export function ReasonChoices({
  label,
  reasons,
  value,
  onValueChange,
  typed = false,
  error,
}: {
  readonly label: string;
  readonly reasons: readonly string[];
  readonly value: string | null;
  readonly onValueChange: (reason: string) => void;
  /** Offers "Something else" with a field to type in. */
  readonly typed?: boolean;
  readonly error?: string | undefined;
}) {
  const t = useTranslations("StockMap.reason");
  const id = useId();
  const { reasonText } = useStockTexts();
  const own = value !== null && !reasons.includes(value);
  return (
    <div className="space-y-2">
      <Choices
        label={label}
        value={own ? OTHER : value}
        options={[
          ...reasons.map((reason) => ({
            value: reason,
            label: reasonText(reason),
          })),
          ...(typed ? [{ value: OTHER, label: t("other") }] : []),
        ]}
        onValueChange={(reason) =>
          onValueChange(reason === OTHER ? "" : reason)
        }
        error={own ? undefined : error}
      />
      {own ? (
        <FormField id={id} label={t("what")} error={error}>
          {(control) => (
            <Input
              {...control}
              value={value}
              maxLength={120}
              autoComplete="off"
              className="min-h-10"
              onChange={(event) => onValueChange(event.target.value)}
            />
          )}
        </FormField>
      ) : null}
    </div>
  );
}
