"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { useState } from "react";
import {
  openingZonesOf,
  RecommendationErrorNotice,
  useMoveRecommendations,
} from "./recommendations";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { guardedNavigate } from "@/lib/navigationGuard";
import { completeTask } from "@/lib/taskNavigation";
import { useDraftGuard } from "@/components/providers/draftGuard";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { Panel } from "@/components/ui/Panel";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { PageContainer } from "@/components/ui/PageContainer";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useRouter } from "@/i18n/navigation";
import {
  fgRefs,
  type ListedCandidate,
  type PalletDetail,
} from "@/lib/convex/finishedGoodsApi";
import { DestinationScanner } from "./DestinationScanner";
import { DestinationPicker, destinationKey } from "./DestinationPicker";
import {
  ZonePlacementEditor,
  DestinationSummary,
  sceneProps,
} from "./PlacementEditor";
import { usePreviewState } from "./usePreviewState";
import { PalletScene } from "./PalletScene";
import { identifiesPallet } from "../../../convex/model/finishedGoods/palletIdentity";
import { MoveHistory } from "./MoveHistory";
import { Summary } from "./PalletSummary";
import { recommendationReasons } from "./recommendationReason";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";
import { useCan } from "@/hooks/useCan";
import {
  ErrorNotice,
  Field,
  Heading,
  usePalletTrail,
  Loading,
  Missing,
  palletPath,
  useDraftKey,
  useUnitText,
  useOperation,
  written,
} from "./shared";

export function MoveScreen({
  palletId,
  requestedWarehouseId,
}: {
  palletId: string;
  requestedWarehouseId?: string;
}) {
  const actorScope = useDraftKey("fg-move");
  if (!actorScope) return <Loading />;
  return (
    <QueryGate scope="WAREHOUSE">
      {(activeWarehouseId) => (
        <MoveWarehouseView
          activeWarehouseId={activeWarehouseId}
          palletId={palletId}
          actorScope={actorScope}
          {...(requestedWarehouseId ? { requestedWarehouseId } : {})}
        />
      )}
    </QueryGate>
  );
}

function MoveWarehouseView({
  activeWarehouseId,
  palletId,
  actorScope,
  requestedWarehouseId,
}: {
  activeWarehouseId: string;
  palletId: string;
  actorScope: string;
  requestedWarehouseId?: string;
}) {
  const { warehouseId } = useEffectiveWarehouse(
    activeWarehouseId,
    requestedWarehouseId,
  );
  return (
    <MoveLoader
      key={`${actorScope}:${warehouseId}:${palletId}`}
      warehouseId={warehouseId}
      palletId={palletId}
      actorScope={actorScope}
    />
  );
}

function MoveLoader({
  warehouseId,
  palletId,
  actorScope,
}: {
  warehouseId: string;
  palletId: string;
  actorScope: string;
}) {
  const outcome = useQuery(fgRefs.getPallet, {
    warehouseId,
    palletId,
    includeMoveHistory: false,
  });
  const crumbs = usePalletTrail(outcome?.ok ? outcome.value : undefined);
  const canManage = useCan("finishedGoodsOperations", "update");
  const destinationStep = useWorkflowStep(
    "moveDestination",
    `move-destination:${warehouseId}:${palletId}`,
    !!(
      outcome?.ok &&
      outcome.value?.activeMove?.isOwner &&
      outcome.value.activeMove.status === "RESERVED" &&
      canManage
    ),
  );
  const changeDestination = destinationStep.active;
  const { t } = useUnitText(
    outcome?.ok
      ? (outcome.value?.pallet.storageFormat ??
          outcome.value?.product?.storageFormat)
      : undefined,
  );
  if (!outcome) return <Loading />;
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.requestId }}
      />
    );
  if (!outcome.value) return <Missing />;
  const detail = outcome.value;
  if (
    detail.activeMove &&
    !(
      changeDestination &&
      canManage &&
      detail.activeMove.isOwner &&
      detail.activeMove.status === "RESERVED"
    )
  )
    return (
      <ActiveMove
        key={`${detail.activeMove._id}:${detail.activeMove.status}:${detail.activeMove.targetPlacementId}:${detail.activeMove.targetUpdatedAt}`}
        detail={detail}
        warehouseId={warehouseId}
        actorScope={actorScope}
        onChangeDestination={destinationStep.enter}
      />
    );
  if (
    !canManage ||
    detail.pallet.status !== "STORED" ||
    !detail.placement ||
    detail.placement.mode === "LOCATION_ONLY" ||
    !detail.destination
  )
    return (
      <>
        <Heading title={t("copy.move-pallet")} breadcrumbs={crumbs} />
        <Notice
          title={
            !canManage
              ? t("copy.view-only-access")
              : detail.placement?.mode === "LOCATION_ONLY"
                ? t(
                    "copy.this-unit-has-a-saved-location-without-measured-coordinates-moving-and-s",
                  )
                : t(
                    "copy.only-a-stored-pallet-with-a-valid-source-can-be-moved",
                  )
          }
        />

        <MoveHistory detail={detail} />
      </>
    );
  return (
    <MoveSelection
      detail={detail}
      warehouseId={warehouseId}
      onReserved={() => destinationStep.back()}
      {...(changeDestination ? { onCancel: () => destinationStep.back() } : {})}
    />
  );
}

function MoveSelection({
  detail,
  warehouseId,
  onReserved,
  onCancel,
}: {
  detail: PalletDetail;
  warehouseId: string;
  onReserved: () => void;
  onCancel?: () => void;
}) {
  const crumbs = usePalletTrail(detail);
  const { t, tr } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const rec = useMoveRecommendations(warehouseId, detail.pallet._id);
  const outcome = rec.data;
  const pickerScope = useDraftKey("fg-move-destinations");
  const pickerKey = pickerScope
    ? `${pickerScope}:${warehouseId}:${detail.pallet._id}`
    : undefined;
  const [selection, setSelection] = usePreviewState(pickerKey, {
    selected: "",
  });
  const selected = selection.selected;
  const setSelected = (selected: string) => setSelection({ selected });
  // Preview-only areas have no valid placement for this pallet. They must
  // never be counted or selected as available move destinations.
  const candidates: readonly ListedCandidate[] = outcome?.ok
    ? outcome.value.candidates
    : [];
  const keyOf = destinationKey;
  const current = selected
    ? candidates.find((candidate) => keyOf(candidate) === selected)
    : candidates[0];
  const previousLocationUnavailable = (
    <Notice
      tone="warning"
      title={t(
        "copy.the-previous-location-is-no-longer-available-select-another-destination-",
      )}
    />
  );
  const picker = (
    <DestinationPicker
      stateKey={pickerKey ? `${pickerKey}:search` : undefined}
      context="move"
      candidates={candidates}
      selected={current ? keyOf(current) : ""}
      onSelect={setSelected}
    />
  );
  return (
    <>
      <Heading
        breadcrumbs={crumbs}
        title={t("copy.move-pallet")}
        helpText={t(
          "copy.choose-an-exact-destination-the-source-stays-occupied-until-the-move-or-",
        )}
      >
        {onCancel ? (
          <Button variant="outline" onClick={onCancel}>
            {t("copy.cancel")}
          </Button>
        ) : null}
      </Heading>
      <Summary detail={detail} />
      {!current &&
      detail.destination &&
      detail.placement &&
      detail.placement.mode !== "LOCATION_ONLY" ? (
        <Panel
          as="section"
          aria-label={t("copy.current-stored-position")}
          className="mb-4"
        >
          <h2 className="mb-2 text-lg leading-7 font-semibold">
            {t("copy.from")}
          </h2>
          <DestinationSummary
            destination={detail.destination}
            placement={detail.placement}
          />
        </Panel>
      ) : null}
      {!outcome && !rec.error ? (
        <Loading />
      ) : !outcome || !outcome.ok ? (
        <RecommendationErrorNotice
          title={t("copy.could-not-load-destinations-refresh-to-retry")}
          onRetry={rec.refresh}
        />
      ) : !current && candidates.length > 0 ? (
        <div className="space-y-4">
          {previousLocationUnavailable}
          {picker}
        </div>
      ) : !current ? (
        <Panel className="space-y-3">
          <Notice
            layout="inline"
            title={t("copy.no-suitable-space-found")}
            body={t(
              "copy.the-pallet-remains-at-its-current-position-check-available-space-or-try-",
            )}
          />
          <ul className="list-disc space-y-2 pl-5 text-sm">
            {recommendationReasons(outcome.value.reasons, tr).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </Panel>
      ) : (
        <div className="grid items-start gap-4 2xl:grid-cols-[230px_1fr]">
          {picker}
          <ZonePlacementEditor
            onActivate={() => setSelected(keyOf(current))}
            onStale={rec.refresh}
            warehouseId={warehouseId}
            detail={detail}
            candidate={current}
            destinations={candidates}
            openingZones={openingZonesOf(outcome.value)}
            moving
            onReserved={onReserved}
            unavailable={previousLocationUnavailable}
          />
        </div>
      )}
    </>
  );
}

function Acknowledgement({
  checked,
  onChange,
  children,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm font-medium">
      <CheckboxControl
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-5 shrink-0 accent-accent"
      />
      <span>{children}</span>
    </label>
  );
}

function RecoverMove({
  move,
  palletId,
  warehouseId,
}: {
  move: NonNullable<PalletDetail["activeMove"]>;
  palletId: string;
  warehouseId: string;
}) {
  const { tr } = useUnitText(undefined);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const recover = useMutation(fgRefs.recoverMove);
  const op = useOperation(`fg-move-recovery:${warehouseId}:${move._id}`);
  useDraftGuard(
    Boolean(reason.trim() || confirmed),
    () => {
      setReason("");
      setConfirmed(false);
    },
    op.busy,
  );
  const reserved = move.status === "RESERVED";
  const label = reserved
    ? tr("Release unused reservation", "ปล่อยพื้นที่จองที่ยังไม่ได้ใช้")
    : tr("Take over move", "รับช่วงการย้าย");
  async function submit() {
    if (!reason.trim() || !confirmed || op.busy) return;
    const args = {
      warehouseId,
      palletId,
      moveId: move._id,
      expectedOwnerUserId: move.ownerUserId,
      expectedStatus: reserved
        ? ("RESERVED" as const)
        : ("IN_TRANSIT" as const),
      expectedTargetPlacementId: move.targetPlacementId,
      expectedTargetUpdatedAt: move.targetUpdatedAt,
      reason: reason.trim(),
      physicalConfirmed: confirmed,
    };
    await op.run(
      async () =>
        written(
          await recover({
            ...args,
            requestId: op.request(JSON.stringify(args), "durable"),
          }),
        ),
      () => {
        op.clearRequests();
        setReason("");
        setConfirmed(false);
      },
    );
  }
  return (
    <Panel className="mb-5 space-y-3">
      <h2 className="font-semibold">{label}</h2>
      <p>
        {tr(
          "The assigned operator no longer has access to manage this move.",
          "ผู้รับผิดชอบเดิมไม่มีสิทธิ์จัดการการย้ายนี้แล้ว",
        )}
      </p>
      <Field
        label={tr("Reason for recovery", "เหตุผลในการรับช่วงงาน")}
        value={reason}
        onChange={setReason}
        required
        maxLength={500}
        disabled={op.busy}
      />
      <Acknowledgement
        checked={confirmed}
        onChange={setConfirmed}
        disabled={op.busy}
      >
        {reserved
          ? tr(
              "I verified that the pallet is still at the source.",
              "ตรวจสอบแล้วว่าพาเลทยังอยู่ที่ต้นทาง",
            )
          : tr(
              "I located the pallet and accept responsibility for completing or returning it.",
              "พบพาเลทแล้วและรับผิดชอบการย้ายให้เสร็จหรือนำกลับต้นทาง",
            )}
      </Acknowledgement>
      <ErrorNotice message={op.error} />
      <Button
        onClick={submit}
        disabled={op.busy || !reason.trim() || !confirmed}
      >
        {label}
      </Button>
    </Panel>
  );
}

function ActiveMove({
  detail,
  warehouseId,
  actorScope,
  onChangeDestination,
}: {
  detail: PalletDetail;
  warehouseId: string;
  actorScope: string;
  onChangeDestination: () => void;
}) {
  const crumbs = usePalletTrail(detail);
  const { t, tr, locale } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const router = useRouter();
  const canManage = useCan("finishedGoodsOperations", "update");
  const startMutation = useMutation(fgRefs.startMove);
  const verifyMutation = useMutation(fgRefs.verifyMoveDestination);
  const completeMutation = useMutation(fgRefs.completeMove);
  const cancelMutation = useMutation(fgRefs.cancelMove);
  const returnMutation = useMutation(fgRefs.returnMove);
  const issueMutation = useMutation(fgRefs.reportMoveIssue);
  const move = detail.activeMove!;
  const op = useOperation(
    `fg-move:${warehouseId}:${move._id}`,
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const [physicalConfirmed, setPhysicalConfirmed] = useState(false);
  const [scanMode, setScanMode] = useState(false);
  const [returnScanMode, setReturnScanMode] = useState(false);
  const [identified, setIdentified] = useState<{
    code: string;
    method: "SCAN" | "MANUAL";
  } | null>(null);
  const [dialog, setDialog] = useState<"cancel" | "return" | "issue" | null>(
    null,
  );
  const [returnAcknowledged, setReturnAcknowledged] = useState(false);
  const [returnCode, setReturnCode] = useState<{
    code: string;
    method: "SCAN" | "MANUAL";
  } | null>(null);
  const [issue, setIssue] = useState("");
  const [issueSaved, setIssueSaved] = useState(false);
  const owner = canManage && move.isOwner;
  const inTransit = move.status === "IN_TRANSIT";
  useDraftGuard(
    dialog === "issue" && issue.trim() !== "",
    () => setIssue(""),
    op.busy,
    undefined,
    `${actorScope}:move-command`,
  );
  const base = { warehouseId, palletId: detail.pallet._id, moveId: move._id };
  function changeScanMode(enabled: boolean) {
    setScanMode(enabled);
    setPhysicalConfirmed(false);
    op.setError("");
  }
  function changeReturnScanMode(enabled: boolean) {
    setReturnScanMode(enabled);
    setReturnAcknowledged(false);
    op.setError("");
  }
  async function command(
    kind: "start" | "complete" | "cancel" | "return" | "issue",
  ) {
    if (!owner) return;
    await op.run(
      async () => {
        if (kind === "start") {
          if (!physicalConfirmed || (scanMode && !identified)) return false;
          const args = {
            ...base,
            ...(scanMode
              ? identified!
              : { confirmationMethod: "ACKNOWLEDGEMENT" as const }),
            physicalConfirmed,
          };
          written(
            await startMutation({
              ...args,
              requestId: op.request(`start:${JSON.stringify(args)}`, "durable"),
            }),
          );
        } else if (kind === "complete") {
          if (
            !physicalConfirmed ||
            (scanMode && !move.destinationVerifiedForCurrentUser)
          )
            return false;
          written(
            await completeMutation({
              ...base,
              ...(!scanMode
                ? { confirmationMethod: "ACKNOWLEDGEMENT" as const }
                : {}),
              physicalConfirmed,
              requestId: op.request(
                `complete:${scanMode ? "verified" : "acknowledged"}`,
                "durable",
              ),
            }),
          );
        } else if (kind === "cancel") {
          written(
            await cancelMutation({
              ...base,
              requestId: op.request("cancel", "durable"),
            }),
          );
        } else if (kind === "return") {
          if (!returnAcknowledged || (returnScanMode && !returnCode))
            return false;
          const args = {
            ...base,
            ...(returnScanMode
              ? returnCode!
              : { confirmationMethod: "ACKNOWLEDGEMENT" as const }),
            physicalConfirmed: returnAcknowledged,
          };
          written(
            await returnMutation({
              ...args,
              requestId: op.request(
                `return:${JSON.stringify(args)}`,
                "durable",
              ),
            }),
          );
        } else {
          if (!issue.trim()) return false;
          written(
            await issueMutation({
              ...base,
              issue: issue.trim(),
              requestId: op.request(`issue:${issue.trim()}`, "durable"),
            }),
          );
        }
        return true;
      },
      (ok) => {
        if (!ok) return;
        if (kind === "issue") setIssueSaved(true);
        op.clearRequests();
        if (kind === "start" || kind === "issue") setDialog(null);
        setPhysicalConfirmed(false);
        if (kind === "complete" || kind === "cancel" || kind === "return")
          op.complete(() =>
            completeTask(palletPath(detail.pallet._id), router.replace),
          );
      },
    );
  }
  async function verify(code: string, method: "SCAN" | "MANUAL") {
    if (!owner) throw new Error("ACCESS_DENIED");
    const result = await op.run(
      async () => {
        written(
          await verifyMutation({
            ...base,
            code,
            method,
            requestId: op.request(`verify:${code}:${method}`, "ephemeral"),
          }),
        );
        return true;
      },
      () => {
        op.clearRequests(`verify:${code}:${method}`);
      },
    );
    if (!result) throw new Error("Verification failed");
  }
  async function identify(code: string, method: "SCAN" | "MANUAL") {
    // Mirrors startMove: a typed code ignores case; a camera read needs the QR.
    if (!identifiesPallet(code, method, detail.pallet)) {
      op.setError(
        method === "SCAN" &&
          code.trim().toUpperCase() === detail.pallet.code.toUpperCase()
          ? tr(
              "Scan the QR label on this pallet, or type its code in the field.",
              "สแกน QR บนป้ายของพาเลทนี้ หรือพิมพ์รหัสพาเลทในช่อง",
            )
          : t(
              "copy.this-code-does-not-identify-this-pallet-check-its-label-and-retry",
            ),
      );
      throw new Error("PALLET_MISMATCH");
    }
    op.setError("");
    setIdentified({ code: code.trim(), method });
  }
  const enableScanMode = () => {
    if (!scanMode) changeScanMode(true);
  };
  const alternateScanAction = (
    <Button
      type="button"
      variant="outline"
      className="w-full whitespace-normal"
      aria-expanded={scanMode}
      disabled={op.busy}
      onClick={() => changeScanMode(!scanMode)}
    >
      {scanMode
        ? t("copy.use-checkbox-instead")
        : t("copy.enter-code-optional")}
    </Button>
  );
  return (
    <PageContainer actionInset="responsive" className="large-controls">
      <Heading
        breadcrumbs={crumbs}
        title={
          inTransit ? t("copy.confirm-pallet-move") : t("copy.move-prepared")
        }
      />
      <ol
        aria-label={t("copy.move-progress")}
        className="mb-5 flex flex-wrap items-center gap-3 text-sm"
      >
        {[
          t("copy.destination-selected"),
          inTransit ? t("copy.moving") : t("copy.awaiting-pickup"),
          t("copy.complete"),
        ].map((step, index) => (
          <li
            key={index}
            aria-current={index === 1 ? "step" : undefined}
            className={index === 1 ? "font-semibold text-link" : "text-muted"}
          >
            {index === 0 ? "✓" : `${index + 1}.`} {step}
          </li>
        ))}
      </ol>
      <Summary detail={detail} compact />
      {move.issue ? (
        <div className="mb-5">
          <Notice tone="warning" title={move.issue} />
        </div>
      ) : null}
      {canManage && move.canRecover ? (
        <RecoverMove
          key={`${move.ownerUserId}:${move.targetUpdatedAt}`}
          move={move}
          palletId={detail.pallet._id}
          warehouseId={warehouseId}
        />
      ) : !owner ? (
        <div className="mb-5">
          <Notice
            title={t("copy.view-only-move")}
            body={t(
              "copy.only-the-operator-who-prepared-this-move-can-continue-it-other-operators",
            )}
          />
        </div>
      ) : null}
      <div className="mb-6 grid grid-cols-2 gap-5 text-sm">
        <div>
          <p className="text-xs text-muted">{t("copy.from")}</p>
          {move.sourceDestination?.locationCode !==
            move.targetDestination?.locationCode ||
          move.sourceDestination?.buildingCode !==
            move.targetDestination?.buildingCode ||
          move.sourceDestination?.floorNumber !==
            move.targetDestination?.floorNumber ? (
            <p className="mt-1 break-words">
              {move.sourceDestination
                ? `${move.sourceDestination.buildingCode} · ${t("copy.floor")} ${move.sourceDestination.floorNumber} · ${move.sourceDestination.locationName}`
                : t("copy.location-unavailable")}
            </p>
          ) : null}
          <p className="mt-1 font-mono text-sm">
            {move.sourcePlacement?.positionCode}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">{t("copy.to")}</p>
          {move.sourceDestination?.locationCode !==
            move.targetDestination?.locationCode ||
          move.sourceDestination?.buildingCode !==
            move.targetDestination?.buildingCode ||
          move.sourceDestination?.floorNumber !==
            move.targetDestination?.floorNumber ? (
            <p className="mt-1 break-words">
              {move.targetDestination
                ? `${move.targetDestination.buildingCode} · ${t("copy.floor")} ${move.targetDestination.floorNumber} · ${move.targetDestination.locationName}`
                : t("copy.location-unavailable")}
            </p>
          ) : null}
          <p className="mt-1 font-mono text-sm">
            {move.targetPlacement?.positionCode}
          </p>
        </div>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        {move.targetDestination &&
        move.targetPlacement &&
        move.targetPlacement.mode !== "LOCATION_ONLY" ? (
          <section className="order-2 min-w-0 md:order-1">
            <PalletScene
              {...sceneProps(move.targetDestination, detail)}
              placement={move.targetPlacement}
              status="RESERVED"
              locale={locale}
              label={detail.pallet.code}
            />
          </section>
        ) : null}
        {owner ? (
          <Panel as="section" className="order-1 min-w-0 space-y-4 md:order-2">
            <h2 className="text-lg leading-7 font-semibold">
              {inTransit
                ? t("copy.place-at-this-destination")
                : t("copy.pick-up-this-pallet")}
            </h2>
            {inTransit ? (
              <DestinationScanner
                storageFormat={
                  detail.pallet.storageFormat ?? detail.product?.storageFormat
                }
                cameraLabel={t("copy.scan-qr-optional")}
                alternateAction={alternateScanAction}
                showManualEntry={scanMode}
                onCameraOpen={enableScanMode}
                onCode={verify}
                busy={op.busy}
                verified={move.destinationVerifiedForCurrentUser}
                expectedLocation={
                  move.targetDestination?.supportPalletId
                    ? (move.targetDestination.supportCode ?? "")
                    : (move.targetDestination?.locationName ?? "")
                }
                expectedCode={
                  move.targetDestination?.supportPalletId
                    ? move.targetDestination.supportCode
                    : move.targetDestination?.locationCode
                }
                purpose={
                  move.targetDestination?.supportPalletId
                    ? "SUPPORT"
                    : "DESTINATION"
                }
                showVerificationErrors={false}
                verificationError={op.error}
              />
            ) : (
              <DestinationScanner
                storageFormat={
                  detail.pallet.storageFormat ?? detail.product?.storageFormat
                }
                cameraLabel={t("copy.scan-qr-optional")}
                alternateAction={alternateScanAction}
                showManualEntry={scanMode}
                onCameraOpen={enableScanMode}
                onCode={identify}
                busy={op.busy}
                verified={!!identified}
                expectedLocation={detail.pallet.code}
                showVerificationErrors={false}
                verificationError={op.error}
                purpose="PALLET"
              />
            )}
            {inTransit ? (
              move.targetDestination &&
              move.targetPlacement &&
              move.targetPlacement.mode !== "LOCATION_ONLY" ? (
                <DestinationSummary
                  destination={move.targetDestination}
                  placement={move.targetPlacement}
                />
              ) : (
                <Notice tone="danger" title={t("copy.location-unavailable")} />
              )
            ) : move.sourceDestination &&
              move.sourcePlacement &&
              move.sourcePlacement.mode !== "LOCATION_ONLY" ? (
              <DestinationSummary
                destination={move.sourceDestination}
                placement={move.sourcePlacement}
              />
            ) : (
              <Notice tone="danger" title={t("copy.location-unavailable")} />
            )}
            <StickyActionBar placement="responsive" className="space-y-3">
              <Acknowledgement
                checked={physicalConfirmed}
                onChange={setPhysicalConfirmed}
                disabled={op.busy}
              >
                {inTransit
                  ? tr(
                      `Placed ${detail.pallet.code} at the shown position and orientation.`,
                      `วาง ${detail.pallet.code} ตามตำแหน่งและทิศทางนี้แล้ว`,
                    )
                  : tr(
                      `Picked up ${detail.pallet.code} from the source.`,
                      `รับ ${detail.pallet.code} จากต้นทางแล้ว`,
                    )}
              </Acknowledgement>
              <ErrorNotice message={op.error} />
              <Button
                className="w-full"
                disabled={
                  op.busy ||
                  !physicalConfirmed ||
                  (scanMode &&
                    (inTransit
                      ? !move.destinationVerifiedForCurrentUser
                      : !identified))
                }
                onClick={() => void command(inTransit ? "complete" : "start")}
              >
                {inTransit
                  ? t("copy.confirm-move-complete")
                  : t("copy.start-move")}
              </Button>
              <p className="text-sm text-muted" aria-live="polite">
                {inTransit
                  ? t("copy.confirming-releases-the-source-space")
                  : t("copy.tick-after-pickup-both-spaces-stay-reserved")}
              </p>
            </StickyActionBar>
          </Panel>
        ) : null}
      </div>
      {issueSaved ? (
        <div className="mt-4">
          <Notice title={t("copy.issue-saved-both-spaces-remain-held")} />
        </div>
      ) : null}
      <div className="mt-5 flex flex-wrap justify-end gap-3">
        {owner ? (
          <div className="flex flex-wrap gap-2">
            {!inTransit ? (
              <Button
                variant="outline"
                disabled={op.busy}
                onClick={onChangeDestination}
              >
                {t("copy.change-destination")}
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() => {
                op.setError("");
                setReturnAcknowledged(false);
                setReturnCode(null);
                setReturnScanMode(false);
                setDialog(inTransit ? "return" : "cancel");
              }}
            >
              {inTransit ? t("copy.return-to-source") : t("copy.cancel-move")}
            </Button>
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() => {
                op.setError("");
                setDialog("issue");
              }}
            >
              {t("copy.report-an-issue")}
            </Button>
          </div>
        ) : null}
      </div>
      <MoveHistory detail={detail} />
      <Dialog
        draftScope={`${actorScope}:move-command`}
        backPending={op.busy}
        open={!!dialog && owner}
        onOpenChange={(open) => {
          if (!open && !op.busy) {
            setDialog(null);
            setReturnAcknowledged(false);
            setReturnCode(null);
          }
        }}
      >
        <DialogContent closeLabel={t("copy.close")} className="large-controls">
          <DialogHeader>
            <DialogTitle>
              {dialog === "cancel"
                ? t("copy.cancel-this-move")
                : dialog === "return"
                  ? t("copy.confirm-physical-return-to-source")
                  : t("copy.report-an-issue")}
            </DialogTitle>
            <DialogDescription>
              {dialog === "cancel"
                ? t(
                    "copy.only-the-destination-reservation-is-released-the-pallet-remains-stored-a",
                  )
                : t(
                    "copy.both-spaces-remain-held-until-the-physical-move-or-return-is-confirmed",
                  )}
            </DialogDescription>
          </DialogHeader>
          {dialog === "return" ? (
            <div className="space-y-4">
              {move.sourceDestination &&
              move.sourcePlacement &&
              move.sourcePlacement.mode !== "LOCATION_ONLY" ? (
                <DestinationSummary
                  destination={move.sourceDestination}
                  placement={move.sourcePlacement}
                />
              ) : null}
              <DestinationScanner
                storageFormat={
                  detail.pallet.storageFormat ?? detail.product?.storageFormat
                }
                purpose={
                  move.sourceDestination?.supportPalletId ? "SUPPORT" : "SOURCE"
                }
                expectedLocation={
                  move.sourceDestination?.supportPalletId
                    ? (move.sourceDestination.supportCode ?? "")
                    : (move.sourceDestination?.locationName ?? "")
                }
                expectedCode={
                  move.sourceDestination?.supportPalletId
                    ? move.sourceDestination.supportCode
                    : move.sourceDestination?.locationCode
                }
                cameraLabel={t("copy.scan-source-qr-optional")}
                alternateAction={
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full whitespace-normal"
                    disabled={op.busy}
                    aria-expanded={returnScanMode}
                    onClick={() => changeReturnScanMode(!returnScanMode)}
                  >
                    {returnScanMode
                      ? t("copy.use-checkbox-instead")
                      : t("copy.enter-code-optional")}
                  </Button>
                }
                showManualEntry={returnScanMode}
                onCameraOpen={() => {
                  if (!returnScanMode) changeReturnScanMode(true);
                }}
                busy={op.busy}
                verified={!!returnCode}
                showVerificationErrors={false}
                verificationError={op.error}
                onCode={async (code, method) => {
                  const accepted = move.sourceDestination?.supportPalletId
                    ? [
                        move.sourceDestination.supportCode,
                        `ISAS:PALLET:1:${move.sourceDestination.supportPalletId}`,
                      ]
                    : [
                        move.sourceDestination?.locationQrValue,
                        move.sourceDestination?.locationCode,
                        move.sourcePlacement?.qrValue,
                        move.sourcePlacement?.positionCode,
                      ];
                  if (
                    !accepted.some(
                      (c) =>
                        c === code ||
                        (method === "MANUAL" &&
                          c?.toUpperCase() === code.trim().toUpperCase()),
                    )
                  ) {
                    op.setError(t("copy.this-code-does-not-match-the-source"));
                    throw new Error("SOURCE_MISMATCH");
                  }
                  op.setError("");
                  setReturnCode({ code, method });
                }}
              />
              <Acknowledgement
                checked={returnAcknowledged}
                onChange={setReturnAcknowledged}
                disabled={op.busy}
              >
                {tr(
                  `Returned ${detail.pallet.code} to the shown source position and orientation.`,
                  `คืน ${detail.pallet.code} ตามตำแหน่งและทิศทางต้นทางแล้ว`,
                )}
              </Acknowledgement>
            </div>
          ) : dialog === "issue" ? (
            <Field
              label={t("copy.describe-the-issue")}
              value={issue}
              onChange={setIssue}
              disabled={op.busy}
            />
          ) : null}
          <ErrorNotice message={op.error} />
          <DialogFooter>
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() =>
                guardedNavigate(() => setDialog(null), {
                  preserveDraftScope: `foreground:${actorScope}:move-command`,
                })
              }
            >
              {t("copy.close")}
            </Button>
            <Button
              disabled={
                op.busy ||
                (dialog === "return" &&
                  (!returnAcknowledged || (returnScanMode && !returnCode))) ||
                (dialog === "issue" && !issue.trim())
              }
              onClick={() => {
                if (dialog) void command(dialog);
              }}
            >
              {dialog === "cancel"
                ? t("copy.cancel-move")
                : dialog === "return"
                  ? t("copy.confirm-returned")
                  : t("copy.save-issue")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
