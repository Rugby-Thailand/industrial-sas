"use client";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useWorkspaceFeatureAction } from "@/hooks/useFeatureAction";
import { Link } from "@/i18n/navigation";
import {
  storageLayoutRefs,
  type BuildingLifecycleImpact,
  type StorageBuildingRow,
  type StorageFloorRow,
  type StorageLayoutStatus,
  type StorageStackPlacementRow,
} from "@/lib/convex/storageLayoutApi";
import { storageReviewPath } from "@/lib/navigation";
import { useMutation, useQuery } from "convex/react";
import { Pen, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { BuildingStatusToggle } from "./BuildingStatusToggle";
import {
  BlockedImpact,
  layoutFailure,
  measuredMillimetres,
  OperationFailure,
  storageWriteMessage,
} from "./layoutActions";
import { Field, MeasureField } from "./StorageBuildingFields";
import { BuildingModelWorkspace } from "./StorageFloorEditor";
import { BuildingUnavailable, LoadingCard } from "./StorageLayoutQueryStates";
import { metres } from "./storageLayoutShared";
import { useStorageBuilding } from "./useStorageBuilding";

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
  if (
    !useWorkspaceFeatureAction("buildings", "activate") ||
    status === "ACTIVE"
  )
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
  const canUpdate = useWorkspaceFeatureAction("buildings", "update");
  const canArchive = useWorkspaceFeatureAction("buildings", "archive");
  const canActivate = useWorkspaceFeatureAction("buildings", "activate");
  // Read-only users get no editable-looking settings (F08, E3.2).
  // Granular roles with Archive or Activate (for archived reactivation) still
  // reach their permitted action inside the dialog.
  const canOpenSettings =
    building.status === "ARCHIVED"
      ? canUpdate || canActivate
      : canUpdate || canArchive;
  if (!canOpenSettings) return null;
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
          <DialogTitle>{t("dimensions")}</DialogTitle>
          <DialogDescription>{t("settingsDescription")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[calc(100dvh-10rem)] space-y-6 overflow-y-auto p-6">
          {building.status === "ARCHIVED" ? (
            <ArchivedBuildingNotice buildingId={building.buildingId} />
          ) : (
            <>
              {canUpdate ? (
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
                </>
              ) : null}
              {canArchive ? (
                <BuildingArchiveSection
                  warehouseId={warehouseId}
                  building={building}
                />
              ) : null}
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
  const canActivate = useWorkspaceFeatureAction("buildings", "activate");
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
  const canArchive = useWorkspaceFeatureAction("buildings", "archive");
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
    open && canArchive
      ? { warehouseId, buildingId: building.buildingId }
      : "skip",
  );
  if (!canArchive) return null;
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

function LifecycleImpactSummary({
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
