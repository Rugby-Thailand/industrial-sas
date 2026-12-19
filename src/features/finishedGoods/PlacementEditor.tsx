"use client";
import { useMutation, useQuery } from "@/lib/convex/react";
import { Check, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { completeTask } from "@/lib/taskNavigation";
import { Link, useRouter } from "@/i18n/navigation";
import {
  fgRefs,
  type Candidate,
  type Destination,
  type ListedCandidate,
  type PalletDetail,
  type ZonePreview,
} from "@/lib/convex/finishedGoodsApi";
import { PalletScene, type PalletPlacement } from "./PalletScene";
import {
  palletPlacementIssue,
  resolvePalletSupport,
  type PlacementSurface,
} from "./palletGeometry";
import { destinationKey } from "./DestinationPicker";
import { usePreviewState } from "./usePreviewState";
import {
  ErrorNotice,
  useWriteError,
  Field,
  Loading,
  mmText,
  palletPath,
  panel,
  useFGText,
  useUnitText,
  useDraftKey,
  useOperation,
  written,
  unitCorrectionPath,
  measurePath,
} from "./shared";
import { WriteOutcomeError } from "@/lib/convex/mutationOutcome";

const STALE_DESTINATION_CODES = new Set([
  "LOCATION_UNAVAILABLE",
  "LOCATION_GEOMETRY_UNKNOWN",
  "SUPPORT_REQUIRED",
  "STORAGE_CONDITION_MISMATCH",
  "OUTSIDE_LOCATION",
  "HEIGHT_EXCEEDED",
  "UNAVAILABLE_AREA",
  "SPACE_OCCUPIED",
  "SPACE_UNAVAILABLE",
  "STACK_SUPPORT_UNAVAILABLE",
  "STACK_SUPPORT_MOVING",
  "STACK_SUPPORT_OCCUPIED",
  "STACK_LIMITS_REQUIRED",
  "STACK_LEVELS_EXCEEDED",
  "MEASUREMENT_CHANGED",
]);

export function correctionPath(detail: PalletDetail) {
  return detail.pallet.preparationBatchId
    ? unitCorrectionPath(detail.pallet.productId, detail.pallet._id)
    : measurePath(detail.pallet._id);
}

export function sceneProps(
  destination: Candidate | Destination,
  detail: PalletDetail,
) {
  return {
    measuredAreaPartial: destination.measuredAreaPartial ?? false,
    storageFormat: detail.pallet.storageFormat ?? detail.product?.storageFormat,
    dimensions: {
      widthMm: detail.pallet.widthMm ?? 0,
      depthMm: detail.pallet.lengthMm ?? 0,
      heightMm: detail.pallet.heightMm ?? 0,
    },
    area: {
      widthMm: destination.zone.widthMm,
      depthMm: destination.zone.depthMm,
      heightMm:
        destination.zone.maxStackHeightMm + destination.zone.baseElevationMm,
    },
    support: destination.support,
    unavailable: destination.unavailable,
    occupied: destination.occupied
      .filter((p) => p.palletId !== detail.pallet._id)
      .map((p) => ({ ...p, id: p.placementId, label: p.positionCode })),
  };
}
export function DestinationSummary({
  destination,
  placement,
}: {
  destination: Candidate | Destination;
  placement: PalletPlacement;
}) {
  const { t } = useFGText();
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-xl font-semibold break-words">
          {destination.locationName}
        </p>
        <p className="text-sm text-muted">
          {destination.buildingCode} · {t("copy.floor")}{" "}
          {destination.floorNumber}
        </p>
        {destination.supportLabel || destination.supportCode ? (
          <p className="text-sm">
            {t("copy.support")}:{" "}
            {destination.supportLabel ?? destination.supportCode}
          </p>
        ) : null}
        <p className="font-mono text-sm break-all">
          {destination.positionCode === "Proposed"
            ? t("copy.proposed-position")
            : destination.positionCode}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        {[
          ["X", mmText(placement.xMm)],
          ["Y", mmText(placement.yMm)],
          [
            t("copy.base-elevation"),
            mmText(placement.zMm ?? destination.support.zMm),
          ],
          [t("copy.orientation"), `${placement.rotation}°`],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="mt-1 font-mono">{value}</dd>
          </div>
        ))}
      </dl>
      <details className="text-sm text-muted">
        <summary className="w-fit cursor-pointer">
          {t("copy.coordinate-guide")}
        </summary>
        <p className="mt-2">
          {t("copy.x-y-start-at-the-marked-origin-in-the-plan")}
        </p>
      </details>
    </div>
  );
}
/**
 * The recommendation list (`view: "list"`) carries no per-zone geometry. Load
 * the previewed candidate's zone only, then edit the full candidate exactly as
 * the original payload provided it. Switching between supports of one zone
 * reuses the same subscription; writes in other zones never re-run it.
 */
export function ZonePlacementEditor({
  candidate,
  destinations,
  openingZones,
  unavailable,
  ...editor
}: Omit<Parameters<typeof PlacementEditor>[0], "candidate" | "destinations"> & {
  candidate: ListedCandidate;
  /** The listed candidates; the editor reads those of the same zone. */
  destinations: readonly ListedCandidate[];
  /** Zone previews the list already carries (the zones a screen opens on). */
  openingZones?: readonly ZonePreview[] | undefined;
  /** Shown if the zone no longer offers this candidate. */
  unavailable: ReactNode;
}) {
  const carried = openingZones?.find(
    (zone) => zone.zoneId === candidate.zoneId,
  );
  const outcome = useQuery(
    fgRefs.recommendationZone,
    carried
      ? "skip"
      : {
          warehouseId: editor.warehouseId,
          palletId: editor.detail.pallet._id,
          zoneId: candidate.zoneId,
        },
  );
  let zone: ZonePreview | null;
  if (carried) zone = carried;
  else if (!outcome) return <Loading />;
  else if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.requestId }}
      />
    );
  else zone = outcome.value;
  if (!zone) return <>{unavailable}</>;
  const full: Candidate = { ...candidate, ...zone };
  return (
    <PlacementEditor
      key={destinationKey(full)}
      {...editor}
      candidate={full}
      destinations={destinations
        .filter((d) => d.zoneId === candidate.zoneId)
        .map((d): Candidate => ({ ...d, ...zone }))}
    />
  );
}
export function PlacementEditor({
  warehouseId,
  detail,
  candidate: initialCandidate,
  destinations = [initialCandidate],
  moving = false,
  onReserved,
  onActivate,
  onStale,
}: {
  warehouseId: string;
  detail: PalletDetail;
  candidate: Candidate;
  destinations?: readonly Candidate[];
  moving?: boolean;
  onReserved?: () => void;
  onActivate?: () => void;
  onStale?: () => void;
}) {
  const { t, locale } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const writeError = useWriteError(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const router = useRouter();
  const mutate = useMutation(fgRefs.reserve);
  const moveMutation = useMutation(fgRefs.reserveMove);
  const actorScope = useDraftKey("fg-move-reserve");
  const op = useOperation(
    `fg-move-reserve:${warehouseId}:${detail.pallet._id}${moving ? "" : ":store"}`,
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const previewKey = actorScope
    ? `${actorScope}:${warehouseId}:${detail.pallet._id}:${moving ? "move" : "store"}:${destinationKey(initialCandidate)}`
    : undefined;
  const [draft, setDraft, clearDraft] = usePreviewState(previewKey, {
    x: String(initialCandidate.xMm / 1000),
    y: String(initialCandidate.yMm / 1000),
    rotation: initialCandidate.rotation as number,
    reason: "",
  });
  const reason = draft.reason;
  const setReason = (reason: string) =>
    setDraft((previous) => ({ ...previous, reason }));
  const coordinateDraft = { x: draft.x, y: draft.y };
  const requested: PalletPlacement = {
    xMm: Number.isFinite(Number(draft.x))
      ? Math.round(Number(draft.x) * 1000)
      : initialCandidate.xMm,
    yMm: Number.isFinite(Number(draft.y))
      ? Math.round(Number(draft.y) * 1000)
      : initialCandidate.yMm,
    zMm: initialCandidate.zMm,
    rotation: draft.rotation === 90 ? 90 : 0,
  };
  const coordinateInvalid = Object.values(coordinateDraft).some(
    (value) =>
      value.trim() === "" ||
      !Number.isFinite(Number(value)) ||
      Number(value) < 0,
  );
  const coordinateMessage = t(
    "copy.enter-valid-x-and-y-coordinates-zero-or-greater",
  );
  function updatePlacement(next: PalletPlacement) {
    onActivate?.();
    setDraft((previous) => ({
      ...previous,
      x: String(next.xMm / 1000),
      y: String(next.yMm / 1000),
      rotation: next.rotation,
    }));
  }
  function updateCoordinate(axis: "x" | "y", value: string) {
    onActivate?.();
    setDraft((previous) => ({ ...previous, [axis]: value }));
  }
  const initialProps = sceneProps(initialCandidate, detail);
  const allSurfaces: PlacementSurface[] = initialCandidate.previewSupports
    ? initialCandidate.previewSupports.map(({ surface, ...metadata }) => ({
        ...surface,
        ...metadata,
      }))
    : destinations
        .filter((d) => d.zoneId === initialCandidate.zoneId)
        .map((d) => ({
          ...d.support,
          supportPalletId: d.supportPalletId,
          supportPositionId: d.supportPositionId,
          supportCode: d.supportCode,
        }));
  const allowsPalletStacking =
    (detail.pallet.storageFormat ?? detail.product?.storageFormat) === "PALLET";
  const surfaces = allSurfaces.filter(
    (s) => !s.supportPalletId || allowsPalletStacking,
  );
  const selectedSurface = surfaces.find(
    (s) =>
      s.supportPalletId === initialCandidate.supportPalletId &&
      s.supportPositionId === initialCandidate.supportPositionId,
  );
  const missingSupport = !!initialCandidate.previewSupports && !selectedSurface;
  const base = surfaces.find(
    (s) =>
      !s.supportPalletId &&
      s.supportPositionId ===
        (selectedSurface?.baseSupportPositionId ??
          initialCandidate.supportPositionId),
  ) ?? {
    ...initialCandidate.support,
    supportPositionId: initialCandidate.supportPositionId,
  };
  const resolved = resolvePalletSupport(
    requested,
    initialProps.dimensions,
    base,
    surfaces,
  );
  const placement = { ...requested, zMm: resolved.zMm };
  const candidate: { -readonly [K in keyof Candidate]: Candidate[K] } = {
    ...initialCandidate,
    support: resolved,
    ...placement,
  };
  delete candidate.supportPalletId;
  delete candidate.supportPositionId;
  delete candidate.supportCode;
  delete candidate.supportLabel;
  if (resolved.supportPalletId)
    candidate.supportPalletId = resolved.supportPalletId;
  if (resolved.supportPositionId)
    candidate.supportPositionId = resolved.supportPositionId;
  if (resolved.supportCode)
    candidate.supportCode = candidate.supportLabel = resolved.supportCode;
  const props = sceneProps(candidate, detail);
  const unchanged =
    moving &&
    detail.placement?.mode !== "LOCATION_ONLY" &&
    detail.placement?.zoneId === candidate.zoneId &&
    detail.placement?.supportPositionId === candidate.supportPositionId &&
    detail.placement?.supportPalletId === candidate.supportPalletId &&
    detail.placement?.xMm === placement.xMm &&
    detail.placement?.yMm === placement.yMm &&
    detail.placement?.zMm === placement.zMm &&
    detail.placement?.rotation === placement.rotation;
  const supportIssue = missingSupport
    ? "LOCATION_UNAVAILABLE"
    : resolved.blockedReason;
  const issue =
    (coordinateInvalid ? "boundary" : undefined) ??
    supportIssue ??
    palletPlacementIssue(
      props.dimensions,
      props.area,
      placement,
      props.occupied,
      props.support,
      props.unavailable,
    );
  async function reserve() {
    await op.run(
      async () => {
        if (issue || unchanged) throw new Error("SPACE_UNAVAILABLE");
        const args = {
          warehouseId,
          palletId: detail.pallet._id,
          zoneId: candidate.zoneId,
          ...(candidate.supportPositionId
            ? { supportPositionId: candidate.supportPositionId }
            : {}),
          ...(candidate.supportPalletId
            ? { supportPalletId: candidate.supportPalletId }
            : {}),
          xMm: placement.xMm,
          yMm: placement.yMm,
          rotation: placement.rotation,
          expectedMeasurementUpdatedAt: detail.pallet.updatedAt,
        };
        const outcome = moving
          ? await (() => {
              if (!detail.placement) throw new Error("LOCATION_UNAVAILABLE");
              const moveArgs = {
                ...args,
                ...(reason.trim() ? { reason: reason.trim() } : {}),
                expectedSourcePlacementId: detail.placement._id,
                ...(detail.activeMove ? { moveId: detail.activeMove._id } : {}),
              };
              return moveMutation({
                ...moveArgs,
                requestId: op.request(JSON.stringify(moveArgs), "durable"),
              });
            })()
          : await mutate({
              ...args,
              requestId: op.request(JSON.stringify(args), "durable"),
            });
        try {
          written(outcome);
        } catch (error) {
          if (
            error instanceof WriteOutcomeError &&
            error.kind === "refusal" &&
            STALE_DESTINATION_CODES.has(error.code)
          ) {
            onStale?.();
          }
          throw error;
        }
      },
      () => {
        op.clearRequests();
        clearDraft();
        op.complete(() => {
          onReserved?.();
          if (moving && detail.activeMove) return;
          completeTask(
            moving
              ? `${palletPath(detail.pallet._id)}/move`
              : palletPath(detail.pallet._id),
            router.replace,
          );
        });
      },
    );
  }
  return (
    <div className="space-y-4">
      <ErrorNotice message={op.error} />
      <fieldset
        disabled={op.busy}
        className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]"
      >
        <div className="min-w-0">
          <h2 className="mb-3 text-lg leading-7 font-semibold">
            {candidate.locationName}
          </h2>
          <PalletScene
            {...props}
            {...(moving &&
            detail.placement &&
            detail.placement.mode !== "LOCATION_ONLY" &&
            detail.placement.zoneId === candidate.zoneId
              ? {
                  sourceFootprint: {
                    id: detail.placement._id,
                    label: t("copy.source-position"),
                    xMm: detail.placement.xMm,
                    yMm: detail.placement.yMm,
                    zMm: detail.placement.zMm,
                    widthMm: detail.placement.widthMm,
                    depthMm: detail.placement.depthMm,
                    heightMm: detail.placement.heightMm,
                  },
                }
              : {})}
            viewStateKey={previewKey ? `${previewKey}:view` : undefined}
            placement={placement}
            onPlacementChange={updatePlacement}
            automaticSupports={surfaces}
            baseSupport={base}
            {...(coordinateInvalid
              ? { issueMessage: coordinateMessage }
              : supportIssue
                ? { issueMessage: writeError(supportIssue) }
                : {})}
            editable
            locale={locale}
            label={detail.pallet.code}
          />
        </div>
        <aside className={`${panel} space-y-4`}>
          <h2 className="text-lg leading-7 font-semibold">
            {t("copy.exact-position")}
          </h2>
          {!moving && detail.pallet.status === "AWAITING_PLACEMENT" && (
            <Link
              onClick={onActivate}
              href={`${correctionPath(detail)}${correctionPath(detail).includes("?") ? "&" : "?"}returnToUnit=${encodeURIComponent(detail.pallet._id)}`}
              className="flex items-center gap-2 text-sm text-link hover:underline"
            >
              <Pencil className="size-4" aria-hidden="true" />
              {t("copy.edit-measurements")} · {mmText(props.dimensions.depthMm)}{" "}
              × {mmText(props.dimensions.widthMm)} ×{" "}
              {mmText(props.dimensions.heightMm)}
            </Link>
          )}
          {moving &&
          detail.destination &&
          detail.placement &&
          detail.placement.mode !== "LOCATION_ONLY" ? (
            <section
              aria-label={t("copy.current-stored-position")}
              className="space-y-2 border-b border-border pb-4"
            >
              <h3 className="text-sm font-semibold">{t("copy.from")}</h3>
              <DestinationSummary
                destination={detail.destination}
                placement={detail.placement}
              />
              <h3 className="text-sm font-semibold">{t("copy.to-2d7c7a")}</h3>
            </section>
          ) : null}
          <DestinationSummary destination={candidate} placement={placement} />
          <p className="text-sm text-muted">
            {allowsPalletStacking
              ? t(
                  "copy.drag-onto-a-pallet-to-stack-automatically-drag-clear-to-return-to-the-su",
                )
              : t(
                  "copy.drag-to-adjust-the-position-on-the-floor-or-rack-red-shows-why-placement",
                )}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="X (m)"
              value={coordinateDraft.x}
              onChange={(v) => updateCoordinate("x", v)}
              type="number"
              step="0.1"
            />
            <Field
              label="Y (m)"
              value={coordinateDraft.y}
              onChange={(v) => updateCoordinate("y", v)}
              type="number"
              step="0.1"
            />
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() =>
              updatePlacement({
                xMm: initialCandidate.xMm,
                yMm: initialCandidate.yMm,
                zMm: initialCandidate.zMm,
                rotation: initialCandidate.rotation,
              })
            }
          >
            {t("copy.reset-to-recommendation")}
          </Button>
          {!issue && (
            <>
              <div className="space-y-2 border-t border-border pt-4 text-sm">
                {[
                  t("copy.dimensions-fit-inside-the-support"),
                  t("copy.enough-height-clearance"),
                  t("copy.does-not-overlap-recorded-occupancy"),
                ].map((label) => (
                  <p
                    key={label}
                    className="flex items-center gap-2 text-success"
                  >
                    <Check className="size-4" aria-hidden="true" />
                    {label}
                  </p>
                ))}
                <p className="text-sm text-muted">
                  {candidate.checks.storageCondition === "MATCH"
                    ? t("copy.storage-condition-matches")
                    : t(
                        "copy.storage-condition-is-not-configured-for-this-location-confirm-suitabilit",
                      )}
                </p>
              </div>
            </>
          )}{" "}
          {moving ? (
            <Field
              label={t("copy.reason-optional")}
              value={reason}
              onChange={setReason}
              disabled={op.busy}
            />
          ) : null}
          <Notice
            title={t("copy.reserve-first-then-move-the-pallet")}
            body={
              moving
                ? t(
                    "copy.both-the-source-and-destination-stay-held-the-stored-position-changes-on",
                  )
                : t(
                    "copy.this-holds-the-space-the-pallet-is-marked-stored-only-after-destination-",
                  )
            }
          />
          <Button
            className="w-full"
            disabled={op.busy || !!issue || unchanged}
            onClick={() => void reserve()}
          >
            {op.busy ? t("copy.reserving") : t("copy.reserve-this-position")}
          </Button>
          {unchanged ? (
            <Notice
              title={t("copy.choose-a-different-position-or-orientation")}
            />
          ) : null}
          {issue ? (
            <Notice
              tone="danger"
              title={t(
                "copy.this-position-is-not-valid-adjust-it-before-continuing",
              )}
            />
          ) : null}
        </aside>
      </fieldset>
    </div>
  );
}
