"use client";

import { useTranslations } from "next-intl";

import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

/**
 * With one administrator nobody else can agree to a sensitive change, so
 * that administrator types a word instead (Q4).
 */
export function SingleAdminPhrase({
  id,
  value,
  disabled,
  onChange,
}: {
  readonly id: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  const t = useTranslations("Access.roles");
  return (
    <div className="space-y-3">
      <p className="text-sm leading-6 text-text">
        {t("singleAdminConfirmDescription")}
      </p>
      <FormField
        id={id}
        label={t("singleAdminConfirmInputLabel")}
        hint={t("singleAdminConfirmPrompt", {
          phrase: t("singleAdminConfirmPhrase"),
        })}
        required
      >
        {(field) => (
          <Input
            {...field}
            value={value}
            disabled={disabled}
            autoComplete="off"
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </FormField>
    </div>
  );
}
