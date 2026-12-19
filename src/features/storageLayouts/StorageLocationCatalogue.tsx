"use client";
import {
  type LocationCatalogueState,
  OCCUPANCY_FILTERS,
  useLocationCatalogueState,
} from "./useLocationCatalogueState";

import { NamedLocationCatalogue } from "./NamedLocationCatalogue";
import { useId, useSyncExternalStore, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/nextjs";
import { FilterRadios } from "@/components/system/FilterRadios";
import { QueryGate } from "@/components/system/QueryGate";
import { CursorPagination } from "@/components/system/CursorPagination";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useKeptResult } from "@/hooks/useKeptResult";
import {
  useDebouncedSearch,
  useScanContinuation,
} from "@/hooks/useScanContinuation";
import { useQuery } from "@/lib/convex/react";
import { useLocale, useTranslations } from "next-intl";
import {
  LayoutGrid,
  Table2,
  Pencil,
  QrCode,
  ExternalLink,
  Plus,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { clientRef, type RefValue } from "@/lib/convex/clientRef";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { Link } from "@/i18n/navigation";
import {
  ROUTES,
  storageBuildingPath,
  storageFloorPath,
} from "@/lib/navigation";
import { useCan } from "@/hooks/useCan";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { scopeKey } from "@/lib/browser/scope";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DataGate } from "@/components/system/DataGate";
import { ClearFilterButton } from "@/components/system/FilterActions";
import {
  StorageCatalogueDimension,
  StorageCatalogueSearch,
  StorageCatalogueStatuses,
} from "./StorageCatalogueFilterControls";
import type { StorageLayoutStatus } from "@/lib/convex/storageLayoutApi";
import { QrDialog } from "@/features/storageKit/QrDialog";
import { WarehouseLocationLookup } from "@/features/finishedGoods/jobScan/WarehouseLocationLookup";
import { LocationScannedTickets } from "./LocationScannedTickets";

const locationDetailRef = clientRef(
  api.storageLayouts.locationCatalogue.detail,
);
const locationPageRef = clientRef(api.storageLayouts.locationCatalogue.page);
const locationOptionsRef = clientRef(
  api.storageLayouts.locationCatalogue.options,
);
type Row = RefValue<typeof locationPageRef>["page"][number];
export type CatalogueFilters = {
  search: string;
  status: StorageLayoutStatus | "ALL";
  onSearchChange: (value: string) => void;
  onStatusChange: (value: StorageLayoutStatus | "ALL") => void;
};
/**
 * The catalogue's one create action. It sits to the right of, and outside,
 * the active view's search field; the visible label is short while the
 * accessible name keeps the full "New building" wording.
 */
export function NewBuildingAction() {
  const t = useTranslations("StorageLayouts");
  // Only members with Buildings Create are offered a create form; the server also refuses (E3.2).
  if (!useCan("buildings", "create")) return null;
  return (
    <Button asChild className="shrink-0">
      <Link
        href={`${ROUTES.storageLayouts}/new`}
        aria-label={t("newBuilding")}
        data-testid="new-building-action"
      >
        <Plus aria-hidden="true" className="size-4" />
        {t("newBuildingShort")}
      </Link>
    </Button>
  );
}

export function StorageLocationsCatalogue() {
  const t = useTranslations("StorageLayouts");
  return (
    <QueryGate scope="WAREHOUSE" loadingLabel={t("storageLocations")}>
      {(warehouseId) => <StorageLocationCatalogue warehouseId={warehouseId} />}
    </QueryGate>
  );
}

export function StorageLocationCatalogue({
  warehouseId,
  children,
  buildingsEntry = false,
}: {
  warehouseId: string;
  buildingsEntry?: boolean;
  children?: ((filters: CatalogueFilters) => ReactNode) | undefined;
}) {
  const { userId, orgId } = useAuth();
  const ready = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const actorKey = `${orgId ?? "null"}:${userId ?? "anonymous"}`;
  return ready ? (
    <LocationCatalogueContent
      key={`${warehouseId}:${actorKey}`}
      warehouseId={warehouseId}
      buildingsEntry={buildingsEntry}
    >
      {children}
    </LocationCatalogueContent>
  ) : null;
}
function LocationCatalogueContent({
  warehouseId,
  children,
  buildingsEntry,
}: {
  warehouseId: string;
  buildingsEntry: boolean;
  children?: ((filters: CatalogueFilters) => ReactNode) | undefined;
}) {
  const th = useLocale() === "th";
  const tr = (en: string, thai: string) => (th ? thai : en);
  const t = useTranslations("StorageLayouts");
  const { navigationPermissions, permissionsReady } = useWorkspace();
  const canEdit =
    permissionsReady &&
    navigationPermissions.includes("masterData.storageLayout.manage");
  const { userId, orgId } = useAuth();
  const persistenceOrganization = orgId ?? "null";
  const persistenceUser = userId ?? "anonymous";
  const key = scopeKey({
    feature: children ? "storage-location-view" : "storage-location-list",
    organizationId: persistenceOrganization,
    userId: persistenceUser,
    warehouseId,
  });
  const { state: prefs, update: change } = useLocationCatalogueState(
    key,
    !children ? "locations" : buildingsEntry ? "buildings" : "legacy",
  );
  const showLocations = !children || prefs.view === "table";
  const occupancy = prefs.occupancy ?? "ALL";
  const [qr, setQr] = useState<Row | null>(null);
  const settled = useDebouncedSearch(prefs.search);
  const criteria = {
    warehouseId,
    search: settled,
    status: prefs.status,
    building: prefs.building,
    floor: prefs.floor,
    occupancy,
    zoneId: prefs.selection?.zoneId,
    supportPositionId: prefs.selection?.supportPositionId,
  };
  const listScope = scopeKey({
    feature: "storage-location-catalogue",
    organizationId: persistenceOrganization,
    userId: persistenceUser,
    warehouseId,
  });
  const paging = useCursorPagination({ scope: listScope, criteria });
  const scan = useScanContinuation(
    JSON.stringify([criteria, paging.cursor, paging.pageSize]),
  );
  const outcome = useQuery(
    locationPageRef,
    showLocations && prefs.search === settled
      ? {
          warehouseId,
          search: settled,
          ...(prefs.status !== "ALL" ? { status: prefs.status } : {}),
          ...(prefs.building !== "ALL" ? { buildingId: prefs.building } : {}),
          ...(prefs.floor !== "ALL"
            ? { floorNumber: Number(prefs.floor) }
            : {}),
          ...(occupancy !== "ALL" ? { occupancy } : {}),
          ...(prefs.selection?.zoneId
            ? { zoneId: prefs.selection.zoneId }
            : {}),
          ...(prefs.selection?.supportPositionId
            ? { supportPositionId: prefs.selection.supportPositionId }
            : {}),
          pageSize: paging.pageSize,
          ...(paging.cursor ? { cursor: paging.cursor } : {}),
          ...(scan.cursor ? { scanCursor: scan.cursor } : {}),
        }
      : "skip",
  );
  const [optionCursor, setOptionCursor] = useState<string>();
  const [previousOptions, setPreviousOptions] = useState<
    RefValue<typeof locationOptionsRef>["page"]
  >([]);
  const choices = useQuery(
    locationOptionsRef,
    showLocations
      ? { warehouseId, ...(optionCursor ? { cursor: optionCursor } : {}) }
      : "skip",
  );
  const allOptions = [
    ...new Map(
      [...previousOptions, ...(choices?.ok ? choices.value.page : [])].map(
        (row) => [row.buildingId, row],
      ),
    ).values(),
  ];
  const resetScope = JSON.stringify(criteria);
  useCatalogueSync({
    outcome,
    continuation: scan,
    paging,
    resetKey: resetScope,
    hasRows: (value) => Boolean(value.page?.length),
  });
  const live =
    outcome?.ok && outcome.value.status === "ready" ? outcome.value : undefined;
  // While a search, filter or page loads, the last page stays dimmed.
  const kept = useKeptResult(
    live,
    !showLocations || outcome?.ok === false ? null : listScope,
    JSON.stringify([
      { ...criteria, search: prefs.search },
      paging.cursor ?? null,
      paging.pageSize,
    ]),
  );
  const shown = kept.data?.page ?? [];
  const buildings = allOptions.map((r) => ({
    value: r.buildingId,
    label: `${r.buildingCode} · ${r.buildingName}`,
  }));
  const floors = [
    ...new Set(
      allOptions
        .filter(
          (r) => prefs.building === "ALL" || r.buildingId === prefs.building,
        )
        .flatMap((r) => Array.from({ length: r.floorCount }, (_, i) => i + 1)),
    ),
  ].sort((a, b) => a - b);
  const statusName = (s: string) =>
    s === "ACTIVE"
      ? tr("Active", "ใช้งานอยู่")
      : s === "DRAFT"
        ? tr("Draft", "ฉบับร่าง")
        : tr("Archived", "เก็บถาวร");
  const statusId = useId();
  const occupancyId = useId();
  const searchId = useId();
  const lookupId = useId();
  const occupancyLabels = [
    t("allOccupancy"),
    t("occupiedLocations"),
    t("reservedLocations"),
    t("emptyLocations"),
  ];
  const filterCount =
    Number(prefs.status !== "ALL") +
    Number(prefs.building !== "ALL") +
    Number(prefs.floor !== "ALL") +
    Number(occupancy !== "ALL");
  const clearFilters = () =>
    change({
      // Picking a location also fills in its code. A typed search is independent.
      ...(prefs.selection?.code === prefs.search ? { search: "" } : {}),
      status: "ALL",
      building: "ALL",
      floor: "ALL",
      occupancy: "ALL",
      selection: undefined,
    });
  const lookup = (
    <WarehouseLocationLookup
      warehouseId={warehouseId}
      triggerId={lookupId}
      label={t("locationLookup")}
      onPick={({
        locationId,
        code,
        zoneId,
        supportPositionId,
        buildingId,
        floorNumber,
      }) =>
        change({
          search: code,
          building: buildingId ?? "ALL",
          floor: floorNumber === undefined ? "ALL" : String(floorNumber),
          occupancy: "ALL",
          status: "ALL",
          selection: {
            locationId,
            code,
            ...(zoneId ? { zoneId } : {}),
            ...(supportPositionId ? { supportPositionId } : {}),
          },
        })
      }
    />
  );
  return (
    <div className="space-y-4">
      {children && (
        <div
          className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-border bg-surface p-1"
          role="group"
          aria-label={tr("Catalogue view", "มุมมองรายการ")}
        >
          {(["cards", "table"] as const).map((view) => {
            const label =
              view === "cards"
                ? tr("Buildings", "อาคาร")
                : tr("All locations", "จุดจัดเก็บทั้งหมด");
            const Icon = view === "cards" ? LayoutGrid : Table2;
            return (
              <Button
                key={view}
                variant={prefs.view === view ? "active" : "ghost"}
                size="sm"
                aria-pressed={prefs.view === view}
                onClick={() => change({ view })}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </Button>
            );
          })}
        </div>
      )}
      {!showLocations && children ? (
        children({
          search: prefs.search,
          status: prefs.status,
          onSearchChange: (search) => change({ search }),
          onStatusChange: (status) => change({ status }),
        })
      ) : (
        <>
          <div className="space-y-3" data-testid="location-filters">
            <StorageCatalogueSearch
              label={tr("Search locations", "ค้นหาจุดจัดเก็บ")}
              placeholder={tr(
                "Search location, code or building…",
                "ค้นหาชื่อจุด รหัส หรืออาคาร…",
              )}
              searchId={searchId}
              value={prefs.search}
              onChange={(search) =>
                change({
                  search,
                  ...(prefs.selection ? { selection: undefined } : {}),
                })
              }
              action={children ? <NewBuildingAction /> : lookup}
            />
            {children && lookup}
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted">
                {t("occupancyFilter")}
              </p>
              <FilterRadios
                id={occupancyId}
                label={t("occupancyFilter")}
                value={occupancy}
                options={OCCUPANCY_FILTERS.map((value, index) => ({
                  value,
                  label: occupancyLabels[index]!,
                }))}
                onChange={(next) => {
                  const value = OCCUPANCY_FILTERS.find(
                    (candidate) => candidate === next,
                  );
                  if (value) change({ occupancy: value });
                }}
                wrap
              />
            </div>
            {prefs.selection && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 items-center gap-1 rounded-md border border-border bg-surface px-2 text-sm">
                  <span className="wrap-anywhere">
                    {t("selectedLocation", { code: prefs.selection.code })}
                  </span>
                  <ClearFilterButton
                    label={t("clearLocation")}
                    onClick={() => {
                      change({
                        search: "",
                        building: "ALL",
                        floor: "ALL",
                        selection: undefined,
                      });
                      // The chip leaves; return to the control that set it.
                      document.getElementById(lookupId)?.focus();
                    }}
                  />
                </div>
              </div>
            )}
            {prefs.selection && (
              <LocationScannedTickets
                warehouseId={warehouseId}
                locationId={prefs.selection.locationId}
                code={prefs.selection.code}
                supportPositionId={prefs.selection.supportPositionId}
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StorageCatalogueStatuses
                id={statusId}
                value={prefs.status}
                onChange={(status) => change({ status })}
              />
              {filterCount > 1 ? (
                <ClearFilterButton
                  label={tr("Clear filters", "ล้างตัวกรอง")}
                  onClick={() => {
                    clearFilters();
                    document.getElementById(statusId)?.focus();
                  }}
                />
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              <StorageCatalogueDimension
                label={tr("Building", "อาคาร")}
                more={
                  choices?.ok &&
                  !choices.value.isDone && (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setPreviousOptions(allOptions);
                        setOptionCursor(choices.value.continueCursor);
                      }}
                    >
                      {tr(
                        "Load more building choices",
                        "โหลดตัวเลือกอาคารเพิ่มเติม",
                      )}
                    </Button>
                  )
                }
                value={prefs.building}
                onChange={(building) => change({ building, floor: "ALL" })}
                onClear={() => change({ building: "ALL" })}
                options={[
                  { value: "ALL", label: tr("All buildings", "ทุกอาคาร") },
                  ...buildings,
                ]}
              />
              <StorageCatalogueDimension
                label={tr("Floor", "ชั้น")}
                value={prefs.floor}
                onChange={(floor) => change({ floor })}
                onClear={() => change({ floor: "ALL" })}
                options={[
                  { value: "ALL", label: tr("All floors", "ทุกชั้น") },
                  ...floors.map((n) => ({
                    value: String(n),
                    label: String(n),
                  })),
                ]}
              />
            </div>
          </div>
          {outcome && (!outcome.ok || outcome.value.status === "reset") ? (
            <p role="alert">
              {tr(
                "Locations could not be loaded. Check your access and connection, then refresh.",
                "โหลดจุดจัดเก็บไม่ได้ กรุณาตรวจสอบสิทธิ์และการเชื่อมต่อ แล้วรีเฟรช",
              )}
            </p>
          ) : kept.data === undefined ||
            // A kept empty answer is no help: show the loading state instead.
            (kept.stale && shown.length === 0) ? (
            <p role="status">
              {tr("Loading locations…", "กำลังโหลดจุดจัดเก็บ…")}
            </p>
          ) : (
            <UpdatingRegion
              updating={kept.stale}
              testId="location-catalogue-rows"
              className="space-y-4"
            >
              <p className="text-sm text-muted">
                {shown.length}{" "}
                {tr("locations on this page", "จุดจัดเก็บในหน้านี้")}
              </p>
              {shown.length === 0 ? (
                <div className="py-10 text-center">
                  <p>
                    {prefs.search ||
                    prefs.status !== "ALL" ||
                    prefs.building !== "ALL" ||
                    prefs.floor !== "ALL" ||
                    occupancy !== "ALL"
                      ? tr("No matching locations", "ไม่พบจุดจัดเก็บที่ตรงกัน")
                      : tr(
                          "No locations yet. Add a storage spot from a building’s floor planner.",
                          "ยังไม่มีจุดจัดเก็บ เพิ่มจุดจัดเก็บในหน้าวางผังชั้นของอาคาร",
                        )}
                  </p>
                  {filterCount > 0 || prefs.selection ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-3"
                      onClick={() => {
                        clearFilters();
                        document.getElementById(searchId)?.focus();
                      }}
                    >
                      {t("clearFilters")}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div
                  className="@container min-w-0 rounded-lg border border-border bg-surface"
                  role="region"
                  aria-label={tr("Location results", "ผลการค้นหาจุดจัดเก็บ")}
                >
                  {/* Explicit roles preserve table semantics when CSS stacks each row. */}
                  <Table
                    role="table"
                    scroll={false}
                    className="block text-left @3xl:table"
                  >
                    <caption className="sr-only">
                      {tr("All storage locations", "จุดจัดเก็บทั้งหมด")}
                    </caption>
                    <TableHeader
                      role="rowgroup"
                      className="sr-only @3xl:not-sr-only @3xl:table-header-group"
                    >
                      <TableRow role="row" className="hover:bg-transparent">
                        {[
                          tr("Location / code", "จุดจัดเก็บ / รหัส"),
                          tr("Building / floor", "อาคาร / ชั้น"),
                          tr("Dimensions", "ขนาด"),
                          t("layoutActions.buildingStatusColumn"),
                          tr("Actions", "จัดการ"),
                        ].map((label) => (
                          <TableHead
                            key={label}
                            role="columnheader"
                            scope="col"
                            className="h-auto p-3 text-sm font-medium"
                          >
                            {label}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody
                      role="rowgroup"
                      className="block @3xl:table-row-group"
                    >
                      {shown.map((row) => {
                        // Open inspects the floor; only Edit carries edit intent (F07).
                        const viewPath = `${storageBuildingPath(row.buildingId)}?floor=${row.floorNumber}#storage-zone-${row.zoneId}`;
                        const path = storageFloorPath(
                          row.buildingId,
                          row.floorNumber,
                        );
                        return (
                          <TableRow
                            key={row.zoneId}
                            role="row"
                            className="grid grid-cols-2 gap-x-4 gap-y-3 p-4 align-top hover:bg-transparent @3xl:table-row @3xl:p-0 @3xl:hover:bg-raised/50"
                          >
                            <TableCell
                              role="cell"
                              className={`${STACKED_CELL} col-span-2 block min-w-0 wrap-anywhere @3xl:table-cell @3xl:min-w-44 @3xl:p-3`}
                            >
                              <Link
                                className="text-base font-semibold text-link underline-offset-4 hover:underline @3xl:text-sm @3xl:font-medium"
                                href={viewPath}
                              >
                                {row.label}
                              </Link>
                              {/* An equal code would repeat the link text. */}
                              {row.label === row.code ? null : (
                                <p className="mt-1 text-xs break-all text-muted">
                                  {row.code}
                                </p>
                              )}
                              {typeof row.storedUnits === "number" && (
                                <p className="mt-1 text-xs font-medium text-text tabular-nums">
                                  {t(
                                    row.storedUnitsLimited
                                      ? "storedUnitsLowerBound"
                                      : "storedUnitCount",
                                    {
                                      count: row.storedUnits,
                                    },
                                  )}{" "}
                                  ·{" "}
                                  {t(
                                    row.reservedUnitsLimited
                                      ? "reservedUnitsLowerBound"
                                      : "reservedUnitCount",
                                    {
                                      count: row.reservedUnits,
                                    },
                                  )}
                                </p>
                              )}
                              <LocationDetails
                                source={row}
                                selection={
                                  prefs.selection?.zoneId === row.zoneId
                                    ? prefs.selection
                                    : undefined
                                }
                              />
                            </TableCell>
                            <TableCell
                              role="cell"
                              className={`${STACKED_CELL} block min-w-0 wrap-anywhere @3xl:table-cell @3xl:p-3`}
                            >
                              <LocationFieldLabel>
                                {tr("Building / floor", "อาคาร / ชั้น")}
                              </LocationFieldLabel>
                              {row.buildingName}
                              <p className="mt-1 text-xs text-muted">
                                {row.buildingCode} · {tr("Floor", "ชั้น")}{" "}
                                {row.floorNumber}
                              </p>
                            </TableCell>
                            <TableCell
                              role="cell"
                              className={`${STACKED_CELL} block min-w-0 tabular-nums @3xl:table-cell @3xl:p-3 @3xl:whitespace-nowrap`}
                            >
                              <LocationFieldLabel>
                                {tr("Dimensions", "ขนาด")}
                              </LocationFieldLabel>
                              {row.widthMm / 1000} × {row.depthMm / 1000} ×{" "}
                              {row.heightMm / 1000} m
                            </TableCell>
                            <TableCell
                              role="cell"
                              className={`${STACKED_CELL} col-span-2 block min-w-0 @3xl:table-cell @3xl:p-3 [&>span]:max-w-full [&>span]:wrap-anywhere [&>span]:whitespace-normal`}
                            >
                              {/* Status belongs to the whole building; it is
                                  changed from the building, never per row (F14). */}
                              <LocationFieldLabel>
                                {t("layoutActions.buildingStatusColumn")}
                              </LocationFieldLabel>
                              <StatusBadge
                                tone={
                                  row.status === "ACTIVE"
                                    ? "success"
                                    : row.status === "DRAFT"
                                      ? "pending"
                                      : "muted"
                                }
                                label={`${statusName(row.status)} · ${row.buildingCode}`}
                              />
                              <p className="mt-1 text-xs text-muted">
                                {t("layoutActions.buildingStatusRowHint")}
                              </p>
                            </TableCell>
                            <TableCell
                              role="cell"
                              className={`${STACKED_CELL} col-span-2 block @3xl:table-cell @3xl:p-3`}
                            >
                              <div className="flex flex-wrap gap-1 border-t border-border pt-2 @3xl:flex-nowrap @3xl:border-0 @3xl:pt-0">
                                <Button
                                  asChild
                                  variant="ghost"
                                  size="icon"
                                  className="gap-1.5 px-2 @3xl:px-0 dense:min-h-touch @3xl:dense:min-h-control"
                                  title={t("layoutActions.openLocation", {
                                    label: row.label,
                                  })}
                                >
                                  <Link
                                    aria-label={t(
                                      "layoutActions.openLocation",
                                      {
                                        label: row.label,
                                      },
                                    )}
                                    href={viewPath}
                                  >
                                    <ExternalLink className="size-4" />
                                    <span className="@3xl:hidden">
                                      {tr("View", "ดู")}
                                    </span>
                                  </Link>
                                </Button>
                                {canEdit && row.status !== "ARCHIVED" && (
                                  <Button
                                    asChild
                                    variant="ghost"
                                    size="icon"
                                    className="gap-1.5 px-2 @3xl:px-0 dense:min-h-touch @3xl:dense:min-h-control"
                                    title={tr(
                                      "Edit location",
                                      "แก้ไขจุดจัดเก็บ",
                                    )}
                                  >
                                    <Link
                                      aria-label={t(
                                        "layoutActions.editLocation",
                                        {
                                          label: row.label,
                                        },
                                      )}
                                      href={`${path}&editZone=${encodeURIComponent(row.zoneId)}#storage-zone-${row.zoneId}`}
                                    >
                                      <Pencil className="size-4" />
                                      <span className="@3xl:hidden">
                                        {tr("Edit", "แก้ไข")}
                                      </span>
                                    </Link>
                                  </Button>
                                )}
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="gap-1.5 px-2 @3xl:px-0 dense:min-h-touch @3xl:dense:min-h-control"
                                  title="QR"
                                  aria-label={`QR ${row.label}`}
                                  onClick={() => setQr(row)}
                                >
                                  <QrCode className="size-4" />
                                  <span className="@3xl:hidden">QR</span>
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </UpdatingRegion>
          )}
          <CursorPagination
            page={paging.page}
            pageSize={paging.pageSize}
            onPageSizeChange={paging.setPageSize}
            onPrevious={paging.previous}
            onNext={() => {
              if (live) paging.next(live.continueCursor);
            }}
            canPrevious={paging.canPrevious}
            canNext={Boolean(live && !live.isDone)}
            loading={live === undefined}
          />
        </>
      )}
      {occupancy !== "OCCUPIED" &&
        occupancy !== "RESERVED" &&
        !(outcome && !outcome.ok) && (
          <NamedLocationCatalogue
            warehouseId={warehouseId}
            search={settled}
            status={prefs.status}
            building={showLocations ? prefs.building : "ALL"}
            floor={showLocations ? prefs.floor : "ALL"}
          />
        )}
      {qr && (
        <QrDialog
          open
          onOpenChange={(open) => {
            if (!open) setQr(null);
          }}
          // The caption below the QR keeps the printed code, so an equal
          // name gives way to a generic title instead of repeating it.
          title={
            qr.label === qr.code
              ? tr("Location QR", "QR จุดจัดเก็บ")
              : `${qr.label} · QR`
          }
          description={tr(
            "Scan to identify this storage location.",
            "สแกนเพื่อระบุจุดจัดเก็บนี้",
          )}
          value={qr.qrValue}
          code={qr.code}
          closeLabel={tr("Close", "ปิด")}
          ariaLabel={`QR ${qr.code}`}
        />
      )}
    </div>
  );
}

function LocationFieldLabel({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="mb-1 block text-xs font-medium text-muted @3xl:hidden"
    >
      {children}
    </span>
  );
}

function LocationDetails({
  source,
  selection,
}: {
  source: Row;
  selection?: LocationCatalogueState["selection"];
}) {
  const th = useLocale() === "th";
  const tr = (en: string, thai: string) => (th ? thai : en);
  const [open, setOpen] = useState(false);
  const outcome = useQuery(
    locationDetailRef,
    open
      ? {
          warehouseId: source.warehouseId,
          zoneId: source.zoneId,
          ...(selection?.supportPositionId
            ? { supportPositionId: selection.supportPositionId }
            : {}),
        }
      : "skip",
  );
  const detail = outcome?.ok ? outcome.value : null;
  const row = detail ?? {
    ...source,
    placements: [],
    palletCount: undefined,
    occupiedFootprintAreaSqMm: undefined,
  };
  const statusName = (status: string) =>
    status === "ACTIVE"
      ? tr("Active", "ใช้งานอยู่")
      : status === "DRAFT"
        ? tr("Draft", "ฉบับร่าง")
        : tr("Archived", "เก็บถาวร");
  return (
    <details
      className="mt-1 @3xl:mt-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="min-h-touch cursor-pointer rounded-sm py-3 text-sm focus-ring @3xl:min-h-0 @3xl:py-0 @3xl:text-xs">
        {tr("Sublocations / occupancy", "ตำแหน่งย่อย / การจัดเก็บ")}
        {detail && ` (${row.positions.length} / ${row.palletCount})`}
      </summary>
      <div className="mt-2 space-y-2 text-xs">
        {open ? (
          <DataGate outcome={outcome}>
            {() =>
              !detail ? null : row.positions.length + row.placements.length ===
                0 ? (
                <p>
                  {tr(
                    "No sublocations or occupied positions",
                    "ไม่มีตำแหน่งย่อยหรือสินค้าที่จัดเก็บ",
                  )}
                </p>
              ) : (
                <>
                  <p className="text-muted">
                    {tr(
                      "Sublocation X/Y: floor origin; pallet X/Y: location origin. Z: base elevation.",
                      "X/Y ตำแหน่งย่อยอ้างอิงชั้น; X/Y พาเลทอ้างอิงจุดจัดเก็บ; Z คือระดับฐาน",
                    )}
                  </p>
                  {row.occupiedFootprintAreaSqMm !== undefined && (
                    <p className="text-muted">
                      {tr(
                        "Occupied and reserved footprint",
                        "พื้นที่ฐานที่ใช้และจอง",
                      )}
                      :{" "}
                      {(
                        row.occupiedFootprintAreaSqMm / 1_000_000
                      ).toLocaleString(undefined, {
                        maximumFractionDigits: 3,
                      })}{" "}
                      m²
                      {row.placements.some(
                        (p) => p.mode === "LOCATION_ONLY",
                      ) && (
                        <>
                          {" "}
                          ·{" "}
                          {tr(
                            "Measured area only; unmeasured units are also stored here",
                            "เฉพาะพื้นที่ที่วัด มีหน่วยที่ยังไม่วัดจัดเก็บอยู่ด้วย",
                          )}
                        </>
                      )}
                    </p>
                  )}
                  {row.positions.map((p) => (
                    <p key={p.id}>
                      {p.label} · {p.code} · X{" "}
                      {p.xMm === undefined ? "—" : p.xMm / 1000} / Y{" "}
                      {p.yMm === undefined ? "—" : p.yMm / 1000} / Z{" "}
                      {p.zMm / 1000} m · {statusName(p.status)}
                    </p>
                  ))}
                  {row.placements.map((p) =>
                    p.mode === "LOCATION_ONLY" ? (
                      <p key={p.id}>
                        {p.code} ·{" "}
                        {tr(
                          "Location saved · coordinates unmeasured",
                          "บันทึกจุดจัดเก็บแล้ว · ไม่ได้วัดพิกัด",
                        )}{" "}
                        · #{p.sequence}
                      </p>
                    ) : (
                      <p key={p.id}>
                        {p.code} · X {p.xMm / 1000} / Y {p.yMm / 1000} / Z{" "}
                        {p.zMm / 1000} m · {p.rotation}° ·{" "}
                        {p.moveRole === "TARGET"
                          ? tr("Move destination reserved", "จองปลายทางการย้าย")
                          : p.moveRole === "SOURCE"
                            ? p.moveState === "IN_TRANSIT"
                              ? tr(
                                  "Last confirmed position · moving",
                                  "ตำแหน่งยืนยันล่าสุด · กำลังย้าย",
                                )
                              : tr("Move source", "ต้นทางการย้าย")
                            : p.status === "STORED"
                              ? tr("Stored", "จัดเก็บแล้ว")
                              : tr("Reserved", "จองแล้ว")}
                      </p>
                    ),
                  )}
                </>
              )
            }
          </DataGate>
        ) : null}
        {!selection && detail?.locationId && (
          <LocationScannedTickets
            warehouseId={source.warehouseId}
            locationId={detail.locationId}
            code={source.code}
          />
        )}
      </div>
    </details>
  );
}

/** Undo the shared cell box so narrow containers can stack each row. */
const STACKED_CELL = "h-auto p-0 align-top whitespace-normal";
