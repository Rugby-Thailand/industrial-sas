"use client";
import { completeTask } from "@/lib/taskNavigation";
import { resolveWriteError } from "@/lib/resolveWriteError";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { drafts, sessionPreferences } from "@/lib/browser/storage";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2, Copy } from "lucide-react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ScopedWarehouseGate } from "@/components/system/ScopedWarehouseGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import {
  WriteReceipt,
  type WriteReceiptView,
} from "@/components/ui/WriteReceipt";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { Panel } from "@/components/ui/Panel";
import { SelectControl } from "@/components/ui/SelectControl";
import { FormSelect } from "@/components/ui/FormSelect";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { Link, useRouter } from "@/i18n/navigation";
import { batchManagementRefs } from "@/lib/convex/batchManagementApi";
import { fgRefs, type Product } from "@/lib/convex/finishedGoodsApi";
import {
  MAX_FG_PACKAGES,
  quantityPrecision,
  quantityToMinor,
  splitPackages,
  splitEqually,
  validatePacking,
} from "../../../convex/model/finishedGoods/packing";
import { PalletScene } from "./PalletScene";
import {
  ErrorNotice,
  FG_PATH,
  Field,
  Heading,
  useFGCrumb,
  Loading,
  Missing,
  ViewOnlyNotice,
  panel,
  batchPath,
  productPackingPath,
  productPath,
  palletPath,
  storagePath,
  useCanManage,
  useDraftKey,
  useFGText,
  useOperation,
  written,
} from "./shared";

import {
  newPackingRow as newRow,
  rowFromPackage,
  textNumber,
  millimetres as mm,
  packageDraft,
  packedUnit,
  packingReviewGroups,
  updatePackingRow,
  effectiveRow,
  reapplyPlan,
  repackPayload,
  mergePacking,
  packingSnapshot,
  provenUnitIds,
  savedSnapshot,
  trustedBaseline,
  PACKING_MERGE_FIELDS,
  type PackingMergeKey,
  type PackingSnapshot,
  type PackingRow as Row,
  type PackageDraft,
} from "./packingRows";
import {
  PackingConflictReview,
  type PackingMergeChoice,
} from "./PackingConflictReview";
import { PackingDimensionFields } from "./PackingDimensionFields";
import {
  PackingEligibleReapply,
  type ReapplyUnit,
} from "./PackingEligibleReapply";
import { PackingCompletion } from "./PackingCompletion";
import { IntakeStages } from "./IntakeStages";
import { batchLabelsPath } from "@/lib/navigation";

type Format = "PALLET" | "BOX" | "OTHER";
type Mode = "CAPACITY" | "EQUAL" | "MANUAL";
type Batch = {
  simplePacking?: boolean;
  sameSize?: boolean;
  _id: string;
  revision: number;
  status: "DRAFT" | "CREATED";
  totalQuantity?: number;
  storageFormat: Format;
  lot?: string;
  splitMode?: Mode;
  capacity?: number;
  unitCount?: number;
  packages: readonly PackageDraft[];
};
type Payload = {
  simplePacking?: boolean;
  sameSize?: boolean;
  productId: string;
  batchId?: string;
  expectedRevision?: number;
  totalQuantity?: number;
  storageFormat: Format;
  lot?: string;
  splitMode: Mode;
  capacity?: number;
  unitCount?: number;
  packages: PackageDraft[];
  requestId: string;
};
/** Exactly what `batchManagement.repackAvailable` receives (no batch-wide values). */
type RepackPayload = {
  batchId: string;
  expectedRevision: number;
  unitIds: string[];
  packages: (PackageDraft & { quantity: number })[];
  requestId: string;
};
type Draft = {
  simplePacking: boolean;
  sameSize: boolean;
  groupFill: string;
  total: string;
  capacity: string;
  count: string;
  storageFormat: Format;
  lot: string;
  mode: Mode;
  rows: Row[];
  selected: string;
  customized: boolean;
  splitPending: boolean;
  displayUnit: "m" | "cm";
  batchId?: string;
  revision?: number;
  /** Saved values at `revision`; absent in legacy drafts. */
  base?: PackingSnapshot;
  pending?: { kind: "save" | "commit"; payload: Payload } | undefined;
  /** An exact partial repack of eligible units, kept for an identical retry. */
  repackPending?: { payload: RepackPayload; keep: Row[] } | undefined;
  /**
   * The partial repack was accepted at `revision`. `keep` holds the unsaved
   * edits of units that were locked, to carry onto that saved revision.
   */
  reapplied?: { revision: number; receiptId: string; keep: Row[] };
  completed?: readonly string[];
  recoveryBlocked?: boolean;
};
type BatchUnit = {
  _id: string;
  code?: string;
  quantity: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  weightKg?: number;
  fillPercent?: number;
  editable: boolean;
};
function initialDraft(
  _product: Product,
  batch?: Batch,
  units?: readonly BatchUnit[],
): Draft {
  // Only a created batch has physical units, and only proven ones are mapped.
  const unitIds =
    batch?.status === "CREATED"
      ? provenUnitIds(batch.packages, units)
      : undefined;
  const simple = batch ? (batch.simplePacking ?? false) : true;
  const rows = batch
    ? batch.packages.map((unit, i) => {
        const row = rowFromPackage(unit, unitIds?.[i]);
        // A saved simple unit without fullness stays without it; only new
        // units take the group value.
        return simple && unit.fillPercent === undefined
          ? { ...row, noFill: true as const }
          : row;
      })
    : [newRow()];
  const fills = new Set(batch?.packages.map((unit) => unit.fillPercent));
  const [sharedFill] = fills;
  const draft: Draft = {
    simplePacking: simple,
    sameSize: batch?.sameSize ?? true,
    // The saved units' shared fullness, otherwise the normal default.
    groupFill:
      fills.size === 1 && sharedFill !== undefined ? String(sharedFill) : "100",
    total: textNumber(batch?.totalQuantity),
    capacity: textNumber(batch?.capacity),
    count: textNumber(batch?.unitCount ?? 2),
    storageFormat: batch?.storageFormat ?? "PALLET",
    lot: batch?.lot ?? "",
    mode: batch?.splitMode ?? "CAPACITY",
    rows,
    selected: rows[0]?.id ?? "",
    customized: Boolean(batch),
    splitPending: false,
    displayUnit: "m",
    ...(batch ? { batchId: batch._id, revision: batch.revision } : {}),
  };
  return batch
    ? { ...draft, base: savedSnapshot(batch, batch.revision, unitIds) }
    : draft;
}
function readDraft(key: string, fallback: Draft, productId: string): Draft {
  return drafts.read(
    key,
    (value) => {
      if (!value || typeof value !== "object") return fallback;
      const draft = value as Draft;
      const invalid = () => ({ ...fallback, recoveryBlocked: true });
      const validRow = (row: Row) =>
        row &&
        [
          row.id,
          row.quantity,
          row.length,
          row.width,
          row.height,
          row.weight,
        ].every((v) => typeof v === "string") &&
        typeof row.checked === "boolean" &&
        (row.unitId === undefined || typeof row.unitId === "string") &&
        (row.noFill === undefined || row.noFill === true) &&
        (row.fillPercent === undefined || typeof row.fillPercent === "string");
      const packageKeys = new Set([
        "quantity",
        "lengthMm",
        "widthMm",
        "heightMm",
        "weightKg",
        "dimensionsChecked",
        "fillPercent",
      ]);
      const validPackage = (p: PackageDraft) =>
        p &&
        Object.keys(p).every((k) => packageKeys.has(k)) &&
        typeof p.dimensionsChecked === "boolean" &&
        [
          p.quantity,
          p.lengthMm,
          p.widthMm,
          p.heightMm,
          p.weightKg,
          p.fillPercent,
        ].every(
          (v) =>
            v === undefined || (typeof v === "number" && Number.isFinite(v)),
        );
      if (
        ![
          draft.total,
          draft.capacity,
          draft.count,
          draft.selected,
          draft.lot,
        ].every((v) => typeof v === "string") ||
        (draft.simplePacking !== undefined &&
          typeof draft.simplePacking !== "boolean") ||
        (draft.sameSize !== undefined && typeof draft.sameSize !== "boolean") ||
        (draft.groupFill !== undefined &&
          typeof draft.groupFill !== "string") ||
        !["PALLET", "BOX", "OTHER"].includes(draft.storageFormat) ||
        !["CAPACITY", "EQUAL", "MANUAL"].includes(draft.mode) ||
        !["m", "cm"].includes(draft.displayUnit) ||
        !Array.isArray(draft.rows) ||
        draft.rows.length > MAX_FG_PACKAGES ||
        !draft.rows.every(validRow) ||
        new Set(draft.rows.map((r) => r.id)).size !== draft.rows.length
      )
        return invalid();
      if (draft.pending) {
        const payload = draft.pending.payload;
        const allowed = new Set([
          "simplePacking",
          "sameSize",
          "productId",
          "batchId",
          "expectedRevision",
          "totalQuantity",
          "storageFormat",
          "lot",
          "splitMode",
          "capacity",
          "unitCount",
          "packages",
          "requestId",
        ]);
        if (
          !["save", "commit"].includes(draft.pending.kind) ||
          !payload ||
          Object.keys(payload).some((k) => !allowed.has(k)) ||
          payload.productId !== productId ||
          payload.batchId !== draft.batchId ||
          payload.expectedRevision !== draft.revision ||
          (fallback.batchId && payload.batchId !== fallback.batchId) ||
          typeof payload.requestId !== "string" ||
          !/^[0-9a-f-]{36}$/.test(payload.requestId) ||
          !["PALLET", "BOX", "OTHER"].includes(payload.storageFormat) ||
          !["CAPACITY", "EQUAL", "MANUAL"].includes(payload.splitMode) ||
          (payload.lot !== undefined && typeof payload.lot !== "string") ||
          (payload.simplePacking !== undefined &&
            typeof payload.simplePacking !== "boolean") ||
          (payload.sameSize !== undefined &&
            typeof payload.sameSize !== "boolean") ||
          [
            payload.totalQuantity,
            payload.capacity,
            payload.unitCount,
            payload.expectedRevision,
          ].some(
            (v) =>
              v !== undefined && (typeof v !== "number" || !Number.isFinite(v)),
          ) ||
          !Array.isArray(payload.packages) ||
          payload.packages.length > MAX_FG_PACKAGES ||
          !payload.packages.every(validPackage)
        )
          return invalid();
      }
      if (draft.repackPending !== undefined) {
        const r = draft.repackPending?.payload;
        const keys = new Set<string>([
          "batchId",
          "expectedRevision",
          "unitIds",
          "packages",
          "requestId",
        ]);
        if (
          !r ||
          draft.pending ||
          Object.keys(r).some((k) => !keys.has(k)) ||
          !fallback.batchId ||
          r.batchId !== fallback.batchId ||
          r.batchId !== draft.batchId ||
          // A partial repack may target a newer revision the plan proved
          // safe; it is never older than the draft's own baseline revision.
          typeof r.expectedRevision !== "number" ||
          !Number.isInteger(r.expectedRevision) ||
          draft.revision === undefined ||
          r.expectedRevision < draft.revision ||
          typeof r.requestId !== "string" ||
          !/^[0-9a-f-]{36}$/.test(r.requestId) ||
          !Array.isArray(r.unitIds) ||
          !r.unitIds.length ||
          r.unitIds.length > MAX_FG_PACKAGES ||
          new Set(r.unitIds).size !== r.unitIds.length ||
          !r.unitIds.every((id) => typeof id === "string" && id.length > 0) ||
          !Array.isArray(r.packages) ||
          r.packages.length !== r.unitIds.length ||
          !r.packages.every(
            (p) => validPackage(p) && typeof p.quantity === "number",
          ) ||
          !Array.isArray(draft.repackPending.keep) ||
          !draft.repackPending.keep.every(validRow)
        )
          return invalid();
      }
      if (
        draft.reapplied !== undefined &&
        (!draft.reapplied ||
          typeof draft.reapplied.revision !== "number" ||
          typeof draft.reapplied.receiptId !== "string" ||
          !Array.isArray(draft.reapplied.keep) ||
          draft.reapplied.keep.length > MAX_FG_PACKAGES ||
          !draft.reapplied.keep.every(validRow))
      )
        return invalid();
      if (
        draft.completed &&
        (!Array.isArray(draft.completed) ||
          !draft.completed.every((id) => typeof id === "string"))
      )
        return invalid();
      // A missing or damaged baseline is not trusted: every difference then
      // becomes an explicit choice instead of blocking the whole recovery.
      const { base, ...rest } = draft;
      return {
        ...rest,
        simplePacking: draft.simplePacking ?? false,
        sameSize: draft.sameSize ?? true,
        groupFill: draft.groupFill ?? "100",
        ...(trustedBaseline(base, draft.revision) ? { base } : {}),
      };
    },
    { ...fallback, recoveryBlocked: true },
  );
}
/**
 * A one-time, same-tab notice that a new batch's draft save was accepted
 * (UX-176). It lives outside every draft record, scoped to actor (`scope`),
 * organization, warehouse and batch; the batch route claims it once.
 */
type SaveNotice = {
  readonly requestId: string;
  readonly revision: number;
  readonly expiresAt: number;
};
const SAVE_NOTICE_TTL_MS = 60_000;
const saveNoticeKey = (
  scope: string,
  organizationId: string,
  warehouseId: string,
  batchId: string,
) => `fg-packing-saved:${scope}:${organizationId}:${warehouseId}:${batchId}`;
const isSaveNotice = (value: unknown): value is SaveNotice =>
  typeof value === "object" &&
  value !== null &&
  "requestId" in value &&
  typeof value.requestId === "string" &&
  /^[0-9a-f-]{36}$/.test(value.requestId) &&
  "revision" in value &&
  Number.isSafeInteger(value.revision) &&
  "expiresAt" in value &&
  typeof value.expiresAt === "number";
/** Read and remove in one step: a notice that cannot be removed is not shown. */
function claimSaveNotice(key: string): SaveNotice | null {
  const notice = sessionPreferences.read(
    key,
    (value) => (isSaveNotice(value) ? value : null),
    null,
  );
  return sessionPreferences.remove(key) ? notice : null;
}
const optionalNumber = (value: string) =>
  value.trim() ? Number(value) : undefined;

export function PackingScreen({
  productId,
  batchId,
  draftToken,
  requestedWarehouseId,
}: {
  productId?: string;
  batchId?: string;
  draftToken?: string | undefined;
  requestedWarehouseId?: string | undefined;
}) {
  const { t } = useFGText();
  const root = useFGCrumb();
  const scope = useDraftKey("fg-batch-packing");
  if (!scope) return <Loading />;
  return (
    <ScopedWarehouseGate
      requestedWarehouseId={requestedWarehouseId}
      unavailableHeader={
        <Heading
          title={t("copy.prepare-packages")}
          breadcrumbs={
            productId
              ? [
                  root,
                  {
                    label: t("copy.finished-good-details"),
                    href: productPath(productId),
                  },
                ]
              : [root]
          }
          backFallbackHref={productId ? productPath(productId) : FG_PATH}
        />
      }
    >
      {({ warehouseId, scopedWarehouseId }) => (
        <PackingWarehouseView
          scope={scope}
          warehouseId={warehouseId}
          {...(productId ? { productId } : {})}
          {...(batchId ? { batchId } : {})}
          {...(draftToken ? { draftToken } : {})}
          {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
        />
      )}
    </ScopedWarehouseGate>
  );
}

function PackingWarehouseView({
  scope,
  warehouseId,
  productId,
  batchId,
  draftToken,
  scopedWarehouseId,
}: {
  scope: string;
  warehouseId: string;
  productId?: string;
  batchId?: string;
  draftToken?: string | undefined;
  scopedWarehouseId?: string;
}) {
  return (
    <>
      {batchId ? (
        <BatchLoader
          key={`${scope}:${warehouseId}:${batchId}`}
          scope={scope}
          warehouseId={warehouseId}
          {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
          batchId={batchId}
        />
      ) : productId ? (
        <ProductLoader
          key={`${scope}:${warehouseId}:${productId}:${draftToken ?? ""}`}
          scope={scope}
          warehouseId={warehouseId}
          {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
          productId={productId}
          draftToken={draftToken}
        />
      ) : (
        <Missing />
      )}
    </>
  );
}

function ProductLoader({
  scope,
  warehouseId,
  scopedWarehouseId,
  productId,
  draftToken,
}: {
  scope: string;
  warehouseId: string;
  scopedWarehouseId?: string;
  productId: string;
  draftToken?: string | undefined;
}) {
  const result = useQuery(fgRefs.getProduct, { warehouseId, productId });
  if (!result) return <Loading />;
  if (!result.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: result.requestId }}
      />
    );
  if (!result.value) return <Missing />;
  return (
    <PackingForm
      scope={scope}
      warehouseId={warehouseId}
      {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
      product={result.value}
      draftToken={draftToken}
    />
  );
}
function BatchLoader({
  scope,
  warehouseId,
  scopedWarehouseId,
  batchId,
}: {
  scope: string;
  warehouseId: string;
  scopedWarehouseId?: string;
  batchId: string;
}) {
  const result = useQuery(fgRefs.getBatch, { warehouseId, batchId });
  if (!result) return <Loading />;
  if (!result.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: result.requestId }}
      />
    );
  if (!result.value) return <Missing />;
  const { batch, product, editable, blockedReason, units } = result.value;
  return (
    <PackingForm
      scope={scope}
      warehouseId={warehouseId}
      {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
      product={product}
      batch={batch}
      batchEditable={editable}
      blockedReason={blockedReason}
      units={units as readonly BatchUnit[] | undefined}
    />
  );
}
function PackingForm({
  scope,
  warehouseId,
  scopedWarehouseId,
  product,
  batch,
  batchEditable = true,
  blockedReason,
  units,
  draftToken,
}: {
  scope: string;
  warehouseId: string;
  scopedWarehouseId?: string;
  product: Product;
  batch?: Batch;
  batchEditable?: boolean;
  blockedReason?: string | undefined;
  units?: readonly BatchUnit[] | undefined;
  draftToken?: string | undefined;
}) {
  const { t, tr, locale } = useFGText();
  const crumbs = [
    useFGCrumb(),
    { label: product.name, href: productPath(product._id, scopedWarehouseId) },
  ];
  const writeError = useTranslations("WriteError");
  const router = useRouter();
  const canManage = useCanManage();
  // Unit pages (measure, place) read the shared selection. A link bound to
  // that same warehouse keeps them; only a different warehouse withholds them.
  const { selectedWarehouseId } = useWorkspace();
  const crossWarehouse = warehouseId !== selectedWarehouseId;
  const target = `${warehouseId}:${batch ? `batch:${batch._id}` : `new:${product._id}${draftToken ? `:${draftToken}` : ""}`}`;
  const key = `${scope}:${target}`;
  // useOperation adds the actor itself, matching `key`.
  const op = useOperation(`fg-batch-packing:${target}`);
  const saveBatchDraft = useMutation(fgRefs.saveBatchDraft);
  const commitBatch = useMutation(fgRefs.commitBatch);
  const repackAvailable = useMutation(batchManagementRefs.repackAvailable);
  const latestDraft = () => initialDraft(product, batch, units);
  const lockedUnits = units?.filter((unit) => !unit.editable).length ?? 0;
  const [draft, setDraft] = useState(() =>
    canManage ? readDraft(key, latestDraft(), product._id) : latestDraft(),
  );
  const completedBatchResult = useQuery(
    fgRefs.getBatch,
    !batch && draft.completed && draft.batchId
      ? { warehouseId, batchId: draft.batchId }
      : "skip",
  );
  const currentBatch =
    batch ??
    (completedBatchResult?.ok ? completedBatchResult.value?.batch : undefined);
  const completionStale = Boolean(
    draft.completed &&
    currentBatch &&
    currentBatch.revision > (draft.revision ?? 0),
  );
  const [localError, setLocalError] = useState("");
  const [storageWarning, setStorageWarning] = useState(false);
  const [savedRevision, setSavedRevision] = useState<number>();
  // Which command owns `op.error`: only a save's answer belongs to its receipt.
  const [sentKind, setSentKind] = useState<"save" | "commit" | "repack">();
  const organizationId = useWorkspace().organization?.id;
  const noticeKey =
    batch && organizationId
      ? saveNoticeKey(scope, organizationId, warehouseId, batch._id)
      : null;
  // The batch route claims a new batch's save notice once, and shows it only
  // for this exact accepted revision with no later command or live revision.
  useEffect(() => {
    if (!noticeKey || !batch) return;
    const notice = claimSaveNotice(noticeKey);
    const now = Date.now();
    if (
      notice &&
      notice.expiresAt > now &&
      notice.expiresAt <= now + SAVE_NOTICE_TTL_MS &&
      notice.revision === draft.revision &&
      batch.revision <= notice.revision &&
      !draft.pending &&
      !draft.repackPending &&
      !draft.reapplied &&
      !draft.completed
    )
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the one-time session notice is claimed after commit, so a second mount cannot show it too
      setSavedRevision(notice.revision);
  }, [noticeKey, batch, draft]);
  const [merged, setMerged] = useState<"applied" | "loaded" | false>(false);
  const mergedStatus = useRef<HTMLParagraphElement>(null);
  // Move focus to a stable status after the review is replaced by the form.
  useEffect(() => {
    if (merged) mergedStatus.current?.focus();
  }, [merged]);
  const [review, setReview] = useState(false);
  const reviewCompletion = useRef<DialogCompletionHandle>(null);
  const [reapply, setReapply] = useState(false);
  const reapplyLabels = useQuery(
    batchManagementRefs.replacementLabels,
    draft.reapplied
      ? { warehouseId, receiptId: draft.reapplied.receiptId }
      : "skip",
  );
  const reapplyCompletion = useRef<DialogCompletionHandle>(null);
  const [copyTargets, setCopyTargets] = useState<string[]>([]);
  const [undoDraft, setUndoDraft] = useState<Draft | null>(null);
  const replacementLabels = useQuery(
    batchManagementRefs.replacementLabels,
    draft.completed && draft.batchId && draft.revision && draft.revision > 1
      ? { warehouseId, batchId: draft.batchId, revision: draft.revision }
      : "skip",
  );
  useNavigationDraft({
    dirty: storageWarning && !draft.completed,
    pending: op.busy,
    discard: () => {
      setDraft(latestDraft());
      setStorageWarning(false);
      drafts.remove(key);
    },
  });
  const noun =
    draft.storageFormat === "PALLET"
      ? t("copy.pallet")
      : draft.storageFormat === "BOX"
        ? t("copy.box")
        : t("copy.storage-unit");
  const plural =
    draft.storageFormat === "PALLET"
      ? t("copy.pallets")
      : draft.storageFormat === "BOX"
        ? t("copy.boxes")
        : t("copy.storage-units");
  const rowName = (i: number) => `${noun} ${i + 1}`;
  // A row deliberately without fullness does not match any preset.
  const presetActive = (value: string) =>
    draft.groupFill === value &&
    draft.rows.every((r) =>
      r.fillPercent ? r.fillPercent === value : !r.noFill,
    );
  const selected =
    draft.rows.find((r) => r.id === draft.selected) ?? draft.rows[0];
  const effectiveRows = draft.rows.map((row) =>
    effectiveRow(row, draft.simplePacking, draft.groupFill),
  );
  const packages = effectiveRows.map(packageDraft);
  const issue = validatePacking(
    Number(draft.total),
    effectiveRows.map(packedUnit),
    product.unit,
    draft.simplePacking ? "SIMPLE" : "GEOMETRIC",
  );
  const preview =
    draft.mode === "CAPACITY"
      ? splitPackages(Number(draft.total), Number(draft.capacity), product.unit)
      : draft.mode === "EQUAL"
        ? splitEqually(Number(draft.total), Number(draft.count), product.unit)
        : draft.rows.map((r) => Number(r.quantity));
  const totalMinor = quantityToMinor(Number(draft.total), product.unit);
  const values = draft.rows.map((r) =>
    quantityToMinor(Number(r.quantity), product.unit),
  );
  const allocatedMinor = values.every((v) => v !== null)
    ? values.reduce<number>((a, v) => a + (v ?? 0), 0)
    : null;
  const remaining =
    totalMinor !== null && allocatedMinor !== null
      ? (totalMinor - allocatedMinor) / 1000
      : null;
  const live = Boolean(
    batch &&
    !draft.pending &&
    !draft.repackPending &&
    !draft.reapplied &&
    !draft.completed,
  );
  // A newer saved revision needs review; a live query still behind this
  // draft's own accepted write only waits: it must never be applied backward.
  const newer = Boolean(
    live && batch && batch.revision > (draft.revision ?? 0),
  );
  const behind = Boolean(
    live &&
    batch &&
    draft.revision !== undefined &&
    batch.revision < draft.revision,
  );
  const stale = newer || behind;
  const editable =
    canManage &&
    product.status === "ACTIVE" &&
    batchEditable &&
    !op.busy &&
    !draft.pending &&
    !draft.repackPending &&
    !draft.reapplied &&
    !stale;
  const dimensionLabel = (field: "length" | "width" | "height") =>
    `${field === "length" ? t("copy.length") : field === "width" ? t("copy.width") : t("copy.height")} (${draft.displayUnit === "m" ? t("copy.m") : t("copy.cm")})`;
  const issueText = resolveWriteError(issue, writeError, "packing");
  function persist(next: Draft, required = false) {
    // Undo never restores a draft from before an accepted or loaded revision.
    if (next.revision !== draft.revision) setUndoDraft(null);
    else if (
      !next.completed &&
      draft.rows.some(
        (row) =>
          (row.length || row.width || row.height || row.weight) &&
          !next.rows.some((replacement) => replacement.id === row.id),
      )
    )
      setUndoDraft(draft);
    const persisted = drafts.write(key, next);
    setStorageWarning(!persisted);
    if (!persisted && required) return false;
    setDraft(next);
    setSavedRevision(undefined);
    setMerged(false);
    return true;
  }
  function revise(changes: Partial<Draft>) {
    const next = { ...draft, ...changes };
    if (next.mode === "MANUAL") {
      persist({ ...next, splitPending: false });
      return;
    }
    const q =
      next.mode === "CAPACITY"
        ? splitPackages(Number(next.total), Number(next.capacity), product.unit)
        : splitEqually(Number(next.total), Number(next.count), product.unit);
    const changed =
      q.length !== next.rows.length ||
      q.some((n, i) => n !== Number(next.rows[i]?.quantity));
    if (!next.customized && q.length) {
      const rows = q.map((n) => newRow(String(n)));
      persist({
        ...next,
        rows,
        selected: rows[0]?.id ?? "",
        splitPending: false,
      });
    } else persist({ ...next, splitPending: changed });
  }
  function updateRow(id: string, changes: Partial<Row>) {
    if (!editable) return;
    setLocalError("");
    persist({
      ...draft,
      customized: true,
      ...("quantity" in changes
        ? { mode: "MANUAL" as const, splitPending: false }
        : {}),
      rows: draft.rows.map((r) =>
        r.id === id ? updatePackingRow(r, changes) : r,
      ),
    });
  }
  function applySplit() {
    if (!preview.length) return;
    const rows = preview.map((q) => newRow(String(q)));
    persist({
      ...draft,
      rows,
      selected: rows[0]?.id ?? "",
      splitPending: false,
      customized: false,
    });
    setCopyTargets([]);
  }
  function mergeReview(latest: Batch) {
    const remoteDraft = initialDraft(product, latest, units);
    const remote = remoteDraft.base!;
    const local = packingSnapshot(draft);
    const merge = mergePacking(draft.base, local, remote);
    if (latest.status === "CREATED") {
      // A created batch's total is locked by the server: never offer to keep it.
      merge.kept = merge.kept.filter((key) => key !== "total");
      merge.conflicts = merge.conflicts.filter((key) => key !== "total");
      if (local.total !== remote.total && !merge.updated.includes("total"))
        merge.updated.unshift("total");
    }
    return { merge, local, remote, remoteDraft };
  }
  // Computed once per render; every displayed row reads these snapshots.
  const comparison = newer && batch ? mergeReview(batch) : null;
  // A locked created batch: which edited units may still be saved alone.
  const latestBase =
    batch?.status === "CREATED" && !batchEditable && live && !behind
      ? (comparison?.remote ?? initialDraft(product, batch, units).base)
      : undefined;
  const localSnapshot = latestBase ? packingSnapshot(draft) : undefined;
  const plan =
    latestBase && localSnapshot
      ? reapplyPlan(
          draft.base,
          localSnapshot,
          latestBase,
          (id) => units?.find((unit) => unit._id === id)?.editable === true,
          product.unit,
        )
      : null;
  const edited =
    latestBase && localSnapshot
      ? mergePacking(undefined, localSnapshot, latestBase).conflicts.length > 0
      : false;
  const formatLabel = (format: Format) =>
    format === "PALLET"
      ? t("copy.pallet-4bb673")
      : format === "BOX"
        ? t("copy.box-529a37")
        : t("copy.other-storage-unit");
  const modeLabel = (mode: Mode) =>
    mode === "CAPACITY"
      ? t("copy.by-quantity-per-unit")
      : mode === "EQUAL"
        ? t("copy.split-equally")
        : t("copy.manual");
  const unitCode = (id: string | undefined) =>
    id ? units?.find((unit) => unit._id === id)?.code : undefined;
  const unitText = (unit: PackageDraft | undefined) =>
    unit
      ? [
          `${unit.quantity ?? "—"} ${product.unit}`,
          [unit.lengthMm, unit.widthMm, unit.heightMm].some(
            (v) => v !== undefined,
          )
            ? `${[unit.lengthMm, unit.widthMm, unit.heightMm].map((v) => (v === undefined ? "—" : v / 1000)).join(" × ")} ${t("copy.m")}`
            : "",
          unit.weightKg === undefined
            ? ""
            : `${unit.weightKg} ${tr("kg", "กก.")}`,
          unit.fillPercent === undefined ? "" : `${unit.fillPercent}%`,
          unit.dimensionsChecked ? t("copy.checked") : t("copy.needs-checking"),
        ]
          .filter(Boolean)
          .join(" · ")
      : "—";
  /** Every unit in full, labelled with its physical unit code when proven. */
  const unitLines = (snapshot: PackingSnapshot) =>
    snapshot.packages.map((unit, i) => {
      const code = unitCode(snapshot.unitIds?.[i]);
      return `${rowName(i)}${code ? ` (${code})` : ""}: ${unitText(unit)}`;
    });
  function snapshotValue(snapshot: PackingSnapshot, key: PackingMergeKey) {
    if (key === "packages")
      return [
        `${snapshot.packages.length} ${plural}`,
        ...unitLines(snapshot),
      ].join("\n");
    if (key.startsWith("unit:")) {
      const i = snapshot.unitIds?.indexOf(key.slice(5)) ?? -1;
      return i < 0 ? "—" : unitText(snapshot.packages[i]);
    }
    const field = key as (typeof PACKING_MERGE_FIELDS)[number];
    const value = snapshot[field];
    if (field === "storageFormat") return formatLabel(snapshot.storageFormat);
    if (field === "mode")
      return [
        modeLabel(snapshot.mode),
        snapshot.mode === "CAPACITY" && snapshot.capacity
          ? `${snapshot.capacity} ${product.unit}`
          : snapshot.mode === "EQUAL"
            ? snapshot.count
            : "",
      ]
        .filter(Boolean)
        .join(" · ");
    if (field === "simplePacking")
      return value
        ? t("copy.simple-packing")
        : t("copy.exact-measurements-optional");
    if (field === "sameSize") return value ? t("copy.yes") : t("copy.no");
    if (field === "total")
      return value === "" ? "—" : `${String(value)} ${product.unit}`;
    return value === "" ? "—" : String(value);
  }
  function changeLabel(key: PackingMergeKey) {
    if (key === "packages") return t("copy.packing-summary");
    if (key.startsWith("unit:")) {
      const id = key.slice(5);
      const i = comparison?.remote.unitIds?.indexOf(id) ?? -1;
      const code = unitCode(id);
      return `${i < 0 ? noun : rowName(i)}${code ? ` (${code})` : ""}`;
    }
    return {
      total: t("copy.batch-total-quantity"),
      storageFormat: t("copy.packing-format"),
      lot: t("copy.batch-lot-optional"),
      mode: t("copy.split-method"),
      simplePacking: t("copy.preparation-mode"),
      sameSize: t("copy.are-all-packages-pallets-a-similar-size"),
    }[key as (typeof PACKING_MERGE_FIELDS)[number]];
  }
  function describeChange(key: PackingMergeKey) {
    return {
      key,
      label: changeLabel(key),
      local: comparison ? snapshotValue(comparison.local, key) : "—",
      remote: comparison ? snapshotValue(comparison.remote, key) : "—",
    };
  }
  function reapplyUnits(entries: readonly { unitId: string; index: number }[]) {
    return entries.map(({ unitId, index }): ReapplyUnit => {
      const code = unitCode(unitId);
      const i = localSnapshot?.unitIds?.indexOf(unitId) ?? -1;
      return {
        unitId,
        label: `${rowName(index)}${code ? ` (${code})` : ""}`,
        before: unitText(latestBase?.packages[index]),
        after: unitText(i < 0 ? undefined : localSnapshot?.packages[i]),
      };
    });
  }
  /**
   * Write only the eligible units through the existing partial repack. The
   * exact payload is kept before sending, so a lost response retries it with
   * the same request ID and the server replays its immutable receipt.
   */
  async function sendRepack() {
    if (!canManage || op.busy || !batch) return;
    let pending = draft.repackPending;
    if (!pending) {
      if (!plan?.ready) return;
      pending = {
        payload: repackPayload(
          plan,
          batch._id,
          batch.revision,
          crypto.randomUUID(),
        ),
        keep: draft.rows.filter((row) =>
          plan.locked.some((entry) => entry.unitId === row.unitId),
        ),
      };
      if (!persist({ ...draft, repackPending: pending }, true)) {
        setLocalError(
          t(
            "copy.enable-browser-storage-before-saving-so-retries-cannot-create-duplicates",
          ),
        );
        return;
      }
    }
    const sent = pending;
    setSentKind("repack");
    await op.run(
      () => repackAvailable({ ...sent.payload, warehouseId }),
      (outcome) => {
        if (!outcome.ok || !outcome.value.written) {
          // A definite refusal releases its recovery; a denial keeps it.
          if (outcome.ok) persist({ ...draft, repackPending: undefined });
          written(outcome);
          return;
        }
        const receiptId = written(outcome);
        op.clearRequests();
        op.complete(() => {
          const finish = () => {
            setReapply(false);
            setLocalError("");
            persist({
              ...draft,
              repackPending: undefined,
              reapplied: {
                // The partial repack writes exactly the next revision.
                revision: sent.payload.expectedRevision + 1,
                receiptId,
                keep: sent.keep,
              },
            });
          };
          if (reapply) reapplyCompletion.current?.complete(finish);
          else finish();
        });
      },
    );
  }
  /** Rebuild on the saved result, carrying locked units' edits by unit ID. */
  function continueReapplied() {
    if (!batch || !draft.reapplied) return;
    const latest = latestDraft();
    const { keep, revision: receiptRevision } = draft.reapplied;
    const rows = latest.rows.map((row) => {
      const kept = keep.find((k) => k.unitId && k.unitId === row.unitId);
      return kept ? { ...kept, id: row.id } : row;
    });
    // Edits for units the saved version no longer has stay, unmatched.
    const orphans = keep
      .filter((k) => !latest.rows.some((row) => row.unitId === k.unitId))
      .map(({ unitId: _gone, ...row }) => row);
    const proven =
      batch.revision === receiptRevision && Boolean(latest.base?.unitIds);
    const next: Draft = {
      ...latest,
      rows: [...rows, ...orphans],
      customized: true,
      ...(keep.length ? { mode: "MANUAL" as const } : {}),
    };
    if (keep.length && !proven) {
      // The receipt's revision is no longer the live one (or its units are
      // unproven), so no common baseline holds for the kept edits. Record
      // them against the revision they were made at, with no baseline: the
      // live batch is then newer, and every difference needs an explicit
      // review before any ordinary write. This survives refresh and rollback.
      delete next.base;
      next.revision = receiptRevision - 1;
    }
    if (persist(next)) setMerged("loaded");
  }
  /** Exportable copy of the unsaved work, so Load latest never loses it silently. */
  function unsavedSummary(local: PackingSnapshot) {
    return [
      `${product.sku} · ${product.name}`,
      ...PACKING_MERGE_FIELDS.map(
        (field) => `${changeLabel(field)}: ${snapshotValue(local, field)}`,
      ),
      ...unitLines(local),
    ].join("\n");
  }
  /**
   * Rebuild the draft on the authoritative revision. Only the local draft
   * changes; the normal write then rechecks revision, locks and totals.
   */
  function applyMerge(
    latest: Batch,
    choices: Partial<Record<PackingMergeKey, PackingMergeChoice>>,
  ) {
    if (!batchEditable || !comparison) return;
    const { merge, remote, remoteDraft } = comparison;
    const listed = (key: PackingMergeKey) =>
      merge.kept.includes(key) ||
      merge.updated.includes(key) ||
      merge.conflicts.includes(key);
    const take = (key: PackingMergeKey): PackingMergeChoice =>
      merge.updated.includes(key)
        ? "remote"
        : merge.conflicts.includes(key)
          ? (choices[key] ?? "remote")
          : "local";
    if (merge.conflicts.some((key) => !choices[key])) return;
    const next: Draft = {
      ...draft,
      revision: latest.revision,
      base: remote,
      customized: true,
    };
    for (const field of PACKING_MERGE_FIELDS)
      if (take(field) === "remote")
        Object.assign(
          next,
          field === "mode"
            ? {
                mode: remoteDraft.mode,
                capacity: remoteDraft.capacity,
                count: remoteDraft.count,
              }
            : { [field]: remoteDraft[field] },
        );
    // A confirmation only holds for the format it was measured in.
    const confirmed = (row: Row, format: Format) =>
      next.storageFormat === format ? row : { ...row, checked: false };
    const saved = (i: number) => {
      const row = remoteDraft.rows[i]!;
      // A chosen saved unit without fullness stays without it: the local
      // group value is not a saved value and must not fill it in.
      return confirmed(
        next.simplePacking && row.fillPercent === undefined
          ? { ...row, noFill: true as const }
          : row,
        latest.storageFormat,
      );
    };
    const mine = (row: Row): Row => {
      // A kept row never claims a physical unit the saved version no longer has.
      if (row.unitId && !remote.unitIds?.includes(row.unitId)) {
        const { unitId: _retired, ...rest } = row;
        return confirmed(rest, draft.storageFormat);
      }
      return confirmed(row, draft.storageFormat);
    };
    const unitIds = remote.unitIds ?? [];
    const listedUnits = unitIds.some((id) => listed(`unit:${id}`));
    const rows = listedUnits
      ? // Proven identity: each saved unit is matched by its ID, in saved order.
        unitIds.map((id, i) => {
          const row = draft.rows.find((r) => r.unitId === id);
          return take(`unit:${id}`) === "local" && row ? mine(row) : saved(i);
        })
      : take("packages") === "remote"
        ? remoteDraft.rows.map((_, i) => saved(i))
        : draft.rows.map(mine);
    const q =
      next.mode === "CAPACITY"
        ? splitPackages(Number(next.total), Number(next.capacity), product.unit)
        : next.mode === "EQUAL"
          ? splitEqually(Number(next.total), Number(next.count), product.unit)
          : null;
    next.rows = rows;
    if (take("packages") === "remote" && !listedUnits) {
      // The whole saved sequence replaced the local one: its group value no
      // longer describes these rows, so take the saved one.
      next.groupFill = remoteDraft.groupFill;
    }
    next.selected = rows.some((r) => r.id === draft.selected)
      ? draft.selected
      : (rows[0]?.id ?? "");
    next.splitPending = Boolean(
      q &&
      (q.length !== rows.length ||
        q.some((n, i) => n !== Number(rows[i]?.quantity))),
    );
    if (persist(next)) setMerged("applied");
  }
  function payload(): Payload {
    const totalQuantity = optionalNumber(draft.total),
      capacity = optionalNumber(draft.capacity),
      unitCount = optionalNumber(draft.count);
    return {
      simplePacking: draft.simplePacking,
      sameSize: draft.sameSize,
      productId: product._id,
      ...(draft.batchId
        ? { batchId: draft.batchId, expectedRevision: draft.revision! }
        : {}),
      ...(totalQuantity === undefined ? {} : { totalQuantity }),
      storageFormat: draft.storageFormat,
      ...(draft.lot.trim() ? { lot: draft.lot.trim() } : {}),
      splitMode: draft.mode,
      ...(draft.mode === "CAPACITY" && capacity !== undefined
        ? { capacity }
        : {}),
      ...(draft.mode === "EQUAL" && unitCount !== undefined
        ? { unitCount }
        : {}),
      packages,
      requestId: crypto.randomUUID(),
    };
  }
  async function send(kind: "save" | "commit") {
    if (!canManage || op.busy || (!draft.pending && !editable)) return;
    if (!draft.pending && kind === "commit" && (issue || draft.splitPending)) {
      setLocalError(issueText || t("copy.apply-the-new-split-first"));
      return;
    }
    const pending = draft.pending ?? { kind, payload: payload() };
    if (!draft.pending && !persist({ ...draft, pending }, true)) {
      setLocalError(
        t(
          "copy.enable-browser-storage-before-saving-so-retries-cannot-create-duplicates",
        ),
      );
      return;
    }
    setSentKind(pending.kind);
    await op.run(
      // Effect-free: a transport failure rejects here and keeps `pending`
      // for an exact retry; every resolved answer (written, refused or
      // denied) is handled below, only while this workflow is still current.
      () =>
        (pending.kind === "save" ? saveBatchDraft : commitBatch)({
          ...pending.payload,
          warehouseId,
        }),
      (outcome) => {
        if (!outcome.ok || !outcome.value.written) {
          // A definite refusal releases its recovery; a denial keeps it.
          if (outcome.ok) persist({ ...draft, pending: undefined });
          // Throws: the operation records its code and describes the error.
          written(outcome);
          return;
        }
        const result = outcome.value;
        op.clearRequests();
        op.complete(() => {
          const finish = () => {
            setReview(false);
            const next: Draft = {
              ...draft,
              pending: undefined,
              batchId: result.batchId,
              revision: result.revision,
              // The exact payload the server accepted is the common baseline.
              base: savedSnapshot(
                pending.payload,
                result.revision,
                pending.kind === "commit" ? result.palletIds : undefined,
              ),
              ...(pending.kind === "commit"
                ? { completed: result.palletIds }
                : {}),
            };
            persist(next);
            if (pending.kind === "save") setSavedRevision(result.revision);
            setLocalError("");
            if (!batch && pending.kind === "save") {
              const destination = `${scope}:${warehouseId}:batch:${result.batchId}`;
              // An existing batch draft means this answer was already handled
              // (a replay or another tab) and may hold newer edits: keep it.
              if (
                (!drafts.has(destination) &&
                  !drafts.write(destination, next)) ||
                !drafts.remove(key)
              )
                setStorageWarning(true);
              if (organizationId)
                sessionPreferences.write(
                  saveNoticeKey(
                    scope,
                    organizationId,
                    warehouseId,
                    result.batchId,
                  ),
                  {
                    requestId: pending.payload.requestId,
                    revision: result.revision,
                    expiresAt: Date.now() + SAVE_NOTICE_TTL_MS,
                  } satisfies SaveNotice,
                );
              completeTask(
                batchPath(result.batchId, scopedWarehouseId),
                router.replace,
              );
            }
          };
          // Keep the review mounted until its owner consumes the entry. A
          // pending-write Back buffer must settle before the receipt replaces it.
          if (review) reviewCompletion.current?.complete(finish);
          else finish();
        });
      },
    );
  }
  // The shared receipt (UX-176) only presents this form's own outcome. The
  // persisted `draft.pending` command, its exact retry and completion stay here.
  // A stored commit keeps its own recovery notice; it is never a Save draft.
  const retryPending =
    draft.pending?.kind === "save" ? draft.pending : undefined;
  // Commit and repack answers keep their own error presentation.
  const saveOwned =
    retryPending !== undefined || (!draft.pending && sentKind === "save");
  const saveReceipt: WriteReceiptView | null = retryPending
    ? op.busy
      ? { kind: "pending", title: t("copy.saving") }
      : {
          kind: op.errorCode === "ACCESS_DENIED" ? "denied" : "uncertain",
          title: op.error || t("copy.checking-the-previous-save"),
          body: t(
            "copy.retry-the-same-request-to-recover-the-result-safely-do-not-start-a-new-b",
          ),
          action: (
            <Button onClick={() => void send(retryPending.kind)}>
              {t("copy.retry-saved-request")}
            </Button>
          ),
        }
    : saveOwned && op.error && !localError
      ? { kind: "refused", title: op.error }
      : savedRevision !== undefined &&
          (currentBatch?.revision ?? 0) <= savedRevision
        ? {
            kind: "saved",
            title: t("copy.draft-saved-no-storage-units-have-been-created"),
          }
        : null;
  if (!canManage)
    return (
      <>
        <Heading
          title={t("copy.packing-and-dimensions")}
          breadcrumbs={crumbs}
        />
        <ViewOnlyNotice />
      </>
    );
  if (draft.recoveryBlocked)
    return (
      <>
        <Heading
          title={t("copy.saved-batch-needs-recovery")}
          breadcrumbs={crumbs}
        />
        <Notice
          tone="warning"
          title={t("copy.check-existing-batches-before-starting-again")}
        />
        <Button asChild>
          <Link href={productPath(product._id, scopedWarehouseId)}>
            {t("copy.review-product-batches")}
          </Link>
        </Button>
      </>
    );
  if (
    draft.completed &&
    ((!batch && draft.batchId && completedBatchResult === undefined) ||
      (currentBatch && currentBatch.revision < (draft.revision ?? 0)))
  )
    return <Loading />;
  if (draft.completed && !currentBatch) return <Missing />;
  if (completionStale)
    return (
      <>
        <Heading
          breadcrumbs={crumbs}
          title={t("copy.this-batch-has-changed")}
          description={`${product.sku} · ${product.name}`}
        />
        <Notice
          tone="warning"
          title={t("copy.a-newer-packing-revision-is-available")}
          body={t(
            "copy.the-previous-result-is-part-of-history-load-the-latest-batch-before-choo",
          )}
          action={
            <Button
              onClick={() => {
                if (batch) persist(latestDraft());
                else if (currentBatch)
                  router.push(batchPath(currentBatch._id, scopedWarehouseId));
              }}
            >
              {t("copy.load-latest-batch")}
            </Button>
          }
        />
      </>
    );
  if (draft.reapplied && batch)
    return (
      <>
        <Heading
          breadcrumbs={crumbs}
          title={t("copy.available-units-saved")}
          description={`${product.sku} · ${product.name}`}
        />
        {batch.revision > draft.reapplied.revision ? (
          // The receipt's labels may already be retired: guide to the current
          // batch instead, and review it before printing anything.
          <Notice
            tone="warning"
            title={t("copy.this-batch-changed-again-after-your-save")}
            body={t("copy.packing-review-superseded-labels")}
            action={
              <Button onClick={continueReapplied}>
                {t("copy.continue-with-the-saved-batch")}
              </Button>
            }
          />
        ) : batch.revision < draft.reapplied.revision ? (
          <Notice
            tone="neutral"
            title={t("copy.waiting-for-the-saved-version-to-load")}
          />
        ) : (
          <Notice
            tone="success"
            title={t("copy.available-units-saved")}
            body={t("copy.packing-attach-replacement-labels")}
            action={
              <Button onClick={continueReapplied}>
                {t("copy.continue-with-the-saved-batch")}
              </Button>
            }
          />
        )}
        {batch.revision === draft.reapplied.revision &&
          reapplyLabels?.ok &&
          reapplyLabels.value && (
            <section className={`${panel} space-y-2 text-sm`}>
              <h2 className="font-semibold">{t("copy.new-labels")}</h2>
              <ul className="flex flex-wrap gap-3">
                {reapplyLabels.value.replacements.map(
                  (unit: { id: string; code: string; quantity: number }) => (
                    <li key={unit.id}>
                      {/* The unit page reads the active warehouse only. */}
                      {crossWarehouse ? (
                        unit.code
                      ) : (
                        <Link
                          className="text-link underline"
                          href={palletPath(unit.id)}
                        >
                          {unit.code}
                        </Link>
                      )}{" "}
                      · {unit.quantity} {product.unit}
                    </li>
                  ),
                )}
              </ul>
              <Link
                className="text-link underline"
                href={batchLabelsPath(batch._id, scopedWarehouseId)}
              >
                {t("copy.batch-labels-print-all")}
              </Link>
            </section>
          )}
      </>
    );
  if (draft.completed)
    return (
      <>
        <Heading
          breadcrumbs={crumbs}
          title={t("copy.storage-units-created")}
          description={`${product.sku} · ${product.name}`}
        />
        <IntakeStages stage="labels" simplePacking={draft.simplePacking} />
        <PackingCompletion
          summary={`${draft.total} ${product.unit} · ${draft.completed.length} ${plural}`}
          {...(draft.batchId ? { batchId: draft.batchId } : {})}
          {...(draft.batchId
            ? {
                labelSheetHref: batchLabelsPath(
                  draft.batchId,
                  scopedWarehouseId,
                ),
              }
            : {})}
          simplePacking={draft.simplePacking}
          canContinue={!crossWarehouse}
          units={draft.completed.map((id, i) => ({
            id,
            href: draft.simplePacking ? palletPath(id) : storagePath(id),
            label: `${draft.simplePacking ? t("copy.view-package-label") : t("copy.find-storage-eaab68")} · ${rowName(i)}`,
          }))}
          {...(replacementLabels?.ok && replacementLabels.value
            ? { labelMap: replacementLabels.value }
            : {})}
          productHref={productPath(product._id, scopedWarehouseId)}
          onReviewBatch={() => {
            if (batch) persist(latestDraft());
            else if (draft.batchId)
              router.push(batchPath(draft.batchId, scopedWarehouseId));
          }}
          onPrepareAnother={() => {
            const blank = initialDraft(product);
            if (!batch) persist(blank);
            else {
              if (
                !drafts.write(
                  `${scope}:${warehouseId}:new:${product._id}`,
                  blank,
                )
              ) {
                setStorageWarning(true);
                return;
              }
              router.push(
                productPackingPath(
                  product._id,
                  scopedWarehouseId ? { warehouseId: scopedWarehouseId } : {},
                ),
              );
            }
          }}
        />
      </>
    );
  return (
    <>
      <Heading
        title={
          batch?.status === "CREATED"
            ? t("copy.edit-batch-packing")
            : t("copy.prepare-packages")
        }
        description={`${product.sku} · ${product.name} · ${product.unit}`}
        breadcrumbs={crumbs}
      />
      <IntakeStages stage="packing" simplePacking={draft.simplePacking} />
      <div className="space-y-5">
        {!review && (
          <ErrorNotice message={localError || (saveOwned ? "" : op.error)} />
        )}
        {!review && <WriteReceipt view={saveReceipt} />}
        {product.status !== "ACTIVE" && (
          <Notice
            tone="warning"
            title={t("copy.activate-this-product-before-preparing-a-batch")}
          />
        )}
        {!batchEditable && (
          <Notice
            tone="warning"
            title={t(
              "copy.this-batch-cannot-be-repacked-while-its-units-are-reserved-moving-or-sto",
            )}
            body={
              blockedReason
                ? t(
                    "copy.finish-the-move-or-release-reservations-first-stored-units-require-a-phy",
                  )
                : ""
            }
          />
        )}
        {comparison && batch && (
          <PackingConflictReview
            key={`${draft.revision}:${batch.revision}`}
            merge={comparison.merge}
            describe={describeChange}
            legacy={!draft.base}
            eligible={batchEditable && product.status === "ACTIVE"}
            lockedUnits={lockedUnits}
            summary={unsavedSummary(comparison.local)}
            {...(batch.status === "CREATED" && !batchEditable
              ? { manageHref: productPath(product._id, scopedWarehouseId) }
              : {})}
            onApply={(choices) => applyMerge(batch, choices)}
            onLoadLatest={() => {
              if (persist(latestDraft())) setMerged("loaded");
            }}
          />
        )}
        {behind && (
          <Notice
            tone="neutral"
            title={t("copy.waiting-for-the-saved-version-to-load")}
          />
        )}
        {merged && (
          <p
            ref={mergedStatus}
            tabIndex={-1}
            role="status"
            className="text-sm text-success"
          >
            {merged === "applied"
              ? t("copy.packing-merge-applied")
              : t("copy.latest-batch-loaded")}
          </p>
        )}
        {storageWarning && (
          <Notice
            tone="warning"
            title={t("copy.local-recovery-could-not-be-saved")}
          />
        )}
        {draft.repackPending && !reapply && (
          <Notice
            tone="warning"
            title={t("copy.checking-the-previous-save")}
            body={t(
              "copy.retry-the-same-request-to-recover-the-result-safely-do-not-start-a-new-b",
            )}
            action={
              <Button
                aria-disabled={op.busy || undefined}
                aria-busy={op.busy || undefined}
                onClick={() => void sendRepack()}
              >
                {op.busy ? t("copy.saving") : t("copy.retry-saved-request")}
              </Button>
            }
          />
        )}
        {plan && edited && (
          <PackingEligibleReapply
            eligible={reapplyUnits(plan.eligible)}
            locked={reapplyUnits(plan.locked)}
            blocks={plan.blocks}
            issue={
              plan.issue
                ? resolveWriteError(plan.issue, writeError, "packing")
                : ""
            }
            ready={plan.ready && !op.busy}
            manageHref={productPath(product._id, scopedWarehouseId)}
            {...(comparison || !localSnapshot
              ? {}
              : { summary: unsavedSummary(localSnapshot) })}
            onReview={() => setReapply(true)}
          />
        )}
        {draft.pending?.kind === "commit" && !review && (
          <Notice
            tone="warning"
            title={t("copy.checking-the-previous-save")}
            body={t(
              "copy.retry-the-same-request-to-recover-the-result-safely-do-not-start-a-new-b",
            )}
            action={
              <Button
                disabled={op.busy}
                onClick={() => void send(draft.pending!.kind)}
              >
                {t("copy.retry-saved-request")}
              </Button>
            }
          />
        )}
        <fieldset disabled={!editable} className="min-w-0 space-y-5">
          <Panel className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field
              label={t("copy.batch-total-quantity")}
              value={draft.total}
              onChange={(total) => revise({ total })}
              type="number"
              min={0}
              step={quantityPrecision(product.unit) === 0 ? "1" : "0.001"}
              disabled={batch?.status === "CREATED"}
              required
            />
            <FormSelect
              label={t("copy.packing-format")}
              value={draft.storageFormat}
              onValueChange={(storageFormat) =>
                persist({
                  ...draft,
                  storageFormat: storageFormat as Format,
                  rows: draft.rows.map((r) => ({ ...r, checked: false })),
                })
              }
              options={[
                { value: "PALLET", label: t("copy.pallet-4bb673") },
                { value: "BOX", label: t("copy.box-529a37") },
                {
                  value: "OTHER",
                  label: t("copy.other-storage-unit"),
                },
              ]}
              placeholder={t("copy.pallet-4bb673")}
              emptyLabel={t("copy.no-packing-formats-available")}
            />
            <Field
              label={t("copy.batch-lot-optional")}
              value={draft.lot}
              onChange={(lot) => persist({ ...draft, lot })}
            />
            <div className="space-y-2 text-sm">
              <span>{t("copy.split-method")}</span>
              <SelectControl
                label={t("copy.split-method")}
                value={draft.mode}
                onValueChange={(mode) => revise({ mode: mode as Mode })}
                options={[
                  {
                    value: "CAPACITY",
                    label: t("copy.by-quantity-per-unit"),
                  },
                  { value: "EQUAL", label: t("copy.split-equally") },
                  { value: "MANUAL", label: t("copy.manual") },
                ]}
                placeholder={t("copy.by-quantity-per-unit")}
                emptyLabel={t("copy.no-split-methods-available")}
              />
            </div>
            {draft.mode === "CAPACITY" && (
              <Field
                label={`${t("copy.quantity-per")}${locale === "th" ? "" : " "}${noun}`}
                value={draft.capacity}
                onChange={(capacity) => revise({ capacity })}
                type="number"
                min={0}
                step={quantityPrecision(product.unit) === 0 ? "1" : "0.001"}
              />
            )}
            {draft.mode === "EQUAL" && (
              <Field
                label={t("copy.number-of-units")}
                value={draft.count}
                onChange={(count) => revise({ count })}
                type="number"
                min={1}
                max={50}
                step="1"
              />
            )}
          </Panel>
          {preview.length > 0 && (
            <p role="status" className="text-sm font-medium">
              {t("copy.packing-preview")}: {draft.total || "—"} {product.unit} →{" "}
              {preview.length} {plural} ({preview.join(" + ")})
            </p>
          )}
          {undoDraft && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-3 text-sm"
            >
              <p>
                {tr(
                  "Rows and their measurements were removed.",
                  "แถวและข้อมูลวัดถูกลบ",
                )}
              </p>
              <Button
                variant="outline"
                disabled={op.busy}
                onClick={() => {
                  persist(undoDraft);
                  setUndoDraft(null);
                }}
              >
                {tr("Undo row change", "ยกเลิกการเปลี่ยนแถว")}
              </Button>
            </div>
          )}
          {draft.splitPending && (
            <Notice
              layout="panel"
              tone="warning"
              title={t(
                "copy.review-the-new-split-before-replacing-your-entries",
              )}
              body={t(
                "copy.applying-this-split-clears-previous-measurements-measure-and-confirm-eac",
              )}
            >
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={!preview.length}
                  onClick={applySplit}
                >
                  {t("copy.apply-this-split")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    persist({ ...draft, mode: "MANUAL", splitPending: false })
                  }
                >
                  {t("copy.keep-current-entries")}
                </Button>
              </div>
            </Notice>
          )}
          <div className={`${panel} space-y-4`}>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={t("copy.preparation-mode")}
            >
              <Button
                type="button"
                variant={draft.simplePacking ? "active" : "outline"}
                aria-pressed={draft.simplePacking}
                onClick={() => persist({ ...draft, simplePacking: true })}
              >
                {t("copy.simple-packing")}
              </Button>
              <Button
                type="button"
                variant={!draft.simplePacking ? "active" : "outline"}
                aria-pressed={!draft.simplePacking}
                onClick={() => persist({ ...draft, simplePacking: false })}
              >
                {t("copy.exact-measurements-optional")}
              </Button>
            </div>
            {draft.simplePacking && (
              <>
                <p className="font-medium">
                  {t("copy.are-all-packages-pallets-a-similar-size")}
                </p>
                <div className="flex gap-2">
                  {[true, false].map((sameSize) => (
                    <Button
                      type="button"
                      key={String(sameSize)}
                      variant={
                        draft.sameSize === sameSize ? "active" : "outline"
                      }
                      aria-pressed={draft.sameSize === sameSize}
                      onClick={() => persist({ ...draft, sameSize })}
                    >
                      {sameSize ? t("copy.yes") : t("copy.no")}
                    </Button>
                  ))}
                </div>
                <p className="font-medium">{t("copy.how-full-are-they")}</p>
                <div className="flex flex-wrap gap-2">
                  {[
                    ["100", t("copy.full-100")],
                    ["75", "¾ (75%)"],
                    ["50", t("copy.half-50")],
                    ["25", "¼ (25%)"],
                  ].map(([value, label]) => (
                    <Button
                      type="button"
                      key={value}
                      aria-pressed={presetActive(value!)}
                      variant={presetActive(value!) ? "active" : "outline"}
                      onClick={() =>
                        persist({
                          ...draft,
                          groupFill: value!,
                          rows: draft.rows.map((r) => ({
                            ...r,
                            fillPercent: value!,
                          })),
                        })
                      }
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                <Field
                  label={t("copy.custom-fullness-for-all")}
                  value={draft.groupFill}
                  type="number"
                  min={1}
                  max={100}
                  step="1"
                  onChange={(groupFill) =>
                    persist({
                      ...draft,
                      groupFill,
                      rows: draft.rows.map((r) => ({
                        ...r,
                        fillPercent: groupFill,
                      })),
                    })
                  }
                />
                <p className="text-sm text-muted">
                  {t(
                    "copy.apply-one-answer-to-all-units-adjust-only-exceptions-below-no-measuremen",
                  )}
                </p>
              </>
            )}
          </div>
          {draft.simplePacking ? (
            <div className="space-y-3">
              {effectiveRows.map((row, index) => (
                <section
                  key={row.id}
                  className={`${panel} space-y-3`}
                  aria-label={rowName(index)}
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg leading-7 font-semibold">
                      {rowName(index)}
                    </h2>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`${t("copy.remove")} ${rowName(index)}`}
                      onClick={() =>
                        persist({
                          ...draft,
                          rows: draft.rows.filter((r) => r.id !== row.id),
                          mode: "MANUAL",
                          customized: true,
                          splitPending: false,
                        })
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label={`${t("copy.quantity")} · ${rowName(index)}`}
                      type="number"
                      min={0}
                      step={
                        quantityPrecision(product.unit) === 0 ? "1" : "0.001"
                      }
                      required
                      value={row.quantity}
                      onChange={(quantity) => updateRow(row.id, { quantity })}
                    />
                    <Field
                      label={`${t("copy.fullness")} · ${rowName(index)}`}
                      type="number"
                      min={1}
                      max={100}
                      step="1"
                      required={!row.noFill}
                      value={
                        row.fillPercent ?? (row.noFill ? "" : draft.groupFill)
                      }
                      onChange={(fillPercent) =>
                        updateRow(row.id, { fillPercent })
                      }
                    />
                  </div>
                </section>
              ))}
              <Button
                type="button"
                variant="outline"
                disabled={draft.rows.length >= MAX_FG_PACKAGES}
                onClick={() => {
                  const row = newRow(
                    remaining !== null && remaining > 0
                      ? String(Number(remaining.toFixed(3)))
                      : "",
                  );
                  persist({
                    ...draft,
                    rows: [...draft.rows, row],
                    selected: row.id,
                    customized: true,
                    mode: "MANUAL",
                    splitPending: false,
                  });
                }}
              >
                <Plus className="size-4" />
                {t("copy.add-unit")} ({draft.rows.length}/50)
              </Button>
            </div>
          ) : (
            <>
              <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
                <div className="min-w-0 space-y-3">
                  <div
                    className="flex flex-wrap gap-2"
                    aria-label={t("copy.select-storage-unit")}
                  >
                    {draft.rows.map((r, i) => (
                      <Button
                        type="button"
                        key={r.id}
                        variant={selected?.id === r.id ? "active" : "outline"}
                        aria-pressed={selected?.id === r.id}
                        onClick={() => persist({ ...draft, selected: r.id })}
                      >
                        {rowName(i)}
                      </Button>
                    ))}
                  </div>
                  <div className={panel}>
                    {selected &&
                    Number(selected.length) > 0 &&
                    Number(selected.width) > 0 &&
                    Number(selected.height) > 0 ? (
                      <PalletScene
                        locale={locale}
                        storageFormat={draft.storageFormat}
                        dimensions={{
                          widthMm: mm(selected.width),
                          depthMm: mm(selected.length),
                          heightMm: mm(selected.height),
                        }}
                        label={rowName(draft.rows.indexOf(selected))}
                      />
                    ) : (
                      <div className="flex min-h-24 items-center justify-center text-center text-muted md:min-h-64">
                        {t(
                          "copy.preview-only-enter-the-unit-s-actual-outer-dimensions",
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="min-w-0 space-y-3">
                  {selected ? (
                    <section
                      className={`${panel} space-y-4`}
                      aria-label={t("copy.selected-storage-unit")}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-lg leading-7 font-semibold">
                          {rowName(draft.rows.indexOf(selected))}
                        </h2>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("copy.remove-unit")}
                          onClick={() => {
                            const rows = draft.rows.filter(
                              (r) => r.id !== selected.id,
                            );
                            persist({
                              ...draft,
                              rows,
                              selected: rows[0]?.id ?? "",
                              customized: true,
                              mode: "MANUAL",
                              splitPending: false,
                            });
                          }}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                      <Field
                        label={t("copy.unit-quantity")}
                        value={selected.quantity}
                        onChange={(quantity) =>
                          updateRow(selected.id, { quantity })
                        }
                        type="number"
                        min={0}
                        step={
                          quantityPrecision(product.unit) === 0 ? "1" : "0.001"
                        }
                        required
                      />
                      <p className="text-sm text-muted">
                        {t(
                          "copy.measure-all-outer-dimensions-including-the-base-and-packaging-these-meas",
                        )}
                      </p>
                      <div
                        className="flex gap-2"
                        aria-label={t("copy.dimension-units")}
                      >
                        {(["m", "cm"] as const).map((unit) => (
                          <Button
                            key={unit}
                            type="button"
                            variant={
                              draft.displayUnit === unit ? "active" : "outline"
                            }
                            aria-pressed={draft.displayUnit === unit}
                            onClick={() =>
                              persist({ ...draft, displayUnit: unit })
                            }
                          >
                            {unit === "m"
                              ? t("copy.metres")
                              : t("copy.centimetres")}
                          </Button>
                        ))}
                      </div>
                      <div className="grid gap-4 sm:grid-cols-3">
                        <PackingDimensionFields
                          row={selected}
                          required
                          label={dimensionLabel}
                          displayUnit={draft.displayUnit}
                          onChange={(changes) =>
                            updateRow(selected.id, changes)
                          }
                        />
                      </div>
                      <Field
                        label={t("copy.weight-kg-optional")}
                        value={selected.weight}
                        onChange={(weight) =>
                          updateRow(selected.id, { weight })
                        }
                        type="number"
                        min={0}
                        step="any"
                      />
                      <label className="flex items-start gap-3 text-sm">
                        <CheckboxControl
                          className="mt-1 size-4 shrink-0 accent-accent"
                          checked={selected.checked}
                          onChange={(e) =>
                            updateRow(selected.id, {
                              checked: e.target.checked,
                            })
                          }
                        />
                        {t(
                          "copy.i-checked-this-unit-s-actual-outer-dimensions-including-its-base-and-pac",
                        )}
                      </label>
                      {draft.rows.length > 1 && (
                        <div className="space-y-2">
                          <p className="text-sm">
                            {t("copy.copy-dimensions-to-selected-units")}
                          </p>
                          <div className="flex flex-wrap gap-3">
                            {draft.rows.map((r, i) =>
                              r.id === selected.id ? null : (
                                <label
                                  key={r.id}
                                  className="flex items-center gap-2 text-sm"
                                >
                                  <input
                                    type="checkbox"
                                    checked={copyTargets.includes(r.id)}
                                    onChange={(e) =>
                                      setCopyTargets(
                                        e.target.checked
                                          ? [...copyTargets, r.id]
                                          : copyTargets.filter(
                                              (id) => id !== r.id,
                                            ),
                                      )
                                    }
                                  />
                                  {rowName(i)}
                                </label>
                              ),
                            )}
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={
                              !copyTargets.some((id) => id !== selected.id)
                            }
                            onClick={() => {
                              persist({
                                ...draft,
                                customized: true,
                                rows: draft.rows.map((r) =>
                                  r.id !== selected.id &&
                                  copyTargets.includes(r.id)
                                    ? {
                                        ...r,
                                        length: selected.length,
                                        width: selected.width,
                                        height: selected.height,
                                        checked: false,
                                      }
                                    : r,
                                ),
                              });
                              setCopyTargets([]);
                            }}
                          >
                            <Copy className="size-4" />
                            {t("copy.copy-selected-dimensions")}
                          </Button>
                        </div>
                      )}
                    </section>
                  ) : (
                    <Notice title={t("copy.no-storage-units-yet")} />
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={draft.rows.length >= MAX_FG_PACKAGES}
                    onClick={() => {
                      const row = newRow(
                        remaining !== null && remaining > 0
                          ? String(Number(remaining.toFixed(3)))
                          : "",
                      );
                      persist({
                        ...draft,
                        rows: [...draft.rows, row],
                        selected: row.id,
                        customized: true,
                        mode: "MANUAL",
                        splitPending: false,
                      });
                    }}
                  >
                    <Plus className="size-4" />
                    {t("copy.add-unit")} ({draft.rows.length}/50)
                  </Button>
                </div>
              </div>
              <div
                className="grid gap-3 sm:hidden"
                aria-label={t("copy.packing-summary-cards")}
              >
                {draft.rows.map((r, i) => (
                  <Button
                    key={r.id}
                    type="button"
                    variant="ghost"
                    className={`${panel} space-y-2 text-left ${r.id === selected?.id ? "ring-1 ring-accent" : ""}`}
                    onClick={() => persist({ ...draft, selected: r.id })}
                  >
                    <strong>
                      {rowName(i)} · {r.quantity || "—"} {product.unit}
                    </strong>
                    <p>
                      {r.length || "—"} × {r.width || "—"} × {r.height || "—"}{" "}
                      {t("copy.m")}
                    </p>
                    <p className="text-sm text-muted">
                      {r.checked ? t("copy.checked") : t("copy.needs-checking")}
                    </p>
                  </Button>
                ))}
              </div>
              <div className={`${panel} hidden sm:block`}>
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">
                    {t("copy.packing-summary")}
                  </caption>
                  <thead>
                    <tr>
                      {[
                        t("copy.unit"),
                        t("copy.quantity"),
                        t("copy.outer-dimensions-m"),
                        t("copy.dimensions"),
                      ].map((label) => (
                        <th
                          key={label}
                          className="pr-3 pb-3 font-medium text-muted"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {draft.rows.map((r, i) => (
                      <tr key={r.id} className="border-t border-border">
                        <td className="py-3 pr-3">
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            className="text-link underline"
                            onClick={() =>
                              persist({ ...draft, selected: r.id })
                            }
                          >
                            {rowName(i)}
                          </Button>
                        </td>
                        <td className="pr-3">{r.quantity || "—"}</td>
                        <td className="pr-3">
                          {r.length || "—"} × {r.width || "—"} ×{" "}
                          {r.height || "—"}
                        </td>
                        <td>
                          {r.checked
                            ? t("copy.checked")
                            : t("copy.needs-checking")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </fieldset>
        <StickyActionBar className="flex flex-wrap items-center justify-between gap-4">
          <div aria-live="polite">
            <p>
              {t("copy.allocated")}:{" "}
              <strong>
                {allocatedMinor === null ? "—" : allocatedMinor / 1000} /{" "}
                {draft.total || "—"}
              </strong>{" "}
              {product.unit}
            </p>
            <p
              className={
                remaining !== null && remaining < 0
                  ? "text-danger"
                  : "text-muted"
              }
            >
              {t("copy.remaining")}: {remaining === null ? "—" : remaining}{" "}
              {product.unit}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {batch?.status !== "CREATED" && (
              <Button
                type="button"
                variant="outline"
                disabled={!editable}
                onClick={() => void send("save")}
              >
                {op.busy ? t("copy.saving") : t("copy.save-draft")}
              </Button>
            )}
            <Button
              type="button"
              disabled={!editable || Boolean(issue || draft.splitPending)}
              onClick={() => setReview(true)}
            >
              {batch?.status === "CREATED"
                ? t("copy.review-repacking")
                : t("copy.review-and-create")}
            </Button>
          </div>
          {issue && !draft.pending && (
            <p className="w-full text-sm text-muted">{issueText}</p>
          )}
        </StickyActionBar>
      </div>
      <Dialog
        completionRef={reviewCompletion}
        backPending={op.busy}
        open={review}
        onOpenChange={(open) => {
          if (!op.busy) setReview(open);
        }}
      >
        <DialogContent closeLabel={t("copy.close")} showCloseButton={!op.busy}>
          <DialogHeader>
            <DialogTitle>
              {batch?.status === "CREATED"
                ? t("copy.review-batch-changes")
                : t("copy.review-storage-units")}
            </DialogTitle>
            <DialogDescription>
              {batch?.status === "CREATED"
                ? t(
                    "copy.this-replaces-only-this-batch-s-unreserved-units-and-preserves-its-total",
                  )
                : t(
                    "copy.all-units-will-be-created-together-review-the-package-details-before-con",
                  )}
            </DialogDescription>
          </DialogHeader>
          <p className="font-semibold">
            {t("copy.batch-total-7885f8")}: {draft.total} {product.unit} ·{" "}
            {draft.rows.length} {plural}
          </p>
          {batch?.status === "CREATED" && (
            <p>
              {t("copy.before")}: {batch.packages.length} {plural} →{" "}
              {t("copy.after")}: {draft.rows.length} {plural}
            </p>
          )}
          <PackingReviewRows
            packages={packages}
            noun={noun}
            plural={plural}
            unitLabel={product.unit}
          />
          <ErrorNotice message={localError || op.error} />
          {draft.pending && (
            <Notice
              tone="warning"
              title={t("copy.checking-the-previous-save")}
              body={t(
                "copy.retry-the-same-request-to-recover-the-result-safely-do-not-start-a-new-b",
              )}
            />
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() => setReview(false)}
            >
              {t("copy.back-to-edit")}
            </Button>
            <Button
              disabled={
                !op.busy &&
                !draft.pending &&
                (!editable || Boolean(issue || draft.splitPending))
              }
              aria-disabled={op.busy || undefined}
              aria-busy={op.busy || undefined}
              onClick={() => void send("commit")}
            >
              {op.busy
                ? t("copy.saving")
                : draft.pending
                  ? t("copy.retry-saved-request")
                  : batch?.status === "CREATED"
                    ? t("copy.confirm-repacking-6945d2")
                    : tr(
                        `Confirm create ${draft.rows.length} ${plural}`,
                        `ยืนยันสร้าง ${draft.rows.length} ${plural}`,
                      )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        completionRef={reapplyCompletion}
        backPending={op.busy}
        open={reapply}
        onOpenChange={(open) => {
          if (!op.busy) setReapply(open);
        }}
      >
        <DialogContent closeLabel={t("copy.close")} showCloseButton={!op.busy}>
          <DialogHeader>
            <DialogTitle>{t("copy.save-available-units")}</DialogTitle>
            <DialogDescription>
              {t("copy.partial-repack-normalization")}
            </DialogDescription>
          </DialogHeader>
          <p className="font-medium">{t("copy.before-and-after")}</p>
          <ul className="divide-y divide-border border-y border-border text-sm">
            {reapplyUnits(plan?.eligible ?? []).map((unit) => (
              <li key={unit.unitId} className="py-2">
                <p className="font-medium">{unit.label}</p>
                <p className="text-muted">{unit.before}</p>
                <p>→ {unit.after}</p>
              </li>
            ))}
          </ul>
          {(plan?.locked.length ?? 0) > 0 && (
            <p className="text-sm">
              {t("copy.locked-edits-stay-in-this-draft")}:{" "}
              {reapplyUnits(plan!.locked)
                .map((unit) => unit.label)
                .join(", ")}
            </p>
          )}
          <ErrorNotice message={localError || op.error} />
          {draft.repackPending && (
            <Notice
              tone="warning"
              title={t("copy.checking-the-previous-save")}
              body={t(
                "copy.retry-the-same-request-to-recover-the-result-safely-do-not-start-a-new-b",
              )}
            />
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() => setReapply(false)}
            >
              {t("copy.back-to-edit")}
            </Button>
            <Button
              // Stays focusable while the write is in flight: a disabled
              // button drops keyboard focus to the page in Firefox and WebKit.
              disabled={!op.busy && !draft.repackPending && !plan?.ready}
              aria-disabled={op.busy || undefined}
              onClick={() => void sendRepack()}
            >
              {op.busy
                ? t("copy.saving")
                : draft.repackPending
                  ? t("copy.retry-saved-request")
                  : t("copy.confirm-save-available-units")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function PackingReviewRows({
  packages,
  noun,
  plural,
  unitLabel,
}: {
  packages: readonly PackageDraft[];
  noun: string;
  plural: string;
  unitLabel: string;
}) {
  const { t, tr } = useFGText();
  return (
    <ul className="divide-y divide-border border-y border-border">
      {packingReviewGroups(packages).map(({ unit, labels }) => {
        const dimensions = [unit.lengthMm, unit.widthMm, unit.heightMm];
        const details = [
          unit.fillPercent === undefined
            ? ""
            : `${unit.fillPercent}% ${t("copy.full")}`,
          dimensions.some((value) => value !== undefined)
            ? `${dimensions.map((value) => (value === undefined ? "—" : value / 1000)).join(" × ")} ${t("copy.m")}`
            : "",
          unit.weightKg === undefined
            ? ""
            : `${unit.weightKg} ${tr("kg", "กก.")}`,
          unit.dimensionsChecked
            ? ""
            : tr("Measurements unconfirmed", "ยังไม่ได้ยืนยันขนาด"),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <li key={labels[0]} className="py-2">
            <p className="font-medium tabular-nums">
              {labels.length === 1
                ? `${noun} ${labels[0]! + 1}`
                : `${labels.length} ${plural}`}
              {" · "}
              {unit.quantity ?? "—"} {unitLabel}
              {labels.length > 1 && <> {tr("each", "ต่อหน่วย")}</>}
            </p>
            {details && <p className="text-sm text-muted">{details}</p>}
            {labels.length > 1 && (
              <details className="text-sm">
                <summary className="flex min-h-11 cursor-pointer items-center text-link">
                  {tr("Label order", "ลำดับฉลาก")}
                </summary>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 pb-2 text-muted">
                  {labels.map((index) => (
                    <li key={index}>
                      {noun} {index + 1}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
