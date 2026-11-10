"use client";

import { Fragment, useRef, type ReactNode } from "react";
import { MapPin, MoreVertical, Trash2, Pencil } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useFormatter, useTranslations } from "next-intl";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { RefValue } from "@/lib/convex/clientRef";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";

type JobScanRecord = RefValue<typeof fgRefs.listJobScans>["items"][number];

export function JobScanRecordRow({
  record,
  canManage,
  selected,
  disabled,
  onToggle,
  onChangeLocation,
  onDelete,
  onEdit,
  showStatus = true,
}: {
  record: JobScanRecord;
  canManage: boolean;
  selected: boolean;
  disabled: boolean;
  onToggle: () => void;
  onChangeLocation: () => void;
  onDelete: () => void;
  onEdit: () => void;
  /** Hidden when the active filter already states every row's status. */
  showStatus?: boolean;
}) {
  const t = useTranslations("JobScan");
  const format = useFormatter();
  const changingLocation = useRef(false);
  const actionTrigger = useRef<HTMLButtonElement>(null);
  const afterMenuClose = useRef<(() => void) | null>(null);
  const locationCode = record.locationCode ?? record.locationText;
  // A distinct name or original label adds information; an equal one repeats the code.
  const locationName =
    record.locationName || (record.mapped ? record.locationText : undefined);
  return (
    <li
      className={cn(
        "grid items-start gap-x-3 gap-y-1 py-3",
        record.imageUrl
          ? "grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_auto] sm:grid-cols-[1.5rem_3.5rem_minmax(0,1fr)_auto] lg:grid-cols-[1.5rem_3.5rem_minmax(0,24rem)_minmax(0,1fr)_3rem]"
          : "grid-cols-[1.5rem_minmax(0,1fr)_auto] lg:grid-cols-[1.5rem_minmax(0,24rem)_minmax(0,1fr)_3rem]",
      )}
    >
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
      {record.imageUrl && (
        <div className="col-start-2 row-start-1">
          <JobScanPhotoPreview
            src={record.imageUrl}
            thumbnailClassName="h-16 w-11 rounded-lg object-cover sm:h-20 sm:w-14"
          />
        </div>
      )}
      <div
        className={cn(
          "row-start-1 min-w-0 space-y-1",
          record.imageUrl ? "col-start-3" : "col-start-2",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="font-mono text-base font-semibold break-all slashed-zero">
            {record.factoryOrder}
          </p>
          {showStatus && (
            <StatusBadge
              tone={record.mapped ? "success" : "warning"}
              label={record.mapped ? t("mapped") : t("unmapped")}
              icon={<span className="block size-1.5 rounded-full bg-current" />}
            />
          )}
        </div>
        <p className="font-mono text-sm break-all text-muted slashed-zero">
          <span className="sr-only">{t("productBarcodeText")}: </span>
          {record.productBarcodeText}
        </p>
        {record.partName && (
          <p className="text-sm break-words text-muted">{record.partName}</p>
        )}
        <p className="text-sm tabular-nums">
          <Segments
            items={[
              <>
                <span className="text-muted">{t("quantity")}</span>{" "}
                {record.quantity === undefined
                  ? t("quantityNotEntered")
                  : format.number(record.quantity)}
              </>,
              record.storageFormat && (
                <span className="text-muted">
                  {t(`format.${record.storageFormat}`)}
                </span>
              ),
            ]}
          />
        </p>
      </div>
      <div
        className={cn(
          "col-start-2 row-start-2 min-w-0 space-y-1 lg:col-span-1 lg:row-start-1",
          record.imageUrl
            ? "col-span-3 lg:col-start-4"
            : "col-span-2 lg:col-start-3",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {/* A fixed desktop width lines up every row's Set location action. */}
          <span className="flex min-w-0 items-center gap-2 lg:w-64">
            <MapPin className="size-5 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0">
              {!record.mapped && (
                <span className="text-sm text-muted">{t("recordedAs")} </span>
              )}
              <span
                className={cn(
                  "font-semibold break-words",
                  record.mapped && "font-mono slashed-zero",
                )}
              >
                {locationCode}
              </span>
            </span>
          </span>
          {canManage && !record.mapped && (
            <Button
              variant="outline"
              className="min-h-12"
              disabled={disabled}
              onClick={onChangeLocation}
              aria-label={`${t("setRecordLocation")} · ${record.factoryOrder}`}
            >
              <MapPin className="size-4" aria-hidden="true" />
              {t("setRecordLocation")}
            </Button>
          )}
        </div>
        {(record.buildingName ||
          (locationName && locationName !== locationCode)) && (
          <p className="pl-7 text-sm leading-5 break-words text-muted">
            {[
              record.buildingName,
              record.floorNumber === undefined
                ? undefined
                : t("floorNumber", { number: record.floorNumber }).replace(
                    " ",
                    "\u00a0",
                  ),
              locationName !== locationCode ? locationName : undefined,
            ]
              .filter((segment): segment is string => Boolean(segment))
              // Keep a short trailing token ("ชั้น 1", "Zone A") on the word before it.
              .map((segment) => segment.replace(/ (\S{1,3})$/, "\u00a0$1"))
              .map((segment, index) => (
                <span key={index}>
                  {index > 0 && (
                    <>
                      <span aria-hidden="true">{"\u00a0· "}</span>
                      <span className="sr-only">{", "}</span>
                    </>
                  )}
                  <span className="whitespace-nowrap">{segment}</span>
                </span>
              ))}
          </p>
        )}
        <p className="pl-7 text-xs text-muted">
          <Segments
            items={[
              format.dateTime(record.createdAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
              t(`source.${record.source}`),
            ]}
          />
        </p>
      </div>
      {canManage && (
        <div
          className={cn(
            "row-start-1 flex items-center gap-0.5",
            record.imageUrl
              ? "col-start-4 lg:col-start-5"
              : "col-start-3 lg:col-start-4",
          )}
        >
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <IconButton
                variant="ghost"
                className="text-muted"
                ref={actionTrigger}
                label={t("recordActions", {
                  job: record.factoryOrder,
                })}
                disabled={disabled}
              >
                <MoreVertical aria-hidden="true" className="size-5" />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                onCloseAutoFocus={(event) => {
                  if (afterMenuClose.current) {
                    event.preventDefault();
                    const action = afterMenuClose.current;
                    afterMenuClose.current = null;
                    actionTrigger.current?.focus();
                    action();
                  } else if (changingLocation.current) {
                    event.preventDefault();
                    changingLocation.current = false;
                  }
                }}
                className="z-50 min-w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                <DropdownMenu.Item
                  onSelect={() => {
                    afterMenuClose.current = onEdit;
                  }}
                  className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised"
                >
                  <Pencil aria-hidden="true" className="size-4" />
                  {t("editRecord")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => {
                    changingLocation.current = true;
                    onChangeLocation();
                  }}
                  className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised"
                >
                  <MapPin aria-hidden="true" className="size-4" />
                  {t("changeLocation")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => {
                    // Wait for the menu focus trap to close, then open from its stable trigger.
                    afterMenuClose.current = onDelete;
                  }}
                  className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm text-danger outline-none data-highlighted:bg-danger-surface"
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  {t("deleteRecord", { job: record.factoryOrder })}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      )}
    </li>
  );
}

/** Joins short values with " · ", breaking lines only between values. */
function Segments({ items }: { items: readonly ReactNode[] }) {
  return items
    .filter(
      (item) =>
        item !== undefined && item !== null && item !== false && item !== "",
    )
    .map((item, index) => (
      <Fragment key={index}>
        {index > 0 && " · "}
        <span className="whitespace-nowrap">{item}</span>
      </Fragment>
    ));
}
