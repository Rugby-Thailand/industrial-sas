"use client";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { Trash2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import { Input } from "@/components/ui/input";
import { ScanCodeInput } from "@/components/ui/ScanCodeInput";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";
import { useTicketPhotoUrl } from "./useTicketPhotoUrl";
import {
  DETAIL_FIELDS,
  NUMBER_FIELDS,
  REQUIRED_FIELDS,
  ticketFieldMaxLength,
  ticketFieldError,
  type TicketDraft,
  type TicketField,
  type TicketCodeField,
} from "./ticketDraft";

function TicketInput({
  ticket,
  field,
  onChange,
  onScan,
  disabled,
  large = false,
}: {
  ticket: TicketDraft;
  field: TicketField;
  onChange: (field: TicketField, value: string) => void;
  onScan: (field: TicketCodeField, opener: HTMLButtonElement) => void;
  disabled: boolean;
  large?: boolean;
}) {
  const t = useTranslations("JobScan");
  const id = useId();
  const value = ticket.values[field] ?? "";
  const required = (REQUIRED_FIELDS as readonly string[]).includes(field);
  const codeField = required ? (field as TicketCodeField) : undefined;
  const issue = ticketFieldError(ticket);
  const errors = useTranslations("WriteError");
  const invalid = issue?.field === field;
  const inputProps = {
    value,
    "data-ticket-field": field,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      onChange(field, event.target.value),
    disabled: disabled || ticket.status === "reading",
    inputMode: NUMBER_FIELDS.has(field) ? ("decimal" as const) : undefined,
    autoComplete: "off",
    spellCheck: false,
    maxLength: ticketFieldMaxLength(field),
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
      error={
        invalid
          ? issue.code === "FIELD_INVALID"
            ? t("invalidQuantity")
            : errors(`FG_${issue.code}`)
          : undefined
      }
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

export interface TicketCardHandle {
  revealInvalidField(): HTMLElement | null;
}

export function TicketCard({
  ref,
  warehouseId,
  ticket,
  customerNameMismatch,
  index,
  onChange,
  onRemove,
  onRetryUpload,
  onOmitPhoto,
  onFormatChange,
  onScan,
  disabled = false,
  duplicate = false,
}: {
  ref?: Ref<TicketCardHandle>;
  warehouseId: string;
  ticket: TicketDraft;
  customerNameMismatch: boolean;
  index: number;
  onChange: (field: TicketField, value: string) => void;
  onRemove: () => void;
  onRetryUpload?: () => void;
  onOmitPhoto?: () => void;
  onFormatChange?: (format: NonNullable<TicketDraft["storageFormat"]>) => void;
  onScan: (field: TicketCodeField, opener: HTMLButtonElement) => void;
  disabled?: boolean;
  duplicate?: boolean;
}) {
  const t = useTranslations("JobScan");
  const formatter = useFormatter();
  const errors = useTranslations("WriteError");
  const issue = ticketFieldError(ticket);
  const card = useRef<HTMLLIElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailIssue =
    issue && DETAIL_FIELDS.some((field) => field === issue.field);
  useImperativeHandle(ref, () => ({
    revealInvalidField() {
      if (!issue) return null;
      if (detailIssue && !detailsOpen) flushSync(() => setDetailsOpen(true));
      return (
        card.current?.querySelector<HTMLElement>(
          `[data-ticket-field="${issue.field}"]`,
        ) ?? null
      );
    },
  }));
  const filled = DETAIL_FIELDS.filter((field) =>
    ticket.values[field]?.trim(),
  ).length;
  // An R2 photo keeps showing its local preview; its link is signed only if that fails.
  const image = useTicketPhotoUrl({
    warehouseId,
    previewUrl: ticket.previewUrl,
    photoAssetId: ticket.imageAssetId,
  });
  return (
    // The save blocker scrolls to and focuses this row by its key.
    <li
      ref={card}
      data-ticket-key={ticket.key}
      tabIndex={-1}
      className="scroll-mt-3 space-y-3 border-b border-border py-3 focus-ring"
    >
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-muted">#{index + 1}</span>
        <StatusBadge tone="muted" label={t(`source.${ticket.source}`)} />
        {ticket.status === "reading" && (
          <span className="flex items-center gap-1 text-sm text-pending">
            <Spinner className="size-4" aria-hidden="true" />
            {t("reading")}
          </span>
        )}
        <IconButton
          variant="ghost"
          className="ml-auto"
          label={`${t("remove")} #${index + 1}`}
          onClick={onRemove}
          disabled={disabled}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </IconButton>
      </div>
      {duplicate && (
        <p className="text-sm text-warning">{t("duplicateTickets")}</p>
      )}
      {issue && detailIssue && !detailsOpen && (
        <p role="alert" className="text-sm text-danger">
          {t(issue.field)}:{" "}
          {issue.code === "FIELD_INVALID"
            ? t("invalidQuantity")
            : errors(`FG_${issue.code}`)}
        </p>
      )}
      {ticket.uploadState && (
        <div className="space-y-2 text-sm" role="status">
          {ticket.uploadState === "stored" ? (
            t("photoStored")
          ) : ticket.uploadState === "uploading" ? (
            t("photoUploading")
          ) : ticket.uploadState === "omitted" ? (
            t("photoOmitted")
          ) : (
            <>
              <p>
                {ticket.uploadRetryAt
                  ? t("photoLimited", {
                      time: formatter.dateTime(ticket.uploadRetryAt, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        timeZoneName: "short",
                      }),
                    })
                  : ticket.previewUrl || ticket.uploadState === "failed"
                    ? t("uploadFailed")
                    : // Restored without its photo, or the photo expired.
                      t("photoLost")}
              </p>
              {ticket.uploadState === "failed" && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onRetryUpload}
                  disabled={disabled || ticket.status === "reading"}
                >
                  {t("retryPhoto")}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={onOmitPhoto}
                disabled={disabled || ticket.status === "reading"}
              >
                {t("omitPhoto")}
              </Button>
            </>
          )}
        </div>
      )}
      {ticket.notice && (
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
      <div className="flex flex-col gap-3 sm:flex-row">
        {image.src ? (
          <JobScanPhotoPreview
            src={image.src}
            thumbSrc={image.thumbSrc}
            onError={image.onError}
            thumbnailClassName="h-28 w-20 rounded-md border border-border"
            width={80}
            height={112}
            priority={index === 0}
          />
        ) : (
          image.pending && (
            <Skeleton
              className="h-28 w-20 shrink-0 rounded-md"
              aria-hidden="true"
            />
          )
        )}
        <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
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
      </div>
      <SelectControl
        label={t("storageFormat")}
        value={ticket.storageFormat ?? ""}
        options={(["PALLET", "BOX", "OTHER"] as const).map((value) => ({
          value,
          label: t(`format.${value}`),
        }))}
        onValueChange={(value) =>
          onFormatChange?.(value as NonNullable<TicketDraft["storageFormat"]>)
        }
        disabled={disabled || ticket.status === "reading"}
        placeholder={t("formatUnspecified")}
        emptyLabel={t("formatUnspecified")}
      />
      {customerNameMismatch && (
        <p className="text-sm text-warning">{t("customerNameMismatch")}</p>
      )}
      <CollapsibleSection
        open={detailsOpen}
        onToggle={setDetailsOpen}
        label={t("moreDetails")}
        badge={t("filledCount", { count: filled })}
        contentClassName="grid gap-2 sm:grid-cols-2"
      >
        {DETAIL_FIELDS.map((field) => (
          <TicketInput
            key={field}
            ticket={ticket}
            field={field}
            onChange={onChange}
            onScan={onScan}
            disabled={disabled}
          />
        ))}
      </CollapsibleSection>
    </li>
  );
}
