"use client";
import { WorkspaceFloorSelector } from "./WorkspaceFloorSelector";
import { useFloorMapViewport } from "@/components/storageLayouts/useFloorMapViewport";
import { StorageCataloguePending } from "./StorageCataloguePending";
import { useStorageBuilding } from "./useStorageBuilding";
import { updateBrowserQuery } from "@/lib/browser/history";
import {
  localEntityId,
  metres,
  Metric,
  millimetres,
  squareMetres,
} from "./storageLayoutShared";
import { StorageZonesPanel } from "./StorageZonesPanel";
import type { EditableBlock } from "./types";
import { useFloorSelection } from "./useFloorSelection";
import { useWorkspaceQuery, workspaceStateEvent } from "./useWorkspaceQuery";
export { StorageZoneDraftPreview } from "@/components/storageLayouts/StorageZoneDraftPreview";
export { StorageZonesPanel } from "./StorageZonesPanel";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { AreaColorPicker } from "@/components/storageLayouts/AreaColorPicker";
import { StorageZoneDraftPreview } from "@/components/storageLayouts/StorageZoneDraftPreview";
import { floorOffsetFillsBase } from "./floorOffsetPresentation";
import {
  ReservedAreaLegend,
  ReservedAreaShape,
  StorageViewModeToggle,
} from "@/components/storageLayouts/StorageZoneVisualizer";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { resolveAreaColor } from "@/lib/storageLayouts/areaColors";
import { storageFootprintUsage } from "../../../convex/model/storageLayout/areaUsage";
import { isStorageFloorColorOnlyChange } from "../../../convex/model/storageLayout/storageLayout";
import { storageRectangleContains } from "../../../convex/model/storageLayout/storageZone";
import { AreaOverview } from "./AreaOverview";
import { BuildingAreaDetails } from "./BuildingAreaDetails";
import { BuildingStatusToggle } from "./BuildingStatusToggle";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { completeTask, returnFromTask } from "@/lib/taskNavigation";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { LayoutTaskBar } from "./LayoutTaskBar";
import {
  BlockedImpact,
  layoutFailure,
  MeasureInput,
  measuredMillimetres,
  OperationFailure,
  storageWriteMessage,
  zoneUnmeasuredCount,
} from "./layoutActions";

import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import {
  useDebouncedSearch,
  useScanContinuation,
} from "@/hooks/useScanContinuation";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useAuth } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import {
  Building2,
  ChevronRight,
  Map as MapIcon,
  Pen,
  PencilLine,
  Plus,
  Ruler,
  RotateCcw,
  Search,
  Trash2,
  Zap,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  Suspense,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";

import { FloorMap } from "@/components/storageLayouts/FloorMap";
import { sceneColors } from "@/components/storageScene/sceneColors";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { StoragePlacementLayer } from "@/components/storageLayouts/StorageZoneVisualizer";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
import { Link, useRouter } from "@/i18n/navigation";
import { PageBackButton } from "@/components/ui/PageBackButton";
import { PageBreadcrumbs } from "@/components/ui/PageBreadcrumbs";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  storageLayoutRefs,
  type StorageBuildingDetail,
  type StorageBuildingRow,
  type StorageFloorRow,
  type StorageLayoutStatus,
  type StorageStackPlacementRow,
  type StorageZoneRow,
  type BuildingLifecycleImpact,
  type LayoutReadiness,
  type LayoutReadinessIssue,
} from "@/lib/convex/storageLayoutApi";
import {
  ROUTES,
  storageBuildingPath,
  storageFloorPath,
  storageReviewPath,
} from "@/lib/navigation";
import {
  buildIsometricBuilding,
  pointsAttribute,
  projectIsometricPoint,
  unprojectIsometricDelta,
} from "@/lib/storageLayouts/isometricGeometry";
import { locationInventory } from "@/lib/storageLayouts/locationSelectors";
import { warehouseLabel } from "@/lib/workspace/workspace";

import { useCanManage } from "@/hooks/useCanManage";
import { useCan } from "@/hooks/useCan";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  storagePlacementBoxes,
  storagePlacementCorners,
} from "@/lib/storageLayouts/storagePlacementGeometry";

import {
  NewBuildingAction,
  StorageLocationCatalogue,
  type CatalogueFilters,
} from "./StorageLocationCatalogue";

function LoadingCard({ label }: { readonly label?: string }) {
  return (
    <LedgerPanelStatus
      state={{ kind: "LOADING" }}
      {...(label === undefined ? {} : { label })}
    />
  );
}

function BuildingLoading({
  buildingId,
  page,
}: {
  readonly buildingId: string;
  readonly page: "building" | "review";
}) {
  const t = useTranslations("StorageLayouts");
  return (
    <div className="space-y-4">
      <PageHeader
        title={t(page === "review" ? "reviewTitle" : "buildingCrumb")}
        breadcrumbs={[
          { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
          ...(page === "review"
            ? [
                {
                  label: t("buildingCrumb"),
                  href: storageBuildingPath(buildingId),
                },
              ]
            : []),
        ]}
        backFallbackHref={
          page === "review"
            ? storageBuildingPath(buildingId)
            : ROUTES.storageLayouts
        }
      />
      <LoadingCard />
      <div
        aria-hidden="true"
        className="space-y-4 rounded-lg border border-border p-4 sm:p-6"
      >
        <div className="flex flex-wrap justify-between gap-4">
          <Skeleton className="h-12 w-40" />
          <Skeleton className="h-12 w-52" />
        </div>
        <div className="grid gap-4 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <div className="flex gap-2 sm:flex-col">
            <Skeleton className="h-12 w-20 sm:w-full" />
            <Skeleton className="h-12 w-20 sm:w-full" />
          </div>
          <Skeleton className="h-64 w-full sm:h-96" />
        </div>
        <Skeleton className="h-8 w-2/3" />
      </div>
    </div>
  );
}

function QueryFailure() {
  const t = useTranslations("StorageLayouts");
  return <Notice tone="warning" title={t("loadError")} />;
}

/**
 * A building or review link whose building cannot be shown keeps its page
 * frame: a heading, the breadcrumb trail and header Back to the declared
 * parent (SS-02). A building in another warehouse reads as not found here, so
 * the hint names the selected one. A refused read is an authorization denial
 * on a live subscription, which updates by itself when access changes; it
 * shows its technical reference rather than a Retry that would repeat it.
 */
function BuildingUnavailable({
  warehouseId,
  buildingId,
  page,
  deniedRequestId,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly page: "building" | "review";
  readonly deniedRequestId?: string | undefined;
}) {
  const t = useTranslations("StorageLayouts");
  const { warehouses } = useWorkspace();
  const warehouse = warehouses?.find((option) => option.id === warehouseId);
  const denied = deniedRequestId !== undefined;
  return (
    <div className="space-y-4">
      <PageHeader
        title={t(denied ? "loadErrorTitle" : "notFoundTitle")}
        breadcrumbs={
          page === "review"
            ? [
                { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
                {
                  label: t("buildingCrumb"),
                  href: storageBuildingPath(buildingId),
                },
              ]
            : [{ label: t("breadcrumbRoot"), href: ROUTES.storageLayouts }]
        }
        backFallbackHref={
          page === "review"
            ? storageBuildingPath(buildingId)
            : ROUTES.storageLayouts
        }
      />
      {denied ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: deniedRequestId }}
        />
      ) : (
        <Notice
          tone="warning"
          title={t("notFound")}
          body={
            warehouse === undefined
              ? t("notFoundHintGeneric")
              : t("notFoundHint", { warehouse: warehouseLabel(warehouse) })
          }
          testId="building-not-found"
        >
          <Button asChild variant="outline">
            <Link href={ROUTES.storageLayouts}>{t("openBuildings")}</Link>
          </Button>
        </Notice>
      )}
    </div>
  );
}

export function StorageBuildingCatalogue() {
  const t = useTranslations("StorageLayouts");
  const { readiness } = useWorkspace();
  return (
    <div className="space-y-4">
      {readiness?.kind === "LOADING" && (
        <Suspense fallback={null}>
          <StorageCataloguePending />
        </Suspense>
      )}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loadingBuildings")}>
        {(warehouseId) => (
          <StorageLocationCatalogue key={warehouseId} warehouseId={warehouseId}>
            {(filters) => (
              <CatalogueContent warehouseId={warehouseId} {...filters} />
            )}
          </StorageLocationCatalogue>
        )}
      </QueryGate>
    </div>
  );
}

function CatalogueContent({
  warehouseId,
  search,
  status,
  onSearchChange,
  onStatusChange,
  onClearFilters,
}: { readonly warehouseId: string } & CatalogueFilters) {
  const t = useTranslations("StorageLayouts");
  const locale = useLocale();
  const { userId, orgId } = useAuth();
  const settled = useDebouncedSearch(search);
  const criteria = { warehouseId, search: settled, status };
  const paging = useCursorPagination({
    scope: `buildings:${orgId}:${userId}:${warehouseId}`,
    criteria,
  });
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
  const ready = outcome?.ok && outcome.value.status === "ready";
  const buildings = ready ? outcome.value.page : [];
  return (
    <div className="space-y-4">
      <StorageCatalogueFilters
        search={search}
        status={status}
        onSearchChange={onSearchChange}
        onStatusChange={onStatusChange}
        action={<NewBuildingAction />}
      />
      {outcome && (!outcome.ok || outcome.value.status === "reset") ? (
        <QueryFailure />
      ) : !ready ? (
        <LoadingCard label={t("loadingBuildings")} />
      ) : buildings.length === 0 ? (
        settled.trim() === "" && status === "ALL" ? (
          // A warehouse without buildings: first-use guidance, not a mismatch.
          <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
        ) : (
          <EmptyState
            title={
              settled.trim()
                ? t("noMatchesSearch", { search: settled })
                : t("noMatches")
            }
            body={t.rich("noMatchesBody", {
              filter: (text) => (
                <span className="whitespace-nowrap">{text}</span>
              ),
            })}
            action={
              <Button type="button" variant="outline" onClick={onClearFilters}>
                <RotateCcw aria-hidden="true" className="size-4" />
                {t("clearFilters")}
              </Button>
            }
          />
        )
      ) : (
        <div className="divide-y divide-border border-y border-border">
          {buildings.map((building) => (
            <BuildingCatalogueRow
              key={building.buildingId}
              building={building}
            />
          ))}
        </div>
      )}
      {(!ready ||
        buildings.length > 0 ||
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
          locale={locale === "th" ? "th" : "en"}
        />
      )}
    </div>
  );
}

function useBuildingRowState(building: StorageBuildingRow) {
  return useQuery(storageLayoutRefs.occupancy, {
    warehouseId: building.warehouseId,
    buildingId: building.buildingId,
  });
}

function BuildingCatalogueRow({ building }: { building: StorageBuildingRow }) {
  const t = useTranslations("StorageLayouts");
  const warehouseId = building.warehouseId;
  const outcome = useBuildingRowState(building);
  return (
    <article className="grid min-w-0 grid-cols-1 items-center gap-x-6 gap-y-2 py-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 items-start justify-between gap-3 lg:col-start-1">
        <div className="min-w-0 flex-1">
          <Link
            href={storageBuildingPath(building.buildingId)}
            className="flex min-h-12 items-center gap-2 rounded-md hover:text-link focus-visible:outline-2 focus-visible:outline-link"
          >
            <div className="min-w-0 flex-1">
              <span className="block font-mono text-xs break-all text-muted">
                {building.code}
              </span>
              <h2 className="text-base leading-6 font-semibold break-words">
                {building.name}
              </h2>
            </div>
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-link"
            />
          </Link>
        </div>
        <BuildingStatusToggle
          warehouseId={warehouseId}
          buildingId={building.buildingId}
          code={building.code}
          status={building.status}
          sharedControl={{
            loaded: outcome !== undefined,
            value: outcome?.ok ? outcome.value : null,
          }}
        />
      </div>
      <dl className="flex min-w-0 flex-wrap gap-x-6 gap-y-2 text-sm lg:col-start-1 lg:row-start-2">
        <Metric label={t("floors")} value={String(building.floorCount)} />
        <Metric
          label={t("dimensions")}
          value={`${metres(building.widthMm)} × ${metres(building.depthMm)} m`}
        />
      </dl>
      <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <BuildingCatalogueOccupancy outcome={outcome} />
      </div>
    </article>
  );
}

function BuildingCatalogueOccupancy({
  outcome,
}: {
  outcome: ReturnType<typeof useBuildingRowState>;
}) {
  if (!outcome) return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (!outcome.ok || !outcome.value)
    return (
      <LedgerPanelStatus
        state={{ kind: "ERROR", code: "OCCUPANCY_UNAVAILABLE" }}
      />
    );
  return <BuildingAreaDetails building={outcome.value} />;
}

export function StorageCatalogueFilters({
  search,
  status,
  onSearchChange,
  onStatusChange,
  action,
}: {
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
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-3 ${action ? "sm:grid-cols-[minmax(0,1fr)_14rem_auto]" : "sm:grid-cols-[minmax(0,1fr)_14rem]"}`}
    >
      <label
        className={`relative min-w-0 ${action ? "" : "col-span-2 sm:col-span-1"}`}
      >
        <span className="sr-only">{t("search")}</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <Input
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={t("search")}
          className="pl-10"
        />
      </label>
      <div className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1">
        <SelectControl
          value={status}
          onValueChange={(value) =>
            onStatusChange(value as StorageLayoutStatus | "ALL")
          }
          options={[
            { value: "ALL", label: t("allStatuses") },
            { value: "DRAFT", label: t("draft") },
            { value: "ACTIVE", label: t("active") },
            { value: "ARCHIVED", label: t("archived") },
          ]}
          placeholder={t("statusFilter")}
          emptyLabel={t("allStatuses")}
          label={t("statusFilter")}
        />
      </div>
      {action && (
        <div className="col-start-2 row-start-1 sm:col-start-3">{action}</div>
      )}
    </div>
  );
}

export function NewStorageBuildingForm() {
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <NewBuildingContent key={warehouseId} warehouseId={warehouseId} />
      )}
    </QueryGate>
  );
}

function NewBuildingContent({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("StorageLayouts");
  const router = useRouter();
  const canManage = useCanManage();
  const { permissionsReady, warehouses } = useWorkspace();
  const warehouse = warehouses?.find((option) => option.id === warehouseId);
  const create = useMutation(storageLayoutRefs.create);
  const operation = useAsyncOperation({
    scope: `new-building:${warehouseId}`,
    describeError: (code) => code || "UNKNOWN",
    navigation: "write",
  });
  const formRef = useRef<HTMLFormElement>(null);
  const [dirty, setDirty] = useState(false);
  const [floorCount, setFloorCount] = useState("1");
  const [refusal, setRefusal] = useState<string>();
  useNavigationDraft({
    dirty,
    pending: operation.busy,
    discard: () => {
      formRef.current?.reset();
      setFloorCount("1");
      setDirty(false);
    },
  });
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const form = formRef.current;
    if (!form || operation.busy) return;
    const data = new FormData(form);
    const measure = (name: string) =>
      measuredMillimetres(String(data.get(name) ?? "")) ?? Number.NaN;
    const payload = {
      warehouseId,
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      widthMm: measure("width"),
      depthMm: measure("depth"),
      defaultFloorHeightMm: measure("height"),
      floorCount: Number(data.get("floors")),
    };
    setRefusal(undefined);
    await operation.run(
      async () =>
        create({
          ...payload,
          requestId: operation.request(JSON.stringify(payload)),
        }),
      (outcome) => {
        if (!outcome.ok) setRefusal(outcome.denial.code);
        else if (!outcome.value.written) setRefusal(outcome.value.error.code);
        else {
          operation.clearRequests();
          setDirty(false);
          const destination = storageBuildingPath(outcome.value.documentId);
          // The creation entry is consumed: Back from the new building
          // returns to the catalogue the form was opened from.
          operation.complete(() => completeTask(destination, router.replace));
        }
      },
    );
  }
  if (permissionsReady && !canManage)
    return (
      <div className="max-w-3xl space-y-3">
        <Notice tone="muted" title={t("layoutActions.newBuildingDenied")} />
        <Button
          type="button"
          variant="outline"
          onClick={() => returnFromTask(ROUTES.storageLayouts, router.replace)}
        >
          {t("back")}
        </Button>
      </div>
    );
  const count = Number(floorCount);
  return (
    <>
      <form
        aria-busy={operation.busy}
        ref={formRef}
        onSubmit={submit}
        onInput={() => setDirty(true)}
        className="grid max-w-3xl gap-4 rounded-lg border border-border bg-surface p-4 sm:p-6"
      >
        {warehouse ? (
          <p className="text-sm text-muted">
            {t("layoutActions.newBuildingDestination", {
              warehouse: `${warehouse.code} · ${warehouse.name}`,
            })}
          </p>
        ) : null}
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label={t("code")}
            name="code"
            disabled={operation.busy}
            placeholder={t("layoutActions.newBuildingCodePlaceholder")}
            autoComplete="off"
            required
          />
          <Field
            label={t("name")}
            name="name"
            disabled={operation.busy}
            placeholder={t("layoutActions.newBuildingNamePlaceholder")}
            autoComplete="off"
            required
          />
          <fieldset className="min-w-0 space-y-3 sm:col-span-2">
            <legend className="text-sm font-medium text-text">
              {t("dimensions")}
            </legend>
            <p
              id="new-building-measure-hint"
              className="text-xs leading-relaxed text-muted"
            >
              {t("layoutActions.measureHint")}
            </p>
            <div className="grid gap-5 sm:grid-cols-3">
              {(["width", "depth", "height"] as const).map((name) => (
                <MeasureField
                  key={name}
                  disabled={operation.busy}
                  label={t(name)}
                  name={name}
                  min={0.001}
                  placeholder={t("layoutActions.newBuildingMeasurePlaceholder")}
                  sharedHintId="new-building-measure-hint"
                  required
                />
              ))}
            </div>
          </fieldset>
          <Field
            label={t("floors")}
            name="floors"
            disabled={operation.busy}
            type="number"
            min="1"
            max="50"
            step="1"
            value={floorCount}
            onChange={(event) => setFloorCount(event.target.value)}
            {...(Number.isSafeInteger(count) && count >= 1
              ? { hint: t("layoutActions.newBuildingFloorsHint", { count }) }
              : {})}
            required
          />
          <div className="sm:col-span-2">
            <OperationFailure
              failure={layoutFailure(refusal, operation)}
              onRetry={() => void submit()}
              retrying={operation.busy}
            />
          </div>
          <div className="flex gap-3 sm:col-span-2">
            <Button disabled={operation.busy}>
              {operation.busy && <Spinner aria-hidden="true" />}
              {operation.busy ? t("creating") : t("create")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={operation.busy}
              onClick={() =>
                returnFromTask(ROUTES.storageLayouts, router.replace)
              }
            >
              {t("back")}
            </Button>
          </div>
        </div>
      </form>
      <p
        role="status"
        aria-live="polite"
        className="max-w-3xl px-4 text-sm text-muted empty:hidden sm:px-6"
      >
        {operation.busy ? t("creating") : ""}
      </p>
    </>
  );
}

function MeasureField({
  label,
  name,
  hint,
  sharedHintId,
  ...props
}: {
  readonly label: string;
  readonly name: string;
  readonly hint?: string;
  readonly sharedHintId?: string;
} & React.ComponentProps<typeof MeasureInput>) {
  const t = useTranslations("StorageLayouts.layoutActions");
  return (
    <FormField
      id={name}
      label={label}
      required={props.required ?? false}
      hint={sharedHintId ? undefined : (hint ?? t("measureHint"))}
    >
      {(field) => (
        <MeasureInput
          {...field}
          name={name}
          {...props}
          aria-describedby={sharedHintId ?? field["aria-describedby"]}
        />
      )}
    </FormField>
  );
}

function Field({
  label,
  name,
  hint,
  error,
  ...props
}: {
  readonly label: string;
  readonly name: string;
  readonly hint?: string;
  readonly error?: string;
} & React.ComponentProps<typeof Input>) {
  return (
    <FormField
      id={name}
      label={label}
      required={props.required ?? false}
      hint={hint}
      error={error}
    >
      {(field) => <Input {...field} name={name} {...props} />}
    </FormField>
  );
}

export function StorageBuildingEditor({
  buildingId,
}: {
  readonly buildingId: string;
}) {
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <BuildingContent warehouseId={warehouseId} buildingId={buildingId} />
      )}
    </QueryGate>
  );
}

function BuildingContent({
  warehouseId,
  buildingId,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
}) {
  const outcome = useStorageBuilding(warehouseId, buildingId);
  if (outcome === undefined)
    return <BuildingLoading buildingId={buildingId} page="building" />;
  if (!outcome.ok || !outcome.value.found)
    return (
      <BuildingUnavailable
        warehouseId={warehouseId}
        buildingId={buildingId}
        page="building"
        deniedRequestId={outcome.ok ? undefined : outcome.requestId}
      />
    );
  const { building: savedBuilding, floors } = outcome.value;
  const unmeasuredPalletCount = floors.reduce(
    (sum, floor) =>
      sum +
      floor.storageZones.reduce(
        (count, zone) => count + (zone.unmeasuredPalletCount ?? 0),
        0,
      ),
    0,
  );
  const building = {
    ...savedBuilding,
    unmeasuredPalletCount,
    measuredAreaPartial: unmeasuredPalletCount > 0,
  };
  const placements = floors.flatMap((floor) =>
    floor.storageZones.flatMap((zone) => zone.placements),
  );
  return (
    <div className="space-y-4">
      <div className="min-w-0">
        <BuildingModelWorkspace
          building={building}
          floors={floors}
          statusAction={
            <>
              <BuildingStatusToggle
                warehouseId={warehouseId}
                buildingId={buildingId}
                code={building.code}
                status={building.status}
              />
              <BuildingReviewAction
                buildingId={buildingId}
                status={building.status}
              />
            </>
          }
          settingsAction={
            <BuildingSettingsDialog
              warehouseId={warehouseId}
              building={building}
              placements={placements}
              topFloor={floors.at(-1)}
            />
          }
        />
      </div>
    </div>
  );
}

/** The discoverable server-checked path to activation (F15). */
function BuildingReviewAction({
  buildingId,
  status,
}: {
  readonly buildingId: string;
  readonly status: StorageLayoutStatus;
}) {
  const t = useTranslations("StorageLayouts");
  if (!useCan("masterData.storageLayout.activate") || status === "ACTIVE")
    return null;
  return (
    <Button asChild size="sm" variant="outline" className="min-h-11">
      <Link href={storageReviewPath(buildingId)}>
        {status === "ARCHIVED" ? t("layoutActions.reactivate") : t("review")}
      </Link>
    </Button>
  );
}

export function BuildingSettingsDialog({
  warehouseId,
  building,
  placements = [],
  topFloor,
}: {
  readonly warehouseId: string;
  readonly building: StorageBuildingRow;
  readonly placements?: readonly StorageStackPlacementRow[];
  /** New floors copy the top floor's footprint; shown in the preview. */
  readonly topFloor?: Pick<StorageFloorRow, "widthMm" | "depthMm"> | undefined;
}) {
  const t = useTranslations("StorageLayouts");
  // Read-only users get no editable-looking settings (F08); the header
  // already shows the building's dimensions. The server still authorizes.
  if (!useCanManage()) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t("openSettings")}
          title={t("openSettings")}
          className="shrink-0 text-muted hover:text-text"
        >
          <Pen aria-hidden="true" className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={t("closeSettings")}
        className="max-w-3xl gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="border-b border-border px-6 py-5 pr-16">
          <DialogTitle>{t("settingsTitle")}</DialogTitle>
          <DialogDescription>{t("settingsDescription")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[calc(100dvh-10rem)] space-y-6 overflow-y-auto p-6">
          {building.status === "ARCHIVED" ? (
            <ArchivedBuildingNotice buildingId={building.buildingId} />
          ) : (
            <>
              <BuildingDimensionsForm
                warehouseId={warehouseId}
                building={building}
                placements={placements}
              />
              <BuildingFloorCountForm
                warehouseId={warehouseId}
                building={building}
                topFloor={topFloor}
              />
              <BuildingArchiveSection
                warehouseId={warehouseId}
                building={building}
              />
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ArchivedBuildingNotice({
  buildingId,
}: {
  readonly buildingId: string;
}) {
  const t = useTranslations("StorageLayouts");
  const canActivate = useCan("masterData.storageLayout.activate");
  return (
    <Notice tone="muted" title={t("layoutActions.archivedNotice")}>
      {canActivate ? (
        <Button asChild variant="outline" size="sm" className="mt-3">
          <Link href={storageReviewPath(buildingId)}>
            {t("layoutActions.reactivate")}
          </Link>
        </Button>
      ) : null}
    </Notice>
  );
}

type DimensionDraft = {
  readonly name: string;
  readonly width: string;
  readonly depth: string;
  readonly height: string;
};
const dimensionDraft = (building: StorageBuildingRow): DimensionDraft => ({
  name: building.name,
  width: String(metres(building.widthMm)),
  depth: String(metres(building.depthMm)),
  height: String(metres(building.defaultFloorHeightMm)),
});
const sameDraft = (a: DimensionDraft, b: DimensionDraft) =>
  a.name === b.name &&
  a.width === b.width &&
  a.depth === b.depth &&
  a.height === b.height;

/**
 * Name and envelope, with their own saved baseline and draft registration.
 * Saving here never clears or replaces the floor-count draft (F11).
 */
function BuildingDimensionsForm({
  warehouseId,
  building,
  placements,
}: {
  readonly warehouseId: string;
  readonly building: StorageBuildingRow;
  readonly placements: readonly StorageStackPlacementRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const update = useMutation(storageLayoutRefs.update);
  const operation = useAsyncOperation({
    scope: `building-dimensions:${warehouseId}:${building.buildingId}`,
    describeError: (code) => code || "NETWORK_ERROR",
    navigation: "write",
  });
  const [baseline, setBaseline] = useState(() => ({
    version: building.version,
    draft: dimensionDraft(building),
  }));
  const [draft, setDraft] = useState(baseline.draft);
  const [refusal, setRefusal] = useState<string>();
  const [blocked, setBlocked] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = !sameDraft(draft, baseline.draft);
  // A newer server version replaces a clean form only; a dirty draft keeps
  // its values and is protected by the version check on save.
  if (building.version > baseline.version && !dirty) {
    const next = dimensionDraft(building);
    setBaseline({ version: building.version, draft: next });
    setDraft(next);
  }
  useNavigationDraft({
    dirty,
    pending: operation.busy,
    discard: () => {
      setDraft(baseline.draft);
      setBlocked(false);
    },
  });
  const stockCount = placements.length + (building.unmeasuredPalletCount ?? 0);
  const heightMm = measuredMillimetres(draft.height);
  const heightChanged = heightMm !== building.defaultFloorHeightMm;
  const change = (field: keyof DimensionDraft) => (value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setBlocked(false);
    setSaved(false);
  };
  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (operation.busy) return;
    if (stockCount > 0 && heightChanged) {
      setBlocked(true);
      return;
    }
    const submitted = draft;
    const payload = {
      warehouseId,
      buildingId: building.buildingId,
      expectedVersion: baseline.version,
      name: submitted.name,
      widthMm: measuredMillimetres(submitted.width) ?? Number.NaN,
      depthMm: measuredMillimetres(submitted.depth) ?? Number.NaN,
      defaultFloorHeightMm: heightMm ?? Number.NaN,
    };
    setRefusal(undefined);
    setSaved(false);
    await operation.run(
      () =>
        update({
          ...payload,
          requestId: operation.request(JSON.stringify(payload)),
        }),
      (result) => {
        if (!result.ok) setRefusal(result.denial.code);
        else if (!result.value.written) setRefusal(result.value.error.code);
        else {
          operation.clearRequests();
          setBaseline({ version: baseline.version + 1, draft: submitted });
          setSaved(true);
        }
      },
    );
  }
  return (
    <form onSubmit={save} className="grid gap-4" aria-label={t("dimensions")}>
      <FormField id="building-settings-name" label={t("name")} required>
        {(field) => (
          <Input
            {...field}
            name="name"
            value={draft.name}
            onChange={(event) => change("name")(event.target.value)}
            required
          />
        )}
      </FormField>
      <fieldset className="min-w-0 space-y-3">
        <legend className="text-sm font-semibold">{t("dimensions")}</legend>
        <p id="building-settings-measure-hint" className="text-sm text-muted">
          {t("layoutActions.measureHint")}
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {(["width", "depth", "height"] as const).map((field) => (
            <MeasureField
              key={field}
              label={t(field)}
              name={field}
              min={0.001}
              value={draft[field]}
              onChange={(event) => change(field)(event.target.value)}
              sharedHintId="building-settings-measure-hint"
              required
            />
          ))}
        </div>
      </fieldset>
      {blocked ? (
        <BlockedImpact
          placements={placements}
          unmeasuredCount={building.unmeasuredPalletCount ?? 0}
          currentPlan={`${metres(building.defaultFloorHeightMm)} m`}
          proposedPlan={`${draft.height} m`}
          onBack={() => setBlocked(false)}
        />
      ) : null}
      <OperationFailure
        failure={layoutFailure(refusal, operation)}
        onRetry={() => void save()}
        retrying={operation.busy}
      />
      {saved && !dirty ? (
        <p role="status" className="text-sm text-success">
          {t("layoutActions.buildingSaved")}
        </p>
      ) : null}
      {blocked ? null : (
        <Button size="default" disabled={operation.busy || !dirty}>
          {operation.busy
            ? t("saving")
            : heightChanged && stockCount > 0
              ? t("reviewImpact")
              : t("saveBuilding")}
        </Button>
      )}
    </form>
  );
}

/** Adds floors by final total, with an explicit before/after preview (F10). */
function BuildingFloorCountForm({
  warehouseId,
  building,
  topFloor,
}: {
  readonly warehouseId: string;
  readonly building: StorageBuildingRow;
  readonly topFloor?: Pick<StorageFloorRow, "widthMm" | "depthMm"> | undefined;
}) {
  const t = useTranslations("StorageLayouts");
  const changeFloorCount = useMutation(storageLayoutRefs.changeFloorCount);
  const operation = useAsyncOperation({
    scope: `building-floors:${warehouseId}:${building.buildingId}`,
    describeError: (code) => code || "NETWORK_ERROR",
    navigation: "write",
  });
  const suggested = String(building.floorCount + 1);
  const [base, setBase] = useState(building.floorCount);
  const [total, setTotal] = useState(suggested);
  const [refusal, setRefusal] = useState<string>();
  const [added, setAdded] = useState<number>();
  const lastCommand = useRef<Parameters<typeof changeFloorCount>[0]>(undefined);
  const dirty = total !== String(base + 1);
  if (building.floorCount !== base && !dirty) {
    setBase(building.floorCount);
    setTotal(suggested);
  }
  useNavigationDraft({
    dirty,
    pending: operation.busy,
    discard: () => setTotal(String(base + 1)),
  });
  const next = Number(total);
  const valid =
    Number.isSafeInteger(next) && next > building.floorCount && next <= 50;
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!valid || operation.busy) return;
    const payload = {
      warehouseId,
      buildingId: building.buildingId,
      expectedVersion: building.version,
      floorCount: next,
    };
    const command = {
      ...payload,
      requestId: operation.request(JSON.stringify(payload)),
    };
    lastCommand.current = command;
    await send(command);
  }
  async function send(command: Parameters<typeof changeFloorCount>[0]) {
    if (operation.busy) return;
    setRefusal(undefined);
    setAdded(undefined);
    await operation.run(
      () => changeFloorCount(command),
      (result) => {
        if (!result.ok) setRefusal(result.denial.code);
        else if (!result.value.written) setRefusal(result.value.error.code);
        else {
          operation.clearRequests();
          lastCommand.current = undefined;
          setBase(command.floorCount);
          setTotal(String(command.floorCount + 1));
          setAdded(command.floorCount);
        }
      },
    );
  }
  return (
    <form
      onSubmit={submit}
      className="grid gap-3 border-t border-border pt-4"
      aria-label={t("addFloors")}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            label={t("layoutActions.floorCountTotal")}
            name="floorCount"
            type="number"
            min={building.floorCount + 1}
            max="50"
            step="1"
            value={total}
            onChange={(event) => {
              setTotal(event.target.value);
              setAdded(undefined);
            }}
          />
        </div>
        <Button
          size="default"
          variant="outline"
          disabled={operation.busy || !valid}
        >
          {operation.busy ? t("saving") : t("addFloors")}
        </Button>
      </div>
      <p className="text-sm text-muted" aria-live="polite">
        {valid
          ? t("layoutActions.floorCountPreview", {
              current: building.floorCount,
              next,
              first: building.floorCount + 1,
              added: next - building.floorCount,
              width: metres(topFloor?.widthMm ?? building.widthMm),
              depth: metres(topFloor?.depthMm ?? building.depthMm),
            })
          : t("layoutActions.floorCountUnchanged", {
              current: building.floorCount,
            })}
      </p>
      <OperationFailure
        failure={layoutFailure(refusal, operation)}
        onRetry={() => {
          // A refreshed count/version must never turn Retry into another add.
          if (lastCommand.current) void send(lastCommand.current);
        }}
        retrying={operation.busy}
      />
      {added !== undefined && !dirty ? (
        <p role="status" className="text-sm text-success">
          {t("layoutActions.floorsAdded", { count: added })}
        </p>
      ) : null}
      <RemoveTopFloor warehouseId={warehouseId} building={building} />
    </form>
  );
}

/** Safe correction of an over-created floor; the server proves it is empty. */
function RemoveTopFloor({
  warehouseId,
  building,
}: {
  readonly warehouseId: string;
  readonly building: StorageBuildingRow;
}) {
  const t = useTranslations("StorageLayouts");
  const remove = useMutation(storageLayoutRefs.removeTopFloor);
  const operation = useAsyncOperation({
    scope: `building-remove-floor:${warehouseId}:${building.buildingId}`,
    describeError: (code) => code || "NETWORK_ERROR",
    navigation: "write",
  });
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const [removed, setRemoved] = useState<number>();
  const [reviewedFloor, setReviewedFloor] = useState(building.floorCount);
  const reviewedCommand = useRef<Parameters<typeof remove>[0]>(undefined);
  const floor = building.floorCount;
  if (floor <= 1 && !open) return null;
  async function confirm() {
    const command = reviewedCommand.current;
    if (!command || operation.busy) return;
    setRefusal(undefined);
    await operation.run(
      () => remove(command),
      (result) => {
        if (!result.ok) setRefusal(result.denial.code);
        else if (!result.value.written) setRefusal(result.value.error.code);
        else {
          operation.clearRequests();
          setRemoved(command.floorNumber);
          operation.complete(() => setOpen(false));
        }
      },
    );
  }
  const failure = layoutFailure(refusal, operation);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={floor <= 1}
        onClick={() => {
          // Confirm and retry refer to the floor actually reviewed on open.
          // Reactive counts must not advance an uncertain destructive command.
          const payload = {
            warehouseId,
            buildingId: building.buildingId,
            expectedVersion: building.version,
            floorNumber: floor,
          };
          reviewedCommand.current = {
            ...payload,
            requestId: operation.request(JSON.stringify(payload)),
          };
          setReviewedFloor(floor);
          setRefusal(undefined);
          setOpen(true);
        }}
      >
        <Trash2 aria-hidden="true" className="size-4" />
        {t("layoutActions.removeTopFloor", { floor })}
      </Button>
      {removed !== undefined ? (
        <p role="status" className="text-sm text-success">
          {t("layoutActions.floorRemoved", { floor: removed })}
        </p>
      ) : null}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t("layoutActions.removeTopFloorTitle", { floor: reviewedFloor })}
        description={t("layoutActions.removeTopFloorDescription")}
        cancelLabel={t("cancel")}
        confirmLabel={t("layoutActions.removeTopFloorConfirm")}
        pendingLabel={t("layoutActions.removingFloor")}
        tone="destructive"
        pending={operation.busy}
        onConfirm={() => void confirm()}
        error={
          failure === undefined
            ? undefined
            : failure.thrown
              ? t("layoutActions.failure.network")
              : storageWriteMessage(t, failure.code)
        }
      />
    </div>
  );
}

/** Archive is reachable, scoped and explained; the server enforces occupancy. */
function BuildingArchiveSection({
  warehouseId,
  building,
}: {
  readonly warehouseId: string;
  readonly building: StorageBuildingRow;
}) {
  const t = useTranslations("StorageLayouts");
  const canActivate = useCan("masterData.storageLayout.activate");
  const archive = useMutation(storageLayoutRefs.archive);
  const operation = useAsyncOperation({
    scope: `building-archive:${warehouseId}:${building.buildingId}`,
    describeError: (code) => code || "NETWORK_ERROR",
    navigation: "write",
  });
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const impact = useQuery(
    storageLayoutRefs.lifecycleImpact,
    open && canActivate
      ? { warehouseId, buildingId: building.buildingId }
      : "skip",
  );
  if (!canActivate) return null;
  const value = impact?.ok ? impact.value : undefined;
  async function confirm() {
    if (
      !value?.found ||
      value.version === undefined ||
      value.capacityExceeded === true ||
      value.canArchive === false ||
      value.occupied === true
    )
      return;
    const payload = {
      warehouseId,
      buildingId: building.buildingId,
      expectedVersion: value.version,
    };
    setRefusal(undefined);
    await operation.run(
      () =>
        archive({
          ...payload,
          requestId: operation.request(JSON.stringify(payload)),
        }),
      (result) => {
        if (!result.ok) setRefusal(result.denial.code);
        else if (!result.value.written) setRefusal(result.value.error.code);
        else {
          operation.clearRequests();
          operation.complete(() => setOpen(false));
        }
      },
    );
  }
  const failure = layoutFailure(refusal, operation);
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">
        {t("layoutActions.lifecycleSection")}
      </h3>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setRefusal(undefined);
          setOpen(true);
        }}
      >
        {t("layoutActions.archiveBuilding")}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t("layoutActions.archiveBuildingTitle", { name: building.name })}
        description={t("layoutActions.archiveBuildingDescription")}
        cancelLabel={t("cancel")}
        confirmLabel={t("layoutActions.archiveBuilding")}
        pendingLabel={t("layoutActions.archiving")}
        tone="destructive"
        pending={operation.busy}
        confirmDisabled={
          !value?.found ||
          value.occupied === true ||
          value.capacityExceeded === true ||
          value.canArchive === false
        }
        onConfirm={() => void confirm()}
        error={
          failure === undefined
            ? undefined
            : failure.thrown
              ? t("layoutActions.failure.network")
              : storageWriteMessage(t, failure.code)
        }
      >
        <LifecycleImpactSummary impact={value} loading={impact === undefined} />
        {value?.capacityExceeded ? (
          <Notice
            tone="warning"
            title={storageWriteMessage(t, "LAYOUT_CAPACITY_LIMIT")}
          />
        ) : null}
        {value?.occupied ? (
          <Notice tone="warning" title={t("layoutActions.archiveOccupied")} />
        ) : null}
      </ConfirmDialog>
    </section>
  );
}

export function LifecycleImpactSummary({
  impact,
  loading,
}: {
  readonly impact: BuildingLifecycleImpact | undefined;
  readonly loading: boolean;
}) {
  const t = useTranslations("StorageLayouts");
  if (loading)
    return (
      <p role="status" className="text-sm text-muted">
        {t("layoutActions.impactLoading")}
      </p>
    );
  if (!impact?.found) return null;
  return (
    <p className="text-sm font-medium" data-testid="lifecycle-impact">
      {impact.complete === false ||
      impact.namedRegistrationCountComplete === false ? (
        <span className="mb-1 block font-normal text-muted">
          {t("layoutActions.impactCountsMinimum")}
        </span>
      ) : null}
      {t("layoutActions.impactCounts", {
        zones: impact.zoneCount ?? 0,
        positions: impact.positionCount ?? 0,
        named: impact.namedRegistrationCount ?? 0,
      })}
    </p>
  );
}

export function IsometricBuilding({
  building,
  floors,
  highlightedFloorNumber,
  action,
  onOpenFloor,
  openFloorDisabled = false,
}: {
  readonly building: StorageBuildingRow;
  readonly floors: readonly StorageFloorRow[];
  readonly highlightedFloorNumber?: number;
  readonly action?: ReactNode;
  readonly onOpenFloor?: (floor: number) => void;
  readonly openFloorDisabled?: boolean;
}) {
  const t = useTranslations("StorageLayouts");
  const th = useLocale() === "th";
  const gridId = useId();
  const { svg, size } = useFloorMapViewport();
  const geometry = useMemo(
    () =>
      buildIsometricBuilding(
        floors.map((floor) => ({
          floorNumber: floor.floorNumber,
          widthMm: floor.widthMm ?? building.widthMm,
          depthMm: floor.depthMm ?? building.depthMm,
          heightMm: floor.heightMm ?? building.defaultFloorHeightMm,
          ...(floor.offsetXMm === undefined
            ? {}
            : { offsetXMm: floor.offsetXMm }),
          ...(floor.offsetYMm === undefined
            ? {}
            : { offsetYMm: floor.offsetYMm }),
        })),
        { scale: 0.012, gap: 0 },
      ),
    [building, floors],
  );
  // Labels occupy their own gutter and paint after every slab. Physical points,
  // floor offsets and the non-exploded stack remain exactly as computed above.
  const labelGutter = Math.max(
    geometry.viewBox.width * 0.28,
    geometry.viewBox.height * 0.25,
  );
  const viewWidth = geometry.viewBox.width + labelGutter;
  const viewHeight = Math.max(
    geometry.viewBox.height,
    ((floors.length * 24 + 32) * viewWidth) / (size?.width ?? 320),
  );
  const viewY = geometry.viewBox.y - (viewHeight - geometry.viewBox.height) / 2;
  const labelUnit = Math.max(
    viewWidth / (size?.width ?? 320),
    viewHeight / (size?.height ?? 352),
  );
  const anchors = geometry.slabs
    .map((slab) => ({
      floorNumber: slab.floorNumber,
      x: slab.left[0]!.x,
      y: (slab.left[0]!.y + slab.left[3]!.y) / 2,
    }))
    .sort((a, b) => a.y - b.y);
  const firstY = anchors[0]?.y ?? 0;
  const lastY = anchors.at(-1)?.y ?? firstY;
  const labelSpan = Math.max(
    lastY - firstY,
    (anchors.length - 1) * 20 * labelUnit,
  );
  const labelStart = Math.max(
    viewY + 10 * labelUnit,
    (firstY + lastY - labelSpan) / 2,
  );
  const labelX = geometry.viewBox.x - labelGutter + 8 * labelUnit;
  return (
    <figure className="relative overflow-hidden rounded-lg border border-border bg-surface p-4">
      <figcaption className="flex flex-wrap items-start justify-between gap-2 text-sm">
        <div>
          <p className="font-semibold">{t("modelLabel")}</p>
          <p className="mt-1 text-muted">
            {t("totalHeight")}: {metres(building.totalHeightMm)}{" "}
            {th ? "ม." : "m"}
          </p>
        </div>
        {action}
      </figcaption>
      <svg
        ref={svg}
        role="img"
        aria-label={t("modelLabel")}
        viewBox={`${geometry.viewBox.x - labelGutter} ${viewY} ${viewWidth} ${viewHeight}`}
        className="h-auto max-h-[22rem] w-full sm:h-[26rem] sm:max-h-none"
        style={{
          aspectRatio: `${viewWidth} / ${viewHeight}`,
          // CSS minimum wins over the nominal cap for many-floor label fit.
          minHeight: floors.length * 24 + 64,
        }}
      >
        <defs>
          <pattern
            id={gridId}
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 24 0 L 0 0 0 24"
              className="fill-none stroke-border/35"
              strokeWidth="0.75"
            />
          </pattern>
        </defs>
        <rect
          x={geometry.viewBox.x}
          y={geometry.viewBox.y}
          width={geometry.viewBox.width}
          height={geometry.viewBox.height}
          fill={`url(#${gridId})`}
          opacity="0.35"
        />
        <g>
          {geometry.slabs.map((slab) => (
            <g key={slab.floorNumber} data-model-floor={slab.floorNumber}>
              <polygon
                points={pointsAttribute(slab.left)}
                className="fill-link/15 stroke-link/80"
              />
              <polygon
                points={pointsAttribute(slab.right)}
                className="fill-link/25 stroke-link/80"
              />
              <polygon
                points={pointsAttribute(slab.top)}
                className={
                  highlightedFloorNumber === slab.floorNumber
                    ? "fill-link/35 stroke-link"
                    : "fill-raised stroke-link/80"
                }
                strokeWidth={
                  highlightedFloorNumber === slab.floorNumber ? 2.5 : 1
                }
              />
            </g>
          ))}
        </g>
        <g data-model-labels>
          {anchors.map((anchor, index) => {
            const y =
              labelStart +
              (index * labelSpan) / Math.max(1, anchors.length - 1);
            return (
              <g key={anchor.floorNumber}>
                <path
                  d={`M ${geometry.viewBox.x - 8 * labelUnit} ${y} L ${anchor.x - 4 * labelUnit} ${anchor.y} L ${anchor.x} ${anchor.y}`}
                  className="fill-none stroke-muted"
                  strokeWidth={labelUnit}
                />
                <text
                  x={labelX}
                  y={y}
                  dominantBaseline="central"
                  fontSize={14 * labelUnit}
                  className="fill-text"
                  fontWeight={
                    highlightedFloorNumber === anchor.floorNumber ? 700 : 500
                  }
                >
                  {t("floor", { floor: anchor.floorNumber })}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      <dl className="divide-y divide-border border-t border-border text-sm">
        {[...floors].reverse().map((floor) => (
          <div
            key={floor.floorId}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
          >
            <dt className="font-semibold">
              {onOpenFloor ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="max-w-full justify-start px-2 text-left whitespace-normal"
                  style={{ minHeight: "var(--spacing-touch)" }}
                  aria-label={t("openFloorOnMap", { floor: floor.floorNumber })}
                  disabled={openFloorDisabled}
                  onClick={() => onOpenFloor(floor.floorNumber)}
                >
                  {t("floor", { floor: floor.floorNumber })}
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0"
                  />
                </Button>
              ) : (
                t("floor", { floor: floor.floorNumber })
              )}
              {highlightedFloorNumber === floor.floorNumber && (
                <span className="ml-2 text-xs text-muted">
                  {t("selectedMode")}
                </span>
              )}
            </dt>
            <dd className="text-muted tabular-nums">
              {metres(floor.widthMm ?? building.widthMm)} ×{" "}
              {metres(floor.depthMm ?? building.depthMm)} ×{" "}
              {metres(floor.heightMm ?? building.defaultFloorHeightMm)}{" "}
              {th ? "ม." : "m"} ·{" "}
              {t("floorLocationCount", { count: floor.storageZones.length })}
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

type FloorEditorHandle = { save: () => Promise<boolean> };
export function BuildingModelWorkspace({
  building,
  floors,
  settingsAction,
  statusAction,
}: {
  readonly building: StorageBuildingRow;
  readonly floors: readonly StorageFloorRow[];
  readonly settingsAction?: ReactNode;
  readonly statusAction?: ReactNode;
}) {
  const t = useTranslations("StorageLayouts");
  const canManage = useCanManage();
  const query = useWorkspaceQuery();
  const params = new URLSearchParams(query);
  const defaultFloor =
    floors.find((floor) =>
      floor.storageZones.some(
        (zone) =>
          zone.placements.length + (zone.unmeasuredPalletCount ?? 0) > 0,
      ),
    ) ??
    floors.find((floor) => floor.storageZones.length > 0) ??
    floors[0];
  const selectedFloor =
    floors.find((floor) => floor.floorNumber === Number(params.get("floor"))) ??
    defaultFloor;
  const selectedFloorNumber = selectedFloor?.floorNumber ?? 1;
  const requestedView =
    params.get("view") === "building" ? "building" : "storage";
  const { permissionsReady } = useWorkspace();
  const editable = canManage && building.status !== "ARCHIVED";
  const [dirty, setDirty] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  // Any floor or spot write: blocks editor closure and floor actions.
  const [pending, setPending] = useState(false);
  // The floor draft's own write. A spot write is guarded by the spot editor's
  // registrations, which settle in the same commit as the write; this mirror
  // arrives renders later and would hold the floor draft pending while the
  // spot editor's live completion closes it (SS-05).
  const [floorWritePending, setFloorWritePending] = useState(false);
  const [reset, setReset] = useState(0);
  const editorRef = useRef<FloorEditorHandle>(null);
  // The floor editor is an owned workflow step (`editing=1`). Opening pushes
  // it; Close, Cancel and native/header Back consume it. A direct
  // `editing=1` link has no owned entry, so closing replaces the query and
  // returns to the same building view. Permissions are still loading on a
  // direct link, so the step stays available until they are known.
  const editorScope = `storage-floor-editor:${building.buildingId}`;
  const floorDraftScope = `storage-floor-draft:${building.buildingId}`;
  const editStep = useWorkflowStep(
    "editing",
    editorScope,
    !permissionsReady || editable,
    undefined,
    { priority: 10, blocked: pending },
  );
  const editing = editable && editStep.active;
  const view = editing ? "storage" : requestedView;
  const guard = useNavigationDraft({
    // Earlier steps inside the floor editor (impact review, offset editor)
    // retain this draft; closing the editor itself asks first.
    workflowScope: floorDraftScope,
    // A spot editor owns its own draft and history. Only the open
    // unavailable-area editor, whose edits join this draft, also protects it.
    dirty: dirty || (editing && dialogOpen),
    pending: floorWritePending,
    ...(dialogOpen ? { saveBlockedReason: t("finishOpenEditor") } : {}),
    save: async () => (await editorRef.current?.save()) ?? false,
    discard: () => {
      setDirty(false);
      setReset((value) => value + 1);
    },
  });
  function select(change: { floor?: number; view?: string }) {
    const apply = () =>
      updateBrowserQuery(
        (query) => {
          query.set("floor", String(change.floor ?? selectedFloorNumber));
          query.set("view", change.view ?? requestedView);
          query.delete("editZone");
        },
        { event: workspaceStateEvent },
      );
    // Leaving the editor for another floor or view consumes its entry first,
    // so the next Back never reopens a stale editor.
    if (editStep.active) editStep.complete(apply);
    else guard.requestTransition(apply);
  }
  const openEditor = () => {
    if (!editable || pending || editStep.active) return;
    editStep.enter();
  };
  const closeEditor = () => {
    if (pending) return;
    editStep.back();
  };
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-sm:w-full">
          <div className="mb-1 hidden min-[851px]:block">
            <PageBreadcrumbs
              trail={[
                { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
              ]}
              current={building.name}
            />
          </div>
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
            <PageBackButton fallbackHref={ROUTES.storageLayouts} />
            <h1 className="min-w-0 flex-1 text-xl leading-7 font-semibold break-words text-text">
              {building.name}
            </h1>
            {/* The edit trigger sits outside the heading so its name stays the building name. */}
            {!dirty && settingsAction}
            <p className="col-span-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              <span className="font-mono">{building.code}</span>
              <span>
                {t("dimensions")}: {metres(building.widthMm)} ×{" "}
                {metres(building.depthMm)} m · {t("totalHeight")}:{" "}
                {metres(building.totalHeightMm)} m
              </span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between">
          {statusAction}
          <div
            role="group"
            aria-label={t("buildingView")}
            className="flex gap-1 rounded-lg bg-raised"
          >
            <Button
              type="button"
              size="sm"
              variant={view === "storage" ? "active" : "ghost"}
              aria-label={t("storageFloorView")}
              title={t("storageFloorView")}
              className="min-h-11 min-w-11"
              aria-pressed={view === "storage"}
              onClick={() => select({ view: "storage" })}
            >
              <MapIcon aria-hidden="true" className="size-4" />
              <span aria-hidden="true">
                {t("layoutActions.task.storageMapLabel")}
              </span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant={view === "building" ? "active" : "ghost"}
              aria-label={t("buildingModelView")}
              title={t("buildingModelView")}
              className="min-h-11 min-w-11"
              aria-pressed={view === "building"}
              onClick={() => select({ view: "building" })}
            >
              <Building2 aria-hidden="true" className="size-4" />
              <span aria-hidden="true">
                {t("layoutActions.task.buildingModelLabel")}
              </span>
            </Button>
          </div>
        </div>
      </div>
      <LayoutTaskBar
        building={building}
        floors={floors}
        editing={editing}
        editable={editable}
        pending={pending}
        floorNumber={selectedFloorNumber}
        onView={closeEditor}
        onEdit={openEditor}
      />
      {view === "building" ? (
        <IsometricBuilding
          building={building}
          floors={floors}
          highlightedFloorNumber={selectedFloorNumber}
          onOpenFloor={(floor) => select({ floor, view: "storage" })}
          openFloorDisabled={pending}
        />
      ) : selectedFloor ? (
        <>
          <FloorForm
            key={`${selectedFloor.floorId}:${reset}`}
            warehouseId={building.warehouseId}
            detail={{ found: true, building, floors }}
            floor={selectedFloor}
            floorSelector={
              <WorkspaceFloorSelector
                building={building}
                floors={floors}
                selectedFloorNumber={selectedFloorNumber}
                onSelect={(floor) => select({ floor })}
                editAction={null}
              />
            }
            workspace={{
              editing,
              editorRef,
              draftScope: floorDraftScope,
              onDirtyChange: setDirty,
              onPendingChange: setPending,
              onFloorWriteChange: setFloorWritePending,
              onDialogChange: setDialogOpen,
              onCancel: closeEditor,
            }}
          />
        </>
      ) : (
        <Notice title={t("mapNoFloors")} />
      )}
    </div>
  );
}

export function StorageFloorEditor({
  buildingId,
  floorNumber,
}: {
  readonly buildingId: string;
  readonly floorNumber: number;
}) {
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <FloorQuery
          warehouseId={warehouseId}
          buildingId={buildingId}
          floorNumber={floorNumber}
        />
      )}
    </QueryGate>
  );
}

function FloorQuery({
  warehouseId,
  buildingId,
  floorNumber,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly floorNumber: number;
}) {
  const t = useTranslations("StorageLayouts");
  const outcome = useStorageBuilding(warehouseId, buildingId);
  if (outcome === undefined) return <LoadingCard />;
  if (!outcome.ok) return <QueryFailure />;
  if (!outcome.value.found)
    return <Notice tone="warning" title={t("notFound")} />;
  const floor = outcome.value.floors.find(
    (candidate) => candidate.floorNumber === floorNumber,
  );
  if (floor === undefined)
    return <Notice tone="warning" title={t("notFound")} />;
  return (
    <FloorForm
      // Stable per floor: a newer saved version is reconciled inside the form
      // and never remounts (and discards) an unsent draft.
      key={floor.floorId}
      warehouseId={warehouseId}
      detail={outcome.value}
      floor={floor}
    />
  );
}

function FloorForm({
  warehouseId,
  detail,
  floor: savedFloor,
  workspace,
  floorSelector,
}: {
  readonly floorSelector?: ReactNode;
  readonly warehouseId: string;
  readonly detail: Extract<StorageBuildingDetail, { found: true }>;
  readonly floor: StorageFloorRow;
  readonly workspace?: {
    editing: boolean;
    editorRef: Ref<FloorEditorHandle>;
    draftScope: string;
    onDirtyChange: (dirty: boolean) => void;
    onPendingChange: (pending: boolean) => void;
    onFloorWriteChange: (pending: boolean) => void;
    onDialogChange: (open: boolean) => void;
    onCancel: () => void;
  };
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const { selectedZoneId, setSelectedZoneId } = useFloorSelection(
    `${warehouseId}:${detail.building.buildingId}:${savedFloor.floorId}`,
    savedFloor.storageZones,
  );
  const zonePanelRef = useRef<{ create: () => void }>(null);
  const [geometryContext, setGeometryContext] = useState(detail);
  const [areaEditorOpen, setAreaEditorOpen] = useState(false);
  const [zoneEditorOpen, setZoneEditorOpen] = useState(false);
  const [zonePending, setZonePending] = useState(false);
  const [zoneReceiptHost, setZoneReceiptHost] = useState<HTMLDivElement | null>(
    null,
  );
  const dialogChange = workspace?.onDialogChange;
  useLayoutEffect(() => {
    // Only the unavailable-area editor edits this floor draft. A spot editor
    // opens only while the floor is clean, writes on its own and guards its
    // own draft; counting it here held the floor draft dirty while the spot
    // editor's live completion closed it after a save (SS-05).
    dialogChange?.(areaEditorOpen);
  }, [dialogChange, areaEditorOpen]);
  const [baseline, setBaseline] = useState(savedFloor);
  const [receivedVersion, setReceivedVersion] = useState(savedFloor.version);
  const floor = { ...baseline, storageZones: savedFloor.storageZones };
  const t = useTranslations("StorageLayouts");
  const canManage = useCanManage();
  const editable = canManage && detail.building.status !== "ARCHIVED";
  const save = useMutation(storageLayoutRefs.saveFloor);
  const operation = useAsyncOperation({
    scope: `floor-draft:${warehouseId}:${detail.building.buildingId}:${savedFloor.floorId}`,
    describeError: (code) => code || "NETWORK_ERROR",
  });
  const [mapEditRequest, setMapEditRequest] = useState<{
    zoneId: string;
    nonce: number;
  }>();
  const [width, setWidth] = useState(
    floor.widthMm === undefined ? "" : String(metres(floor.widthMm)),
  );
  const [depth, setDepth] = useState(
    floor.depthMm === undefined ? "" : String(metres(floor.depthMm)),
  );
  const [height, setHeight] = useState(
    floor.heightMm === undefined ? "" : String(metres(floor.heightMm)),
  );
  const [dimensionsOpen, setDimensionsOpen] = useState(
    savedFloor.widthMm !== undefined ||
      savedFloor.depthMm !== undefined ||
      savedFloor.heightMm !== undefined,
  );
  const previousFloor = geometryContext.floors.find(
    (candidate) => candidate.floorNumber === floor.floorNumber - 1,
  );
  const baseWidthMm =
    previousFloor?.widthMm ?? geometryContext.building.widthMm;
  const baseDepthMm =
    previousFloor?.depthMm ?? geometryContext.building.depthMm;
  const initialWidthMm = floor.widthMm ?? geometryContext.building.widthMm;
  const initialDepthMm = floor.depthMm ?? geometryContext.building.depthMm;
  const [placement, setPlacement] = useState({
    xMm:
      floor.offsetXMm ??
      Math.max(0, Math.floor((baseWidthMm - initialWidthMm) / 2)),
    yMm:
      floor.offsetYMm ??
      Math.max(0, Math.floor((baseDepthMm - initialDepthMm) / 2)),
  });
  const [blocks, setBlocks] = useState<EditableBlock[]>(
    floor.reservedBlocks.map((block) => ({
      id: block.blockId,
      label: block.label,
      ...(block.areaKind === undefined ? {} : { areaKind: block.areaKind }),
      ...(block.displayHeightMm === undefined
        ? {}
        : { displayHeightMm: block.displayHeightMm }),
      ...(block.color === undefined ? {} : { color: block.color }),
      xMm: block.xMm,
      yMm: block.yMm,
      widthMm: block.widthMm,
      depthMm: block.depthMm,
    })),
  );
  const [pending, setPending] = useState(false);
  // Stock-blocked review is an owned step on top of the dirty floor form:
  // Back returns to the same draft (retained through the draft scope).
  const floorDraftScope =
    workspace?.draftScope ??
    `storage-floor-draft:${detail.building.buildingId}`;
  const impactStep = useWorkflowStep(
    "floorImpact",
    floorDraftScope,
    editable,
    undefined,
    { priority: 20, blocked: pending },
  );
  const confirmingImpact = impactStep.active;
  // The floor-position editor replaces the map. It is an earlier step of the
  // same floor draft, so Back returns to the map with placement retained.
  const offsetStep = useWorkflowStep(
    "floorOffset",
    floorDraftScope,
    editable,
    undefined,
    { priority: 20, blocked: pending },
  );
  const setConfirmingImpact = (open: boolean) => {
    if (open && !impactStep.active) impactStep.enter();
    if (!open && impactStep.active) impactStep.back();
  };
  const [refusal, setRefusal] = useState<string>();
  const [message, setMessage] = useState<{
    tone: "success" | "warning";
    text: string;
  }>();
  const actualWidth =
    width === "" ? geometryContext.building.widthMm : millimetres(width);
  const actualDepth =
    depth === "" ? geometryContext.building.depthMm : millimetres(depth);
  const actualHeight =
    height === ""
      ? geometryContext.building.defaultFloorHeightMm
      : millimetres(height);
  const actualPlacement = {
    xMm: Math.max(
      0,
      Math.min(placement.xMm, Math.max(0, baseWidthMm - actualWidth)),
    ),
    yMm: Math.max(
      0,
      Math.min(placement.yMm, Math.max(0, baseDepthMm - actualDepth)),
    ),
  };
  const initialPlacement = {
    xMm:
      floor.offsetXMm ??
      Math.max(0, Math.floor((baseWidthMm - initialWidthMm) / 2)),
    yMm:
      floor.offsetYMm ??
      Math.max(0, Math.floor((baseDepthMm - initialDepthMm) / 2)),
  };
  // Hidden metadata counts as a change too, so an editor can never drop it
  // silently (F03).
  const blockShape = (block: {
    readonly color?: string;
    readonly areaKind?: string;
    readonly displayHeightMm?: number;
    readonly label: string;
    readonly xMm: number;
    readonly yMm: number;
    readonly widthMm: number;
    readonly depthMm: number;
  }) => [
    block.label,
    block.areaKind ?? null,
    block.displayHeightMm ?? null,
    resolveAreaColor(block.color),
    block.xMm,
    block.yMm,
    block.widthMm,
    block.depthMm,
  ];
  const hasUnsavedFloorChanges =
    width !==
      (floor.widthMm === undefined ? "" : String(metres(floor.widthMm))) ||
    depth !==
      (floor.depthMm === undefined ? "" : String(metres(floor.depthMm))) ||
    height !==
      (floor.heightMm === undefined ? "" : String(metres(floor.heightMm))) ||
    placement.xMm !== initialPlacement.xMm ||
    placement.yMm !== initialPlacement.yMm ||
    JSON.stringify(blocks.map(blockShape)) !==
      JSON.stringify(floor.reservedBlocks.map(blockShape));
  const grossAreaSqMm = actualWidth * actualDepth;
  const reservedAreaSqMm = blocks.reduce(
    (total, block) => total + block.widthMm * block.depthMm,
    0,
  );
  const usableAreaSqMm = Math.max(0, grossAreaSqMm - reservedAreaSqMm);
  const colorOnlyChange = isStorageFloorColorOnlyChange(
    {
      floorNumber: floor.floorNumber,
      reservedBlocks: floor.reservedBlocks.map((block) => ({
        ...block,
        id: block.blockId,
      })),
    },
    { floorNumber: floor.floorNumber, reservedBlocks: blocks },
    {
      ...floor,
      widthMm: initialWidthMm,
      depthMm: initialDepthMm,
      heightMm: floor.heightMm ?? geometryContext.building.defaultFloorHeightMm,
      offsetXMm: initialPlacement.xMm,
      offsetYMm: initialPlacement.yMm,
    },
    {
      ...floor,
      widthMm: actualWidth,
      depthMm: actualDepth,
      heightMm: actualHeight,
      offsetXMm: actualPlacement.xMm,
      offsetYMm: actualPlacement.yMm,
    },
  );
  const placements = detail.floors.flatMap((candidate) =>
    candidate.storageZones.flatMap((zone) => zone.placements),
  );
  const unmeasuredCount = detail.floors.reduce(
    (sum, item) =>
      sum +
      item.storageZones.reduce(
        (count, zone) => count + (zone.unmeasuredPalletCount ?? 0),
        0,
      ),
    0,
  );
  const dirtyChange = workspace?.onDirtyChange;
  const pendingChange = workspace?.onPendingChange;
  useLayoutEffect(() => {
    dirtyChange?.(hasUnsavedFloorChanges);
  }, [dirtyChange, hasUnsavedFloorChanges]);
  useLayoutEffect(() => {
    pendingChange?.(pending || zonePending);
  }, [pendingChange, pending, zonePending]);
  const floorWriteChange = workspace?.onFloorWriteChange;
  useLayoutEffect(() => {
    floorWriteChange?.(pending);
  }, [floorWriteChange, pending]);
  /** Replace the form with the latest saved floor (discarding any draft). */
  function adoptSaved() {
    setReceivedVersion(savedFloor.version);
    setGeometryContext(detail);
    setBaseline(savedFloor);
    setWidth(
      savedFloor.widthMm === undefined
        ? ""
        : String(metres(savedFloor.widthMm)),
    );
    setDepth(
      savedFloor.depthMm === undefined
        ? ""
        : String(metres(savedFloor.depthMm)),
    );
    setHeight(
      savedFloor.heightMm === undefined
        ? ""
        : String(metres(savedFloor.heightMm)),
    );
    const savedPreviousFloor = detail.floors.find(
      (item) => item.floorNumber === savedFloor.floorNumber - 1,
    );
    setPlacement({
      xMm:
        savedFloor.offsetXMm ??
        Math.max(
          0,
          Math.floor(
            ((savedPreviousFloor?.widthMm ?? detail.building.widthMm) -
              (savedFloor.widthMm ?? detail.building.widthMm)) /
              2,
          ),
        ),
      yMm:
        savedFloor.offsetYMm ??
        Math.max(
          0,
          Math.floor(
            ((savedPreviousFloor?.depthMm ?? detail.building.depthMm) -
              (savedFloor.depthMm ?? detail.building.depthMm)) /
              2,
          ),
        ),
    });
    setBlocks(
      savedFloor.reservedBlocks.map(({ blockId, ...block }) => ({
        ...block,
        id: blockId,
      })),
    );
  }
  // Reconcile external updates only when the local draft is clean.
  if (
    (savedFloor.version > receivedVersion ||
      detail.building.version > geometryContext.building.version) &&
    savedFloor.version >= baseline.version &&
    !hasUnsavedFloorChanges
  )
    adoptSaved();
  // A newer saved version arrived while this draft was dirty: keep the draft
  // and say so instead of remounting or silently rebasing it.
  const staleDraft =
    hasUnsavedFloorChanges &&
    (savedFloor.version > baseline.version ||
      detail.building.version > geometryContext.building.version);
  async function saveDraft(): Promise<boolean> {
    if (!editable || pending || areaEditorOpen || zoneEditorOpen) return false;
    if (!hasUnsavedFloorChanges) return true;
    if (formRef.current && !formRef.current.reportValidity()) return false;
    if (placements.length + unmeasuredCount > 0 && !colorOnlyChange) {
      setConfirmingImpact(true);
      setMessage(undefined);
      return false;
    }
    setPending(true);
    setMessage(undefined);
    setRefusal(undefined);
    try {
      const payload = {
        warehouseId,
        buildingId: detail.building.buildingId,
        expectedBuildingVersion: geometryContext.building.version,
        expectedFloorVersion: floor.version,
        floor: {
          floorNumber: floor.floorNumber,
          ...(width === "" ? {} : { widthMm: millimetres(width) }),
          ...(depth === "" ? {} : { depthMm: millimetres(depth) }),
          ...(height === "" ? {} : { heightMm: millimetres(height) }),
          offsetXMm: actualPlacement.xMm,
          offsetYMm: actualPlacement.yMm,
          reservedBlocks: blocks,
        },
      };
      const outcome = await operation.run(
        () =>
          save({
            ...payload,
            requestId: operation.request(JSON.stringify(payload)),
          }),
        (outcome) => {
          if (!outcome.ok) setRefusal(outcome.denial.code);
          else if (!outcome.value.written) setRefusal(outcome.value.error.code);
          else {
            operation.clearRequests();
            const nextFloor = {
              ...floor,
              widthMm: actualWidth,
              depthMm: actualDepth,
              heightMm: actualHeight,
              offsetXMm: actualPlacement.xMm,
              offsetYMm: actualPlacement.yMm,
              reservedBlocks: blocks.map(({ id, ...block }) => ({
                ...block,
                blockId: id,
              })),
              version: floor.version + 1,
            };
            const inheritedFloor: StorageFloorRow = {
              floorId: nextFloor.floorId,
              floorNumber: nextFloor.floorNumber,
              grossAreaSqMm: nextFloor.grossAreaSqMm,
              reservedAreaSqMm: nextFloor.reservedAreaSqMm,
              usableAreaSqMm: nextFloor.usableAreaSqMm,
              version: nextFloor.version,
              storageZones: nextFloor.storageZones,
              reservedBlocks: nextFloor.reservedBlocks,
              offsetXMm: nextFloor.offsetXMm,
              offsetYMm: nextFloor.offsetYMm,
              ...(width === "" ? {} : { widthMm: actualWidth }),
              ...(depth === "" ? {} : { depthMm: actualDepth }),
              ...(height === "" ? {} : { heightMm: actualHeight }),
            };
            setBaseline(inheritedFloor);
            setGeometryContext((current) => ({
              ...current,
              building: {
                ...current.building,
                version: current.building.version + 1,
              },
            }));
            setPlacement(actualPlacement);
            dirtyChange?.(false);
            setMessage({ tone: "success", text: t("savedContinueToStorage") });
            requestAnimationFrame(() => {
              document
                .getElementById("storage-stacks-section")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            });
          }
        },
      );
      if (!outcome || !outcome.ok || !outcome.value.written) return false;
      return true;
    } finally {
      setPending(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await saveDraft();
  }
  useImperativeHandle(workspace?.editorRef, () => ({ save: saveDraft }));
  const showEditing = workspace === undefined || workspace.editing;
  const locationInspector = (
    <StorageZonesPanel
      panelRef={zonePanelRef}
      onSelectionClose={() => setSelectedZoneId(undefined)}
      compact={workspace !== undefined}
      selectedZoneId={selectedZoneId}
      onEditorOpenChange={setZoneEditorOpen}
      onSavingChange={setZonePending}
      receiptHost={zoneReceiptHost}
      editRequest={mapEditRequest}
      warehouseId={warehouseId}
      buildingId={detail.building.buildingId}
      floorNumber={floor.floorNumber}
      floorWidthMm={actualWidth}
      floorDepthMm={actualDepth}
      floorHeightMm={actualHeight}
      zones={floor.storageZones}
      reservedBlocks={blocks}
      layoutStatus={detail.building.status}
      blocked={hasUnsavedFloorChanges || pending}
    />
  );
  return (
    <form ref={formRef} onSubmit={submit} className="space-y-4">
      {workspace && showEditing ? (
        <Button
          type="button"
          variant="outline"
          className="w-full sm:hidden"
          onClick={() => {
            const controls = controlsRef.current;
            controls?.scrollIntoView({
              block: "start",
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
                .matches
                ? "instant"
                : "smooth",
            });
            controls
              ?.querySelector<HTMLButtonElement>(
                '[data-testid="floor-dimensions-toggle"]',
              )
              ?.focus({ preventScroll: true });
          }}
        >
          {t("floorControls")}
        </Button>
      ) : null}
      <div
        className={
          showEditing && workspace
            ? "grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]"
            : "space-y-4"
        }
      >
        <div className="min-w-0">
          <FloorPlan
            buildingCode={detail.building.code}
            floorSelector={floorSelector}
            locationInspector={workspace ? locationInspector : undefined}
            locationActions={
              // Adding is an editing task; viewing stays read-only (F28).
              workspace && editable && showEditing ? (
                <IconButton
                  label={t("addStorageZone")}
                  tooltip={t("addStorageZone")}
                  disabled={
                    !editable ||
                    hasUnsavedFloorChanges ||
                    pending ||
                    zonePending
                  }
                  onClick={() => zonePanelRef.current?.create()}
                >
                  <Plus aria-hidden="true" className="size-4" />
                </IconButton>
              ) : undefined
            }
            selectedZoneId={selectedZoneId}
            onSelectionChange={(id) => {
              setSelectedZoneId(id);
            }}
            widthMm={actualWidth}
            depthMm={actualDepth}
            heightMm={actualHeight}
            baseWidthMm={baseWidthMm}
            baseDepthMm={baseDepthMm}
            baseLabel={
              previousFloor === undefined
                ? t("buildingFootprint")
                : t("floorFootprint", { floor: previousFloor.floorNumber })
            }
            floorNumber={floor.floorNumber}
            offsetXMm={actualPlacement.xMm}
            offsetYMm={actualPlacement.yMm}
            {...(editable && showEditing
              ? {
                  placementDisabled: pending,
                  onPlacementChange: (next: { xMm: number; yMm: number }) => {
                    if (!pending) setPlacement(next);
                  },
                  offsetEditing: offsetStep.active,
                  onOffsetEditingChange: (open: boolean) => {
                    if (open) offsetStep.enter();
                    else offsetStep.back();
                  },
                }
              : {})}
            blocks={blocks}
            zones={floor.storageZones}
            onEditZone={
              editable && !pending && !hasUnsavedFloorChanges
                ? (zoneId) => {
                    if (!workspace)
                      setMapEditRequest({ zoneId, nonce: Date.now() });
                    if (workspace) {
                      updateBrowserQuery(
                        (query) => {
                          query.set("floor", String(floor.floorNumber));
                          query.set("editZone", zoneId);
                        },
                        { event: workspaceStateEvent },
                      );
                    }
                  }
                : undefined
            }
          />
        </div>
        {showEditing ? (
          <div
            ref={controlsRef}
            className="min-w-0 scroll-mt-20 scroll-mb-36 space-y-4"
          >
            {!canManage && <Notice tone="muted" title={t("layoutViewOnly")} />}

            {/*
             * Dimension overrides are the exception, not the everyday edit: a
             * floor inherits the building's footprint unless somebody says
             * otherwise. Collapsed with an "inherits" badge while untouched, so
             * the plan and zones stay the screen's subject.
             */}
            <CollapsibleSection
              label={t("floorDimensions")}
              testId="floor-dimensions-toggle"
              icon={Ruler}
              open={dimensionsOpen}
              onToggle={setDimensionsOpen}
              {...(width === "" && depth === "" && height === ""
                ? { badge: t("inherits") }
                : {})}
              contentClassName="grid gap-4 sm:grid-cols-3"
            >
              <OverrideField
                label={t("width")}
                value={width}
                onChange={setWidth}
                disabled={!editable || pending}
              />
              <OverrideField
                label={t("depth")}
                value={depth}
                onChange={setDepth}
                disabled={!editable || pending}
              />
              <OverrideField
                label={t("height")}
                value={height}
                onChange={setHeight}
                disabled={!editable || pending}
              />
            </CollapsibleSection>
            <div role="status" aria-atomic="true">
              <AreaOverview
                grossAreaSqMm={grossAreaSqMm}
                usableAreaSqMm={usableAreaSqMm}
                {...storageFootprintUsage(floor.storageZones)}
                measuredAreaPartial={floor.storageZones.some(
                  (zone) =>
                    zone.measuredAreaPartial ||
                    (zone.unmeasuredPalletCount ?? 0) > 0,
                )}
              />
            </div>
            <ReservedBlocks
              onEditorOpenChange={setAreaEditorOpen}
              editable={editable && !pending}
              blocks={blocks}
              setBlocks={setBlocks}
              floorWidthMm={actualWidth}
              floorDepthMm={actualDepth}
              floorHeightMm={actualHeight}
              zones={floor.storageZones}
            />
          </div>
        ) : null}
      </div>
      {!workspace || hasUnsavedFloorChanges || confirmingImpact ? (
        <aside className="space-y-3 rounded-xl border border-border bg-surface p-4">
          {workspace ? (
            <p role="status" className="text-sm font-medium">
              {t("unsavedFloorChanges")}
            </p>
          ) : (
            <section className="rounded-2xl border border-border bg-surface p-5">
              <p className="text-xs font-semibold tracking-[.15em] text-muted uppercase">
                {detail.building.code}
              </p>
              <h2 className="mt-1 text-lg leading-7 font-semibold text-text">
                {t("floor", { floor: floor.floorNumber })}
              </h2>
              <p className="mt-2 text-sm text-muted">
                {metres(actualWidth)} × {metres(actualDepth)} ×{" "}
                {metres(actualHeight)} m
              </p>
            </section>
          )}
          {confirmingImpact ? (
            <BlockedImpact
              placements={placements}
              unmeasuredCount={unmeasuredCount}
              currentPlan={`${metres(initialWidthMm)} × ${metres(initialDepthMm)} × ${metres(floor.heightMm ?? geometryContext.building.defaultFloorHeightMm)} m`}
              proposedPlan={`${metres(actualWidth)} × ${metres(actualDepth)} × ${metres(actualHeight)} m`}
              onBack={() => setConfirmingImpact(false)}
            />
          ) : null}
          {staleDraft ? (
            <Notice
              tone="warning"
              role="alert"
              title={t("layoutActions.floorConflict.title")}
              body={t("layoutActions.floorConflict.description")}
              testId="floor-version-conflict"
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3"
                disabled={pending}
                onClick={() => {
                  setConfirmingImpact(false);
                  adoptSaved();
                }}
              >
                {t("layoutActions.floorConflict.reload")}
              </Button>
            </Notice>
          ) : null}
          <OperationFailure
            failure={layoutFailure(refusal, operation)}
            onRetry={() => void saveDraft()}
            retrying={pending}
          />
          {confirmingImpact ? null : (
            <Button
              className={workspace ? "" : "w-full"}
              disabled={!editable || pending || !hasUnsavedFloorChanges}
            >
              {pending
                ? t("saving")
                : !hasUnsavedFloorChanges
                  ? t("floorSaved")
                  : placements.length + unmeasuredCount > 0 && !colorOnlyChange
                    ? t("reviewImpact")
                    : t("saveAndContinue")}
            </Button>
          )}
          {workspace ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                // Consume nested steps of this floor draft before closing.
                if (offsetStep.active) offsetStep.complete(workspace.onCancel);
                else if (impactStep.active)
                  impactStep.complete(workspace.onCancel);
                else workspace.onCancel();
              }}
            >
              {t("cancel")}
            </Button>
          ) : null}
        </aside>
      ) : null}
      <div className="min-w-0 space-y-4">
        {!workspace ? locationInspector : null}
        {message === undefined ? null : (
          <Notice tone={message.tone} title={message.text} />
        )}
        {workspace ? (
          <div ref={setZoneReceiptHost} className="empty:hidden" />
        ) : null}
      </div>
    </form>
  );
}

function OverrideField({
  label,
  value,
  onChange,
  disabled = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
}) {
  const t = useTranslations("StorageLayouts");
  const inputId = useId();
  return (
    <FormField id={inputId} label={label}>
      {(field) => (
        <MeasureInput
          disabled={disabled}
          {...field}
          min={0.001}
          value={value}
          placeholder={t("inherits")}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}

export function FloorPlan(
  props: Parameters<typeof FloorOffsetPlan>[0] & {
    readonly floorSelector?: ReactNode;
    readonly buildingCode?: string;
    readonly locationActions?: ReactNode;
    readonly locationInspector?: ReactNode;
    readonly offsetEditing?: boolean;
    readonly onOffsetEditingChange?: (open: boolean) => void;
    readonly onEditZone?: ((zoneId: string) => void) | undefined;
    readonly selectedZoneId?: string | undefined;
    readonly onSelectionChange?:
      ((zoneId: string | undefined) => void) | undefined;
  },
) {
  // Every building uses the same live-coordinate renderer and toolbar.
  return (
    <FloorMap
      {...props}
      zones={props.zones ?? []}
      offsetEditor={
        props.onPlacementChange ? <FloorOffsetPlan {...props} /> : undefined
      }
    />
  );
}

type FloorPlacementBounds = {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
};

function clampFloorPlacement(
  xMm: number,
  yMm: number,
  bounds: FloorPlacementBounds,
) {
  return {
    xMm: Math.max(
      0,
      Math.min(xMm, Math.max(0, bounds.baseWidthMm - bounds.widthMm)),
    ),
    yMm: Math.max(
      0,
      Math.min(yMm, Math.max(0, bounds.baseDepthMm - bounds.depthMm)),
    ),
  };
}

const floorMovements = [
  {
    key: "ArrowLeft",
    x: -1_000,
    y: 0,
    label: "offsetXDecrease",
    visible: "X −1 m",
  },
  {
    key: "ArrowRight",
    x: 1_000,
    y: 0,
    label: "offsetXIncrease",
    visible: "X +1 m",
  },
  {
    key: "ArrowUp",
    x: 0,
    y: -1_000,
    label: "offsetYDecrease",
    visible: "Y −1 m",
  },
  {
    key: "ArrowDown",
    x: 0,
    y: 1_000,
    label: "offsetYIncrease",
    visible: "Y +1 m",
  },
] as const;

function FloorOffsetPlan({
  widthMm,
  depthMm,
  heightMm,
  baseWidthMm,
  baseDepthMm,
  baseLabel,
  floorNumber,
  offsetXMm,
  offsetYMm,
  onPlacementChange,
  placementDisabled = false,
  blocks,
  zones = [],
}: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly heightMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
  readonly baseLabel: string;
  readonly floorNumber: number;
  readonly offsetXMm: number;
  readonly offsetYMm: number;
  readonly onPlacementChange?:
    | ((placement: { readonly xMm: number; readonly yMm: number }) => void)
    | undefined;
  readonly placementDisabled?: boolean;
  readonly blocks: readonly EditableBlock[];
  readonly zones?: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const [view, setView] = useState<"3d" | "plan">("3d");
  const bounds = { widthMm, depthMm, baseWidthMm, baseDepthMm };
  const fillsBase = floorOffsetFillsBase({ ...bounds, offsetXMm, offsetYMm });
  const movement = (x: number, y: number) =>
    clampFloorPlacement(offsetXMm + x, offsetYMm + y, bounds);
  return (
    <figure className="rounded-lg border border-border bg-surface p-4">
      <figcaption className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-text">
            {t(onPlacementChange ? "mapEditFloorOffset" : "floorSpace")}
          </p>
          <p className="mt-1 text-xs text-muted">
            {metres(widthMm)} × {metres(depthMm)} × {metres(heightMm)} m
          </p>
          <p className="mt-1 text-xs text-muted">
            {baseLabel} · {metres(baseWidthMm)} × {metres(baseDepthMm)} m
          </p>
        </div>
        <StorageViewModeToggle
          value={view}
          onChange={setView}
          label={t("viewMode")}
          planLabel={t("planView")}
          threeDLabel={t("threeDView")}
        />
      </figcaption>
      {onPlacementChange && (
        <p className="mb-3 text-sm text-muted">
          {t(fillsBase ? "offsetFillsBaseHint" : "dragHint")}
        </p>
      )}
      <div className="relative">
        {view === "3d" ? (
          <FloorVolume
            widthMm={widthMm}
            depthMm={depthMm}
            heightMm={heightMm}
            baseWidthMm={baseWidthMm}
            baseDepthMm={baseDepthMm}
            floorNumber={floorNumber}
            offsetXMm={offsetXMm}
            offsetYMm={offsetYMm}
            onPlacementChange={onPlacementChange}
            placementDisabled={placementDisabled}
            clampPlacement={(x, y) => clampFloorPlacement(x, y, bounds)}
            movement={movement}
            blocks={blocks}
            zones={zones}
          />
        ) : (
          <FloorPlanDrawing
            widthMm={widthMm}
            depthMm={depthMm}
            baseWidthMm={baseWidthMm}
            baseDepthMm={baseDepthMm}
            offsetXMm={offsetXMm}
            offsetYMm={offsetYMm}
            blocks={blocks}
            zones={zones}
          />
        )}
        <span
          aria-live="polite"
          className="pointer-events-none absolute right-3 bottom-3 rounded-md border border-border/80 bg-background/90 px-3 py-2 text-xs text-muted tabular-nums shadow-sm backdrop-blur-sm"
        >
          X {metres(offsetXMm)} m · Y {metres(offsetYMm)} m
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:hidden">
        {floorMovements.map(({ key, x, y, label, visible }) => {
          const next = movement(x, y);
          return (
            <Button
              key={key}
              type="button"
              variant="outline"
              className="min-h-12 tabular-nums"
              aria-label={t(label)}
              disabled={
                !onPlacementChange ||
                placementDisabled ||
                (next.xMm === offsetXMm && next.yMm === offsetYMm)
              }
              onClick={() => onPlacementChange?.(next)}
            >
              {visible}
            </Button>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-4 text-xs text-muted">
        <span>
          <i className="mr-2 inline-block size-3 rounded-sm bg-success" />
          {t("available")}
        </span>
        <ReservedAreaLegend areas={blocks} />
        <span>
          <i className="mr-2 inline-block size-3 rounded-sm border border-success bg-success-surface" />
          {t("storageZones")}
        </span>
        {zones.some((zone) => zone.placements.length > 0) && (
          <>
            <span>
              <i className="mr-2 inline-block size-3 rounded-sm border border-dashed border-warning bg-warning/40" />
              {t("placementReserved")}
            </span>
            <span>
              <i className="mr-2 inline-block size-3 rounded-sm border border-success bg-success/60" />
              {t("placementStored")}
            </span>
          </>
        )}
        <span>
          <i className="mr-2 inline-block size-3 rounded-sm border border-dashed border-muted" />
          {baseLabel}
        </span>
      </div>
    </figure>
  );
}

function FloorVolume({
  widthMm,
  depthMm,
  heightMm,
  baseWidthMm,
  baseDepthMm,
  floorNumber,
  offsetXMm,
  offsetYMm,
  onPlacementChange,
  placementDisabled,
  clampPlacement,
  movement,
  blocks,
  zones,
}: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly heightMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
  readonly floorNumber: number;
  readonly offsetXMm: number;
  readonly offsetYMm: number;
  readonly onPlacementChange?:
    | ((placement: { readonly xMm: number; readonly yMm: number }) => void)
    | undefined;
  readonly placementDisabled: boolean;
  readonly clampPlacement: (
    x: number,
    y: number,
  ) => { xMm: number; yMm: number };
  readonly movement: (x: number, y: number) => { xMm: number; yMm: number };
  readonly blocks: readonly EditableBlock[];
  readonly zones: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const patternId = useId();
  const { svg: svgRef, size } = useFloorMapViewport();
  const dragState = useRef<
    | {
        readonly pointerId: number;
        readonly startX: number;
        readonly startY: number;
        readonly offsetXMm: number;
        readonly offsetYMm: number;
      }
    | undefined
  >(undefined);
  const scale = 0.012;
  const geometry = buildIsometricBuilding(
    [
      {
        floorNumber,
        widthMm,
        depthMm,
        heightMm,
        offsetXMm,
        offsetYMm,
      },
    ],
    {
      scale,
      gap: 0,
      envelopeWidthMm: baseWidthMm,
      envelopeDepthMm: baseDepthMm,
    },
  );
  const slab = geometry.slabs[0]!;
  const topPoint = (x: number, y: number) =>
    projectIsometricPoint({
      x: (x + offsetXMm) * scale,
      y: (y + offsetYMm) * scale,
      z: heightMm * scale,
    });
  const occupancy = zones.flatMap((zone) =>
    storagePlacementBoxes(zone.placements, zone),
  );
  const palletPoint = (x: number, y: number, z: number) =>
    projectIsometricPoint({
      x: (x + offsetXMm) * scale,
      y: (y + offsetYMm) * scale,
      z: (heightMm + z) * scale,
    });
  const baseFootprint = [
    projectIsometricPoint({ x: 0, y: 0, z: 0 }),
    projectIsometricPoint({ x: baseWidthMm * scale, y: 0, z: 0 }),
    projectIsometricPoint({
      x: baseWidthMm * scale,
      y: baseDepthMm * scale,
      z: 0,
    }),
    projectIsometricPoint({ x: 0, y: baseDepthMm * scale, z: 0 }),
  ];
  const displayedGridStepMm = Math.max(
    1_000,
    Math.ceil(Math.max(baseWidthMm, baseDepthMm) / 30_000) * 1_000,
  );
  const baseGridLines = [
    ...Array.from(
      { length: Math.max(0, Math.ceil(baseWidthMm / displayedGridStepMm) - 1) },
      (_, index) => {
        const x = (index + 1) * displayedGridStepMm;
        return [
          projectIsometricPoint({ x: x * scale, y: 0, z: 0 }),
          projectIsometricPoint({
            x: x * scale,
            y: baseDepthMm * scale,
            z: 0,
          }),
        ] as const;
      },
    ),
    ...Array.from(
      { length: Math.max(0, Math.ceil(baseDepthMm / displayedGridStepMm) - 1) },
      (_, index) => {
        const y = (index + 1) * displayedGridStepMm;
        return [
          projectIsometricPoint({ x: 0, y: y * scale, z: 0 }),
          projectIsometricPoint({
            x: baseWidthMm * scale,
            y: y * scale,
            z: 0,
          }),
        ] as const;
      },
    ),
  ];
  const heightGuideX = slab.top[1]!.x + 22;
  const heightTopY = slab.top[1]!.y;
  const heightBottomY = slab.right[3]!.y;
  const visualPoints = [
    ...baseFootprint,
    ...slab.top,
    ...slab.left,
    ...slab.right,
    ...occupancy.flatMap((box) =>
      storagePlacementCorners(box).map((p) => palletPoint(p.x, p.y, p.z)),
    ),
    { x: heightGuideX + 48, y: heightBottomY },
  ];
  const visualXs = visualPoints.map((point) => point.x);
  const visualYs = visualPoints.map((point) => point.y);
  const visualPadding = 36;
  const visualViewBox = {
    x: Math.min(...visualXs) - visualPadding,
    y: Math.min(...visualYs) - visualPadding,
    width: Math.max(...visualXs) - Math.min(...visualXs) + visualPadding * 2,
    height: Math.max(...visualYs) - Math.min(...visualYs) + visualPadding * 2,
  };
  const labelSize =
    12 *
    Math.max(
      visualViewBox.width / (size?.width ?? 320),
      visualViewBox.height / (size?.height ?? 288),
    );
  const clientPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (svg === null || matrix === null || matrix === undefined)
      return undefined;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    return point.matrixTransform(matrix.inverse());
  };
  const finishDrag = (pointerId: number) => {
    if (dragState.current?.pointerId !== pointerId) return;
    svgRef.current?.releasePointerCapture(pointerId);
    dragState.current = undefined;
  };
  return (
    <svg
      ref={svgRef}
      role={onPlacementChange ? "group" : "img"}
      aria-label={t("volumeLabel")}
      viewBox={`${visualViewBox.x} ${visualViewBox.y} ${visualViewBox.width} ${visualViewBox.height}`}
      className="h-72 w-full rounded-xl border border-accent/60 bg-background sm:h-[28rem]"
      onPointerMove={(event) => {
        if (!onPlacementChange || placementDisabled) return;
        const drag = dragState.current;
        if (drag === undefined || drag.pointerId !== event.pointerId) return;
        const current = clientPoint(event.clientX, event.clientY);
        if (current === undefined) return;
        const delta = unprojectIsometricDelta(
          { x: current.x - drag.startX, y: current.y - drag.startY },
          scale,
        );
        const snap = (value: number) => Math.round(value / 1_000) * 1_000;
        onPlacementChange(
          clampPlacement(
            snap(drag.offsetXMm + delta.x),
            snap(drag.offsetYMm + delta.y),
          ),
        );
      }}
      onPointerUp={(event) => finishDrag(event.pointerId)}
      onPointerCancel={(event) => finishDrag(event.pointerId)}
    >
      <defs>
        <pattern
          id={patternId}
          width="24"
          height="24"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 24 0 L 0 0 0 24"
            className="fill-none stroke-border/40"
            strokeWidth="0.75"
          />
        </pattern>
      </defs>
      <rect
        x={visualViewBox.x}
        y={visualViewBox.y}
        width={visualViewBox.width}
        height={visualViewBox.height}
        fill={`url(#${patternId})`}
        opacity="0.45"
      />
      <polygon
        points={pointsAttribute(baseFootprint)}
        className="fill-surface/40 stroke-muted"
        strokeDasharray="6 6"
      />
      {baseGridLines.map(([start, end], index) => (
        <line
          key={index}
          x1={start.x}
          y1={start.y}
          x2={end.x}
          y2={end.y}
          className="stroke-muted/35"
          strokeWidth="0.75"
        />
      ))}
      <g
        role={onPlacementChange ? "button" : undefined}
        tabIndex={onPlacementChange && !placementDisabled ? 0 : undefined}
        aria-disabled={onPlacementChange ? placementDisabled : undefined}
        aria-label={t("dragFloor", { floor: floorNumber })}
        className={
          onPlacementChange
            ? "cursor-grab outline-none active:cursor-grabbing focus-visible:[&>polygon]:stroke-text"
            : undefined
        }
        style={{ touchAction: onPlacementChange ? "none" : "auto" }}
        onPointerDown={(event) => {
          if (!onPlacementChange || placementDisabled) return;
          const start = clientPoint(event.clientX, event.clientY);
          if (start === undefined) return;
          svgRef.current?.setPointerCapture(event.pointerId);
          dragState.current = {
            pointerId: event.pointerId,
            startX: start.x,
            startY: start.y,
            offsetXMm,
            offsetYMm,
          };
        }}
        onKeyDown={(event) => {
          if (!onPlacementChange || placementDisabled) return;
          const delta = floorMovements.find(({ key }) => key === event.key);
          if (delta === undefined) return;
          event.preventDefault();
          onPlacementChange(movement(delta.x, delta.y));
        }}
      >
        <polygon
          points={pointsAttribute(slab.left)}
          className="fill-surface stroke-accent/60"
        />
        <polygon
          points={pointsAttribute(slab.left)}
          className="fill-accent/20"
        />
        <polygon
          points={pointsAttribute(slab.right)}
          className="fill-surface stroke-accent/70"
        />
        <polygon
          points={pointsAttribute(slab.right)}
          className="fill-accent/30"
        />
        <polygon
          points={pointsAttribute(slab.top)}
          className="fill-success/15 stroke-accent"
          strokeWidth="2"
        />
        {blocks.map((block) => (
          <ReservedAreaShape
            key={block.id}
            points={[
              topPoint(block.xMm, block.yMm),
              topPoint(block.xMm + block.widthMm, block.yMm),
              topPoint(block.xMm + block.widthMm, block.yMm + block.depthMm),
              topPoint(block.xMm, block.yMm + block.depthMm),
            ]}
            color={block.color}
            label={block.label}
            mode="3d"
          />
        ))}
        {zones.map((zone) => {
          const shape = [
            topPoint(zone.xMm, zone.yMm),
            topPoint(zone.xMm + zone.widthMm, zone.yMm),
            topPoint(zone.xMm + zone.widthMm, zone.yMm + zone.depthMm),
            topPoint(zone.xMm, zone.yMm + zone.depthMm),
          ];
          const labelPoint = topPoint(
            zone.xMm + zone.widthMm / 2,
            zone.yMm + zone.depthMm / 2,
          );
          return (
            <g key={zone.zoneId}>
              <polygon
                points={pointsAttribute(shape)}
                className="fill-success/35 stroke-success"
                strokeWidth="2"
              />
              <text
                x={labelPoint.x}
                y={labelPoint.y + 8}
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-text text-[9px] font-bold"
              >
                {zone.code.split("-").at(-1)} · {locationInventory(zone).units}
              </text>
            </g>
          );
        })}
        <StoragePlacementLayer
          mode="3d"
          boxes={occupancy}
          point={palletPoint}
          reservedLabel={t("placementReserved")}
          storedLabel={t("placementStored")}
          moveSourceLabel={t("placementMoveSource")}
          moveInTransitLabel={t("placementMoveInTransit")}
          moveTargetLabel={t("placementMoveTarget")}
        />
      </g>
      <DimensionGuide
        start={slab.top[0]!}
        end={slab.top[1]!}
        label={`${t("widthShort")} ${metres(widthMm)} m`}
        offsetY={-10}
        fontSize={labelSize}
      />
      <DimensionGuide
        start={slab.top[0]!}
        end={slab.top[3]!}
        label={`${t("depthShort")} ${metres(depthMm)} m`}
        offsetY={-10}
        fontSize={labelSize}
      />
      <line
        x1={heightGuideX}
        y1={heightTopY}
        x2={heightGuideX}
        y2={heightBottomY}
        stroke={sceneColors.dimension}
        strokeWidth="1.5"
      />
      <line
        x1={heightGuideX - 4}
        y1={heightTopY}
        x2={heightGuideX + 4}
        y2={heightTopY}
        stroke={sceneColors.dimension}
      />
      <line
        x1={heightGuideX - 4}
        y1={heightBottomY}
        x2={heightGuideX + 4}
        y2={heightBottomY}
        stroke={sceneColors.dimension}
      />
      <text
        x={heightGuideX + 7}
        y={(heightTopY + heightBottomY) / 2}
        dominantBaseline="central"
        fill={sceneColors.dimension}
        fontSize={labelSize}
        className="font-semibold"
      >
        {t("heightShort")} {metres(heightMm)} m
      </text>
    </svg>
  );
}

function DimensionGuide({
  start,
  end,
  label,
  offsetY,
  fontSize,
}: {
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly offsetY: number;
  readonly fontSize: number;
}) {
  return (
    <g>
      <line
        x1={start.x}
        y1={start.y + offsetY}
        x2={end.x}
        y2={end.y + offsetY}
        stroke={sceneColors.dimension}
        strokeDasharray="4 4"
      />
      <text
        x={(start.x + end.x) / 2}
        y={(start.y + end.y) / 2 + offsetY - 5}
        textAnchor="middle"
        fill={sceneColors.dimension}
        fontSize={fontSize}
        className="font-semibold"
      >
        {label}
      </text>
    </g>
  );
}

function FloorPlanDrawing({
  widthMm,
  depthMm,
  baseWidthMm,
  baseDepthMm,
  offsetXMm,
  offsetYMm,
  blocks,
  zones,
}: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly baseWidthMm: number;
  readonly baseDepthMm: number;
  readonly offsetXMm: number;
  readonly offsetYMm: number;
  readonly blocks: readonly EditableBlock[];
  readonly zones: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const drawingWidth = Math.max(widthMm + offsetXMm, baseWidthMm, 1);
  const drawingDepth = Math.max(depthMm + offsetYMm, baseDepthMm, 1);
  const padding = Math.max(drawingWidth, drawingDepth) * 0.09;
  const labelSize = Math.max(drawingWidth, drawingDepth) / 38;
  const gridStep = 1_000;
  return (
    <svg
      role="img"
      aria-label={t("planLabel")}
      viewBox={`${-padding} ${-padding} ${drawingWidth + padding * 2} ${drawingDepth + padding * 2}`}
      className="h-[28rem] w-full rounded-xl border border-accent/60 bg-background"
    >
      <defs>
        <pattern
          id="storage-floor-grid"
          width={gridStep}
          height={gridStep}
          patternUnits="userSpaceOnUse"
        >
          <path
            d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
            className="fill-none stroke-border/50"
            strokeWidth={Math.max(20, drawingWidth / 1_500)}
          />
        </pattern>
        <pattern
          id="storage-reserved-hatch"
          width="500"
          height="500"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="500"
            className="stroke-warning"
            strokeWidth="90"
          />
        </pattern>
      </defs>
      <rect
        x={-padding}
        y={-padding}
        width={drawingWidth + padding * 2}
        height={drawingDepth + padding * 2}
        fill="url(#storage-floor-grid)"
      />
      <rect
        width={baseWidthMm}
        height={baseDepthMm}
        className="fill-none stroke-muted"
        strokeDasharray="6 4"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <rect
        x={offsetXMm}
        y={offsetYMm}
        width={widthMm}
        height={depthMm}
        className="fill-accent/15 stroke-accent"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
      <text
        x={offsetXMm + widthMm / 2}
        y={-padding * 0.35}
        textAnchor="middle"
        className="fill-accent font-semibold"
        style={{ fontSize: labelSize }}
      >
        {metres(widthMm)} m
      </text>
      <text
        x={offsetXMm + widthMm + padding * 0.32}
        y={offsetYMm + depthMm / 2}
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-accent font-semibold"
        style={{ fontSize: labelSize }}
      >
        {metres(depthMm)} m
      </text>
      {blocks.map((block) => (
        <ReservedAreaShape
          key={block.id}
          points={[
            { x: offsetXMm + block.xMm, y: offsetYMm + block.yMm },
            {
              x: offsetXMm + block.xMm + block.widthMm,
              y: offsetYMm + block.yMm,
            },
            {
              x: offsetXMm + block.xMm + block.widthMm,
              y: offsetYMm + block.yMm + block.depthMm,
            },
            {
              x: offsetXMm + block.xMm,
              y: offsetYMm + block.yMm + block.depthMm,
            },
          ]}
          color={block.color}
          label={block.label}
          mode="plan"
          fontSize={labelSize}
        />
      ))}
      {zones.map((zone) => (
        <g key={zone.zoneId}>
          <rect
            x={offsetXMm + zone.xMm}
            y={offsetYMm + zone.yMm}
            width={zone.widthMm}
            height={zone.depthMm}
            className="fill-success/30 stroke-success"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
          <text
            x={offsetXMm + zone.xMm + zone.widthMm / 2}
            y={offsetYMm + zone.yMm + zone.depthMm / 2}
            textAnchor="middle"
            dominantBaseline="central"
            className="fill-text font-bold"
            style={{ fontSize: labelSize * 0.78 }}
          >
            {zone.code.split("-").at(-1)} · {locationInventory(zone).units}
          </text>
        </g>
      ))}
      <StoragePlacementLayer
        mode="plan"
        boxes={zones.flatMap((zone) =>
          storagePlacementBoxes(zone.placements, {
            xMm: zone.xMm + offsetXMm,
            yMm: zone.yMm + offsetYMm,
          }),
        )}
        reservedLabel={t("placementReserved")}
        storedLabel={t("placementStored")}
        moveSourceLabel={t("placementMoveSource")}
        moveInTransitLabel={t("placementMoveInTransit")}
        moveTargetLabel={t("placementMoveTarget")}
      />
    </svg>
  );
}

export function ReservedBlocks({
  blocks,
  setBlocks,
  floorWidthMm,
  floorDepthMm,
  floorHeightMm,
  zones,
  editable = true,
  onEditorOpenChange,
}: {
  readonly blocks: readonly EditableBlock[];
  readonly setBlocks: (blocks: EditableBlock[]) => void;
  readonly floorWidthMm: number;
  readonly floorDepthMm: number;
  readonly floorHeightMm: number;
  readonly zones: readonly StorageZoneRow[];
  readonly editable?: boolean;
  readonly onEditorOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations("StorageLayouts");
  const [dialogOpen, setDialogOpen] = useState(false);
  useLayoutEffect(() => {
    onEditorOpenChange?.(dialogOpen && editable);
    return () => onEditorOpenChange?.(false);
  }, [dialogOpen, editable, onEditorOpenChange]);
  const [editingBlockId, setEditingBlockId] = useState<string>();
  // The area dialog's own values: closing it asks before discarding them,
  // while the floor draft underneath is retained.
  const areaScope = `storage-area-editor:${useId()}`;
  const [draftBaseline, setDraftBaseline] = useState("");
  // The shared Dialog consumes its own entry when an applied area closes it;
  // each opened area draft has a generation so only that draft is closed.
  const areaDialogRef = useRef<DialogCompletionHandle>(null);
  const areaGeneration = useRef(0);
  const [draft, setDraft] = useState<{
    label: string;
    color: string;
    areaKind: EditableBlock["areaKind"];
    x: string;
    y: string;
    width: string;
    depth: string;
  }>({
    label: "",
    color: resolveAreaColor(),
    areaKind: undefined,
    x: "0",
    y: "0",
    width: "1",
    depth: "1",
  });
  const openDialog = (open: boolean) => {
    if (open && !editable) return;
    setDialogOpen(open);
    if (!open) {
      areaGeneration.current += 1;
      setEditingBlockId(undefined);
    }
  };
  const startNewReservedBlock = () => {
    if (!editable) return;
    areaGeneration.current += 1;
    setEditingBlockId(undefined);
    const next = {
      label: t("newReservedZoneLabel", { number: blocks.length + 1 }),
      color: resolveAreaColor(),
      areaKind: "NO_STORAGE" as const,
      x: "0",
      y: "0",
      width: "1",
      depth: "1",
    };
    setDraft(next);
    setDraftBaseline(JSON.stringify(next));
  };
  const startEditingReservedBlock = (block: EditableBlock) => {
    if (!editable) return;
    areaGeneration.current += 1;
    setEditingBlockId(block.id);
    const next = {
      label: block.label,
      color: resolveAreaColor(block.color),
      areaKind: block.areaKind,
      x: String(metres(block.xMm)),
      y: String(metres(block.yMm)),
      width: String(metres(block.widthMm)),
      depth: String(metres(block.depthMm)),
    };
    setDraft(next);
    setDraftBaseline(JSON.stringify(next));
    setDialogOpen(true);
  };
  const areaDraft = useNavigationDraft({
    dirty: dialogOpen && editable && JSON.stringify(draft) !== draftBaseline,
    pending: false,
    discard: () => setDraftBaseline(JSON.stringify(draft)),
    foregroundScope: areaScope,
  });
  const draftBlock = {
    id: editingBlockId ?? "draft",
    label: draft.label.trim(),
    color: draft.color,
    xMm: millimetres(draft.x),
    yMm: millimetres(draft.y),
    widthMm: millimetres(draft.width),
    depthMm: millimetres(draft.depth),
  };
  const otherBlocks = blocks.filter((block) => block.id !== editingBlockId);
  const overlaps =
    otherBlocks.some(
      (area) =>
        draftBlock.xMm < area.xMm + area.widthMm &&
        draftBlock.xMm + draftBlock.widthMm > area.xMm &&
        draftBlock.yMm < area.yMm + area.depthMm &&
        draftBlock.yMm + draftBlock.depthMm > area.yMm,
    ) ||
    zones.some(
      (zone) =>
        draftBlock.xMm < zone.xMm + zone.widthMm &&
        draftBlock.xMm + draftBlock.widthMm > zone.xMm &&
        draftBlock.yMm < zone.yMm + zone.depthMm &&
        draftBlock.yMm + draftBlock.depthMm > zone.yMm &&
        !storageRectangleContains(zone, draftBlock),
    );
  const validDraft =
    draftBlock.label !== "" &&
    draftBlock.xMm >= 0 &&
    draftBlock.yMm >= 0 &&
    draftBlock.widthMm > 0 &&
    draftBlock.depthMm > 0 &&
    draftBlock.xMm + draftBlock.widthMm <= floorWidthMm &&
    draftBlock.yMm + draftBlock.depthMm <= floorDepthMm &&
    !overlaps;
  const editingBlock = blocks.find((block) => block.id === editingBlockId);
  const saveReservedBlock = () => {
    if (!editable) return;
    // Merge only the edited fields into the original block. Its identity and
    // any metadata without an input (display height) are kept, so a colour or
    // name change stays a colour or name change (F03).
    const nextBlock: EditableBlock = {
      ...(editingBlock ?? {}),
      ...draftBlock,
      ...(draft.areaKind === undefined ? {} : { areaKind: draft.areaKind }),
      id: editingBlockId ?? localEntityId(),
    };
    setBlocks(
      editingBlockId === undefined
        ? [...blocks, nextBlock]
        : blocks.map((block) =>
            block.id === editingBlockId ? nextBlock : block,
          ),
    );
    // Applied to the floor draft: this dialog has nothing left unsent, so it
    // stops guarding now and its Dialog consumes only its own entry. The
    // floor draft underneath stays guarded by its own registration.
    setDraftBaseline(JSON.stringify(draft));
    areaDraft.settle();
    const generation = areaGeneration.current;
    const close = () => {
      if (areaGeneration.current !== generation) return;
      areaGeneration.current += 1;
      setDialogOpen(false);
      setEditingBlockId(undefined);
    };
    if (areaDialogRef.current) areaDialogRef.current.complete(close);
    else close();
  };
  return (
    <section className="min-w-0 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-text">{t("reservedZones")}</h2>
        <Dialog
          open={dialogOpen && editable}
          onOpenChange={openDialog}
          draftScope={areaScope}
          completionRef={areaDialogRef}
        >
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="outline"
              onClick={startNewReservedBlock}
              disabled={!editable}
            >
              <Plus className="size-4" />
              {t("addZone")}
            </Button>
          </DialogTrigger>
          <DialogContent
            closeLabel={t("closeDialog")}
            className="max-w-5xl scroll-pb-36 sm:scroll-pb-24"
          >
            <DialogHeader>
              <DialogTitle>
                {t(
                  editingBlockId === undefined
                    ? "addReservedZoneTitle"
                    : "editReservedZoneTitle",
                )}
              </DialogTitle>
              <DialogDescription>
                {t(
                  editingBlockId === undefined
                    ? "addReservedZoneDescription"
                    : "editReservedZoneDescription",
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-5 md:grid-cols-[minmax(0,1.05fr)_minmax(19rem,0.95fr)]">
              <div className="grid content-start gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label htmlFor="reserved-zone-dialog-label">
                    {t("zoneLabel")}
                  </Label>
                  <Input
                    id="reserved-zone-dialog-label"
                    className="mt-2"
                    value={draft.label}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        label: event.target.value,
                      }))
                    }
                  />
                </div>
                <div className="sm:col-span-2">
                  <AreaColorPicker
                    value={draft.color}
                    onChange={(color) =>
                      setDraft((current) => ({ ...current, color }))
                    }
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="reserved-zone-dialog-kind">
                    {t("layoutActions.areaKind.label")}
                  </Label>
                  <SelectControl
                    id="reserved-zone-dialog-kind"
                    className="mt-2 w-full"
                    label={t("layoutActions.areaKind.label")}
                    value={draft.areaKind ?? ""}
                    onValueChange={(value) =>
                      setDraft((current) => ({
                        ...current,
                        areaKind: value as EditableBlock["areaKind"],
                      }))
                    }
                    placeholder={t("layoutActions.areaKind.NO_STORAGE")}
                    emptyLabel={t("layoutActions.areaKind.NO_STORAGE")}
                    options={(
                      ["NO_STORAGE", "AISLE", "STAIRS", "PLATFORM"] as const
                    ).map((kind) => ({
                      value: kind,
                      label: t(`layoutActions.areaKind.${kind}`),
                    }))}
                  />
                  {editingBlock?.displayHeightMm === undefined ? null : (
                    <p className="mt-2 text-xs text-muted">
                      {t("layoutActions.areaKind.keptHeight", {
                        height: metres(editingBlock.displayHeightMm),
                      })}
                    </p>
                  )}
                </div>
                {(
                  [
                    ["x", "x", 0, floorWidthMm],
                    ["y", "y", 0, floorDepthMm],
                    ["zoneWidth", "width", 0.1, floorWidthMm],
                    ["zoneDepth", "depth", 0.1, floorDepthMm],
                  ] as const
                ).map(([labelKey, field, min, max]) => (
                  <div key={field}>
                    <Label htmlFor={`reserved-zone-dialog-${field}`}>
                      {t(labelKey)}
                    </Label>
                    <MeasureInput
                      id={`reserved-zone-dialog-${field}`}
                      className="mt-2"
                      min={min === 0 ? 0 : 0.001}
                      max={metres(max)}
                      value={draft[field]}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          [field]: event.target.value,
                        }))
                      }
                    />
                  </div>
                ))}
              </div>
              <StorageZoneDraftPreview
                floorWidthMm={floorWidthMm}
                floorDepthMm={floorDepthMm}
                floorHeightMm={floorHeightMm}
                zoneX={draft.x}
                zoneY={draft.y}
                zoneWidth={draft.width}
                zoneDepth={draft.depth}
                stackHeight={String(metres(floorHeightMm))}
                zones={zones}
                reservedBlocks={otherBlocks}
                variant="reserved"
                selectedColor={draft.color}
                selectedLabel={draft.label}
                onPositionChange={({ xMm, yMm }) =>
                  setDraft((current) => ({
                    ...current,
                    x: String(metres(xMm)),
                    y: String(metres(yMm)),
                  }))
                }
              />
            </div>
            <DialogFooter className="sticky -bottom-4 -mx-4 -mb-4 border-t border-border bg-popover px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t("cancel")}
                </Button>
              </DialogClose>
              <Button
                type="button"
                onClick={saveReservedBlock}
                disabled={!validDraft}
              >
                {editingBlockId === undefined ? (
                  <Plus className="size-4" />
                ) : (
                  <PencilLine className="size-4" />
                )}
                {t(
                  editingBlockId === undefined
                    ? "addReservedZoneAction"
                    : "saveReservedZoneChanges",
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      <div className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-3">
        {blocks.map((block) => (
          <article
            key={block.id}
            className="min-w-0 rounded-xl border border-border bg-background p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="flex items-center gap-2 font-semibold text-text">
                  <span
                    aria-hidden="true"
                    className="size-5 shrink-0 rounded border border-border"
                    style={{ backgroundColor: resolveAreaColor(block.color) }}
                  />
                  {block.label}
                </h3>
                <p className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted tabular-nums">
                  <span className="whitespace-nowrap">
                    X {metres(block.xMm)} · Y {metres(block.yMm)} m
                  </span>
                  <span className="whitespace-nowrap">
                    W {metres(block.widthMm)} × D {metres(block.depthMm)} m
                  </span>
                </p>
              </div>
              <div className="flex w-full flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => startEditingReservedBlock(block)}
                  disabled={!editable}
                  aria-label={t("editReservedZone", { label: block.label })}
                >
                  <PencilLine className="size-3.5" />
                  {t("edit")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!editable}
                  onClick={() =>
                    editable &&
                    setBlocks(blocks.filter((current) => current !== block))
                  }
                  aria-label={t("removeReservedZone", { label: block.label })}
                >
                  <Trash2 className="size-3.5" />
                  {t("remove")}
                </Button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

export function StorageBuildingReview({
  buildingId,
}: {
  readonly buildingId: string;
}) {
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <ReviewContent warehouseId={warehouseId} buildingId={buildingId} />
      )}
    </QueryGate>
  );
}

function ReviewContent({
  warehouseId,
  buildingId,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
}) {
  const tableId = useId();
  const t = useTranslations("StorageLayouts");
  const router = useRouter();
  const canActivate = useCan("masterData.storageLayout.activate");
  const outcome = useStorageBuilding(warehouseId, buildingId);
  const readinessOutcome = useQuery(
    storageLayoutRefs.readiness,
    outcome?.ok === true && outcome.value.found
      ? { warehouseId, buildingId }
      : "skip",
  );
  const activate = useMutation(storageLayoutRefs.activate);
  const lastActivation = useRef<Parameters<typeof activate>[0]>(undefined);
  const operation = useAsyncOperation({
    scope: `building-review:${warehouseId}:${buildingId}`,
    describeError: (code) => code || "NETWORK_ERROR",
    navigation: "write",
  });
  const [refusal, setRefusal] = useState<string>();
  if (outcome === undefined)
    return <BuildingLoading buildingId={buildingId} page="review" />;
  if (!outcome.ok || !outcome.value.found)
    return (
      <BuildingUnavailable
        warehouseId={warehouseId}
        buildingId={buildingId}
        page="review"
        deniedRequestId={outcome.ok ? undefined : outcome.requestId}
      />
    );
  const { building: savedBuilding, floors } = outcome.value;
  const unmeasuredPalletCount = floors.reduce(
    (sum, floor) => sum + zoneUnmeasuredCount(floor.storageZones),
    0,
  );
  const building = {
    ...savedBuilding,
    unmeasuredPalletCount,
    measuredAreaPartial: unmeasuredPalletCount > 0,
  };
  // "Ready" is only ever the server preflight's answer for this version (F15).
  const readiness: LayoutReadiness | undefined = readinessOutcome?.ok
    ? readinessOutcome.value
    : undefined;
  const readinessFailed = readinessOutcome !== undefined && !readiness?.found;
  const current =
    readiness?.found === true && readiness.version === building.version;
  const issues = current ? (readiness.issues ?? []) : [];
  const blocking = issues.filter((issue) => issue.blocking);
  const advisory = issues.filter((issue) => !issue.blocking);
  const ready = current && readiness.ready === true;
  async function submit(retryCommand?: Parameters<typeof activate>[0]) {
    if ((!retryCommand && !ready) || operation.busy) return;
    const payload = {
      warehouseId,
      buildingId,
      expectedVersion: building.version,
    };
    const command = retryCommand ?? {
      ...payload,
      requestId: operation.request(JSON.stringify(payload)),
    };
    lastActivation.current = command;
    setRefusal(undefined);
    await operation.run(
      () => activate(command),
      (result) => {
        if (!result.ok) setRefusal(result.denial.code);
        else if (!result.value.written) setRefusal(result.value.error.code);
        else {
          operation.clearRequests();
          lastActivation.current = undefined;
          operation.complete(() =>
            completeTask(storageBuildingPath(buildingId), router.replace),
          );
        }
      },
    );
  }
  const issueText = (issue: LayoutReadinessIssue) => {
    if (issue.code === "LAYOUT_CAPACITY_LIMIT")
      return storageWriteMessage(t, issue.code);
    const key = `layoutActions.issue.${issue.code}` as Parameters<typeof t>[0];
    return t.has(key)
      ? t(key)
      : t("layoutActions.issue.other", { code: issue.code });
  };
  const issueWhere = (issue: LayoutReadinessIssue) =>
    issue.zoneCode !== undefined && issue.floorNumber !== undefined
      ? t("layoutActions.issueWhereSpot", {
          floor: issue.floorNumber,
          code: issue.zoneCode,
          label: issue.zoneLabel ?? "",
        })
      : issue.floorNumber !== undefined
        ? t("layoutActions.issueWhereFloor", { floor: issue.floorNumber })
        : null;
  const issueList = (list: readonly LayoutReadinessIssue[]) => {
    // Presentation only: keep first-appearance order, every identity, and each
    // Notice's severity. Global issues remain individual items, even duplicates.
    const floors = new Map<number | undefined, LayoutReadinessIssue[]>();
    for (const issue of list) {
      const existing = floors.get(issue.floorNumber);
      if (existing) existing.push(issue);
      else floors.set(issue.floorNumber, [issue]);
    }
    return (
      <ul className="mt-3 space-y-4 text-sm">
        {[...floors].map(([floorNumber, issues]) => {
          if (floorNumber === undefined)
            return (
              <li key="global">
                <ul className="space-y-2">
                  {issues.map((issue, index) => (
                    <li key={`${issue.code}:${index}`}>{issueText(issue)}</li>
                  ))}
                </ul>
              </li>
            );
          const codes = new Map<string, LayoutReadinessIssue[]>();
          for (const issue of issues) {
            const existing = codes.get(issue.code);
            if (existing) existing.push(issue);
            else codes.set(issue.code, [issue]);
          }
          return (
            <li key={floorNumber}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                  {t("layoutActions.issueWhereFloor", { floor: floorNumber })}
                </p>
                {building.status !== "ARCHIVED" ? (
                  <Button asChild size="sm" variant="ghost">
                    <Link href={storageFloorPath(buildingId, floorNumber)}>
                      {t("layoutActions.fixFloor", { floor: floorNumber })}
                    </Link>
                  </Button>
                ) : null}
              </div>
              <ul className="mt-2 space-y-3">
                {[...codes].map(([code, matching]) => (
                  <li key={code}>
                    <p>{issueText(matching[0]!)}</p>
                    <ul className="mt-1 space-y-1 text-muted">
                      {matching.map((issue, index) => (
                        <li key={`${issue.zoneCode ?? "floor"}:${index}`}>
                          {issueWhere(issue)}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    );
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title={t("reviewTitle")}
        {...(building.status === "ACTIVE"
          ? {}
          : { summary: t("reviewDescription") })}
        breadcrumbs={[
          { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
          { label: savedBuilding.name, href: storageBuildingPath(buildingId) },
        ]}
      />
      <aside className="space-y-4" aria-label={t("review")}>
        {building.status === "ARCHIVED" ? (
          <Notice tone="muted" title={t("layoutActions.archivedNotice")} />
        ) : building.status === "ACTIVE" ? (
          <Notice
            tone="muted"
            title={t("layoutActions.readinessActiveNotice")}
          />
        ) : null}
        {readinessFailed ? (
          <Notice
            tone="warning"
            title={t("layoutActions.readinessUnavailable")}
          />
        ) : !current ? (
          <p role="status" className="text-sm text-muted">
            {t("layoutActions.readinessChecking")}
          </p>
        ) : blocking.length > 0 ? (
          <Notice
            tone="warning"
            title={t(
              building.status === "ACTIVE"
                ? "layoutActions.readinessBlockedActive"
                : "layoutActions.readinessBlocked",
            )}
            testId="readiness-blocking"
          >
            {issueList(blocking)}
          </Notice>
        ) : (
          <Notice
            tone="success"
            title={t("readyToActivate")}
            body={t("validationPassed")}
            testId="readiness-ready"
          />
        )}
        {current && advisory.length > 0 ? (
          <Notice tone="muted" title={t("layoutActions.readinessAdvisory")}>
            {issueList(advisory)}
          </Notice>
        ) : null}
        <OperationFailure
          failure={layoutFailure(refusal, operation)}
          onRetry={() => {
            // The live preflight becomes not-ready once activation commits.
            // Recover its accepted result with the exact original command.
            if (lastActivation.current) void submit(lastActivation.current);
          }}
          retrying={operation.busy}
        />
        {building.status !== "ACTIVE" && canActivate ? (
          <>
            <Button
              className="w-full"
              variant="success"
              disabled={operation.busy || !ready}
              onClick={() => void submit()}
            >
              {operation.busy
                ? t("activating")
                : building.status === "ARCHIVED"
                  ? t("layoutActions.reactivate")
                  : t("activate")}
            </Button>
            {current && !ready ? (
              <p className="text-xs text-muted">
                {t("layoutActions.activateBlocked")}
              </p>
            ) : null}
          </>
        ) : null}
      </aside>
      <div className="min-w-0 space-y-4">
        <table
          role="table"
          className="block w-full rounded-lg border border-border text-left text-sm sm:table"
        >
          <caption className="sr-only">{t("reviewTitle")}</caption>
          <thead
            role="rowgroup"
            className="sr-only bg-raised sm:not-sr-only sm:table-header-group"
          >
            <tr role="row">
              {(
                [
                  "floors",
                  "dimensions",
                  "usableArea",
                  "blockedArea",
                  "storageZones",
                  "actions",
                ] as const
              ).map((key) => (
                <th
                  role="columnheader"
                  scope="col"
                  id={`${tableId}-${key}`}
                  key={key}
                  className="p-3 font-medium"
                >
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className="block sm:table-row-group">
            {floors.map((floor) => {
              const rowId = `${tableId}-floor-${floor.floorId}`;
              const values = [
                [
                  "dimensions",
                  `${metres(floor.widthMm ?? building.widthMm)} × ${metres(floor.depthMm ?? building.depthMm)} m`,
                ],
                ["usableArea", `${squareMetres(floor.usableAreaSqMm)} m²`],
                ["blockedArea", `${squareMetres(floor.reservedAreaSqMm)} m²`],
                ["storageZones", floor.storageZones.length],
              ] as const;
              return (
                <tr
                  key={floor.floorId}
                  role="row"
                  className="grid grid-cols-2 gap-3 border-t border-border p-4 first:border-t-0 sm:table-row sm:p-0 sm:first:border-t"
                >
                  <th
                    role="rowheader"
                    scope="row"
                    id={rowId}
                    headers={`${tableId}-floors`}
                    className="col-span-2 text-base font-semibold sm:p-3 sm:text-sm"
                  >
                    {t("floor", { floor: floor.floorNumber })}
                  </th>
                  {values.map(([key, value]) => (
                    <td
                      role="cell"
                      key={key}
                      headers={`${rowId} ${tableId}-${key}`}
                      className="min-w-0 tabular-nums sm:p-3"
                    >
                      <span
                        aria-hidden="true"
                        className="mb-1 block text-xs text-muted sm:hidden"
                      >
                        {t(key)}
                      </span>
                      {value}
                    </td>
                  ))}
                  <td
                    role="cell"
                    headers={`${rowId} ${tableId}-actions`}
                    className="col-span-2 sm:p-3"
                  >
                    {building.status === "ARCHIVED" ? null : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-12 w-full sm:w-auto"
                        asChild
                      >
                        <Link
                          href={storageFloorPath(buildingId, floor.floorNumber)}
                        >
                          <Zap aria-hidden="true" className="size-3.5" />
                          {t("quickChange")}
                        </Link>
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <IsometricBuilding building={building} floors={floors} />
      </div>
    </div>
  );
}
