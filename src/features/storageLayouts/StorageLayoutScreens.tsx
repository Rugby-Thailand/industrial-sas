"use client";
import {
  createFloorDraft,
  floorDraftGeometry,
  floorDraftNeedsRefresh,
  floorDraftReducer,
  hasFloorDraftChanges,
} from "./floorDraft";
import { WorkspaceFloorSelector } from "./WorkspaceFloorSelector";
import { useStorageBuilding } from "./useStorageBuilding";
import { updateBrowserQuery } from "@/lib/browser/history";
import {
  localEntityId,
  metres,
  millimetres,
  squareMetres,
} from "./storageLayoutShared";
import {
  StorageZonesPanel,
  type StorageDraftFootprint,
} from "./StorageZonesPanel";
import type { EditableBlock } from "./types";
import { useFloorSelection } from "./useFloorSelection";
import { useWorkspaceQuery, workspaceStateEvent } from "./useWorkspaceQuery";
export { StorageZoneDraftPreview } from "@/components/storageLayouts/StorageZoneDraftPreview";
export { StorageZonesPanel } from "./StorageZonesPanel";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { AreaColorPicker } from "@/components/storageLayouts/AreaColorPicker";
import { StorageZoneDraftPreview } from "@/components/storageLayouts/StorageZoneDraftPreview";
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
import { BuildingSetupProgress, LayoutTaskBar } from "./LayoutTaskBar";
import { PrintFloorLabels } from "./FloorLabels";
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
  ArrowRight,
  Building2,
  Map as MapIcon,
  PackagePlus,
  PencilLine,
  Plus,
  Ruler,
  Settings,
  Trash2,
  Zap,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";

import { FloorMap } from "@/components/storageLayouts/FloorMap";
import { StoragePlacementLayer } from "@/components/storageLayouts/StorageZoneVisualizer";
import { QueryGate } from "@/components/system/QueryGate";
import { TableScroller } from "@/components/ui/TableScroller";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
import { Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
import { Link, useRouter } from "@/i18n/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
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
  StorageCatalogueSearch,
  StorageCatalogueStatuses,
} from "./StorageCatalogueFilterControls";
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
        />
      )}
    </div>
  );
}

export function StorageBuildingCatalogue() {
  const t = useTranslations("StorageLayouts");
  return (
    <QueryGate scope="WAREHOUSE" loadingLabel={t("loadingBuildings")}>
      {(warehouseId) => (
        <StorageLocationCatalogue key={warehouseId} warehouseId={warehouseId}>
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
  const canManage = useCan("masterData.storageLayout.manage");
  const ready = outcome?.ok && outcome.value.status === "ready";
  const buildings = ready ? outcome.value.page : [];
  // One subscription for the visible page instead of one per row (UX-092).
  const occupancy = useQuery(
    storageLayoutRefs.occupancyBatch,
    buildings.length > 0
      ? {
          warehouseId,
          buildingIds: buildings.map((building) => building.buildingId),
        }
      : "skip",
  );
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
          // The layout vocabulary is taught here once instead of on every page.
          <EmptyState
            title={t("emptyTitle")}
            body={
              <>
                {t("emptyBody")}
                <span className="mt-2 block text-xs">
                  {t("layoutActions.vocab.body")}
                </span>
              </>
            }
            action={canManage ? <NewBuildingAction /> : undefined}
            testId="storage-buildings-empty"
          />
        ) : (
          <EmptyState title={t("noMatches")} body={t("noMatchesBody")} />
        )
      ) : (
        <BuildingCatalogueRows buildings={buildings} batch={occupancy} />
      )}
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
    </div>
  );
}

type OccupancyBatch = ReturnType<
  typeof useQuery<typeof storageLayoutRefs.occupancyBatch>
>;

/**
 * A row's occupancy from the page batch. While the derived summaries are not
 * trusted (preparing), the row reads its exact per-building query instead.
 */
function useBuildingRowState(
  building: StorageBuildingRow,
  batch: OccupancyBatch,
) {
  // Preparing, or this row was deferred past the batch's read budget.
  const fallback =
    batch?.ok === true &&
    (batch.value.status !== "ready" ||
      (batch.value.deferred as readonly string[] | undefined)?.includes(
        building.buildingId,
      ) === true);
  const single = useQuery(
    storageLayoutRefs.occupancy,
    fallback
      ? { warehouseId: building.warehouseId, buildingId: building.buildingId }
      : "skip",
  );
  if (batch === undefined) return undefined;
  if (!batch.ok) return batch as typeof single;
  if (batch.value.status === "ready" && !fallback)
    return {
      ok: true,
      value: batch.value.buildings[building.buildingId] ?? null,
    } as typeof single;
  return single;
}

const catalogueColumns = [
  "code",
  "name",
  "locationStatus",
  "floors",
  "dimensions",
  "catalogueOccupancy",
  "catalogueUpdated",
] as const;

/**
 * One DOM at every width (UX-159): aligned, captioned table columns at lg
 * and up, and the same rows restyled as compact cards below lg by CSS. No
 * breakpoint swaps the tree, so a row's status menu, confirmation, pending
 * write and their Back entries survive a resize. Explicit table roles keep
 * the semantics where CSS changes the table's display.
 */
function BuildingCatalogueRows({
  buildings,
  batch,
}: {
  readonly buildings: readonly StorageBuildingRow[];
  readonly batch: OccupancyBatch;
}) {
  const t = useTranslations("StorageLayouts");
  return (
    <div className="min-w-0 rounded-lg border border-border bg-surface max-lg:rounded-none max-lg:border-x-0 max-lg:bg-transparent lg:overflow-x-auto">
      <Table
        scroll={false}
        role="table"
        aria-label={t("title")}
        className="border-collapse max-lg:block lg:min-w-[60rem]"
      >
        <TableCaption className="sr-only">{t("title")}</TableCaption>
        <TableHeader role="rowgroup" className="max-lg:sr-only">
          <TableRow
            role="row"
            className="border-b border-border-strong text-left"
          >
            {catalogueColumns.map((key) => (
              <TableHead
                key={key}
                role="columnheader"
                scope="col"
                className="px-3 py-2 text-left font-semibold whitespace-nowrap"
              >
                {t(key)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup" className="max-lg:block">
          {buildings.map((building) => (
            <BuildingCatalogueTableRow
              key={building.buildingId}
              building={building}
              batch={batch}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function BuildingCatalogueTableRow({
  building,
  batch,
}: {
  readonly building: StorageBuildingRow;
  readonly batch: OccupancyBatch;
}) {
  const t = useTranslations("StorageLayouts");
  const format = useFormatter();
  const outcome = useBuildingRowState(building, batch);
  // Below lg each cell names its column inline; the header row is hidden.
  const inlineLabel = (key: (typeof catalogueColumns)[number]) => (
    <span className="mr-1 text-muted lg:sr-only">{t(key)}:</span>
  );
  return (
    <TableRow
      role="row"
      className="border-b border-border last:border-0 max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:gap-x-3 max-lg:gap-y-1 max-lg:px-1 max-lg:py-3"
    >
      <TableCell
        role="cell"
        className="px-3 py-2 align-middle font-mono text-xs whitespace-nowrap text-muted max-lg:col-start-1 max-lg:row-start-1 max-lg:block max-lg:h-auto max-lg:p-0"
      >
        {building.code}
      </TableCell>
      <TableHead
        role="rowheader"
        scope="row"
        className="px-3 py-2 text-left align-middle max-lg:col-start-1 max-lg:row-start-2 max-lg:block max-lg:h-auto max-lg:p-0 max-lg:whitespace-normal"
      >
        <Link
          href={storageBuildingPath(building.buildingId)}
          className="inline-flex min-h-11 items-center rounded-md font-semibold break-words hover:text-link focus-visible:outline-2 focus-visible:outline-link"
        >
          {building.name}
        </Link>
      </TableHead>
      <TableCell
        role="cell"
        className="px-3 py-2 align-middle max-lg:col-start-2 max-lg:row-span-2 max-lg:row-start-1 max-lg:block max-lg:h-auto max-lg:p-0"
      >
        <BuildingStatusToggle
          warehouseId={building.warehouseId}
          buildingId={building.buildingId}
          code={building.code}
          status={building.status}
          sharedControl={{
            loaded: outcome !== undefined,
            value: outcome?.ok ? outcome.value : null,
          }}
        />
      </TableCell>
      <TableCell
        role="cell"
        className="px-3 py-2 align-middle text-sm tabular-nums max-lg:col-span-2 max-lg:block max-lg:h-auto max-lg:p-0"
      >
        {inlineLabel("floors")}
        {building.floorCount}
      </TableCell>
      <TableCell
        role="cell"
        className="px-3 py-2 align-middle text-sm whitespace-nowrap tabular-nums max-lg:col-span-2 max-lg:block max-lg:h-auto max-lg:p-0"
      >
        {inlineLabel("dimensions")}
        {`${metres(building.widthMm)} × ${metres(building.depthMm)} m`}
      </TableCell>
      <TableCell
        role="cell"
        className="min-w-56 px-3 py-2 align-middle max-lg:col-span-2 max-lg:block max-lg:h-auto max-lg:min-w-0 max-lg:p-0 max-lg:pt-1"
      >
        <BuildingCatalogueOccupancy outcome={outcome} />
      </TableCell>
      <TableCell
        role="cell"
        className="px-3 py-2 align-middle text-sm whitespace-nowrap text-muted max-lg:col-span-2 max-lg:block max-lg:h-auto max-lg:p-0"
      >
        {inlineLabel("catalogueUpdated")}
        {building.updatedAt === undefined ? (
          "—"
        ) : (
          <time dateTime={new Date(building.updatedAt).toISOString()}>
            {format.dateTime(building.updatedAt, { dateStyle: "medium" })}
          </time>
        )}
      </TableCell>
    </TableRow>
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
      className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
    >
      <StorageCatalogueSearch
        label={t("search")}
        placeholder={t("search")}
        value={search}
        onChange={onSearchChange}
        action={action}
      />
      <StorageCatalogueStatuses value={status} onChange={onStatusChange} />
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
  // The typed code; until the manager edits it, the server's free B-NN code.
  const [typedCode, setTypedCode] = useState<string | null>(null);
  const suggestion = useQuery(
    storageLayoutRefs.suggestCode,
    canManage ? { warehouseId } : "skip",
  );
  const suggestedCode = suggestion?.ok
    ? (suggestion.value.code as string | null)
    : null;
  const [refusal, setRefusal] = useState<string>();
  useNavigationDraft({
    dirty,
    pending: operation.busy,
    discard: () => {
      formRef.current?.reset();
      setFloorCount("1");
      setTypedCode(null);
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
    <form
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
          placeholder={t("layoutActions.newBuildingCodePlaceholder")}
          autoComplete="off"
          value={typedCode ?? suggestedCode ?? ""}
          onChange={(event) => setTypedCode(event.target.value)}
          {...(typedCode === null && suggestedCode
            ? { hint: t("layoutActions.newBuildingCodeSuggested") }
            : {})}
          required
        />
        <Field
          label={t("name")}
          name="name"
          placeholder={t("layoutActions.newBuildingNamePlaceholder")}
          autoComplete="off"
          required
        />
        <fieldset className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-semibold text-text">
            {t("newBuildingSize")}
          </legend>
          {(["width", "depth", "height"] as const).map((name) => (
            <MeasureField
              key={name}
              label={t(name)}
              name={name}
              min={0.001}
              placeholder={t("layoutActions.newBuildingMeasurePlaceholder")}
              required
            />
          ))}
        </fieldset>
        <Field
          label={t("floors")}
          name="floors"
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
            {t("cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}

function MeasureField({
  label,
  name,
  hint,
  ...props
}: {
  readonly label: string;
  readonly name: string;
  readonly hint?: string;
} & React.ComponentProps<typeof MeasureInput>) {
  const t = useTranslations("StorageLayouts.layoutActions");
  return (
    <FormField
      id={name}
      label={label}
      required={props.required ?? false}
      hint={hint ?? t("measureHint")}
    >
      {(field) => <MeasureInput {...field} name={name} {...props} />}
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
  if (outcome === undefined) return <LoadingCard />;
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
            <BuildingStatusToggle
              warehouseId={warehouseId}
              buildingId={buildingId}
              code={building.code}
              status={building.status}
              showBadge={false}
              triggerVariant="outline"
            />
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

const BuildingSettingsStateContext = createContext<{
  readonly disabled: boolean;
  readonly disabledReason?: string;
}>({ disabled: false });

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
    <Button asChild size="sm" variant="default" className="min-h-11">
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
  disabled,
  disabledReason,
}: {
  readonly warehouseId: string;
  readonly building: StorageBuildingRow;
  readonly placements?: readonly StorageStackPlacementRow[];
  /** New floors copy the top floor's footprint; shown in the preview. */
  readonly topFloor?: Pick<StorageFloorRow, "widthMm" | "depthMm"> | undefined;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
}) {
  const t = useTranslations("StorageLayouts");
  const workspaceSettings = useContext(BuildingSettingsStateContext);
  const disabledReasonId = useId();
  const nameSizeHeadingId = useId();
  const floorsHeadingId = useId();
  // Read-only users get no editable-looking settings (F08); the header
  // already shows the building's dimensions. The server still authorizes.
  if (!useCanManage()) return null;
  const isDisabled = disabled ?? workspaceSettings.disabled;
  const reason = disabledReason ?? workspaceSettings.disabledReason;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          // Stays focusable so keyboard and screen-reader users reach the reason.
          aria-disabled={isDisabled || undefined}
          onClick={(event) => {
            if (isDisabled) event.preventDefault();
          }}
          aria-label={t("openSettings")}
          aria-describedby={isDisabled && reason ? disabledReasonId : undefined}
          title={isDisabled && reason ? reason : t("openSettings")}
          className="min-h-11 shrink-0 aria-disabled:cursor-not-allowed aria-disabled:text-disabled"
        >
          <Settings aria-hidden="true" className="size-4" />
          <span aria-hidden="true" className="hidden sm:inline">
            {t("settingsLabel")}
          </span>
        </Button>
      </DialogTrigger>
      {isDisabled && reason ? (
        <span id={disabledReasonId} className="sr-only">
          {reason}
        </span>
      ) : null}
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
              <section
                aria-labelledby={nameSizeHeadingId}
                className="space-y-4"
              >
                <SectionHeader
                  level={3}
                  id={nameSizeHeadingId}
                  title={t("settingsSections.nameAndSize")}
                />
                <BuildingDimensionsForm
                  warehouseId={warehouseId}
                  building={building}
                  placements={placements}
                />
              </section>
              <section
                aria-labelledby={floorsHeadingId}
                className="space-y-4 border-t border-border pt-6"
              >
                <SectionHeader
                  level={3}
                  id={floorsHeadingId}
                  title={t("settingsSections.floors")}
                />
                <BuildingFloorCountForm
                  warehouseId={warehouseId}
                  building={building}
                  topFloor={topFloor}
                />
              </section>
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
    <Notice
      tone="muted"
      title={t("layoutActions.archivedNotice")}
      action={
        canActivate ? (
          <Button asChild variant="outline" size="sm">
            <Link href={storageReviewPath(buildingId)}>
              {t("layoutActions.reactivate")}
            </Link>
          </Button>
        ) : null
      }
    />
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
      <div className="grid gap-3 sm:grid-cols-3">
        {(["width", "depth", "height"] as const).map((field) => (
          <MeasureField
            key={field}
            label={t(field)}
            name={field}
            min={0.001}
            value={draft[field]}
            onChange={(event) => change(field)(event.target.value)}
            required
          />
        ))}
      </div>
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
    <form onSubmit={submit} className="grid gap-3" aria-label={t("addFloors")}>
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
  const dangerHeadingId = useId();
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
    <div className="border-t border-border pt-6">
      <div
        role="group"
        aria-labelledby={dangerHeadingId}
        className="space-y-3 rounded-lg border border-danger/35 bg-danger-surface/35 p-4"
      >
        <SectionHeader
          level={3}
          id={dangerHeadingId}
          title={t("settingsSections.dangerZone")}
          description={t("layoutActions.archiveBuildingDescription")}
        />
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => {
            setRefusal(undefined);
            setOpen(true);
          }}
        >
          {t("layoutActions.archiveBuilding")}
        </Button>
      </div>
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
    </div>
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
}: {
  readonly building: StorageBuildingRow;
  readonly floors: readonly StorageFloorRow[];
  readonly highlightedFloorNumber?: number;
  readonly action?: ReactNode;
}) {
  const t = useTranslations("StorageLayouts");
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
  const topSlab = geometry.slabs.at(-1);
  const tableId = useId();
  return (
    <figure className="relative overflow-hidden rounded-lg border border-border bg-surface p-4">
      <figcaption className="absolute top-5 left-5 z-10 text-sm font-semibold text-muted">
        {t("modelLabel")}
      </figcaption>
      {action === undefined ? null : (
        <div className="absolute top-4 right-4 z-10">{action}</div>
      )}
      <svg
        role="img"
        aria-label={t("modelLabel")}
        aria-describedby={tableId}
        viewBox={`${geometry.viewBox.x} ${geometry.viewBox.y} ${geometry.viewBox.width} ${geometry.viewBox.height}`}
        className="h-[22rem] w-full sm:h-[26rem]"
      >
        <defs>
          <pattern
            id="storage-model-grid"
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
          fill="url(#storage-model-grid)"
          opacity="0.35"
        />
        <g>
          {geometry.slabs.map((slab) => (
            <g
              key={slab.floorNumber}
              className="transition-opacity hover:opacity-80"
            >
              <polygon
                points={pointsAttribute(slab.left)}
                className="fill-accent/20 stroke-accent/55"
              />
              <polygon
                points={pointsAttribute(slab.right)}
                className="fill-accent/30 stroke-accent/60"
              />
              <polygon
                points={pointsAttribute(slab.top)}
                className={
                  highlightedFloorNumber === slab.floorNumber
                    ? "fill-accent/50 stroke-accent"
                    : "fill-surface stroke-accent/65"
                }
                strokeWidth={
                  highlightedFloorNumber === slab.floorNumber ? 2.5 : 1
                }
              />
              <text
                x={slab.top[0]!.x + 12}
                y={slab.top[0]!.y - 8}
                className="fill-muted text-[12px]"
              >
                {slab.floorNumber}
              </text>
            </g>
          ))}
          {topSlab === undefined ? null : (
            <>
              <line
                x1={topSlab.top[1]!.x + 18}
                y1={topSlab.top[1]!.y}
                x2={topSlab.top[1]!.x + 18}
                y2={geometry.viewBox.y + geometry.viewBox.height - 20}
                className="stroke-muted"
                strokeDasharray="5 5"
              />
              <text
                x={topSlab.top[1]!.x + 26}
                y={
                  (topSlab.top[1]!.y +
                    geometry.viewBox.y +
                    geometry.viewBox.height -
                    20) /
                  2
                }
                className="fill-muted text-[12px]"
              >
                {metres(building.totalHeightMm)} m
              </text>
            </>
          )}
        </g>
      </svg>
      {/* The same per-floor facts as text, for assistive technology. */}
      <table id={tableId} className="sr-only">
        <caption>{t("modelTable.caption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("modelTable.floor")}</th>
            <th scope="col">{t("modelTable.height")}</th>
            <th scope="col">{t("modelTable.spots")}</th>
            <th scope="col">{t("modelTable.occupied")}</th>
          </tr>
        </thead>
        <tbody>
          {floors.map((floor) => (
            <tr
              key={floor.floorId}
              aria-current={
                floor.floorNumber === highlightedFloorNumber
                  ? "true"
                  : undefined
              }
            >
              <th scope="row">{floor.floorNumber}</th>
              <td>{metres(floor.heightMm ?? building.defaultFloorHeightMm)}</td>
              <td>{floor.storageZones.length}</td>
              <td>
                {
                  floor.storageZones.filter(
                    (zone) =>
                      zone.placements.length +
                        (zone.unmeasuredPalletCount ?? 0) >
                      0,
                  ).length
                }
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
  const view = params.get("view") === "building" ? "building" : "storage";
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
          query.set("view", change.view ?? view);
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
  const openEditorOnFloor = (floorNumber: number) => {
    if (!editable || pending) return;
    if (view !== "storage" || floorNumber !== selectedFloorNumber) {
      updateBrowserQuery(
        (nextQuery) => {
          nextQuery.set("floor", String(floorNumber));
          nextQuery.set("view", "storage");
          nextQuery.delete("editZone");
        },
        { event: workspaceStateEvent },
      );
    }
    if (!editStep.active) editStep.enter();
  };
  const nextPositionsFloor =
    floors.find((floor) =>
      floor.storageZones.some(
        (zone) =>
          zone.mode !== "SIMPLE" &&
          !zone.positions.some((position) => !position.isDefault),
      ),
    )?.floorNumber ?? selectedFloorNumber;
  const statusTone =
    building.status === "ACTIVE"
      ? "success"
      : building.status === "DRAFT"
        ? "pending"
        : "muted";
  const statusLabel = t(
    building.status === "ARCHIVED"
      ? "archived"
      : building.status === "ACTIVE"
        ? "active"
        : "draft",
  );
  const buildingViewToggle = (
    <div
      role="group"
      aria-label={t("buildingView")}
      className="flex gap-1 rounded-lg bg-raised p-0.5"
    >
      <Button
        type="button"
        size="sm"
        variant={view === "storage" ? "active" : "ghost"}
        aria-label={t("storageFloorView")}
        title={t("storageFloorView")}
        className="min-h-9 min-w-9 max-sm:aria-pressed:bg-transparent max-sm:aria-pressed:hover:bg-transparent pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        aria-pressed={view === "storage"}
        onClick={() => select({ view: "storage" })}
      >
        <MapIcon aria-hidden="true" className="size-4" />
        <span aria-hidden="true" className="hidden sm:inline">
          {t("layoutActions.task.storageMapLabel")}
        </span>
      </Button>
      <Button
        type="button"
        size="sm"
        variant={view === "building" ? "active" : "ghost"}
        aria-label={t("buildingModelView")}
        title={t("buildingModelView")}
        className="min-h-9 min-w-9 max-sm:aria-pressed:bg-transparent max-sm:aria-pressed:hover:bg-transparent pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        aria-pressed={view === "building"}
        onClick={() => select({ view: "building" })}
      >
        <Building2 aria-hidden="true" className="size-4" />
        <span aria-hidden="true" className="hidden sm:inline">
          {t("layoutActions.task.buildingModelLabel")}
        </span>
      </Button>
    </div>
  );
  const settingsContextValue = useMemo(
    () => ({
      disabled: dirty,
      disabledReason: t("saveOrDiscardFloorFirst"),
    }),
    [dirty, t],
  );
  return (
    <BuildingSettingsStateContext.Provider value={settingsContextValue}>
      <div className="min-w-0 space-y-3">
        <PageHeader
          title={building.name}
          breadcrumbs={[
            { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
          ]}
          backFallbackHref={ROUTES.storageLayouts}
          meta={
            <>
              <span className="font-mono text-xs">{building.code}</span>
              <StatusBadge tone={statusTone} label={statusLabel} />
              <span className="tabular-nums">
                {metres(building.widthMm)} × {metres(building.depthMm)} m ·{" "}
                {t("totalHeight")}: {metres(building.totalHeightMm)} m
              </span>
            </>
          }
        >
          {building.status === "ACTIVE" ? (
            <Button
              asChild
              size="sm"
              variant="default"
              className="min-h-11"
              title={t("layoutActions.task.storeHint")}
            >
              <Link
                href={ROUTES.finishedGoods}
                aria-describedby="layout-store-hint"
              >
                <PackagePlus aria-hidden="true" className="size-4" />
                {t("layoutActions.task.store")}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
          ) : (
            <BuildingReviewAction
              buildingId={building.buildingId}
              status={building.status}
            />
          )}
          {settingsAction}
          {statusAction}
        </PageHeader>
        <BuildingSetupProgress
          building={building}
          floors={floors}
          editable={editable}
          pending={pending}
          onAddSpots={() => openEditorOnFloor(selectedFloorNumber)}
          onAddPositions={() => openEditorOnFloor(nextPositionsFloor)}
        />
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
          <div className="relative">
            <IsometricBuilding
              building={building}
              floors={floors}
              highlightedFloorNumber={selectedFloorNumber}
            />
            <div className="absolute top-4 right-4 z-10">
              {buildingViewToggle}
            </div>
          </div>
        ) : selectedFloor ? (
          <>
            <FloorForm
              key={`${selectedFloor.floorId}:${reset}`}
              warehouseId={building.warehouseId}
              detail={{ found: true, building, floors }}
              floor={selectedFloor}
              buildingViewSwitch={buildingViewToggle}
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
          <div className="space-y-2">
            <div className="flex justify-end">{buildingViewToggle}</div>
            <Notice title={t("mapNoFloors")} />
          </div>
        )}
      </div>
    </BuildingSettingsStateContext.Provider>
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
  buildingViewSwitch,
}: {
  readonly floorSelector?: ReactNode;
  readonly buildingViewSwitch?: ReactNode;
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
  const { selectedZoneId, setSelectedZoneId } = useFloorSelection(
    `${warehouseId}:${detail.building.buildingId}:${savedFloor.floorId}`,
    savedFloor.storageZones,
  );
  const zonePanelRef = useRef<{ create: () => void }>(null);
  const [draft, dispatchDraft] = useReducer(
    floorDraftReducer,
    { floor: savedFloor, detail },
    createFloorDraft,
  );
  const { baseline, geometryContext, width, depth, height, blocks } = draft;
  const [areaEditorOpen, setAreaEditorOpen] = useState(false);
  const [zoneEditorOpen, setZoneEditorOpen] = useState(false);
  const [draftFootprint, setDraftFootprint] = useState<
    StorageDraftFootprint | undefined
  >(undefined);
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
  const {
    previousFloor,
    baseWidthMm,
    baseDepthMm,
    initialWidthMm,
    initialDepthMm,
    initialPlacement,
    actualWidth,
    actualDepth,
    actualHeight,
    actualPlacement,
  } = floorDraftGeometry(draft);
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
  const hasUnsavedFloorChanges = hasFloorDraftChanges(draft);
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
    dispatchDraft({ type: "reload", floor: savedFloor, detail });
  }
  // Reconcile external updates only when the local draft is clean.
  if (floorDraftNeedsRefresh(draft, { floor: savedFloor, detail }))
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
            dispatchDraft({ type: "saved", submitted: draft });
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
      onDraftChange={setDraftFootprint}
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
            buildingViewSwitch={buildingViewSwitch}
            draftZone={draftFootprint}
            locationInspector={workspace ? locationInspector : undefined}
            locationActions={
              workspace ? (
                <>
                  {/* Printing labels is read-only, so it is offered in view
                      and edit modes alike (UX-124). */}
                  <PrintFloorLabels
                    floorNumber={floor.floorNumber}
                    zones={floor.storageZones}
                    iconOnly
                  />
                  {/* Adding is an editing task; viewing stays read-only (F28). */}
                  {editable && showEditing ? (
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
                  ) : null}
                </>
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
                  onPlacementChange: (next: { xMm: number; yMm: number }) => {
                    if (!pending)
                      dispatchDraft({ type: "placement", value: next });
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
          <div className="min-w-0 space-y-4">
            {!canManage && <Notice tone="muted" title={t("layoutViewOnly")} />}

            {/*
             * Dimension overrides are the exception, not the everyday edit: a
             * floor inherits the building's footprint unless somebody says
             * otherwise. Collapsed with an "inherits" badge while untouched, so
             * the plan and zones stay the screen's subject.
             */}
            <CollapsibleSection
              label={t("floorDimensions")}
              icon={Ruler}
              {...(width === "" && depth === "" && height === ""
                ? { badge: t("inherits") }
                : { open: true })}
              contentClassName="grid gap-4 sm:grid-cols-3"
            >
              <OverrideField
                label={t("width")}
                value={width}
                onChange={(value) =>
                  dispatchDraft({ type: "dimension", field: "width", value })
                }
                disabled={!editable || pending}
              />
              <OverrideField
                label={t("depth")}
                value={depth}
                onChange={(value) =>
                  dispatchDraft({ type: "dimension", field: "depth", value })
                }
                disabled={!editable || pending}
              />
              <OverrideField
                label={t("height")}
                value={height}
                onChange={(value) =>
                  dispatchDraft({ type: "dimension", field: "height", value })
                }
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
              setBlocks={(value) => dispatchDraft({ type: "blocks", value })}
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
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setConfirmingImpact(false);
                    adoptSaved();
                  }}
                >
                  {t("layoutActions.floorConflict.reload")}
                </Button>
              }
            />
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
    readonly buildingViewSwitch?: ReactNode;
    readonly draftZone?: StorageDraftFootprint | undefined;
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
  readonly blocks: readonly EditableBlock[];
  readonly zones?: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const [view, setView] = useState<"3d" | "plan">("3d");
  return (
    <figure className="rounded-lg border border-border bg-surface p-4">
      <figcaption className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-text">{t("floorSpace")}</p>
          <p className="mt-1 text-xs text-muted">
            {metres(widthMm)} × {metres(depthMm)} × {metres(heightMm)} m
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
      {onPlacementChange && (
        <p className="mt-2 text-xs text-muted">{t("dragHint")}</p>
      )}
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
  readonly blocks: readonly EditableBlock[];
  readonly zones: readonly StorageZoneRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const patternId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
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
  const clampPlacement = (xMm: number, yMm: number) => ({
    xMm: Math.max(0, Math.min(xMm, Math.max(0, baseWidthMm - widthMm))),
    yMm: Math.max(0, Math.min(yMm, Math.max(0, baseDepthMm - depthMm))),
  });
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
      role="img"
      aria-label={t("volumeLabel")}
      viewBox={`${visualViewBox.x} ${visualViewBox.y} ${visualViewBox.width} ${visualViewBox.height}`}
      className="h-[28rem] w-full rounded-xl border border-accent/60 bg-background"
      onPointerMove={(event) => {
        if (!onPlacementChange) return;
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
        tabIndex={onPlacementChange ? 0 : undefined}
        aria-label={t("dragFloor", { floor: floorNumber })}
        className={
          onPlacementChange
            ? "cursor-grab outline-none active:cursor-grabbing focus-visible:[&>polygon]:stroke-text"
            : undefined
        }
        style={{ touchAction: onPlacementChange ? "none" : "auto" }}
        onPointerDown={(event) => {
          if (!onPlacementChange) return;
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
          if (!onPlacementChange) return;
          const movement: readonly [number, number] | undefined = {
            ArrowLeft: [-1_000, 0],
            ArrowRight: [1_000, 0],
            ArrowUp: [0, -1_000],
            ArrowDown: [0, 1_000],
          }[event.key] as readonly [number, number] | undefined;
          if (movement === undefined) return;
          event.preventDefault();
          onPlacementChange(
            clampPlacement(offsetXMm + movement[0], offsetYMm + movement[1]),
          );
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
      />
      <DimensionGuide
        start={slab.top[0]!}
        end={slab.top[3]!}
        label={`${t("depthShort")} ${metres(depthMm)} m`}
        offsetY={-10}
      />
      <line
        x1={heightGuideX}
        y1={heightTopY}
        x2={heightGuideX}
        y2={heightBottomY}
        className="stroke-accent"
        strokeWidth="1.5"
      />
      <line
        x1={heightGuideX - 4}
        y1={heightTopY}
        x2={heightGuideX + 4}
        y2={heightTopY}
        className="stroke-accent"
      />
      <line
        x1={heightGuideX - 4}
        y1={heightBottomY}
        x2={heightGuideX + 4}
        y2={heightBottomY}
        className="stroke-accent"
      />
      <text
        x={heightGuideX + 7}
        y={(heightTopY + heightBottomY) / 2}
        dominantBaseline="central"
        className="fill-accent text-[11px] font-semibold"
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
}: {
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly offsetY: number;
}) {
  return (
    <g>
      <line
        x1={start.x}
        y1={start.y + offsetY}
        x2={end.x}
        y2={end.y + offsetY}
        className="stroke-accent"
        strokeDasharray="4 4"
      />
      <text
        x={(start.x + end.x) / 2}
        y={(start.y + end.y) / 2 + offsetY - 5}
        textAnchor="middle"
        className="fill-accent text-[11px] font-semibold"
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
          <DialogContent closeLabel={t("closeDialog")} className="max-w-5xl">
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
              <div className="order-first grid content-start gap-4 sm:grid-cols-2">
                <FormField
                  id="reserved-zone-dialog-label"
                  label={t("zoneLabel")}
                  className="sm:col-span-2"
                >
                  {(field) => (
                    <Input
                      {...field}
                      value={draft.label}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          label: event.target.value,
                        }))
                      }
                    />
                  )}
                </FormField>
                <div className="sm:col-span-2">
                  <AreaColorPicker
                    value={draft.color}
                    onChange={(color) =>
                      setDraft((current) => ({ ...current, color }))
                    }
                  />
                </div>
                <FormField
                  id="reserved-zone-dialog-kind"
                  label={t("layoutActions.areaKind.label")}
                  className="sm:col-span-2"
                  {...(editingBlock?.displayHeightMm === undefined
                    ? {}
                    : {
                        hint: t("layoutActions.areaKind.keptHeight", {
                          height: metres(editingBlock.displayHeightMm),
                        }),
                      })}
                >
                  {(field) => (
                    <SelectControl
                      id={field.id}
                      {...(field["aria-describedby"]
                        ? { describedBy: field["aria-describedby"] }
                        : {})}
                      className="w-full"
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
                  )}
                </FormField>
                {(
                  [
                    ["x", "x", 0, floorWidthMm],
                    ["y", "y", 0, floorDepthMm],
                    ["zoneWidth", "width", 0.1, floorWidthMm],
                    ["zoneDepth", "depth", 0.1, floorDepthMm],
                  ] as const
                ).map(([labelKey, field, min, max]) => (
                  <FormField
                    key={field}
                    id={`reserved-zone-dialog-${field}`}
                    label={t(labelKey)}
                  >
                    {(props) => (
                      <MeasureInput
                        {...props}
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
                    )}
                  </FormField>
                ))}
              </div>
            </div>
            <DialogFooter>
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
      <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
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
                <p className="mt-1 text-xs text-muted tabular-nums">
                  X {metres(block.xMm)} · Y {metres(block.yMm)} m · W{" "}
                  {metres(block.widthMm)} × D {metres(block.depthMm)} m
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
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
  const t = useTranslations("StorageLayouts");
  const panel = useTranslations("Panel");
  const router = useRouter();
  const canActivate = useCan("masterData.storageLayout.activate");
  const outcome = useStorageBuilding(warehouseId, buildingId);
  const readinessOutcome = useQuery(storageLayoutRefs.readiness, {
    warehouseId,
    buildingId,
  });
  const activate = useMutation(storageLayoutRefs.activate);
  const lastActivation = useRef<Parameters<typeof activate>[0]>(undefined);
  const operation = useAsyncOperation({
    scope: `building-review:${warehouseId}:${buildingId}`,
    describeError: (code) => code || "NETWORK_ERROR",
    navigation: "write",
  });
  const [refusal, setRefusal] = useState<string>();
  const summaryId = useId();
  if (outcome === undefined) return <LoadingCard />;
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
  const issueList = (list: readonly LayoutReadinessIssue[]) => (
    <ul className="mt-3 space-y-2 text-sm">
      {list.map((issue, index) => (
        <li
          key={`${issue.code}:${issue.floorNumber ?? ""}:${issue.zoneCode ?? ""}:${index}`}
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            {issueWhere(issue) ? (
              <span className="font-medium">{issueWhere(issue)} · </span>
            ) : null}
            {issueText(issue)}
          </span>
          {issue.floorNumber !== undefined && building.status !== "ARCHIVED" ? (
            <Button asChild size="sm" variant="ghost">
              <Link href={storageFloorPath(buildingId, issue.floorNumber)}>
                {t("layoutActions.fixFloor", { floor: issue.floorNumber })}
              </Link>
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title={t("reviewTitle")}
        summary={t("reviewDescription")}
        breadcrumbs={[
          { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
          { label: savedBuilding.name, href: storageBuildingPath(buildingId) },
        ]}
      />
      <section
        className="space-y-4"
        aria-labelledby={summaryId}
        data-testid="review-summary"
      >
        <h2
          id={summaryId}
          className="text-lg leading-7 font-semibold text-text"
        >
          {!current || readinessFailed
            ? t("review")
            : blocking.length > 0
              ? t("layoutActions.reviewBlockingCount", {
                  count: blocking.length,
                })
              : ready && building.status !== "ACTIVE"
                ? t("layoutActions.reviewReady")
                : t("review")}
        </h2>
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
            layout="panel"
            tone="warning"
            title={t("layoutActions.readinessBlocked")}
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
        <OperationFailure
          failure={layoutFailure(refusal, operation)}
          onRetry={() => {
            // The live preflight becomes not-ready once activation commits.
            // Recover its accepted result with the exact original command.
            if (lastActivation.current) void submit(lastActivation.current);
          }}
          retrying={operation.busy}
        />
      </section>
      <div className="min-w-0 space-y-4">
        <IsometricBuilding building={building} floors={floors} />
        <TableScroller label={t("reviewTitle")}>
          <Table scroll={false} className="border-collapse">
            <TableCaption className="px-4 py-3 text-left">
              {t("reviewTitle")}
            </TableCaption>
            <TableHeader>
              <TableRow className="border-b border-border-strong text-left">
                {[
                  "floors",
                  "dimensions",
                  "usableArea",
                  "blockedArea",
                  "storageZones",
                  "actions",
                ].map((key) => (
                  <TableHead
                    key={key}
                    scope="col"
                    aria-sort="none"
                    className="px-4 py-2 text-left font-semibold whitespace-nowrap"
                  >
                    {t(key)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {floors.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6}>
                    <EmptyState
                      title={panel("empty")}
                      body={panel("emptyHint")}
                    />
                  </TableCell>
                </TableRow>
              ) : (
                floors.map((floor) => (
                  <TableRow
                    key={floor.floorId}
                    className="border-b border-border last:border-0"
                  >
                    <TableHead
                      scope="row"
                      className="px-4 py-3 text-left align-top font-normal"
                    >
                      {t("floor", { floor: floor.floorNumber })}
                    </TableHead>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {`${metres(floor.widthMm ?? building.widthMm)} × ${metres(floor.depthMm ?? building.depthMm)} m`}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {`${squareMetres(floor.usableAreaSqMm)} m²`}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {`${squareMetres(floor.reservedAreaSqMm)} m²`}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {floor.storageZones.length}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-left align-top">
                      {building.status === "ARCHIVED" ? null : (
                        <Button size="sm" variant="ghost" asChild>
                          <Link
                            href={storageFloorPath(
                              buildingId,
                              floor.floorNumber,
                            )}
                          >
                            <Zap className="size-3.5" />
                            {t("quickChange")}
                          </Link>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableScroller>
        {current && advisory.length > 0 ? (
          <Notice
            layout="panel"
            tone="muted"
            title={t("layoutActions.readinessAdvisory")}
          >
            {issueList(advisory)}
          </Notice>
        ) : null}
      </div>
      {/* A direct child of the whole review: when ready it stays pinned to
          the viewport bottom while any part of the review is on screen. */}
      {building.status !== "ACTIVE" && canActivate ? (
        <div
          className={
            ready
              ? "sticky bottom-0 z-10 -mx-1 space-y-2 border-t border-border bg-background/95 px-1 py-3 supports-backdrop-filter:backdrop-blur-xs"
              : "space-y-2"
          }
          data-testid="review-activate"
        >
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
        </div>
      ) : null}
    </div>
  );
}
