"use client";

import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { useTranslations } from "next-intl";
import { MeasureInput } from "./layoutActions";

export function MeasureField({
  label,
  name,
  hint,
  ...props
}: {
  readonly label: string;
  readonly name: string;
  readonly hint?: string;
} & React.ComponentProps<typeof MeasureInput>) {
  const t = useTranslations("StorageLayouts.layoutActions");
  return (
    <FormField
      id={name}
      label={label}
      required={props.required ?? false}
      hint={hint ?? t("measureHint")}
    >
      {(field) => <MeasureInput {...field} name={name} {...props} />}
    </FormField>
  );
}

export function Field({
  label,
  name,
  hint,
  error,
  ...props
}: {
  readonly label: string;
  readonly name: string;
  readonly hint?: string;
  readonly error?: string;
} & React.ComponentProps<typeof Input>) {
  return (
    <FormField
      id={name}
      label={label}
      required={props.required ?? false}
      hint={hint}
      error={error}
    >
      {(field) => <Input {...field} name={name} {...props} />}
    </FormField>
  );
}
