"use client";

import { Spinner } from "@/components/ui/spinner";

import { useId, useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import { Input } from "@/components/ui/input";
import { ScanCodeInput } from "@/components/ui/ScanCodeInput";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { cn } from "@/lib/utils";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";
import {
  DETAIL_FIELDS,
  NUMBER_FIELDS,
  REQUIRED_FIELDS,
  ticketFieldMaxLength,
  ticketFieldError,
  ticketFieldErrors,
  type TicketDraft,
  type TicketField,
  type TicketCodeField,
} from "./ticketDraft";

function TicketInput({
  ticket,
  field,
  onChange,
  onScan,
  onFocus,
  disabled,
  large = false,
}: {
  ticket: TicketDraft;
  field: TicketField;
  onChange: (field: TicketField, value: string) => void;
  onScan: (field: TicketCodeField, opener: HTMLButtonElement) => void;
  onFocus?: () => void;
  disabled: boolean;
  large?: boolean;
}) {
  const t = useTranslations("JobScan");
  const id = useId();
  const value = ticket.values[field] ?? "";
  const required = (REQUIRED_FIELDS as readonly string[]).includes(field);
  const codeField = required ? (field as TicketCodeField) : undefined;
  const invalid = ticketFieldErrors(ticket).some(
    (issue) => issue.field === field,
  );
  const provenance =
    ticket.imageUrl || ticket.previewUrl
      ? ticket.status === "reading"
        ? undefined
        : !value.trim()
          ? t("fieldAbsent")
          : ticket.aiFields.includes(field)
            ? t("fieldExtracted")
            : ticket.confirmedFields?.includes(field)
              ? t("fieldReviewed")
              : undefined
      : undefined;
  const inputProps = {
    value,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      onChange(field, event.target.value),
    onFocus,
    disabled: disabled || ticket.status === "reading",
    inputMode: NUMBER_FIELDS.has(field) ? ("decimal" as const) : undefined,
    autoComplete: "off",
    spellCheck: false,
    maxLength: ticketFieldMaxLength(field),
    "data-ticket-field": field,
    "aria-invalid": invalid || (required && !value.trim()) ? true : undefined,
    className: cn(
      large && "min-h-12 font-mono text-base font-semibold",
      ticket.aiFields.includes(field) && "border-warning bg-warning-surface",
    ),
  };
  return (
    <FormField
      id={id}
      label={t(field)}
      required={required}
      hint={provenance}
      className="gap-1"
      labelClassName="text-xs text-muted"
    >
      {(control) =>
        codeField ? (
          <ScanCodeInput
            {...control}
            {...inputProps}
            scanDialog
            scanLabel={t("scanField", { field: t(field) })}
            onScan={(event) => onScan(codeField, event.currentTarget)}
          />
        ) : (
          <Input {...control} {...inputProps} />
        )
      }
    </FormField>
  );
}

export function TicketCard({
  ticket,
  customerNameMismatch,
  index,
  onChange,
  onRemove,
  onFormatChange,
  onScan,
  expanded,
  onToggle,
  disabled = false,
  duplicate = false,
  onRetryReading,
  onRetryAttachment,
  onAttachPhoto,
}: {
  ticket: TicketDraft;
  customerNameMismatch: boolean;
  index: number;
  onChange: (field: TicketField, value: string) => void;
  onRemove: () => void;
  onFormatChange?: (format: NonNullable<TicketDraft["storageFormat"]>) => void;
  onScan: (field: TicketCodeField, opener: HTMLButtonElement) => void;
  expanded: boolean;
  onToggle: () => void;
  disabled?: boolean;
  duplicate?: boolean;
  onRetryReading?: () => void;
  onRetryAttachment?: () => void;
  /** Attach an evidence photo to this ticket, keeping its fields. */
  onAttachPhoto?: (file: File) => void;
}) {
  const t = useTranslations("JobScan");
  const errors = useTranslations("WriteError");
  // Stage-specific recovery replaces the single combined failure notice.
  const staged = Boolean(ticket.reading || ticket.attachment);
  const editorId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const issue = ticketFieldError(ticket);
  const filled = DETAIL_FIELDS.filter((field) =>
    ticket.values[field]?.trim(),
  ).length;
  const image = ticket.imageUrl ?? ticket.previewUrl;
  const openDetails =
    detailsOpen ||
    ticketFieldErrors(ticket).some(({ field }) =>
      (DETAIL_FIELDS as readonly string[]).includes(field),
    );
  const { factoryOrder, productBarcodeText, quantity } = ticket.values;
  return (
    <li
      data-ticket-key={ticket.key}
      tabIndex={-1}
      className="scroll-mt-3 space-y-3 border-b border-border py-3 focus-ring"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="font-semibold text-muted">#{index + 1}</span>
            {factoryOrder && (
              <span className="font-mono font-semibold wrap-anywhere">
                {factoryOrder}
              </span>
            )}
            {productBarcodeText && (
              <span className="font-mono wrap-anywhere">
                {productBarcodeText}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {ticket.storageFormat && (
              <span>{t(`format.${ticket.storageFormat}`)}</span>
            )}
            {quantity && (
              <span className="wrap-anywhere">
                {t("ticketSummaryQuantity", { quantity })}
              </span>
            )}
            {expanded && (
              <StatusBadge tone="muted" label={t(`source.${ticket.source}`)} />
            )}
            {ticket.status === "reading" && (
              <span className="flex items-center gap-1 text-sm text-pending">
                <Spinner className="size-4" aria-hidden="true" />
                {t("reading")}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 px-2"
            aria-label={t(expanded ? "closeTicketEditor" : "editTicket", {
              number: index + 1,
            })}
            aria-controls={editorId}
            aria-expanded={expanded}
            onClick={onToggle}
            disabled={disabled}
          >
            {t(expanded ? "collapseTicketShort" : "editTicketShort")}
          </Button>
          <IconButton
            variant="ghost"
            label={`${t("remove")} #${index + 1}`}
            onClick={onRemove}
            disabled={disabled}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {duplicate && (
        <p className="text-sm text-warning">{t("duplicateTickets")}</p>
      )}
      {issue && (
        <p role="alert" className="text-sm text-danger">
          {t(issue.field)}:{" "}
          {issue.code === "FIELD_INVALID"
            ? t("invalidQuantity")
            : errors(`FG_${issue.code}`)}
        </p>
      )}
      {staged && (
        <ul className="space-y-1 text-xs">
          {ticket.reading && (
            <StageStatus
              tone={ticket.reading === "retrying" ? "pending" : "danger"}
              label={
                ticket.reading === "retrying"
                  ? t("stage.readingAgain")
                  : t(
                      ticket.reading === "rateLimited"
                        ? "aiRateLimited"
                        : "aiFailed",
                    )
              }
              {...(ticket.reading !== "retrying" &&
              ticket.retryable?.reading &&
              onRetryReading
                ? { action: t("stage.retryReading"), onAction: onRetryReading }
                : {})}
              disabled={disabled}
            />
          )}
          {ticket.attachment && (
            <StageStatus
              tone={ticket.attachment === "retrying" ? "pending" : "danger"}
              label={
                ticket.attachment === "retrying"
                  ? t("stage.storingAgain")
                  : t("uploadFailed")
              }
              {...(ticket.attachment !== "retrying" &&
              ticket.retryable?.attachment &&
              onRetryAttachment
                ? {
                    action: t("stage.retryAttachment"),
                    onAction: onRetryAttachment,
                  }
                : {})}
              disabled={disabled}
            />
          )}
          {ticket.reading && ticket.retryable?.reading && (
            <li className="text-muted">{t("stage.editsKept")}</li>
          )}
        </ul>
      )}
      {onAttachPhoto &&
        (ticket.notice === "photoReselect" ||
          (ticket.attachment === "failed" &&
            !ticket.retryable?.attachment)) && (
          <label className="inline-flex min-h-touch cursor-pointer items-center gap-2 rounded-md border border-input bg-surface px-3 text-sm font-semibold hover:bg-raised has-disabled:cursor-not-allowed has-disabled:text-disabled dense:min-h-control">
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              disabled={disabled}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) onAttachPhoto(file);
              }}
            />
            {t("attachPhoto", { number: index + 1 })}
          </label>
        )}
      {ticket.notice && !staged && (
        <p
          className={cn(
            "rounded-md px-2 py-1 text-xs",
            ticket.notice === "aiFilled" || ticket.notice === "aiMock"
              ? "bg-warning-surface text-warning"
              : "bg-danger-surface text-danger",
          )}
        >
          {t(ticket.notice)}
        </p>
      )}
      {customerNameMismatch && (
        <p className="text-sm text-warning">{t("customerNameMismatch")}</p>
      )}
      <div id={editorId} hidden={!expanded}>
        {expanded && (
          <div className="flex flex-col items-start gap-3 md:flex-row">
            {image && (
              <details open className="w-full min-w-0 md:w-1/3">
                <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-link">
                  {t("sourcePhoto")}
                </summary>
                <JobScanPhotoPreview
                  src={image}
                  triggerClassName="block w-full"
                  thumbnailClassName="max-h-[min(24dvh,10rem)] w-full rounded-md border border-border bg-raised object-contain md:max-h-60"
                />
              </details>
            )}
            <div className="w-full min-w-0 flex-1 space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                {REQUIRED_FIELDS.map((field) => (
                  <TicketInput
                    key={field}
                    ticket={ticket}
                    field={field}
                    onChange={onChange}
                    onScan={onScan}
                    disabled={disabled}
                    large
                  />
                ))}
              </div>
              <SelectControl
                label={t("storageFormat")}
                value={ticket.storageFormat ?? ""}
                options={(["PALLET", "BOX", "OTHER"] as const).map((value) => ({
                  value,
                  label: t(`format.${value}`),
                }))}
                onValueChange={(value) =>
                  onFormatChange?.(
                    value as NonNullable<TicketDraft["storageFormat"]>,
                  )
                }
                disabled={disabled || ticket.status === "reading"}
                placeholder={t("formatUnspecified")}
                emptyLabel={t("formatUnspecified")}
              />
              <CollapsibleSection
                label={t("moreDetails")}
                badge={t("filledCount", { count: filled })}
                open={openDetails}
                onToggle={setDetailsOpen}
                contentClassName="grid gap-2 sm:grid-cols-2"
              >
                {DETAIL_FIELDS.map((field) => (
                  <TicketInput
                    key={field}
                    ticket={ticket}
                    field={field}
                    onChange={onChange}
                    onScan={onScan}
                    onFocus={() => setDetailsOpen(true)}
                    disabled={disabled}
                  />
                ))}
              </CollapsibleSection>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

function StageStatus({
  tone,
  label,
  action,
  onAction,
  disabled,
}: {
  readonly tone: "pending" | "danger";
  readonly label: string;
  readonly action?: string;
  readonly onAction?: () => void;
  readonly disabled: boolean;
}) {
  return (
    <li
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2 py-1",
        tone === "danger"
          ? "bg-danger-surface text-danger"
          : "bg-pending-surface text-pending",
      )}
    >
      {tone === "pending" && (
        <Spinner className="size-3.5" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1">{label}</span>
      {action && onAction && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onAction}
        >
          {action}
        </Button>
      )}
    </li>
  );
}
