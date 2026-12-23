"use client";

import { DescriptionList } from "@/components/ui/DescriptionList";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useKeptResult } from "@/hooks/useKeptResult";
import {
  useDebouncedSearch,
  useScanContinuation,
} from "@/hooks/useScanContinuation";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import {
  storageLayoutRefs,
  type StorageBuildingRow,
  type StorageLayoutStatus,
} from "@/lib/convex/storageLayoutApi";
import { storageBuildingPath } from "@/lib/navigation";
import { useAuth } from "@clerk/nextjs";
import { useQueries, useQuery } from "@/lib/convex/react";
import type { FunctionReturnType } from "convex/server";
import { useTranslations } from "next-intl";
import { useId, useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { BUILDING_OCCUPANCY_BATCH_SIZE } from "../../../convex/model/storageLayout/storageLayout";
import { BuildingAreaDetails } from "./BuildingAreaDetails";
import { BuildingStatusToggle } from "./BuildingStatusToggle";
import {
  StorageCatalogueSearch,
  StorageCatalogueStatuses,
} from "./StorageCatalogueFilterControls";
import { LoadingCard, QueryFailure } from "./StorageLayoutQueryStates";
import { metres } from "./storageLayoutShared";
import {
  NewBuildingAction,
  StorageLocationCatalogue,
  type CatalogueFilters,
} from "./StorageLocationCatalogue";

export function StorageBuildingCatalogue() {
  const t = useTranslations("StorageLayouts");
  return (
    <QueryGate scope="WAREHOUSE" loadingLabel={t("loadingBuildings")}>
      {(warehouseId) => (
        <StorageLocationCatalogue
          key={warehouseId}
          warehouseId={warehouseId}
          buildingsEntry
        >
          {(filters) => (
            <CatalogueContent warehouseId={warehouseId} {...filters} />
          )}
        </StorageLocationCatalogue>
      )}
    </QueryGate>
  );
}

function CatalogueContent({
  warehouseId,
  search,
  status,
  onSearchChange,
  onStatusChange,
}: { readonly warehouseId: string } & CatalogueFilters) {
  const t = useTranslations("StorageLayouts");
  const { userId, orgId } = useAuth();
  const settled = useDebouncedSearch(search);
  const criteria = { warehouseId, search: settled, status };
  const scope = `buildings:${orgId}:${userId}:${warehouseId}`;
  const paging = useCursorPagination({ scope, criteria });
  const scan = useScanContinuation(
    JSON.stringify([criteria, paging.cursor, paging.pageSize]),
  );
  const outcome = useQuery(
    storageLayoutRefs.page,
    search === settled
      ? {
          warehouseId,
          search: settled,
          ...(status !== "ALL" ? { status } : {}),
          pageSize: paging.pageSize,
          ...(paging.cursor ? { cursor: paging.cursor } : {}),
          ...(scan.cursor ? { scanCursor: scan.cursor } : {}),
        }
      : "skip",
  );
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
  // While a search, status or page loads, the last page stays dimmed.
  const kept = useKeptResult(
    live,
    outcome?.ok === false ? null : scope,
    JSON.stringify([search, status, paging.cursor ?? null, paging.pageSize]),
  );
  const buildings = kept.data?.page ?? [];
  const searchId = useId();
  return (
    <div className="space-y-4">
      <StorageCatalogueFilters
        searchId={searchId}
        search={search}
        status={status}
        onSearchChange={onSearchChange}
        onStatusChange={onStatusChange}
        action={<NewBuildingAction />}
      />
      {outcome && (!outcome.ok || outcome.value.status === "reset") ? (
        <QueryFailure />
      ) : kept.data === undefined ||
        // A kept empty answer is no help: show the loading state instead.
        (kept.stale && buildings.length === 0) ? (
        <LoadingCard label={t("loadingBuildings")} />
      ) : buildings.length === 0 ? (
        settled.trim() === "" && status === "ALL" ? (
          // A warehouse without buildings: first-use guidance, not a mismatch.
          <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
        ) : (
          <EmptyState
            title={t("noMatches")}
            body={t("noMatchesBody")}
            action={
              status === "ALL" ? undefined : (
                // Clears the status only; the search keeps its own clear.
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    onStatusChange("ALL");
                    document.getElementById(searchId)?.focus();
                  }}
                >
                  {t("clearFilters")}
                </Button>
              )
            }
          />
        )
      ) : (
        <UpdatingRegion
          updating={kept.stale}
          testId="building-catalogue-rows"
          className="divide-y divide-border border-y border-border"
        >
          <BuildingCatalogueRows
            warehouseId={warehouseId}
            buildings={buildings}
          />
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
      <Notice
        tone="muted"
        title={t("planningNotice")}
        body={t("planningNoticeBody")}
      />
      <Notice
        tone="muted"
        title={t("layoutActions.vocab.title")}
        body={t("layoutActions.vocab.body")}
      />
    </div>
  );
}

type OccupiedBuilding = StorageBuildingRow & { readonly blocked: boolean };

function BuildingCatalogueRows({
  warehouseId,
  buildings,
}: {
  readonly warehouseId: string;
  readonly buildings: readonly StorageBuildingRow[];
}) {
  const requests = useMemo(() => {
    const count = Math.ceil(buildings.length / BUILDING_OCCUPANCY_BATCH_SIZE);
    return Array.from({ length: count }, (_, index) => {
      const offset = index * BUILDING_OCCUPANCY_BATCH_SIZE;
      const rows = buildings
        .slice(offset, offset + BUILDING_OCCUPANCY_BATCH_SIZE)
        .map(({ buildingId, code }) => ({ buildingId, code }));
      return {
        key: JSON.stringify(rows),
        query: storageLayoutRefs.occupancyBatch,
        args: { warehouseId, buildings: rows },
      };
    });
  }, [buildings, warehouseId]);
  const bulkQueries = useMemo(
    () =>
      Object.fromEntries(requests.map(({ key, ...request }) => [key, request])),
    [requests],
  );
  const bulk: Record<
    string,
    | FunctionReturnType<typeof storageLayoutRefs.occupancyBatch>
    | Error
    | undefined
  > = useQueries(bulkQueries);

  type Summary = RefValue<typeof storageLayoutRefs.occupancyBatch>[number];
  const occupancy = new Map<string, Summary | null>();
  const fallback: string[] = [];
  for (const request of requests) {
    const outcome = bulk[request.key];
    if (outcome === undefined) continue;
    if (!(outcome instanceof Error) && !outcome.ok) {
      for (const building of request.args.buildings)
        occupancy.set(building.buildingId, null);
      continue;
    }
    if (!(outcome instanceof Error)) {
      for (const row of outcome.value) occupancy.set(row.buildingId, row);
    }
    for (const building of request.args.buildings) {
      if (!occupancy.has(building.buildingId))
        fallback.push(building.buildingId);
    }
  }

  // useQueries keeps its subscriptions stable when the requests object is
  // memoized. Only the fallback IDs change which individual reads are needed.
  const fallbackKey = fallback.join(",");
  const individualQueries = useMemo(
    () =>
      Object.fromEntries(
        (fallbackKey ? fallbackKey.split(",") : []).map((buildingId) => [
          buildingId,
          {
            query: storageLayoutRefs.occupancy,
            args: { warehouseId, buildingId },
          },
        ]),
      ),
    [fallbackKey, warehouseId],
  );
  // An exact legacy read can fail without unmounting the other rows.
  const individual: Record<
    string,
    FunctionReturnType<typeof storageLayoutRefs.occupancy> | Error | undefined
  > = useQueries(individualQueries);
  for (const buildingId of fallback) {
    const outcome = individual[buildingId];
    if (outcome !== undefined) {
      occupancy.set(
        buildingId,
        outcome instanceof Error || !outcome.ok ? null : outcome.value,
      );
    }
  }
  return buildings.map((building) => {
    const summary = occupancy.get(building.buildingId);
    return (
      <BuildingCatalogueRow
        key={building.buildingId}
        building={building}
        occupancy={summary ? { ...building, ...summary } : summary}
      />
    );
  });
}

function BuildingCatalogueRow({
  building,
  occupancy,
}: {
  readonly building: StorageBuildingRow;
  readonly occupancy: OccupiedBuilding | null | undefined;
}) {
  const t = useTranslations("StorageLayouts");
  const warehouseId = building.warehouseId;
  return (
    <article className="grid min-w-0 gap-2.5 py-2.5 lg:grid-cols-[minmax(12rem,1fr)_minmax(12rem,1fr)_minmax(14rem,1fr)] lg:items-center">
      <div className="flex min-w-0 items-start justify-between gap-2.5">
        <div className="min-w-0">
          <Link
            href={storageBuildingPath(building.buildingId)}
            className="flex min-h-touch flex-col justify-center rounded-md hover:text-link focus-visible:outline-2 focus-visible:outline-link dense:min-h-9"
          >
            <span className="font-mono text-xs break-all text-muted">
              {building.code}
            </span>
            <h2 className="text-base leading-6 font-semibold break-words">
              {building.name}
            </h2>
          </Link>
        </div>
        <BuildingStatusToggle
          warehouseId={warehouseId}
          buildingId={building.buildingId}
          code={building.code}
          status={building.status}
          sharedControl={{
            loaded: occupancy !== undefined,
            value: occupancy ?? null,
          }}
        />
      </div>
      <DescriptionList
        layout="columns"
        className="tabular-nums"
        items={[
          { label: t("floors"), value: building.floorCount },
          {
            label: t("dimensions"),
            value: `${metres(building.widthMm)} × ${metres(building.depthMm)} m`,
          },
        ]}
      />
      <BuildingCatalogueOccupancy occupancy={occupancy} />
    </article>
  );
}

function BuildingCatalogueOccupancy({
  occupancy,
}: {
  occupancy: OccupiedBuilding | null | undefined;
}) {
  if (occupancy === undefined)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (occupancy === null)
    return (
      <LedgerPanelStatus
        state={{ kind: "ERROR", code: "OCCUPANCY_UNAVAILABLE" }}
      />
    );
  return <BuildingAreaDetails building={occupancy} />;
}

export function StorageCatalogueFilters({
  search,
  status,
  onSearchChange,
  onStatusChange,
  action,
  searchId,
}: {
  readonly searchId?: string | undefined;
  readonly search: string;
  readonly status: StorageLayoutStatus | "ALL";
  readonly onSearchChange: (value: string) => void;
  readonly onStatusChange: (value: StorageLayoutStatus | "ALL") => void;
  /** A page action placed right of, and outside, the search field. */
  readonly action?: ReactNode;
}) {
  const t = useTranslations("StorageLayouts");

  return (
    <div
      data-testid="storage-catalogue-filters"
      className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
    >
      <StorageCatalogueSearch
        label={t("search")}
        placeholder={t("search")}
        value={search}
        onChange={onSearchChange}
        action={action}
        searchId={searchId}
      />
      <StorageCatalogueStatuses value={status} onChange={onStatusChange} />
    </div>
  );
}
