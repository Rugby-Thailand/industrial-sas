"use client";

import { memo, useRef, useState } from "react";
import { useBackDisclosure } from "@/hooks/useBackDisclosure";
import {
  Archive,
  ImageOff,
  RotateCcw,
  MapPin,
  MoreVertical,
  Trash2,
  Pencil,
  Sparkles,
  Link2,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useFormatter, useTranslations } from "next-intl";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { IconButton } from "@/components/ui/IconButton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Link } from "@/i18n/navigation";
import { customerPath } from "@/lib/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";

type JobScanRecord = RefValue<typeof fgRefs.listJobScans>["items"][number];

/**
 * Row handlers take the record, so a page can pass one stable set to every
 * row: with `memo`, selecting one record re-renders only that row.
 */
export type JobScanRowActions = {
  readonly toggle: (id: string) => void;
  readonly changeLocation: (id: string, opener?: HTMLElement | null) => void;
  readonly remove: (id: string) => void;
  readonly edit: (record: JobScanRecord) => void;
  readonly assist?: ((record: JobScanRecord) => void) | undefined;
  /** Archived view: the row is read-only; Restore returns it, Delete purges it. */
  readonly restore?: ((id: string) => void) | undefined;
  /** Open the explicit product/batch link for this ticket. */
  readonly link?: ((record: JobScanRecord) => void) | undefined;
};

export const JobScanRecordRow = memo(function JobScanRecordRow({
  record,
  canManage,
  selected,
  disabled,
  actions,
}: {
  record: JobScanRecord;
  canManage: boolean;
  selected: boolean;
  disabled: boolean;
  actions: JobScanRowActions;
}) {
  const onToggle = () => actions.toggle(record.id);
  const onChangeLocation = (opener?: HTMLElement | null) =>
    actions.changeLocation(record.id, opener);
  const onDelete = () => actions.remove(record.id);
  const onEdit = () => actions.edit(record);
  const { assist, restore, link } = actions;
  const onAssist = assist && (() => assist(record));
  const onRestore = restore && (() => restore(record.id));
  const onLink = link && (() => link(record));
  const archived = onRestore !== undefined;
  const t = useTranslations("JobScan");
  const format = useFormatter();
  // The row menu is a Back-owned foreground: native Back dismisses it before
  // leaving the ledger, and each item consumes that entry before its
  // successor (correction, AI edit or location Dialog) opens.
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useBackDisclosure(menuOpen, setMenuOpen);
  // Set while an item hands off: focus moves to the trigger explicitly so the
  // successor Dialog records a stable opener instead of the removed item.
  const handingOff = useRef(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  function handOff(open: () => void) {
    if (disabled) return;
    handingOff.current = true;
    menu.complete(() => {
      menuTrigger.current?.focus();
      open();
    });
  }
  const locationCode = record.locationCode ?? record.locationText;
  // A distinct name or original label adds information; an equal one repeats the code.
  const locationName =
    record.locationName || (record.mapped ? record.locationText : undefined);
  const locationActionLabel = record.mapped
    ? t("changeLocationRecord", { job: record.factoryOrder })
    : t("setLocationRecord", { job: record.factoryOrder });
  return (
    <li className="grid grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 py-3 sm:grid-cols-[1.5rem_3.5rem_minmax(0,1fr)_auto] sm:gap-x-3 lg:grid-cols-[1.5rem_3.5rem_minmax(0,1fr)_17rem_auto]">
      {canManage && (
        <label className="col-start-1 row-start-1 -mx-3 flex min-h-touch min-w-touch cursor-pointer items-start justify-center pt-2">
          <CheckboxControl
            className="size-6 accent-primary"
            aria-label={`${t("select")} ${record.factoryOrder}`}
            checked={selected}
            disabled={disabled}
            onChange={onToggle}
          />
        </label>
      )}
      <div className="col-start-2 row-start-1">
        {record.imageUrl ? (
          <JobScanPhotoPreview
            src={record.imageUrl}
            thumbnailClassName="h-16 w-11 rounded-lg object-cover sm:h-20 sm:w-14"
          />
        ) : (
          <div
            className="flex h-16 w-11 items-center justify-center rounded-lg bg-linear-to-br from-border-strong/50 via-border-strong/30 to-raised sm:h-20 sm:w-14"
            aria-label={t("noPhoto")}
            role="img"
          >
            <ImageOff className="size-5 text-muted/60" aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="col-start-3 row-start-1 min-w-0 space-y-1.5">
        <p className="font-mono text-base font-semibold break-all">
          {record.factoryOrder}
        </p>
        <p className="text-xs break-all text-muted sm:text-sm">
          {record.productBarcodeText}
        </p>
        {(record.partName || record.quantity !== undefined) && (
          <p
            className="truncate text-xs text-muted sm:text-sm"
            title={[
              record.partName,
              record.quantity !== undefined
                ? format.number(record.quantity)
                : undefined,
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            {record.partName}
            {record.quantity !== undefined &&
              ` · ${format.number(record.quantity)}`}
          </p>
        )}
        {record.customerId && record.customerName ? (
          <p className="truncate text-xs sm:text-sm">
            <Link
              href={customerPath(record.customerId)}
              className="text-link hover:underline"
            >
              {record.customerName}
              {record.customerCode ? ` (${record.customerCode})` : null}
            </Link>
          </p>
        ) : record.customer ? (
          <p className="truncate text-xs text-muted sm:text-sm">
            {record.customer}
          </p>
        ) : null}
      </div>
      <div className="col-span-3 col-start-2 row-start-2 min-w-0 space-y-1.5 lg:col-span-1 lg:col-start-4 lg:row-start-1">
        <div
          className={
            canManage
              ? "grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-2 rounded-lg bg-raised py-1.5 pr-1 pl-2.5"
              : "grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-2 rounded-lg bg-raised px-2.5 py-1.5"
          }
        >
          <MapPin className="size-4 shrink-0 text-link" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {locationCode && (
                <span className="font-mono text-sm font-semibold break-all">
                  {locationCode}
                </span>
              )}
              <StatusBadge
                tone={record.mapped ? "success" : "warning"}
                label={record.mapped ? t("statusMapped") : t("statusUnmapped")}
                icon={
                  <span className="block size-1.5 rounded-full bg-current" />
                }
              />
            </div>
            {locationName && locationName !== locationCode && (
              <p className="hidden text-xs text-muted lg:block">
                {locationName}
              </p>
            )}
            {record.buildingName && (
              <p className="text-xs text-muted">
                {record.buildingName}
                {record.floorNumber === undefined
                  ? ""
                  : ` · ${t("floorNumber", { number: record.floorNumber })}`}
              </p>
            )}
            {record.storageFormat && (
              <p className="text-xs text-muted">
                {t(`format.${record.storageFormat}`)}
              </p>
            )}
          </div>
          {canManage && !archived && (
            <IconButton
              variant="ghost"
              aria-haspopup="dialog"
              className="text-link hover:bg-accent-surface"
              label={locationActionLabel}
              disabled={disabled}
              onClick={(event) => onChangeLocation(event.currentTarget)}
            >
              <Pencil aria-hidden="true" className="size-4" />
            </IconButton>
          )}
        </div>
        <p className="text-xs text-muted sm:text-sm">
          {format.dateTime(record.createdAt, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
          {` · ${t(`source.${record.source}`)}`}
        </p>
        {record.link && (
          <p className="text-xs text-muted sm:text-sm">
            {t("link.linked", {
              target:
                [record.link.sku, record.link.lot]
                  .filter(Boolean)
                  .join(" · ") || t("link.unavailableTarget"),
            })}
          </p>
        )}
        {archived && record.archivedAt !== undefined && (
          <p className="text-xs text-warning sm:text-sm">
            {t("archivedAt", {
              date: format.dateTime(record.archivedAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
            {record.archivedByName ? ` · ${record.archivedByName}` : ""}
            {record.archiveReason ? ` · ${record.archiveReason}` : ""}
          </p>
        )}
      </div>
      {canManage && archived && (
        <div className="col-start-4 row-start-1 flex items-center gap-0.5 lg:col-start-5">
          <IconButton
            variant="ghost"
            className="text-link hover:bg-accent-surface"
            label={t("restoreRecord", { job: record.factoryOrder })}
            disabled={disabled}
            onClick={onRestore}
          >
            <RotateCcw aria-hidden="true" className="size-5" />
          </IconButton>
          <IconButton
            variant="ghost"
            className="text-danger hover:bg-danger-surface"
            label={t("purgeRecord", { job: record.factoryOrder })}
            disabled={disabled}
            onClick={onDelete}
          >
            <Trash2 aria-hidden="true" className="size-5" />
          </IconButton>
        </div>
      )}
      {canManage && !archived && (
        <div className="col-start-4 row-start-1 flex items-center gap-0.5 lg:col-start-5">
          <DropdownMenu.Root
            open={menuOpen}
            onOpenChange={(next) => {
              // A busy or picking ledger refuses to reopen the menu.
              if (next && disabled) return;
              menu.onOpenChange(next);
            }}
          >
            <DropdownMenu.Trigger asChild>
              {/* Never natively disabled: a closing Dialog returns focus here. */}
              <IconButton
                ref={menuTrigger}
                variant="ghost"
                className="text-muted aria-disabled:text-disabled"
                label={t("recordActions", {
                  job: record.factoryOrder,
                })}
                aria-disabled={disabled || undefined}
              >
                <MoreVertical aria-hidden="true" className="size-5" />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                onCloseAutoFocus={(event) => {
                  // A handoff focuses the trigger itself once Back is consumed.
                  if (handingOff.current) {
                    event.preventDefault();
                    handingOff.current = false;
                  }
                }}
                className="z-50 min-w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                <DropdownMenu.Item
                  disabled={disabled}
                  onSelect={(event) => {
                    event.preventDefault();
                    handOff(onEdit);
                  }}
                  className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised"
                >
                  <Pencil aria-hidden="true" className="size-4" />
                  {t("editRecord")}
                </DropdownMenu.Item>
                {onAssist && (
                  <DropdownMenu.Item
                    disabled={disabled}
                    onSelect={(event) => {
                      event.preventDefault();
                      handOff(() => onAssist());
                    }}
                    className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised"
                  >
                    <Sparkles
                      aria-hidden="true"
                      className="size-4 text-accent"
                    />
                    {t("recordTools.aiEdit")}
                  </DropdownMenu.Item>
                )}
                {onLink && (
                  <DropdownMenu.Item
                    disabled={disabled}
                    onSelect={(event) => {
                      event.preventDefault();
                      handOff(onLink);
                    }}
                    className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised"
                  >
                    <Link2 aria-hidden="true" className="size-4" />
                    {t("link.menu")}
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item
                  disabled={disabled}
                  onSelect={(event) => {
                    event.preventDefault();
                    handOff(() => onChangeLocation(menuTrigger.current));
                  }}
                  className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised"
                >
                  <MapPin aria-hidden="true" className="size-4" />
                  {t("changeLocation")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <IconButton
            variant="ghost"
            className="text-muted hover:bg-raised"
            label={t("archiveRecord", {
              job: record.factoryOrder,
            })}
            disabled={disabled}
            onClick={onDelete}
          >
            <Archive aria-hidden="true" className="size-5" />
          </IconButton>
        </div>
      )}
    </li>
  );
});
