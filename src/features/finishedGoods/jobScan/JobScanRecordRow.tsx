"use client";

import {
  ClipboardList,
  ImageOff,
  MapPin,
  MoreVertical,
  Trash2,
  Pencil,
  Sparkles,
  Undo2,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { ActionMenu, type MenuAction } from "@/components/ui/ActionMenu";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { Link } from "@/i18n/navigation";
import { customerPath } from "@/lib/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";
import { useThumbhashBackground } from "./thumbhashPlaceholder";
import { useTicketPhotoUrl } from "./useTicketPhotoUrl";
import { useToPallets } from "./useToPallets";

type JobScanRecord = RefValue<typeof fgRefs.listJobScans>["items"][number];

export function JobScanRecordRow({
  record,
  warehouseId,
  canManage = false,
  canUpdate = canManage,
  canDelete = canManage,
  selected,
  disabled,
  actionable = true,
  onToggle,
  onChangeLocation,
  onDelete,
  onReturn,
  onEdit,
  onAssist,
  onCustomer,
  today,
}: {
  record: JobScanRecord;
  warehouseId: string;
  /** Default for canUpdate and canDelete. */
  canManage?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
  selected: boolean;
  disabled: boolean;
  /** False for a shipment past its return window: no selection, no Return. */
  actionable?: boolean;
  onToggle: () => void;
  onChangeLocation: (opener?: HTMLElement | null) => void;
  onDelete: () => void;
  /** A shipped row offers Return to stock instead of Delete. */
  onReturn?: () => void;
  onEdit: () => void;
  onAssist?: () => void;
  /** Shows what the linked customer asks for. */
  onCustomer?: () => void;
  /** The business date delivery dates are compared with, once known. */
  today?: string | undefined;
}) {
  const canSelect = actionable && (canUpdate || canDelete);
  const t = useTranslations("JobScan");
  const work = useTranslations("CustomerWork");
  const format = useFormatter();
  const photo = useTicketPhotoUrl({
    warehouseId,
    photoAssetId: record.photoAssetId,
  });
  const placeholder = useThumbhashBackground(record.photoThumbhash);
  const locationCode = record.locationCode ?? record.locationText;
  // A distinct name or original label adds information; an equal one repeats the code.
  const locationName =
    record.locationName || (record.mapped ? record.locationText : undefined);
  const { shippedAt } = record;
  const shipped = shippedAt !== undefined;
  const canRelocate = canUpdate && !shipped;
  const toPallets = useToPallets(record);
  const locationActionLabel = record.mapped
    ? t("changeLocationRecord", { job: record.factoryOrder })
    : t("setLocationRecord", { job: record.factoryOrder });
  const menu: MenuAction[] = [
    ...(canUpdate
      ? [
          {
            id: "edit",
            label: t("editRecord"),
            icon: Pencil,
            onSelect: onEdit,
          },
          ...(onAssist
            ? [
                {
                  id: "assist",
                  label: t("recordTools.aiEdit"),
                  icon: Sparkles,
                  onSelect: onAssist,
                },
              ]
            : []),
          ...(shipped
            ? []
            : [
                {
                  id: "location",
                  label: t("changeLocation"),
                  icon: MapPin,
                  onSelect: () => onChangeLocation(),
                },
                ...toPallets,
              ]),
        ]
      : []),
    ...(record.hasCustomer && onCustomer
      ? [
          {
            id: "customer",
            label: work("title"),
            icon: ClipboardList,
            onSelect: onCustomer,
          },
        ]
      : []),
  ];
  return (
    <li className="grid grid-cols-[1.5rem_2.75rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 py-3 sm:grid-cols-[1.5rem_3.5rem_minmax(0,1fr)_auto] sm:gap-x-3 lg:grid-cols-[1.5rem_3.5rem_minmax(0,1fr)_17rem_auto]">
      {canSelect && (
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
        {photo.src ? (
          <JobScanPhotoPreview
            src={photo.src}
            thumbSrc={photo.thumbSrc}
            thumbhash={record.photoThumbhash}
            onError={photo.onError}
            thumbnailClassName="h-16 w-11 rounded-lg sm:h-20 sm:w-14"
            width={44}
            height={64}
          />
        ) : photo.pending && placeholder ? (
          <div
            data-slot="photo-placeholder"
            className="h-16 w-11 rounded-lg bg-raised sm:h-20 sm:w-14"
            style={placeholder}
            aria-hidden="true"
          />
        ) : photo.pending ? (
          <Skeleton
            className="h-16 w-11 rounded-lg sm:h-20 sm:w-14"
            aria-hidden="true"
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
            canRelocate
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
          {canRelocate && (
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
        {shipped && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted sm:text-sm">
            <StatusBadge tone="neutral" label={t("statusShipped")} />
            {format.dateTime(shippedAt, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            {record.shipmentSiteName &&
              ` · ${t("shipmentSiteValue", { site: record.shipmentSiteName })}`}
            {record.shipmentRef &&
              ` · ${t("shipmentRefValue", { ref: record.shipmentRef })}`}
          </p>
        )}
        {!shipped && record.deliveryOn && today && (
          <DeliveryDate date={record.deliveryOn} today={today} />
        )}
      </div>
      {(menu.length > 0 || canDelete) && (
        <div className="col-start-4 row-start-1 flex items-center gap-0.5 lg:col-start-5">
          <ActionMenu actions={menu}>
            <IconButton
              variant="ghost"
              className="text-muted"
              label={t("recordActions", { job: record.factoryOrder })}
              disabled={disabled}
            >
              <MoreVertical aria-hidden="true" className="size-5" />
            </IconButton>
          </ActionMenu>
          {shipped
            ? canUpdate &&
              actionable &&
              onReturn && (
                <IconButton
                  variant="ghost"
                  className="text-link hover:bg-accent-surface"
                  label={t("returnRecord", { job: record.factoryOrder })}
                  disabled={disabled}
                  onClick={onReturn}
                >
                  <Undo2 aria-hidden="true" className="size-5" />
                </IconButton>
              )
            : canDelete && (
                <IconButton
                  variant="ghost"
                  className="text-danger hover:bg-danger-surface"
                  label={t("deleteRecord", {
                    job: record.factoryOrder,
                  })}
                  disabled={disabled}
                  onClick={onDelete}
                >
                  <Trash2 aria-hidden="true" className="size-5" />
                </IconButton>
              )}
        </div>
      )}
    </li>
  );
}

/** When the job must leave: only late and today stand out. */
function DeliveryDate({
  date,
  today,
}: {
  readonly date: string;
  readonly today: string;
}) {
  const t = useTranslations("JobScan.delivery");
  const text = useBusinessDateText()(date);
  if (date > today)
    return (
      <p className="text-xs text-muted sm:text-sm">{t("on", { date: text })}</p>
    );
  return (
    <p>
      <StatusBadge
        tone={date < today ? "danger" : "warning"}
        label={date < today ? t("late", { date: text }) : t("today")}
      />
    </p>
  );
}
