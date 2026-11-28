"use client";
import { packageScanPath } from "@/lib/navigation";
import { drafts } from "@/lib/browser/storage";

import { useMutation, useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  CheckCircle2,
  MapPin,
  Pencil,
  MoveRight,
  Layers3,
  LockKeyhole,
  Ruler,
  TriangleAlert,
} from "lucide-react";
import { QueryGate } from "@/components/system/QueryGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { BatchIntakeProgress } from "./BatchIntakeProgress";
import { completeTask } from "@/lib/taskNavigation";
import { useDraftGuard } from "@/components/providers/draftGuard";
import { Link, useRouter } from "@/i18n/navigation";
import {
  fgRefs,
  type PalletDetail,
  type RecommendationList,
} from "@/lib/convex/finishedGoodsApi";
import {
  ZonePlacementEditor,
  DestinationSummary,
  sceneProps,
  correctionPath,
} from "./PlacementEditor";
import { PalletScene } from "./PalletScene";
import { usePreviewState } from "./usePreviewState";
import {
  quantityPrecision,
  quantityToMinor,
} from "../../../convex/model/finishedGoods/packing";
import { DestinationScanner } from "./DestinationScanner";
import { MoveHistory } from "./MoveHistory";
import { Summary } from "./PalletSummary";
import { recommendationReasons } from "./recommendationReason";
import { DestinationPicker, destinationKey } from "./DestinationPicker";
import {
  ErrorNotice,
  Field,
  Heading,
  usePalletTrail,
  Loading,
  Missing,
  QR,
  Steps,
  mmText,
  palletPath,
  panel,
  productPath,
  storagePath,
  useUnitText,
  useFGText,
  useCanManage,
  useDraftKey,
  useOperation,
  useUnsavedWarning,
  written,
} from "./shared";

export function PalletScreen({
  palletId,
  view = "detail",
}: {
  palletId: string;
  view?: "measure" | "storage" | "detail";
}) {
  const draftScope = useDraftKey("fg-measure");
  if (!draftScope) return <Loading />;
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <PalletLoader
          key={`${draftScope}:${warehouseId}:${palletId}:${view}`}
          draftScope={draftScope}
          warehouseId={warehouseId}
          palletId={palletId}
          view={view}
        />
      )}
    </QueryGate>
  );
}
function PalletLoader({
  draftScope,
  warehouseId,
  palletId,
  view,
}: {
  draftScope: string;
  warehouseId: string;
  palletId: string;
  view: "measure" | "storage" | "detail";
}) {
  const canManage = useCanManage();
  const result = useQuery(fgRefs.getPallet, {
    warehouseId,
    palletId,
    includeMoveHistory: false,
  });
  if (!result) return <Loading />;
  if (!result.ok && result.denial.kind === "AUTHORIZATION_DENIED")
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: result.requestId }}
      />
    );
  if (!result.ok) return <Missing />;
  if (!result.value || !result.value.product) return <Missing />;
  const detail = result.value;
  if (
    view === "measure" &&
    detail.pallet.preparationBatchId &&
    detail.placement?.mode !== "LOCATION_ONLY"
  )
    return <BatchMeasurementLink detail={detail} warehouseId={warehouseId} />;
  if (
    canManage &&
    view === "measure" &&
    detail.pallet.status !== "RESERVED" &&
    detail.pallet.status !== "STORED"
  )
    return (
      <Measurement
        draftScope={draftScope}
        warehouseId={warehouseId}
        detail={detail}
      />
    );
  if (canManage && view === "storage" && detail.pallet.status !== "STORED")
    return <Recommendations warehouseId={warehouseId} detail={detail} />;
  return <PalletDetailScreen warehouseId={warehouseId} detail={detail} />;
}
/**
 * Unmeasured units can be stored by their package label without dimensions.
 * Simple-packed batches have no dimension fields, so this is their only path.
 */
function canStoreByLabel(detail: PalletDetail) {
  return (
    !detail.activeMove &&
    !detail.pallet.retiredAt &&
    (detail.pallet.status === "AWAITING_MEASUREMENT" ||
      detail.pallet.status === "AWAITING_PLACEMENT")
  );
}
function PackageScanLink({ detail }: { detail: PalletDetail }) {
  const { t } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  return (
    <Button asChild variant="outline">
      <Link
        href={packageScanPath({
          unitId: detail.pallet._id,
          ...(detail.pallet.preparationBatchId
            ? { batchId: detail.pallet.preparationBatchId }
            : {}),
        })}
      >
        {t("pallet.scan-packages")}
      </Link>
    </Button>
  );
}
function BatchMeasurementLink({
  detail,
  warehouseId,
}: {
  detail: PalletDetail;
  warehouseId: string;
}) {
  const crumbs = usePalletTrail(detail);
  const canManage = useCanManage();
  const { t } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  return (
    <>
      <Heading
        title={t("pallet.packing-and-dimensions")}
        breadcrumbs={crumbs}
      />
      <BatchIntakeProgress
        warehouseId={warehouseId}
        palletId={detail.pallet._id}
        stage="measure"
      />
      <Summary detail={detail} />
      <Notice
        layout="panel"
        title={t("pallet.edit-batch-measurements")}
        body={t("pallet.batch-measurement-source")}
      >
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href={correctionPath(detail)}>
              {t("pallet.open-preparation-batch")}
            </Link>
          </Button>
          {canManage && canStoreByLabel(detail) && (
            <PackageScanLink detail={detail} />
          )}
        </div>
      </Notice>
    </>
  );
}
type MeasurementDraft = {
  expectedMeasurementUpdatedAt?: number;
  quantity: string;
  lot: string;
  length: string;
  width: string;
  height: string;
  weight: string;
  unit: "m" | "cm";
  dimensionsChecked?: boolean;
};
function Measurement({
  draftScope,
  warehouseId,
  detail,
}: {
  draftScope: string;
  warehouseId: string;
  detail: PalletDetail;
}) {
  // The product crumb resumes this pallet's edit on the product page.
  const crumbs = usePalletTrail(detail).map((crumb, index) =>
    index === 1 && detail.product
      ? {
          ...crumb,
          href: `${productPath(detail.product._id)}?resumePalletId=${encodeURIComponent(detail.pallet._id)}`,
        }
      : crumb,
  );
  const { t, locale } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const router = useRouter();
  const mutate = useMutation(fgRefs.saveMeasurement);
  const pallet = detail.pallet;
  const returnToPlacement =
    useSearchParams()?.get("returnToUnit") === pallet._id;
  const key = `${draftScope}:${warehouseId}:${pallet._id}`;
  const op = useOperation(
    `fg-measure:${warehouseId}:${pallet._id}`,
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const savedMeasurement = (): MeasurementDraft => ({
    expectedMeasurementUpdatedAt: pallet.updatedAt ?? 0,
    quantity: String(pallet.quantity),
    lot: pallet.lot ?? "",
    length: pallet.lengthMm === undefined ? "" : String(pallet.lengthMm / 1000),
    width: pallet.widthMm === undefined ? "" : String(pallet.widthMm / 1000),
    height: pallet.heightMm === undefined ? "" : String(pallet.heightMm / 1000),
    weight: pallet.weightKg === undefined ? "" : String(pallet.weightKg),
    unit: "m",
  });
  const [form, setForm] = useState<MeasurementDraft>(() => {
    const fallback = savedMeasurement();
    return drafts.read(
      key,
      (parsed) => {
        if (typeof parsed !== "object" || parsed === null) return fallback;
        const d = parsed as Record<string, unknown>;
        if (
          ["quantity", "lot", "length", "width", "height", "weight"].every(
            (k) => typeof d[k] === "string",
          ) &&
          (d.unit === "m" || d.unit === "cm")
        )
          return {
            ...(d as MeasurementDraft),
            expectedMeasurementUpdatedAt:
              typeof d.expectedMeasurementUpdatedAt === "number" &&
              Number.isSafeInteger(d.expectedMeasurementUpdatedAt) &&
              d.expectedMeasurementUpdatedAt >= 0
                ? d.expectedMeasurementUpdatedAt
                : -1,
            ...(pallet.packingBatchId || pallet.preparationBatchId
              ? { quantity: String(pallet.quantity) }
              : {}),
          };
        return fallback;
      },
      fallback,
    );
  });
  const [dirty, setDirty] = useState(() => drafts.has(key));
  useUnsavedWarning(dirty);
  useDraftGuard(
    dirty,
    () => {
      setDirty(false);
      drafts.remove(key);
    },
    op.busy,
  );
  const factor = form.unit === "m" ? 1000 : 10;
  const dimensions = {
    widthMm: Math.round(Number(form.width) * factor),
    depthMm: Math.round(Number(form.length) * factor),
    heightMm: Math.round(Number(form.height) * factor),
  };
  const valid = [form.length, form.width, form.height, form.quantity].every(
    (v) => v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) > 0,
  );
  const discreteQuantity = quantityPrecision(detail.product?.unit ?? "") === 0;
  function update(next: MeasurementDraft) {
    if (
      ["quantity", "length", "width", "height"].some(
        (field) =>
          next[field as keyof MeasurementDraft] !==
          form[field as keyof MeasurementDraft],
      )
    )
      next = { ...next, dimensionsChecked: false };
    setForm(next);
    setDirty(true);
    drafts.write(key, next);
  }
  function unit(next: "m" | "cm") {
    if (next === form.unit) return;
    const convert = (v: string) =>
      v.trim() === ""
        ? ""
        : String(Number((Number(v) * (next === "cm" ? 100 : 0.01)).toFixed(6)));
    update({
      ...form,
      unit: next,
      length: convert(form.length),
      width: convert(form.width),
      height: convert(form.height),
    });
  }
  async function save(find: boolean) {
    await op.run(
      async () => {
        if (
          quantityToMinor(Number(form.quantity), detail.product?.unit ?? "") ===
          null
        )
          throw new Error("QUANTITY_INVALID");
        if (find && !valid) throw new Error("INVALID_DIMENSIONS");
        if (
          valid &&
          Number(form.quantity) !== pallet.quantity &&
          !form.dimensionsChecked
        )
          throw new Error("DIMENSIONS_UNCHECKED");
        const args = {
          warehouseId,
          palletId: pallet._id,
          expectedMeasurementUpdatedAt: form.expectedMeasurementUpdatedAt ?? -1,
          quantity: Number(form.quantity),
          lot: form.lot,
          ...(form.dimensionsChecked ? { dimensionsChecked: true } : {}),
          ...(form.length.trim() ? { lengthMm: dimensions.depthMm } : {}),
          ...(form.width.trim() ? { widthMm: dimensions.widthMm } : {}),
          ...(form.height.trim() ? { heightMm: dimensions.heightMm } : {}),
          ...(form.weight.trim() ? { weightKg: Number(form.weight) } : {}),
        };
        written(
          await mutate({
            ...args,
            requestId: op.request(JSON.stringify(args), "durable"),
          }),
        );
      },
      () => {
        setDirty(false);
        op.clearRequests();
        drafts.remove(key);
        op.complete(() =>
          completeTask(
            find || returnToPlacement
              ? storagePath(pallet._id)
              : palletPath(pallet._id),
            router.replace,
          ),
        );
      },
    );
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void save(true);
  }
  return (
    <>
      <Heading
        title={t("pallet.measure-pallet")}
        breadcrumbs={crumbs}
        description={t("pallet.measure-exterior-instructions")}
      />
      <Steps step={2} />
      <Summary detail={detail} />
      <form onSubmit={submit} className="space-y-5">
        <fieldset disabled={op.busy} className="min-w-0 space-y-5">
          <ErrorNotice message={op.error} />
          {(op.errorCode === "VERSION_CONFLICT" ||
            form.expectedMeasurementUpdatedAt === -1) && (
            <div className="space-y-2">
              <p className="text-sm text-muted">
                {t("pallet.stale-measurements-instructions")}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setForm(savedMeasurement());
                  setDirty(false);
                  drafts.remove(key);
                  op.setError("");
                }}
              >
                {t("pallet.discard-reload-measurements")}
              </Button>
            </div>
          )}
          <div className="grid items-start gap-4 xl:grid-cols-[1.3fr_1fr]">
            <div className={panel}>
              <PalletScene
                storageFormat={
                  detail.pallet.storageFormat ?? detail.product?.storageFormat
                }
                dimensions={dimensions}
                locale={locale}
                label={pallet.code}
              />
              {!valid ? (
                <p className="mt-3 text-sm text-muted">
                  {t("pallet.dimension-preview-hint")}
                </p>
              ) : null}
            </div>
            <div className={`${panel} space-y-5`}>
              <h2 className="text-lg leading-7 font-semibold">
                {t("pallet.physical-pallet")}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label={t("pallet.pallet-id")}
                  value={pallet.code}
                  onChange={() => {}}
                  disabled
                />
                <Field
                  label={t("pallet.actual-quantity")}
                  disabled={Boolean(
                    pallet.packingBatchId || pallet.preparationBatchId,
                  )}
                  {...(pallet.packingBatchId || pallet.preparationBatchId
                    ? {
                        hint: t("pallet.locked-quantity-hint"),
                      }
                    : {})}
                  value={form.quantity}
                  onChange={(quantity) => update({ ...form, quantity })}
                  type="number"
                  min={discreteQuantity ? 1 : 0.001}
                  step={discreteQuantity ? "1" : "0.001"}
                  required
                />
                <div className="sm:col-span-2">
                  <Field
                    label={t("pallet.lot-optional")}
                    value={form.lot}
                    onChange={(lot) => update({ ...form, lot })}
                    maxLength={100}
                  />
                </div>
              </div>
              <div className="border-t border-border pt-5">
                <h2 className="mb-3 text-lg leading-7 font-semibold">
                  {t("pallet.external-dimensions")}
                </h2>
                <div
                  role="group"
                  aria-label={t("pallet.measurement-unit")}
                  className="mb-4 grid grid-cols-2 gap-2"
                >
                  {(["m", "cm"] as const).map((v) => (
                    <Button
                      type="button"
                      key={v}
                      variant={form.unit === v ? "active" : "outline"}
                      aria-pressed={form.unit === v}
                      onClick={() => unit(v)}
                    >
                      {v === "m" ? t("pallet.metres") : t("pallet.centimetres")}
                    </Button>
                  ))}
                </div>
                <div className="grid gap-4">
                  {(["length", "width", "height"] as const).map((field) => (
                    <Field
                      key={field}
                      label={`${field === "length" ? t("pallet.length") : field === "width" ? t("pallet.width") : t("pallet.height")} (${form.unit})`}
                      value={form[field]}
                      onChange={(v) => update({ ...form, [field]: v })}
                      type="number"
                      min={form.unit === "m" ? 0.001 : 0.1}
                      max={form.unit === "m" ? 100 : 10000}
                      step="any"
                      required
                    />
                  ))}
                  <Field
                    label={t("pallet.weight-in-kg-optional")}
                    value={form.weight}
                    onChange={(weight) => update({ ...form, weight })}
                    type="number"
                    min={0.001}
                    step="any"
                  />
                </div>
              </div>
            </div>
          </div>
          {Number(form.quantity) !== pallet.quantity && valid && (
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={form.dimensionsChecked ?? false}
                onChange={(event) =>
                  update({ ...form, dimensionsChecked: event.target.checked })
                }
              />
              {t("pallet.confirm-dimensions-after-quantity")}
            </label>
          )}
          <div className="flex flex-wrap justify-end gap-3 rounded-lg border border-border bg-surface p-3">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={op.busy}
                onClick={() => void save(false)}
              >
                {t("pallet.save-and-exit")}
              </Button>
              <Button type="submit" disabled={op.busy || !valid}>
                <MapPin className="size-4" aria-hidden="true" />
                {op.busy
                  ? t("pallet.saving")
                  : t("pallet.save-and-find-storage")}
              </Button>
            </div>
          </div>
        </fieldset>
      </form>
    </>
  );
}

function Recommendations({
  warehouseId,
  detail,
}: {
  warehouseId: string;
  detail: PalletDetail;
}) {
  const crumbs = usePalletTrail(detail);
  const { t, tr } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const measured = !!(
    detail.pallet.lengthMm &&
    detail.pallet.widthMm &&
    detail.pallet.heightMm
  );
  const outcome = useQuery(
    fgRefs.recommend,
    measured
      ? { warehouseId, palletId: detail.pallet._id, view: "list" }
      : "skip",
  );
  const scope = useDraftKey("fg-destinations");
  const [selection, setSelection] = usePreviewState(
    scope ? `${scope}:${warehouseId}:${detail.pallet._id}` : undefined,
    {
      selected: "",
      showUnavailable: false as boolean,
      includeStacking: false as boolean,
    },
  );
  const { selected, showUnavailable, includeStacking } = selection;
  const setSelected = (selected: string) =>
    setSelection((previous) => ({ ...previous, selected }));
  if (!measured)
    return (
      <>
        <Heading
          title={t("pallet.measure-before-choosing-storage")}
          breadcrumbs={crumbs}
        />
        {detail.pallet.preparationBatchId ? (
          <BatchIntakeProgress
            warehouseId={warehouseId}
            palletId={detail.pallet._id}
            stage="measure"
          />
        ) : null}
        <Notice
          layout="panel"
          title={t("pallet.measurements-are-incomplete")}
          {...(canStoreByLabel(detail)
            ? {
                body: t("pallet.measure-or-scan-instructions"),
              }
            : {})}
        >
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={correctionPath(detail)}>
                {t("pallet.measure-pallet")}
              </Link>
            </Button>
            {canStoreByLabel(detail) && <PackageScanLink detail={detail} />}
          </div>
        </Notice>
      </>
    );
  if (!outcome) return <Loading />;
  if (!outcome.ok && outcome.denial?.kind === "AUTHORIZATION_DENIED")
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.requestId }}
      />
    );
  if (!outcome.ok)
    return (
      <>
        <Heading title={t("pallet.recommended-storage")} breadcrumbs={crumbs} />
        <Notice
          tone="danger"
          title={t("pallet.could-not-load-recommendations")}
          body={t("pallet.saved-measurement-retry-hint")}
          action={
            <Button onClick={() => window.location.reload()}>
              {t("pallet.try-again")}
            </Button>
          }
        />
      </>
    );
  const list: RecommendationList = outcome.value;
  const validCandidates = list.candidates.filter(
    (c) => includeStacking || !c.supportPalletId,
  );
  const previews = list.previewCandidates ?? [];
  const keyOf = destinationKey;
  const candidates = [
    ...validCandidates,
    ...(showUnavailable
      ? previews
      : previews.filter((c) => keyOf(c) === selected)),
  ];
  const current = selected
    ? candidates.find((c) => keyOf(c) === selected)
    : candidates[0];
  const previousLocationUnavailable = (
    <Notice tone="warning" title={t("pallet.choose-replacement-location")} />
  );
  const picker = (
    <DestinationPicker
      stateKey={
        scope
          ? `${scope}:${warehouseId}:${detail.pallet._id}:search`
          : undefined
      }
      candidates={candidates}
      selected={current ? keyOf(current) : ""}
      onSelect={setSelected}
      recommended={validCandidates[0]}
    />
  );
  return (
    <>
      <Heading
        title={t("pallet.recommended-storage")}
        breadcrumbs={crumbs}
        description={t("pallet.recommendation-description")}
      />
      {detail.pallet.preparationBatchId ? (
        <BatchIntakeProgress
          warehouseId={warehouseId}
          palletId={detail.pallet._id}
          storageFormat={
            detail.pallet.storageFormat ?? detail.product?.storageFormat
          }
        />
      ) : null}
      <Summary detail={detail} />
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        {(detail.pallet.storageFormat ?? detail.product?.storageFormat) ===
          "PALLET" && (
          <Button
            variant="outline"
            aria-pressed={includeStacking}
            onClick={() => {
              setSelection((previous) => ({
                ...previous,
                includeStacking: !includeStacking,
              }));
              setSelected("");
            }}
          >
            {t("pallet.include-pallet-stacking")}
          </Button>
        )}
        {previews.length > 0 && (
          <Button
            variant="ghost"
            aria-pressed={showUnavailable}
            onClick={() => {
              setSelection((previous) => ({
                ...previous,
                showUnavailable: !showUnavailable,
              }));
              setSelected("");
            }}
          >
            {showUnavailable
              ? t("pallet.show-fitting-positions-only")
              : t("pallet.inspect-unavailable-areas")}
          </Button>
        )}
        <span className="text-muted">
          {t("pallet.fitting-positions")}: {validCandidates.length}
        </span>
      </div>
      {current && !validCandidates.some((c) => keyOf(c) === keyOf(current)) && (
        <div className="mb-4">
          <Notice tone="warning" title={t("pallet.inspection-no-fit")} />
        </div>
      )}
      {detail.pallet.status === "RESERVED" ? (
        <div className="mb-4">
          <Notice
            tone="warning"
            title={t("pallet.reserve-replacement-instructions")}
          />
        </div>
      ) : null}
      {!current && selected && candidates.length > 0 ? (
        <div className="space-y-4">
          {previousLocationUnavailable}
          {picker}
        </div>
      ) : !current ? (
        <div className={`${panel} space-y-4 py-8`}>
          <TriangleAlert className="size-8 text-warning" aria-hidden="true" />
          <h2 className="text-lg leading-7 font-semibold">
            {t("pallet.no-suitable-space-found")}
          </h2>
          <p className="max-w-2xl text-sm text-muted">
            {t("pallet.active-storage-scope")}
          </p>
          <ul className="space-y-2 text-sm text-warning">
            {recommendationReasons(list.reasons, tr).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={correctionPath(detail)}>
                {t("pallet.edit-measurements")}
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/master-data/storage-layouts">
                {t("pallet.check-storage-layout")}
              </Link>
            </Button>
            <Button variant="ghost" asChild>
              <Link href={palletPath(detail.pallet._id)}>
                {t("pallet.save-for-later")}
              </Link>
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid items-start gap-4 2xl:grid-cols-[230px_1fr]">
          {picker}
          <ZonePlacementEditor
            onActivate={() => setSelected(keyOf(current))}
            warehouseId={warehouseId}
            detail={detail}
            candidate={current}
            destinations={list.candidates}
            openingZones={
              "openingZones" in list ? list.openingZones : undefined
            }
            unavailable={previousLocationUnavailable}
          />
        </div>
      )}
    </>
  );
}
function PalletDetailScreen({
  warehouseId,
  detail,
}: {
  warehouseId: string;
  detail: PalletDetail;
}) {
  const crumbs = usePalletTrail(detail, false);
  const { t, locale } = useUnitText(
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const canManage = useCanManage();
  const router = useRouter();
  const cancelMutation = useMutation(fgRefs.cancelReservation);
  const verifyMutation = useMutation(fgRefs.verifyDestination);
  const storeMutation = useMutation(fgRefs.confirmStored);
  const op = useOperation(
    `fg-pallet-operations:${warehouseId}:${detail.pallet._id}`,
    detail.pallet.storageFormat ?? detail.product?.storageFormat,
  );
  const [cancel, setCancel] = useState(false);
  const [upperCode, setUpperCode] = useState("");
  const [physicalStack, setPhysicalStack] = useState(false);
  const pallet = detail.pallet;
  const destination = detail.destination;
  const placement = detail.placement;
  const stored = pallet.status === "STORED";
  const activeMove = detail.activeMove;
  const reserved = pallet.status === "RESERVED";
  const verified = detail.destinationVerifiedForCurrentUser;
  async function verify(code: string, method: "SCAN" | "MANUAL") {
    const result = await op.run(
      async () =>
        written(
          await verifyMutation({
            warehouseId,
            palletId: pallet._id,
            ...(placement ? { expectedPlacementId: placement._id } : {}),
            code,
            method,
            requestId: op.request(
              `verify:${placement?._id}:${code}:${method}`,
              "ephemeral",
            ),
          }),
        ),
      () => op.clearRequests(`verify:${placement?._id}:${code}:${method}`),
    );
    if (result === null) throw new Error("Verification failed");
  }
  async function store() {
    await op.run(
      async () => {
        written(
          await storeMutation({
            warehouseId,
            palletId: pallet._id,
            ...(placement ? { expectedPlacementId: placement._id } : {}),
            requestId: op.request(
              `store:${placement?._id}:${upperCode}:${physicalStack}`,
              "durable",
            ),
            ...(placement?.supportPalletId
              ? { palletCode: upperCode, physicalConfirmed: physicalStack }
              : {}),
          }),
        );
      },
      () => op.clearRequests(),
    );
  }
  async function release() {
    await op.run(
      async () => {
        written(
          await cancelMutation({
            warehouseId,
            palletId: pallet._id,
            ...(placement ? { expectedPlacementId: placement._id } : {}),
            requestId: op.request(`cancel:${placement?._id}`, "durable"),
          }),
        );
      },
      () => {
        op.clearRequests();
        op.complete(() =>
          completeTask(storagePath(pallet._id), router.replace),
        );
      },
    );
  }
  if (placement?.mode === "LOCATION_ONLY")
    return (
      <LocationOnlyPalletDetail
        warehouseId={warehouseId}
        detail={detail}
        assignmentId={placement.assignmentId}
      />
    );
  const readyForStorage =
    pallet.status === "AWAITING_PLACEMENT" &&
    Boolean(pallet.lengthMm && pallet.widthMm && pallet.heightMm);
  const coords = placement
    ? {
        xMm: placement.xMm,
        yMm: placement.yMm,
        zMm: placement.zMm,
        rotation: placement.rotation,
      }
    : undefined;
  return (
    <>
      <Heading
        breadcrumbs={crumbs}
        title={
          activeMove
            ? activeMove.status === "IN_TRANSIT"
              ? t("pallet.pallet-is-moving")
              : t("pallet.move-prepared")
            : stored
              ? t("pallet.stored-successfully")
              : reserved
                ? t("pallet.move-pallet-to-storage")
                : t("pallet.pallet-details")
        }
        description={
          activeMove
            ? t("pallet.moving-holds-both-positions")
            : stored
              ? t("pallet.physical-placement-confirmed")
              : reserved
                ? t("pallet.verify-placement-instructions")
                : t("pallet.view-only-prepare-hint")
        }
      >
        {canManage && !stored && !reserved && !activeMove ? (
          <Button asChild>
            <Link
              href={
                readyForStorage
                  ? storagePath(pallet._id)
                  : packageScanPath({ unitId: pallet._id })
              }
            >
              {readyForStorage
                ? t("pallet.recommend-storage")
                : t("pallet.scan-packages")}
            </Link>
          </Button>
        ) : null}
      </Heading>
      {pallet.preparationBatchId && !pallet.retiredAt && !activeMove ? (
        <BatchIntakeProgress
          warehouseId={warehouseId}
          palletId={pallet._id}
          storageFormat={pallet.storageFormat ?? detail.product?.storageFormat}
        />
      ) : null}
      <Summary detail={detail} />
      {!canManage ? (
        <div className="mb-5">
          <Notice
            title={t("pallet.view-only-access")}
            body={t("pallet.view-only-pallets-instructions")}
          />
        </div>
      ) : null}
      {!(reserved && canManage) && !cancel ? (
        <ErrorNotice message={op.error} />
      ) : null}
      {(reserved || stored) && !destination ? (
        <div className="mb-5">
          <Notice
            title={t("pallet.destination-unavailable")}
            body={t("pallet.saved-destination-unavailable")}
          />
        </div>
      ) : null}
      {activeMove ? (
        <div className="mb-5">
          <Notice
            tone="warning"
            title={
              activeMove.status === "IN_TRANSIT"
                ? t("pallet.pallet-in-transit")
                : t("pallet.destination-reserved-for-a-move")
            }
            {...(activeMove.issue ? { body: activeMove.issue } : {})}
          />
          <Button asChild className="mt-3">
            <Link href={`${palletPath(pallet._id)}/move`}>
              {canManage && activeMove.isOwner
                ? t("pallet.resume-move")
                : t("pallet.view-move")}
            </Link>
          </Button>
        </div>
      ) : null}
      {stored && !activeMove ? (
        <div className="mb-5 flex items-center gap-3 rounded-xl border border-success/40 bg-success/10 p-4 text-success">
          <CheckCircle2 className="size-6" aria-hidden="true" />
          <span className="font-medium">{t("pallet.storage-confirmed")}</span>
        </div>
      ) : null}
      {detail.supportPallet ? (
        <div className={`${panel} mb-5 text-sm`}>
          {t("pallet.supported-by")}{" "}
          <Link
            className="text-link underline"
            href={palletPath(detail.supportPallet._id)}
          >
            {detail.supportPallet.code}
          </Link>
          {reserved ? (
            <p className="mt-2">{t("pallet.verify-supporting-pallet")}</p>
          ) : null}
        </div>
      ) : null}
      {detail.stackChildren?.length ? (
        <div className={`${panel} mb-5 space-y-2 text-sm`}>
          <p className="flex items-center gap-2">
            <LockKeyhole className="size-4" />
            {t("pallet.move-locked-with-upper-pallet")}
          </p>
          {detail.stackChildren.map((child) => (
            <Link
              className="block text-link underline"
              key={child._id}
              href={palletPath(child.palletId)}
            >
              {t("pallet.view-upper-pallet")} · {child.positionCode}
            </Link>
          ))}
        </div>
      ) : null}
      <div className="grid items-start gap-4 xl:grid-cols-[1.3fr_1fr]">
        <div className={panel}>
          {destination && coords ? (
            <>
              <h2 className="mb-4 text-lg leading-7 font-semibold">
                {activeMove?.status === "IN_TRANSIT"
                  ? `${t("pallet.last-confirmed-source")} · `
                  : ""}
                {destination.locationName}
              </h2>
              <PalletScene
                {...sceneProps(destination, detail)}
                placement={coords}
                status={
                  activeMove?.status === "IN_TRANSIT"
                    ? "SOURCE"
                    : stored
                      ? "STORED"
                      : "RESERVED"
                }
                locale={locale}
                label={pallet.code}
              />
            </>
          ) : (
            <PalletScene
              storageFormat={
                pallet.storageFormat ?? detail.product?.storageFormat
              }
              dimensions={{
                widthMm: pallet.widthMm ?? 0,
                depthMm: pallet.lengthMm ?? 0,
                heightMm: pallet.heightMm ?? 0,
              }}
              locale={locale}
              label={pallet.code}
            />
          )}
        </div>
        <div className="space-y-4">
          {destination && coords ? (
            <section
              className={panel}
              aria-labelledby="exact-destination-title"
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2
                  id="exact-destination-title"
                  className="flex items-center gap-2 text-lg leading-7 font-semibold"
                >
                  <MapPin className="size-4" aria-hidden="true" />
                  {t("pallet.exact-destination")}
                </h2>
                {canManage &&
                !activeMove &&
                !detail.stackChildren?.length &&
                (stored || reserved) ? (
                  <Button variant={stored ? "default" : "outline"} asChild>
                    <Link
                      href={
                        stored
                          ? `${palletPath(pallet._id)}/move`
                          : storagePath(pallet._id)
                      }
                    >
                      <MoveRight className="size-4" aria-hidden="true" />
                      {stored
                        ? t("pallet.move-pallet")
                        : t("pallet.change-storage-position")}
                    </Link>
                  </Button>
                ) : null}
              </div>
              <DestinationSummary
                destination={destination}
                placement={coords}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                {canManage ? (
                  <Button variant="outline" asChild>
                    <Link
                      href={`/master-data/storage-layouts/${destination.buildingId}/floors/${destination.floorNumber}?editZone=${encodeURIComponent(destination.zoneId)}#storage-zone-${destination.zoneId}`}
                    >
                      <Pencil className="size-4" aria-hidden="true" />
                      {t("pallet.edit-location-details")}
                    </Link>
                  </Button>
                ) : null}
                <Button variant="ghost" asChild>
                  <Link
                    href={`/master-data/storage-layouts/${destination.buildingId}/floors/${destination.floorNumber}#storage-zone-${destination.zoneId}`}
                  >
                    <MapPin className="size-4" aria-hidden="true" />
                    {t("pallet.view-storage-layout")}
                  </Link>
                </Button>
              </div>
              {placement ? (
                <div className="mt-5 border-t border-border pt-4">
                  <QR
                    value={placement.qrValue}
                    label={placement.positionCode}
                  />
                </div>
              ) : null}
            </section>
          ) : null}
          {reserved && canManage ? (
            <section
              className={`${panel} space-y-4`}
              aria-label={t("pallet.verify-destination-and-placement")}
            >
              <h2 className="text-lg leading-7 font-semibold">
                {t("pallet.verify-destination-and-placement")}
              </h2>
              <DestinationScanner
                storageFormat={
                  detail.pallet.storageFormat ?? detail.product?.storageFormat
                }
                expectedLocation={
                  detail.supportPallet?.code ?? destination?.locationName ?? ""
                }
                expectedCode={
                  detail.supportPallet?.code ?? destination?.locationCode
                }
                purpose={detail.supportPallet ? "SUPPORT" : "DESTINATION"}
                showVerificationErrors={false}
                verificationError={op.error}
                onCode={verify}
                busy={op.busy}
                verified={verified}
              />
              {placement?.supportPalletId ? (
                <div className="space-y-3">
                  <p className="text-sm font-semibold">
                    {t("pallet.supporting-pallet")}:{" "}
                    {detail.supportPallet?.code}
                  </p>
                  <Field
                    label={t("pallet.upper-pallet-code-or-qr")}
                    value={upperCode}
                    onChange={setUpperCode}
                  />
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={physicalStack}
                      onChange={(e) => setPhysicalStack(e.target.checked)}
                    />
                    {t("pallet.confirm-upper-pallet-placement")}
                  </label>
                </div>
              ) : null}
              <p className="text-sm text-muted">
                {t("pallet.verify-location-before-placement")}
              </p>
              <ErrorNotice message={op.error} />
              <Button
                disabled={
                  !verified ||
                  op.busy ||
                  Boolean(
                    placement?.supportPalletId &&
                    (!physicalStack || !upperCode.trim()),
                  )
                }
                onClick={() => void store()}
              >
                {op.busy ? t("pallet.saving") : t("pallet.confirm-stored")}
              </Button>
            </section>
          ) : null}
          <details className="border-t border-border pt-2">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
              {t("pallet.pallet-qr-and-dimensions")}
            </summary>
            <div className="space-y-3 pb-3">
              <QR value={`ISAS:PALLET:1:${pallet._id}`} label={pallet.code} />
              <dl className="grid grid-cols-3 gap-3 text-sm">
                {[
                  [t("pallet.length-a239b2"), pallet.lengthMm],
                  [t("pallet.width-5e2f8d"), pallet.widthMm],
                  [t("pallet.height-ed718d"), pallet.heightMm],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted">{label}</dt>
                    <dd className="mt-1 font-mono">
                      {typeof value === "number" ? mmText(value) : "—"}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </details>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-3 rounded-lg border border-border bg-surface p-3">
        <div className="flex flex-wrap gap-2">
          {reserved && canManage ? (
            <>
              <Button
                variant="ghost"
                className="text-danger"
                disabled={op.busy}
                onClick={() => {
                  op.setError("");
                  setCancel(true);
                }}
              >
                {t("pallet.cancel-reservation")}
              </Button>
            </>
          ) : stored ? (
            <>
              {canManage &&
              !activeMove &&
              destination &&
              !detail.stackChildren?.length &&
              (pallet.storageFormat ?? detail.product?.storageFormat) ===
                "PALLET" ? (
                <Button variant="outline" asChild>
                  <Link href={`${palletPath(pallet._id)}/stack`}>
                    <Layers3 className="size-4" />
                    {t("pallet.stack-on-top")}
                  </Link>
                </Button>
              ) : null}
              {canManage ? (
                <Button variant="outline" asChild>
                  <Link href={productPath(pallet.productId)}>
                    {t("pallet.product-and-batches")}
                  </Link>
                </Button>
              ) : null}
            </>
          ) : canManage && !reserved ? (
            <>
              {readyForStorage ? (
                <Button variant="outline" asChild>
                  <Link href={packageScanPath({ unitId: pallet._id })}>
                    {t("pallet.scan-packages")}
                  </Link>
                </Button>
              ) : null}
              <Button variant="outline" asChild>
                <Link href={correctionPath(detail)}>
                  <Ruler className="size-4" aria-hidden="true" />
                  {t("pallet.measure-pallet")}
                </Link>
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <MoveHistory detail={detail} />
      <Dialog
        open={cancel && canManage && reserved}
        onOpenChange={setCancel}
        backPending={op.busy}
      >
        <DialogContent closeLabel={t("pallet.close")}>
          <DialogHeader>
            <DialogTitle>{t("pallet.release-this-reserved-space")}</DialogTitle>
            <DialogDescription>
              {t("pallet.release-reservation-instructions")}
            </DialogDescription>
          </DialogHeader>
          <ErrorNotice message={op.error} />
          <DialogFooter>
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() => setCancel(false)}
            >
              {t("pallet.keep-reservation")}
            </Button>
            <Button disabled={op.busy} onClick={() => void release()}>
              {t("pallet.release-space")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function LocationOnlyPalletDetail({
  warehouseId,
  detail,
  assignmentId,
}: {
  warehouseId: string;
  detail: PalletDetail;
  assignmentId: string;
}) {
  const crumbs = usePalletTrail(detail, false);
  const { t } = useFGText();
  const outcome = useQuery(fgRefs.getScanAssignment, {
    warehouseId,
    assignmentId,
  });
  const receipt = outcome?.ok ? outcome.value : null;
  return (
    <>
      <Heading
        breadcrumbs={crumbs}
        title={t("pallet.stored-successfully")}
        description={t("pallet.location-only-order-saved")}
      />
      {detail.pallet.preparationBatchId ? (
        <BatchIntakeProgress
          warehouseId={warehouseId}
          palletId={detail.pallet._id}
          storageFormat={
            detail.pallet.storageFormat ?? detail.product?.storageFormat
          }
        />
      ) : null}
      <Summary detail={detail} />
      <section className={`${panel} space-y-4`}>
        <h2 className="text-lg leading-7 font-semibold">
          {t("pallet.saved-storage-location")}
        </h2>
        <p>
          {receipt
            ? `${receipt.location.code} · ${receipt.location.name}`
            : detail.placement?.positionCode}
        </p>
        <p className="text-sm text-muted">
          {t("pallet.location-only-limitations")}
        </p>
        {!outcome ? (
          <Loading />
        ) : !receipt ? (
          <Notice title={t("pallet.saved-group-details-unavailable")} />
        ) : (
          <>
            <h3 className="font-semibold">
              {t("pallet.saved-order-top-to-bottom")}
            </h3>
            <p className="text-sm">
              {receipt.sameSize
                ? t("pallet.similar-size")
                : t("pallet.mixed-sizes")}
            </p>
            <ol className="space-y-2">
              {receipt.orderedUnits.map((unit, index) => (
                <li
                  key={unit.unitId}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3"
                >
                  <span className="font-semibold">
                    {index + 1}
                    {index === 0 ? ` · ${t("pallet.top")}` : ""}
                    {index === receipt.orderedUnits.length - 1
                      ? ` · ${t("pallet.bottom")}`
                      : ""}
                  </span>
                  <Link
                    href={palletPath(unit.unitId)}
                    className="text-link underline"
                  >
                    {unit.code}
                  </Link>
                  <span>{unit.productName}</span>
                  <span className="ml-auto">
                    {unit.fillPercent}% {t("pallet.full")}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
    </>
  );
}
