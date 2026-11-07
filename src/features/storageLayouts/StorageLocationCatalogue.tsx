"use client";
import {
  useLocationCatalogueState,
  type LocationCatalogueState,
} from "./useLocationCatalogueState";

import { usePathname } from "next/navigation";
import { QueryErrorBoundary } from "@/components/system/QueryErrorBoundary";
import { useObservability } from "@/components/providers/ObservabilityProvider";
import { observabilityEvent } from "@/lib/observability/event";
import { Notice } from "@/components/ui/Notice";
import { StorageCataloguePendingFrame } from "./StorageCataloguePending";

import { NamedLocationCatalogue } from "./NamedLocationCatalogue";
import { StorageCatalogueGuidance } from "./StorageCatalogueGuidance";
import { useSyncExternalStore, useState, useRef, type ReactNode } from "react";
import { useAuth } from "@clerk/nextjs";
import { CursorPagination } from "@/components/system/CursorPagination";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import {
  useDebouncedSearch,
  useScanContinuation,
} from "@/hooks/useScanContinuation";
import { useQuery } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import {
  LayoutGrid,
  Table2,
  Pencil,
  QrCode,
  ExternalLink,
  Plus,
  Search,
  X,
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
import { DataGate } from "@/components/system/DataGate";
import { Input } from "@/components/ui/input";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { EmptyState } from "@/components/ui/EmptyState";
import { SelectControl } from "@/components/ui/SelectControl";
import type { StorageLayoutStatus } from "@/lib/convex/storageLayoutApi";
import { QrDialog } from "@/features/storageKit/QrDialog";

export const locationCatalogueRef = clientRef(
  api.storageLayouts.locationCatalogue.list,
);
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
  /** Clears search and status together, as one history step. */
  onClearFilters: () => void;
};
/**
 * The catalogue's one create action. It sits to the right of, and outside,
 * the active view's search field; the visible label is short while the
 * accessible name keeps the full "New building" wording.
 */
export function NewBuildingAction() {
  const t = useTranslations("StorageLayouts");
  // Only managers are offered a create form; the server also refuses (F08).
  if (!useCan("masterData.storageLayout.manage")) return null;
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

export function StorageLocationCatalogue({
  warehouseId,
  children,
}: {
  warehouseId: string;
  children: (filters: CatalogueFilters) => ReactNode;
}) {
  const { userId, orgId } = useAuth();
  const ready = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const actorKey = `${orgId ?? "null"}:${userId ?? "anonymous"}`;
  return ready ? (
    <LocationCatalogueFrame
      key={`${warehouseId}:${actorKey}`}
      warehouseId={warehouseId}
    >
      {children}
    </LocationCatalogueFrame>
  ) : null;
}
function LocationCatalogueFrame({
  warehouseId,
  children,
}: {
  readonly warehouseId: string;
  readonly children: (filters: CatalogueFilters) => ReactNode;
}) {
  const { userId, orgId } = useAuth();
  const persistenceOrganization = orgId ?? "null";
  const persistenceUser = userId ?? "anonymous";
  const key = scopeKey({
    feature: "storage-location-view",
    organizationId: persistenceOrganization,
    userId: persistenceUser,
    warehouseId,
  });
  const { state: prefs, update: change } = useLocationCatalogueState(key);
  const pathname = usePathname();
  const observability = useObservability();
  return (
    <QueryErrorBoundary
      resetKey={`${warehouseId}:${pathname}`}
      onFailure={() =>
        observability.record(
          observabilityEvent({
            code: "workspace.query.failed",
            severity: "error",
            dimensions: {
              route: pathname.replace(/^\/+/, "").replaceAll("/", "."),
              warehouse: warehouseId,
            },
            occurredAt: Date.now(),
          }),
        )
      }
      fallback={() => <CatalogueQueryFailure prefs={prefs} />}
    >
      <LocationCatalogueContent
        warehouseId={warehouseId}
        persistenceOrganization={persistenceOrganization}
        persistenceUser={persistenceUser}
        prefs={prefs}
        change={change}
      >
        {children}
      </LocationCatalogueContent>
    </QueryErrorBoundary>
  );
}

function CatalogueQueryFailure({
  prefs,
}: {
  readonly prefs: LocationCatalogueState;
}) {
  const t = useTranslations("StorageLayouts");
  return (
    <div className="space-y-4">
      <StorageCataloguePendingFrame intent={prefs} />
      <div className="space-y-3">
        <h2 className="text-base font-semibold">
          {t("catalogueFailureTitle")}
        </h2>
        <Notice
          tone="danger"
          role="alert"
          title={t("catalogueFailureHint")}
          testId="workspace-query-error"
        >
          <Button type="button" onClick={() => window.location.reload()}>
            {t("catalogueFailureReload")}
          </Button>
        </Notice>
      </div>
    </div>
  );
}

function LocationCatalogueContent({
  warehouseId,
  persistenceOrganization,
  persistenceUser,
  prefs,
  change,
  children,
}: {
  readonly warehouseId: string;
  readonly persistenceOrganization: string;
  readonly persistenceUser: string;
  readonly prefs: LocationCatalogueState;
  readonly change: (patch: Partial<LocationCatalogueState>) => void;
  readonly children: (filters: CatalogueFilters) => ReactNode;
}) {
  const th = useLocale() === "th";
  const tr = (en: string, thai: string) => (th ? thai : en);
  const t = useTranslations("StorageLayouts");
  const { navigationPermissions, permissionsReady } = useWorkspace();
  const searchInput = useRef<HTMLInputElement>(null);
  const canEdit =
    permissionsReady &&
    navigationPermissions.includes("masterData.storageLayout.manage");
  const [filtersOpen, setFiltersOpen] = useState(
    prefs.status !== "ALL" || prefs.building !== "ALL" || prefs.floor !== "ALL",
  );
  const secondaryFilterCount = [
    prefs.status,
    prefs.building,
    prefs.floor,
  ].filter((value) => value !== "ALL").length;

  const [qr, setQr] = useState<Row | null>(null);
  const settled = useDebouncedSearch(prefs.search);
  const criteria = {
    warehouseId,
    search: settled,
    status: prefs.status,
    building: prefs.building,
    floor: prefs.floor,
  };
  const paging = useCursorPagination({
    scope: scopeKey({
      feature: "storage-location-catalogue",
      organizationId: persistenceOrganization,
      userId: persistenceUser,
      warehouseId,
    }),
    criteria,
  });
  const scan = useScanContinuation(
    JSON.stringify([criteria, paging.cursor, paging.pageSize]),
  );
  const outcome = useQuery(
    locationPageRef,
    prefs.view === "table" && prefs.search === settled
      ? {
          warehouseId,
          search: settled,
          ...(prefs.status !== "ALL" ? { status: prefs.status } : {}),
          ...(prefs.building !== "ALL" ? { buildingId: prefs.building } : {}),
          ...(prefs.floor !== "ALL"
            ? { floorNumber: Number(prefs.floor) }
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
    prefs.view === "table"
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
  const ready = outcome?.ok && outcome.value.status === "ready";
  const rows = ready ? outcome.value.page : [];
  const shown = rows;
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
  return (
    <div className="space-y-4">
      <div
        className="inline-flex max-w-full gap-1 rounded-lg border border-border bg-surface p-1 max-sm:w-full"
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
              className="min-h-12 gap-2 px-3 max-sm:flex-1"
              title={label}
              aria-label={label}
              aria-pressed={prefs.view === view}
              onClick={() => change({ view })}
            >
              <Icon className="size-4" aria-hidden="true" />
              <span>{label}</span>
            </Button>
          );
        })}
      </div>
      {prefs.view === "cards" ? (
        children({
          search: prefs.search,
          status: prefs.status,
          onSearchChange: (search) => change({ search }),
          onStatusChange: (status) => change({ status }),
          onClearFilters: () => change({ search: "", status: "ALL" }),
        })
      ) : (
        <>
          <div className="space-y-3" data-testid="location-filters">
            <div className="flex min-w-0 flex-wrap gap-2 sm:flex-nowrap">
              <div className="relative min-w-0 flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
                />
                <Input
                  ref={searchInput}
                  className="w-full pr-12 pl-10"
                  aria-label={tr("Search locations", "ค้นหาจุดจัดเก็บ")}
                  placeholder={tr(
                    "Search location, code or building…",
                    "ค้นหาชื่อจุด รหัส หรืออาคาร…",
                  )}
                  value={prefs.search}
                  onChange={(e) => change({ search: e.target.value })}
                />
                {prefs.search && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute inset-y-0 right-0 my-auto max-sm:min-h-12 max-sm:min-w-12"
                    aria-label={t("workspace.clearSearch")}
                    onClick={() => {
                      change({ search: "" });
                      searchInput.current?.focus();
                    }}
                  >
                    <X aria-hidden="true" className="size-4" />
                  </Button>
                )}
              </div>
              <NewBuildingAction />
            </div>
            <CollapsibleSection
              label={t("locationTable.filters")}
              open={filtersOpen}
              onToggle={setFiltersOpen}
              {...(secondaryFilterCount > 0
                ? { badge: String(secondaryFilterCount) }
                : {})}
              contentClassName="grid gap-3 sm:grid-cols-3"
              testId="location-secondary-filters"
            >
              <SelectControl
                label={tr("Status", "สถานะ")}
                value={prefs.status}
                onValueChange={(status) =>
                  change({ status: status as LocationCatalogueState["status"] })
                }
                options={[
                  { value: "ALL", label: tr("All statuses", "ทุกสถานะ") },
                  ...["ACTIVE", "DRAFT", "ARCHIVED"].map((value) => ({
                    value,
                    label: statusName(value),
                  })),
                ]}
                placeholder=""
                emptyLabel=""
              />
              <SelectControl
                label={tr("Building", "อาคาร")}
                value={prefs.building}
                onValueChange={(building) => change({ building, floor: "ALL" })}
                options={[
                  { value: "ALL", label: tr("All buildings", "ทุกอาคาร") },
                  ...buildings,
                ]}
                placeholder=""
                emptyLabel=""
              />
              <SelectControl
                label={tr("Floor", "ชั้น")}
                value={prefs.floor}
                onValueChange={(floor) => change({ floor })}
                options={[
                  { value: "ALL", label: tr("All floors", "ทุกชั้น") },
                  ...floors.map((n) => ({
                    value: String(n),
                    label: String(n),
                  })),
                ]}
                placeholder=""
                emptyLabel=""
              />
              {choices?.ok && !choices.value.isDone && (
                <Button
                  variant="outline"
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
              )}
            </CollapsibleSection>
          </div>
          {!outcome || (outcome.ok && outcome.value.status === "scanning") ? (
            <p role="status">
              {tr("Loading locations…", "กำลังโหลดจุดจัดเก็บ…")}
            </p>
          ) : !outcome.ok || outcome.value.status === "reset" ? (
            <p role="alert">
              {tr(
                "Locations could not be loaded. Check your access and connection, then refresh.",
                "โหลดจุดจัดเก็บไม่ได้ กรุณาตรวจสอบสิทธิ์และการเชื่อมต่อ แล้วรีเฟรช",
              )}
            </p>
          ) : (
            <>
              {shown.length > 0 && (
                <p role="status" className="text-sm text-muted">
                  {shown.length}{" "}
                  {tr("locations on this page", "จุดจัดเก็บในหน้านี้")}
                </p>
              )}
              {shown.length === 0 ? (
                <EmptyState
                  title={
                    prefs.search ||
                    prefs.status !== "ALL" ||
                    prefs.building !== "ALL" ||
                    prefs.floor !== "ALL"
                      ? tr("No matching locations", "ไม่พบจุดจัดเก็บที่ตรงกัน")
                      : tr(
                          "No locations yet. Add a storage spot from a building’s floor planner.",
                          "ยังไม่มีจุดจัดเก็บ เพิ่มจุดจัดเก็บในหน้าวางผังชั้นของอาคาร",
                        )
                  }
                  action={
                    prefs.search ||
                    prefs.status !== "ALL" ||
                    prefs.building !== "ALL" ||
                    prefs.floor !== "ALL" ? (
                      <Button
                        variant="outline"
                        onClick={() =>
                          change({
                            search: "",
                            status: "ALL",
                            building: "ALL",
                            floor: "ALL",
                          })
                        }
                      >
                        {tr("Clear filters", "ล้างตัวกรอง")}
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-muted">
                    {t("layoutActions.buildingStatusRowHint")}
                  </p>
                  <div
                    className="min-w-0 overflow-x-auto rounded-lg border border-border bg-surface focus-visible:outline-ring"
                    role="region"
                    aria-label={tr("Location results", "ผลการค้นหาจุดจัดเก็บ")}
                    tabIndex={0}
                  >
                    <table
                      role="table"
                      className="block w-full text-left text-sm sm:table"
                    >
                      <caption className="sr-only">
                        {tr("All storage locations", "จุดจัดเก็บทั้งหมด")}
                      </caption>
                      <thead
                        role="rowgroup"
                        className="sr-only bg-raised sm:not-sr-only sm:table-header-group"
                      >
                        <tr role="row">
                          {[
                            tr("Location / code", "จุดจัดเก็บ / รหัส"),
                            tr("Building / floor", "อาคาร / ชั้น"),
                            tr("Dimensions", "ขนาด"),
                            t("layoutActions.buildingStatusColumn"),
                            tr("Actions", "จัดการ"),
                          ].map((label) => (
                            <th
                              role="columnheader"
                              scope="col"
                              key={label}
                              className="p-3 font-medium"
                            >
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody
                        role="rowgroup"
                        className="block sm:table-row-group"
                      >
                        {shown.map((row) => {
                          // Open inspects the floor; only Edit carries edit intent (F07).
                          const viewPath = `${storageBuildingPath(row.buildingId)}?floor=${row.floorNumber}#storage-zone-${row.zoneId}`;
                          const path = storageFloorPath(
                            row.buildingId,
                            row.floorNumber,
                          );
                          const humanName = row.label.trim();
                          const actionIdentity =
                            humanName && humanName !== row.code
                              ? `${row.code} · ${humanName}`
                              : row.code;
                          return (
                            <tr
                              key={row.zoneId}
                              role="row"
                              className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border p-4 align-top first:border-t-0 hover:bg-raised/50 max-sm:[overflow-wrap:anywhere] sm:table-row sm:p-0 sm:first:border-t"
                            >
                              <td
                                role="cell"
                                className="col-span-2 min-w-0 sm:min-w-44 sm:p-3"
                              >
                                <Link
                                  className="inline-flex min-h-12 max-w-full items-center font-medium text-link outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  href={viewPath}
                                >
                                  {row.label}
                                </Link>
                                {/* An equal code would repeat the link text. */}
                                {row.label === row.code ? null : (
                                  <p className="mt-1 text-xs break-words text-muted">
                                    {row.code}
                                  </p>
                                )}
                                <LocationDetails source={row} />
                              </td>
                              <td
                                role="cell"
                                className="col-span-2 min-w-0 sm:min-w-48 sm:p-3"
                              >
                                {row.buildingName}
                                <p className="mt-1 text-xs text-muted">
                                  {row.buildingCode} · {tr("Floor", "ชั้น")}{" "}
                                  {row.floorNumber}
                                </p>
                              </td>
                              <td
                                role="cell"
                                className="min-w-0 tabular-nums sm:p-3 sm:whitespace-nowrap"
                              >
                                <span className="mb-1 block text-xs text-muted sm:hidden">
                                  {tr("Dimensions", "ขนาด")}
                                </span>
                                {row.widthMm / 1000} × {row.depthMm / 1000} ×{" "}
                                {row.heightMm / 1000} m
                              </td>
                              <td
                                role="cell"
                                className="min-w-0 sm:p-3 max-sm:[&>span]:max-w-full max-sm:[&>span]:whitespace-normal"
                              >
                                {/* Status belongs to the whole building; it is
                                  changed from the building, never per row (F14). */}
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
                              </td>
                              <td role="cell" className="col-span-2 sm:p-3">
                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    asChild
                                    variant="ghost"
                                    size="icon"
                                    title={t("layoutActions.openLocation", {
                                      label: actionIdentity,
                                    })}
                                  >
                                    <Link
                                      aria-label={t(
                                        "layoutActions.openLocation",
                                        {
                                          label: actionIdentity,
                                        },
                                      )}
                                      href={viewPath}
                                    >
                                      <ExternalLink className="size-4" />
                                    </Link>
                                  </Button>
                                  {canEdit && row.status !== "ARCHIVED" && (
                                    <Button
                                      asChild
                                      variant="ghost"
                                      size="icon"
                                      title={t("layoutActions.editLocation", {
                                        label: actionIdentity,
                                      })}
                                    >
                                      <Link
                                        aria-label={t(
                                          "layoutActions.editLocation",
                                          {
                                            label: actionIdentity,
                                          },
                                        )}
                                        href={`${path}&editZone=${encodeURIComponent(row.zoneId)}#storage-zone-${row.zoneId}`}
                                      >
                                        <Pencil className="size-4" />
                                      </Link>
                                    </Button>
                                  )}
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    title={`QR ${actionIdentity}`}
                                    aria-label={`QR ${actionIdentity}`}
                                    onClick={() => setQr(row)}
                                  >
                                    <QrCode className="size-4" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
          {(!ready ||
            shown.length > 0 ||
            paging.canPrevious ||
            !outcome.value.isDone) && (
            <CursorPagination
              page={paging.page}
              pageSize={paging.pageSize}
              onPageSizeChange={paging.setPageSize}
              onPrevious={paging.previous}
              onNext={() => {
                if (ready) paging.next(outcome.value.continueCursor);
              }}
              canPrevious={paging.canPrevious}
              canNext={Boolean(ready && !outcome.value.isDone)}
              loading={!ready}
              locale={th ? "th" : "en"}
            />
          )}
        </>
      )}
      {!(outcome && !outcome.ok) && (
        <NamedLocationCatalogue
          warehouseId={warehouseId}
          search={settled}
          status={prefs.status}
          building={prefs.view === "table" ? prefs.building : "ALL"}
          floor={prefs.view === "table" ? prefs.floor : "ALL"}
        />
      )}
      {prefs.view === "cards" && <StorageCatalogueGuidance />}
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

function LocationDetails({ source }: { source: Row }) {
  const t = useTranslations("StorageLayouts");
  const th = useLocale() === "th";
  const tr = (en: string, thai: string) => (th ? thai : en);
  const [open, setOpen] = useState(false);
  const outcome = useQuery(
    locationDetailRef,
    open ? { warehouseId: source.warehouseId, zoneId: source.zoneId } : "skip",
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
      className="mt-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="min-h-12 cursor-pointer py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {detail
          ? t("locationDetailCounts", {
              positions: row.positions.length,
              pallets: row.palletCount ?? "—",
            })
          : t("viewLocationDetails")}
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
      </div>
    </details>
  );
}
