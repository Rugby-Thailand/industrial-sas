"use client";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { AreaColorPicker } from "@/components/storageLayouts/AreaColorPicker";
import { StorageZoneDraftPreview } from "@/components/storageLayouts/StorageZoneDraftPreview";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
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
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { PageBackButton } from "@/components/ui/PageBackButton";
import { PageBreadcrumbs } from "@/components/ui/PageBreadcrumbs";
import { SelectControl } from "@/components/ui/SelectControl";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { updateBrowserQuery } from "@/lib/browser/history";
import {
  storageLayoutRefs,
  type StorageBuildingDetail,
  type StorageBuildingRow,
  type StorageFloorRow,
  type StorageZoneRow,
} from "@/lib/convex/storageLayoutApi";
import { ROUTES } from "@/lib/navigation";
import { resolveAreaColor } from "@/lib/storageLayouts/areaColors";
import { useMutation } from "convex/react";
import {
  Building2,
  Map as MapIcon,
  PencilLine,
  Plus,
  Ruler,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";
import { storageFootprintUsage } from "../../../convex/model/storageLayout/areaUsage";
import { isStorageFloorColorOnlyChange } from "../../../convex/model/storageLayout/storageLayout";
import { storageRectangleContains } from "../../../convex/model/storageLayout/storageZone";
import { AreaOverview } from "./AreaOverview";
import {
  createFloorDraft,
  floorDraftGeometry,
  floorDraftNeedsRefresh,
  floorDraftReducer,
  hasFloorDraftChanges,
} from "./floorDraft";
import { FloorPlan } from "./FloorPlan";
import { IsometricBuilding } from "./IsometricBuilding";
import {
  BlockedImpact,
  layoutFailure,
  MeasureInput,
  OperationFailure,
} from "./layoutActions";
import { LayoutTaskBar } from "./LayoutTaskBar";
import { LoadingCard, QueryFailure } from "./StorageLayoutQueryStates";
import { localEntityId, metres, millimetres } from "./storageLayoutShared";
import { StorageZonesPanel } from "./StorageZonesPanel";
import type { EditableBlock } from "./types";
import { useFloorSelection } from "./useFloorSelection";
import { useStorageBuilding } from "./useStorageBuilding";
import { useWorkspaceQuery, workspaceStateEvent } from "./useWorkspaceQuery";
import { WorkspaceFloorSelector } from "./WorkspaceFloorSelector";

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
  const canManage = useCan("finishedGoodsLayoutOperations", "update");
  const query = useWorkspaceQuery();
  const params = new URLSearchParams(query);
  const floorParam = params.get("floor");
  const floorScope = JSON.stringify([
    building.warehouseId,
    building.buildingId,
    floorParam,
  ]);
  const [lastFloor, setLastFloor] = useState<{
    scope: string;
    id: string | undefined;
  }>({ scope: floorScope, id: undefined });
  const selectedFloor =
    floors.find((floor) => floor.floorNumber === Number(floorParam)) ??
    // Inventory decides the initial floor. Keep that floor while it exists.
    floors.find(
      (floor) =>
        lastFloor.scope === floorScope && floor.floorId === lastFloor.id,
    ) ??
    floors.find((floor) =>
      floor.storageZones.some(
        (zone) =>
          zone.placements.length + (zone.unmeasuredPalletCount ?? 0) > 0,
      ),
    ) ??
    floors.find((floor) => floor.storageZones.length > 0) ??
    floors[0];
  if (lastFloor.scope !== floorScope || lastFloor.id !== selectedFloor?.floorId)
    setLastFloor({ scope: floorScope, id: selectedFloor?.floorId });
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
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 hidden min-[851px]:block">
            <PageBreadcrumbs
              trail={[
                { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
              ]}
              current={building.name}
            />
          </div>
          <div className="flex items-center gap-2">
            <PageBackButton fallbackHref={ROUTES.storageLayouts} />
            <h1 className="min-w-0 text-xl leading-7 font-semibold break-words text-text">
              {building.name}
            </h1>
            {/* The edit trigger sits outside the heading so its name stays the building name. */}
            {!dirty && settingsAction}
            <span className="shrink-0 text-xs text-muted">{building.code}</span>
          </div>
          <p className="mt-1 text-xs text-muted">
            {t("dimensions")}: {metres(building.widthMm)} ×{" "}
            {metres(building.depthMm)} m · {t("totalHeight")}:{" "}
            {metres(building.totalHeightMm)} m
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
              className="min-h-11 min-w-11 max-sm:aria-pressed:bg-transparent max-sm:aria-pressed:hover:bg-transparent"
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
              className="min-h-11 min-w-11 max-sm:aria-pressed:bg-transparent max-sm:aria-pressed:hover:bg-transparent"
              aria-pressed={view === "building"}
              onClick={() => select({ view: "building" })}
            >
              <Building2 aria-hidden="true" className="size-4" />
              <span aria-hidden="true" className="hidden sm:inline">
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
  const canManage = useCan("finishedGoodsLayoutOperations", "update");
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
