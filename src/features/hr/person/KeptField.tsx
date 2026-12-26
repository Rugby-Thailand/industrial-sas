"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

/**
 * A stored value nobody was shown, inside a form: its dots, and a way to
 * replace it. The form sends nothing for it unless somebody chooses to.
 */
export function KeptField({
  label,
  dots,
  error,
  onChange,
}: {
  readonly label: string;
  readonly dots: string;
  readonly error?: string | undefined;
  readonly onChange: () => void;
}) {
  const t = useTranslations("Hr.employeeProfile");
  return (
    <div className="grid min-w-0 content-start">
      <p className="mb-label text-xs leading-[1.125rem] font-medium text-text">
        {label}
      </p>
      <div className="flex min-h-touch items-center justify-between gap-2 dense:min-h-control">
        <span className="min-w-0 text-sm wrap-anywhere text-muted">{dots}</span>
        <Button
          type="button"
          variant="ghost"
          aria-label={t("replaceField", { field: label })}
          onClick={onChange}
        >
          {t("replace")}
        </Button>
      </div>
      {error === undefined ? null : (
        <p
          role="alert"
          className="mt-field text-xs leading-relaxed text-danger"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/** The new value being typed, with the way back to the stored one. */
export function ReplacedField({
  label,
  onKeep,
  children,
}: {
  readonly label: string;
  readonly onKeep: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations("Hr.employeeProfile");
  return (
    <div className="grid min-w-0 content-start justify-items-start gap-1">
      <div className="w-full">{children}</div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-3 dense:-ml-2"
        aria-label={t("keepField", { field: label })}
        onClick={onKeep}
      >
        {t("keep")}
      </Button>
    </div>
  );
}
