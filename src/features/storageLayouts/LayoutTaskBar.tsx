"use client";

import {
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  CircleHelp,
  Eye,
  PackagePlus,
  PencilLine,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import type {
  StorageBuildingRow,
  StorageFloorRow,
} from "@/lib/convex/storageLayoutApi";
import { storageReviewPath } from "@/lib/navigation";

type StepState = "done" | "todo" | "notNeeded";
type ChecklistKey = "building" | "floors" | "spots" | "positions" | "activate";

/** Business setup progress for one building, derived from saved data only. */
function layoutChecklist(
  building: StorageBuildingRow,
  floors: readonly StorageFloorRow[],
): readonly { readonly key: ChecklistKey; readonly state: StepState }[] {
  const zones = floors.flatMap((floor) => floor.storageZones);
  const addressed = zones.filter((zone) => zone.mode !== "SIMPLE");
  return [
    { key: "building", state: "done" },
    { key: "floors", state: floors.length > 0 ? "done" : "todo" },
    { key: "spots", state: zones.length > 0 ? "done" : "todo" },
    {
      key: "positions",
      state:
        addressed.length === 0
          ? "notNeeded"
          : addressed.every((zone) =>
                zone.positions.some((position) => !position.isDefault),
              )
            ? "done"
            : "todo",
    },
    { key: "activate", state: building.status === "ACTIVE" ? "done" : "todo" },
  ];
}

/**
 * Compact visible setup progress for Draft buildings, derived from the same
 * checklist used in Layout help. Hidden once a building is Active or Archived.
 * The final step is text only: the header's primary Review and activate is
 * the one action for it.
 */
export function BuildingSetupProgress({
  building,
  floors,
  editable,
  pending,
  onAddSpots,
  onAddPositions,
}: {
  readonly building: StorageBuildingRow;
  readonly floors: readonly StorageFloorRow[];
  readonly editable: boolean;
  readonly pending: boolean;
  readonly onAddSpots: () => void;
  readonly onAddPositions: () => void;
}) {
  const t = useTranslations("StorageLayouts");
  if (building.status !== "DRAFT") return null;

  const steps = layoutChecklist(building, floors);
  const nextIndex = steps.findIndex((step) => step.state === "todo");
  if (nextIndex === -1) return null;
  const nextStep = steps[nextIndex]!;
  const nextLabel = t(
    `layoutActions.progress.next.${nextStep.key}` as Parameters<typeof t>[0],
  );

  return (
    <section
      aria-label={t("layoutActions.progress.label")}
      data-testid="building-setup-progress"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
    >
      <ol
        aria-hidden="true"
        className="flex items-center gap-1.5"
        data-testid="building-setup-dots"
      >
        {steps.map((step, index) => (
          <li
            key={step.key}
            className={
              step.state === "done"
                ? "size-2 rounded-full bg-success"
                : index === nextIndex
                  ? "size-2.5 rounded-full bg-primary ring-2 ring-primary/25"
                  : "size-2 rounded-full bg-border-strong"
            }
          />
        ))}
      </ol>
      <span className="font-medium text-text tabular-nums">
        {t("layoutActions.progress.stepCount", {
          current: nextIndex + 1,
          total: steps.length,
        })}
      </span>
      <span aria-hidden="true" className="text-muted">
        ·
      </span>
      {nextStep.key === "spots" && editable ? (
        <button
          type="button"
          disabled={pending}
          onClick={onAddSpots}
          className="inline-flex min-h-7 items-center gap-1 rounded-sm font-medium text-link underline-offset-4 focus-ring hover:underline disabled:text-disabled"
        >
          {nextLabel}
          <ArrowRight aria-hidden="true" className="size-3.5" />
        </button>
      ) : nextStep.key === "positions" && editable ? (
        <button
          type="button"
          disabled={pending}
          onClick={onAddPositions}
          className="inline-flex min-h-7 items-center gap-1 rounded-sm font-medium text-link underline-offset-4 focus-ring hover:underline disabled:text-disabled"
        >
          {nextLabel}
          <ArrowRight aria-hidden="true" className="size-3.5" />
        </button>
      ) : (
        <span className="text-muted">{nextLabel}</span>
      )}
    </section>
  );
}

/**
 * The building's map mode toggles (View / Edit floor) plus Store guidance and
 * layout help. Every child of the Task group is a true toggle (`aria-pressed`),
 * while Store goods stays outside the group (navigation when Active, focusable
 * `aria-disabled` with an inline activation link when Draft/Archived).
 */
export function LayoutTaskBar({
  building,
  floors,
  editing,
  editable,
  pending,
  floorNumber,
  onView,
  onEdit,
}: {
  readonly building: StorageBuildingRow;
  readonly floors: readonly StorageFloorRow[];
  readonly editing: boolean;
  readonly editable: boolean;
  readonly pending: boolean;
  readonly floorNumber: number;
  readonly onView: () => void;
  readonly onEdit: () => void;
}) {
  const t = useTranslations("StorageLayouts");
  const canActivate = useCan("masterData.storageLayout.activate");
  const active = building.status === "ACTIVE";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label={t("layoutActions.task.group")}
        className="flex flex-wrap gap-1 rounded-lg bg-raised p-1"
      >
        <Button
          type="button"
          size="sm"
          variant={editing ? "ghost" : "active"}
          aria-pressed={!editing}
          title={t("layoutActions.task.viewHint")}
          className="min-h-11"
          disabled={pending}
          onClick={() => {
            if (editing) onView();
          }}
        >
          <Eye aria-hidden="true" className="size-4" />
          {t("layoutActions.task.view")}
        </Button>
        {editable ? (
          <Button
            type="button"
            size="sm"
            variant={editing ? "active" : "ghost"}
            aria-pressed={editing}
            title={t("layoutActions.task.editHint")}
            className="min-h-11"
            disabled={pending}
            onClick={() => {
              if (!editing) onEdit();
            }}
          >
            <PencilLine aria-hidden="true" className="size-4" />
            {t("editFloor", { floor: floorNumber })}
          </Button>
        ) : null}
      </div>
      {!active ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11"
          aria-disabled="true"
          aria-describedby="layout-store-hint"
          onClick={(event) => event.preventDefault()}
        >
          <PackagePlus aria-hidden="true" className="size-4" />
          {t("layoutActions.task.store")}
        </Button>
      ) : null}
      {!active ? (
        <p
          id="layout-store-hint"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted"
        >
          <span>{t("layoutActions.task.storeInactive")}</span>
          {canActivate ? (
            <Link
              href={storageReviewPath(building.buildingId)}
              className="inline-flex items-center gap-1 rounded-sm font-medium text-link underline-offset-4 focus-ring hover:underline"
            >
              {building.status === "ARCHIVED"
                ? t("layoutActions.reactivate")
                : t("review")}
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </Link>
          ) : null}
        </p>
      ) : (
        <p id="layout-store-hint" className="text-xs text-muted">
          {editing
            ? t("layoutActions.task.editHint")
            : t("layoutActions.task.storeHint")}
        </p>
      )}
      {!active && editing ? (
        <p className="text-xs text-muted">{t("layoutActions.task.editHint")}</p>
      ) : null}
      <LayoutHelpDialog building={building} floors={floors} />
    </div>
  );
}

function LayoutHelpDialog({
  building,
  floors,
}: {
  readonly building: StorageBuildingRow;
  readonly floors: readonly StorageFloorRow[];
}) {
  const t = useTranslations("StorageLayouts");
  const steps = layoutChecklist(building, floors);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost" className="min-h-11">
          <CircleHelp aria-hidden="true" className="size-4" />
          {t("layoutActions.help.open")}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t("closeDialog")} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("layoutActions.help.title")}</DialogTitle>
          <DialogDescription>
            {t("layoutActions.help.description")}
          </DialogDescription>
        </DialogHeader>
        <section aria-labelledby="layout-help-checklist">
          <h3 id="layout-help-checklist" className="text-sm font-semibold">
            {t("layoutActions.help.checklist")}
          </h3>
          <ol className="mt-2 space-y-2 text-sm" data-testid="layout-checklist">
            {steps.map((step) => (
              <li key={step.key} className="flex items-start gap-2">
                {step.state === "done" ? (
                  <CheckCircle2
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-success"
                  />
                ) : (
                  <CircleDashed
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-muted"
                  />
                )}
                <span>
                  {t(
                    `layoutActions.help.step.${step.key}` as Parameters<
                      typeof t
                    >[0],
                  )}
                  <span className="text-muted">
                    {" · "}
                    {t(
                      step.state === "done"
                        ? "layoutActions.help.done"
                        : step.state === "todo"
                          ? "layoutActions.help.todo"
                          : "layoutActions.help.notNeeded",
                    )}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </section>
        <section className="space-y-1 text-sm">
          <h3 className="font-semibold">{t("layoutActions.help.qrTitle")}</h3>
          <p className="text-muted">{t("layoutActions.help.qrBody")}</p>
          <p className="text-muted">{t("layoutActions.vocab.body")}</p>
        </section>
        {/* UX-161: the map's core controls, named exactly as the map names
            them (shared message keys), taught where the map is used. */}
        <section
          aria-labelledby="layout-help-map"
          className="space-y-1 text-sm"
        >
          <h3 id="layout-help-map" className="font-semibold">
            {t("layoutActions.help.mapTitle")}
          </h3>
          <ul
            className="list-disc space-y-1 pl-5 text-muted"
            data-testid="map-controls-help"
          >
            <li>
              {t("layoutActions.help.mapFind", {
                search: t("locationTable.search"),
              })}
            </li>
            <li>{t("layoutActions.help.mapSelect")}</li>
            <li>{t("layoutActions.help.mapMove")}</li>
            <li>
              {t("layoutActions.help.mapView", {
                zoomIn: t("mapZoomIn"),
                zoomOut: t("mapZoomOut"),
                fit: t("mapFit"),
                display: t("mapDisplayOptions"),
              })}
            </li>
            <li>
              {t("layoutActions.help.mapFloors", {
                floors: t("floorSelector"),
              })}
            </li>
          </ul>
        </section>
      </DialogContent>
    </Dialog>
  );
}
