"use client";

import { resolveWriteError } from "@/lib/resolveWriteError";
import { FG_PATH } from "@/lib/navigation";
export { unitNoun, unitCountLabel } from "./storageUnitLabels";

import { useLocale, useTranslations } from "next-intl";
import { useViewOnlyText } from "./scopedText";
import { useId, type ReactNode } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import type { Crumb } from "@/components/ui/PageBreadcrumbs";
import { PageBackLink } from "@/components/ui/PageBackLink";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/FormField";
import { Notice } from "@/components/ui/Notice";
import { EmptyState } from "@/components/ui/EmptyState";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
export { ErrorNotice } from "@/components/ui/Notice";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import type { RequestIdentityPolicy } from "@/hooks/useRequestIdentity";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";

export {
  FG_PATH,
  productPath,
  productPackingPath,
  batchPath,
} from "@/lib/navigation";
export const panel = "rounded-lg border border-border bg-surface p-4";
const STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
  DRAFT: "pending",
  ACTIVE: "success",
  AWAITING_MEASUREMENT: "pending",
  AWAITING_PLACEMENT: "pending",
  RESERVED: "warning",
  STORED: "success",
  MOVE_RESERVED: "warning",
  IN_TRANSIT: "warning",
};
export function useFGText() {
  const locale: "th" | "en" = useLocale() === "th" ? "th" : "en";
  const t = useTranslations("FinishedGoods");
  return {
    locale,
    t,
    // Compatibility shim for dynamic copy tuples. Static copy is migrated to
    // FinishedGoods.copy keys; callers with runtime-generated text still use
    // this typed fallback until their messages can be parameterized safely.
    tr: (en: string, th: string) => (locale === "th" ? th : en),
  };
}
import { useDraftKey } from "@/hooks/useDraftKey";
export { useDraftKey };
export function ViewOnlyNotice() {
  const t = useViewOnlyText();
  return (
    <Notice
      title={t("view-only-access")}
      body={t(
        "you-can-view-products-and-storage-units-creating-or-changing-records-req",
      )}
    />
  );
}
export function Heading({
  title,
  helpText,
  meta,
  breadcrumbs,
  children,
  backFallbackHref,
}: {
  title: string;
  helpText?: ReactNode;
  meta?: ReactNode;
  /** Pages above this one, nearest last. Top-level pages pass none. */
  breadcrumbs?: readonly Crumb[];
  children?: ReactNode;
  backFallbackHref?: string | null;
}) {
  return (
    <PageHeader
      title={title}
      {...(helpText !== undefined ? { helpText } : {})}
      {...(meta !== undefined ? { meta } : {})}
      {...(breadcrumbs ? { breadcrumbs } : {})}
      {...(backFallbackHref !== undefined ? { backFallbackHref } : {})}
    >
      {children}
    </PageHeader>
  );
}
/** Trail root shared by every finished-goods sub-page. */
export function useFGCrumb(): Crumb {
  const { t } = useFGText();
  return { label: t("copy.finished-goods"), href: FG_PATH };
}
/** Compatibility alias for existing feature imports. */
export function Loading({ label }: { readonly label?: string }) {
  return (
    <LedgerPanelStatus
      state={{ kind: "LOADING" }}
      {...(label === undefined ? {} : { label })}
    />
  );
}
export function Missing() {
  const { t } = useFGText();
  return (
    <div className="space-y-4 py-4">
      <PageBackLink href={FG_PATH} label={t("copy.back-to-finished-goods")} />
      <EmptyState
        title={t("copy.this-record-is-unavailable")}
        body={t(
          "copy.it-may-belong-to-a-different-warehouse-or-you-may-not-have-access",
        )}
      />
    </div>
  );
}
export function Field({
  label,
  value,
  onChange,
  type = "text",
  inputMode,
  required = false,
  min,
  max,
  step,
  hint,
  error,
  disabled = false,
  maxLength,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  required?: boolean;
  min?: number;
  max?: number;
  step?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  maxLength?: number;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <FormField
      id={id}
      label={label}
      required={required}
      hint={hint}
      error={error}
    >
      {(field) => (
        <Input
          {...field}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          type={type}
          inputMode={inputMode}
          required={required}
          disabled={disabled}
          {...(min === undefined ? {} : { min })}
          {...(max === undefined ? {} : { max })}
          {...(step === undefined ? {} : { step })}
          {...(maxLength === undefined ? {} : { maxLength })}
          {...(placeholder === undefined ? {} : { placeholder })}
        />
      )}
    </FormField>
  );
}
export function Steps({ step }: { step: 1 | 2 }) {
  const { t } = useFGText();
  return (
    <ol
      aria-label={t("copy.creation-steps")}
      className="mb-6 flex flex-wrap gap-4 text-sm"
    >
      {[t("copy.product-details"), t("copy.packing-and-dimensions-afff76")].map(
        (label, i) => (
          <li
            key={label}
            aria-current={step === i + 1 ? "step" : undefined}
            className={`flex items-center gap-2 ${step === i + 1 ? "font-semibold text-link" : "text-muted"}`}
          >
            <span
              className={`grid size-7 place-items-center rounded-full border ${step === i + 1 ? "border-link bg-selected" : "border-border"}`}
            >
              {i + 1}
            </span>
            {label}
          </li>
        ),
      )}
    </ol>
  );
}
export function palletDisplayStatus(pallet: {
  status: string;
  moveStatus?: string;
}) {
  return pallet.moveStatus === "IN_TRANSIT"
    ? "IN_TRANSIT"
    : pallet.moveStatus === "RESERVED"
      ? "MOVE_RESERVED"
      : pallet.status;
}
export function Status({ value }: { value: string }) {
  const { t } = useFGText();
  const labels: Record<string, string> = {
    DRAFT: t("copy.draft"),
    ACTIVE: t("copy.ready"),
    AWAITING_MEASUREMENT: t("copy.awaiting-measurement"),
    AWAITING_PLACEMENT: t("copy.awaiting-placement"),
    RESERVED: t("copy.reserved-awaiting-storage"),
    STORED: t("copy.stored"),
    MOVE_RESERVED: t("copy.move-prepared"),
    IN_TRANSIT: t("copy.moving"),
  };
  return (
    <StatusBadge
      tone={STATUS_TONES[value] ?? "neutral"}
      label={labels[value] ?? value}
    />
  );
}
export function useOperation(scope?: string) {
  const t = useTranslations("WriteError");
  // Persisted scopes are per signed-in user; an unscoped operation stays in memory.
  // The actor follows the first segment, as in pre-pilot keys such as
  // `fg-product:<actor>:<warehouse>:new`, so pending IDs survive a deploy.
  const [prefix = "", ...rest] = (scope ?? "").split(":");
  const actorPrefix = useDraftKey(prefix);
  const operation = useAsyncOperation({
    navigation: "write",
    scope:
      scope === undefined || actorPrefix === null
        ? undefined
        : [actorPrefix, ...rest].join(":"),
    describeError: (code: string) =>
      resolveWriteError(code, t, "finishedGoods"),
  });
  // Every finished-goods command must declare its recovery policy.
  const request: (key: string, policy: RequestIdentityPolicy) => string =
    operation.request;
  return { ...operation, request };
}
export { written } from "@/lib/convex/mutationOutcome";
export { useUnsavedWarning } from "@/hooks/useUnsavedWarning";
