"use client";

import { Spinner } from "@/components/ui/spinner";

import { useId } from "react";
import { Check, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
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
  TICKET_CODE_LIMITS,
  hasInvalidQuantity,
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
  onScan: (field: TicketCodeField) => void;
  disabled: boolean;
  large?: boolean;
}) {
  const t = useTranslations("JobScan");
  const id = useId();
  const value = ticket.values[field] ?? "";
  const required = (REQUIRED_FIELDS as readonly string[]).includes(field);
  const codeField = required ? (field as TicketCodeField) : undefined;
  const missing =
    required &&
    !value.trim() &&
    REQUIRED_FIELDS.some((name) => ticket.values[name]?.trim());
  const inputProps = {
    value,
    "aria-invalid": missing ? (true as const) : undefined,
    "data-ticket-field": field,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      onChange(field, event.target.value),
    disabled: disabled || ticket.status === "reading",
    inputMode: NUMBER_FIELDS.has(field) ? ("decimal" as const) : undefined,
    autoComplete: "off",
    spellCheck: false,
    maxLength: codeField ? TICKET_CODE_LIMITS[codeField] : 200,
    className: cn(
      large && "min-h-12 font-mono text-base font-semibold slashed-zero",
      ticket.aiFields.includes(field) && "border-warning bg-warning-surface",
      missing && "border-warning aria-invalid:border-warning",
    ),
  };
  return (
    <FormField
      id={id}
      label={t(field)}
      required={required}
      hint={
        missing ? (
          <span className="text-warning">
            {t("requiredTicketField", { field: t(field) })}
          </span>
        ) : undefined
      }
      className="gap-1"
      labelClassName="text-sm font-medium"
    >
      {(control) =>
        codeField ? (
          <ScanCodeInput
            {...control}
            {...inputProps}
            scanDialog
            scanLabel={t("scanField", { field: t(field) })}
            onScan={() => onScan(codeField)}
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
  index,
  onChange,
  onRemove,
  onFormatChange,
  onScan,
  disabled = false,
  duplicate = false,
}: {
  ticket: TicketDraft;
  index: number;
  onChange: (field: TicketField, value: string) => void;
  onRemove: () => void;
  onFormatChange?: (format: NonNullable<TicketDraft["storageFormat"]>) => void;
  onScan: (field: TicketCodeField) => void;
  disabled?: boolean;
  duplicate?: boolean;
}) {
  const t = useTranslations("JobScan");
  const filled = DETAIL_FIELDS.filter((field) =>
    ticket.values[field]?.trim(),
  ).length;
  const formatId = useId();
  const image = ticket.imageUrl ?? ticket.previewUrl;
  const codesPresent = REQUIRED_FIELDS.filter((field) =>
    ticket.values[field]?.trim(),
  ).length;
  return (
    // The save blocker scrolls to and focuses this row by its key.
    <li
      data-ticket-key={ticket.key}
      tabIndex={-1}
      className="relative scroll-mt-3 space-y-2 rounded-xl border border-border p-3 focus-ring focus-within:border-ring"
    >
      <div className="flex min-h-6 flex-wrap items-center gap-2 pr-12">
        <span className="text-base font-semibold">#{index + 1}</span>
        <StatusBadge
          tone={
            codesPresent === REQUIRED_FIELDS.length
              ? "success"
              : codesPresent > 0
                ? "warning"
                : "muted"
          }
          icon={
            codesPresent === REQUIRED_FIELDS.length ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : undefined
          }
          label={t("ticketCodeProgress", {
            count: codesPresent,
            total: REQUIRED_FIELDS.length,
          })}
        />
        {ticket.status === "reading" && (
          <span className="flex items-center gap-1 text-sm text-pending">
            <Spinner className="size-4" aria-hidden="true" />
            {t("reading")}
          </span>
        )}
        <IconButton
          variant="ghost"
          className="absolute top-2 right-2"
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
      {hasInvalidQuantity(ticket) && (
        <p role="alert" className="text-sm text-danger">
          {t("invalidQuantity")}
        </p>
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
        {image && (
          <JobScanPhotoPreview
            src={image}
            thumbnailClassName="h-28 w-20 rounded-md border border-border object-cover"
          />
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
      <FormField
        id={formatId}
        label={t("storageFormat")}
        labelClassName="text-sm font-medium"
      >
        {(control) => (
          <SelectControl
            id={control.id}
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
        )}
      </FormField>
      <CollapsibleSection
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
      <p className="text-xs text-muted">
        {t("ticketSource", { source: t(`source.${ticket.source}`) })}
      </p>
    </li>
  );
}
