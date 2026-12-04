"use client";

import { resolveWriteError } from "@/lib/resolveWriteError";
import { FG_PATH, palletPath, productPath } from "@/lib/navigation";
import { unitCopy } from "./storageUnitLabels";
export { unitNoun, unitCountLabel } from "./storageUnitLabels";

import { useLocale, useTranslations } from "next-intl";
import { useViewOnlyText } from "./scopedText";
import { useId, type ReactNode } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import type { Crumb } from "@/components/ui/PageBreadcrumbs";
import { PageBackLink } from "@/components/ui/PageBackLink";
import { QrCode } from "@/features/storageKit/QrCode";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/FormField";
import { Notice } from "@/components/ui/Notice";
import { EmptyState } from "@/components/ui/EmptyState";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
export { ErrorNotice } from "@/components/ui/Notice";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { Panel } from "@/components/ui/Panel";
import type { RequestIdentityPolicy } from "@/hooks/useRequestIdentity";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";

export {
  FG_PATH,
  productPath,
  productPackingPath,
  unitCorrectionPath,
  batchPath,
  palletPath,
  palletMovePath,
  palletStackPath,
  measurePath,
  storagePath,
} from "@/lib/navigation";
export const panel = "rounded-lg border border-border bg-surface p-4";
export { Panel };
export const STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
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
export function useUnitText(format: string | undefined) {
  const { locale, t, tr } = useFGText();
  return {
    locale,
    t: (key: Parameters<typeof t>[0], values?: Parameters<typeof t>[1]) =>
      unitCopy(t(key, values as never), format),
    tr: (en: string, th: string) => unitCopy(tr(en, th), format),
  };
}
import { useDraftKey } from "@/hooks/useDraftKey";
export { useDraftKey };
export { useCanManage } from "@/hooks/useCanManage";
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
  description,
  helpText,
  breadcrumbs,
  children,
  backFallbackHref,
}: {
  title: string;
  description?: string;
  helpText?: string;
  /** Pages above this one, nearest last. Top-level pages pass none. */
  breadcrumbs?: readonly Crumb[];
  children?: ReactNode;
  backFallbackHref?: string | null;
}) {
  return (
    <PageHeader
      title={title}
      {...(description ? { summary: description } : {})}
      {...(helpText ? { helpText } : {})}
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
/** Finished goods › product › pallet; pallet pages themselves stop at the product. */
export function usePalletTrail(
  detail:
    | {
        pallet?: { _id: string; code: string } | null;
        product?: { _id: string; name: string } | null;
      }
    | null
    | undefined,
  withPallet = true,
  crossWarehouseId?: string,
): Crumb[] {
  const root = useFGCrumb();
  return [
    root,
    ...(detail?.product
      ? [
          {
            label: detail.product.name,
            href: productPath(detail.product._id, crossWarehouseId),
          },
        ]
      : []),
    ...(detail?.pallet && withPallet
      ? [
          {
            label: detail.pallet.code,
            href: palletPath(detail.pallet._id, crossWarehouseId),
          },
        ]
      : []),
  ];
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
export function QR({
  value,
  label,
  small = false,
}: {
  value: string;
  label: string;
  small?: boolean;
}) {
  return (
    <div className="flex items-start gap-3">
      <QrCode
        value={value}
        label={label}
        size={small ? 56 : 104}
        padding={small ? 4 : 8}
        className="self-start"
      />
      <div className="min-w-0 self-center">
        <p className="font-medium break-words">{label}</p>
        <p className="mt-1 font-mono text-[10px] break-all text-muted">
          {value}
        </p>
      </div>
    </div>
  );
}
export function Steps({
  step,
  packing = false,
}: {
  step: 1 | 2;
  packing?: boolean;
}) {
  const { t } = useFGText();
  return (
    <ol
      aria-label={t("copy.creation-steps")}
      className="mb-6 flex flex-wrap gap-4 text-sm"
    >
      {[
        t("copy.product-details"),
        packing
          ? t("copy.packing-and-dimensions-afff76")
          : t("copy.measure-pallet"),
      ].map((label, i) => (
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
      ))}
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
export function useWriteError(storageFormat?: string) {
  const t = useTranslations("WriteError");
  return (code: string) =>
    unitCopy(resolveWriteError(code, t, "finishedGoods"), storageFormat);
}
export function useOperation(scope?: string, storageFormat?: string) {
  const describeError = useWriteError(storageFormat);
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
    describeError,
  });
  // Every finished-goods command must declare its recovery policy.
  const request: (key: string, policy: RequestIdentityPolicy) => string =
    operation.request;
  return { ...operation, request };
}
export { written } from "@/lib/convex/mutationOutcome";
export { useUnsavedWarning } from "@/hooks/useUnsavedWarning";
export const mmText = (n: number) => `${Number((n / 1000).toFixed(3))} m`;
