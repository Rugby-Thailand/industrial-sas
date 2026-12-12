/**
 * The packing form's draft: its shape, the value a batch starts it with, the
 * stored-draft check, and the view a batch shows once some of its units
 * have shipped out.
 */
import { useMemo } from "react";
import { drafts } from "@/lib/browser/storage";
import {
  MAX_FG_PACKAGES,
  remainingBatchQuantity,
  splitEqually,
  splitPackages,
} from "../../../convex/model/finishedGoods/packing";
import {
  newPackingRow as newRow,
  rowFromPackage,
  textNumber,
  type PackageDraft,
  type PackingRow as Row,
} from "./packingRows";

export type Format = "PALLET" | "BOX" | "OTHER";
export type Mode = "CAPACITY" | "EQUAL" | "MANUAL";
export type Batch = {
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
  /** Quantity of units that shipped out; `packages` lists only live units. */
  shippedQuantity?: number;
  packages: readonly PackageDraft[];
};
export type Payload = {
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
export type Draft = {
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
  pending?: { kind: "save" | "commit"; payload: Payload } | undefined;
  completed?: readonly string[];
  recoveryBlocked?: boolean;
};
export function initialDraft(batch?: Batch): Draft {
  const rows = batch ? batch.packages.map(rowFromPackage) : [newRow()];
  return {
    simplePacking: batch ? (batch.simplePacking ?? false) : true,
    sameSize: batch?.sameSize ?? true,
    groupFill: "100",
    total: textNumber(remainingBatchQuantity(batch)),
    capacity: textNumber(batch?.capacity),
    // The original split no longer describes a batch whose units shipped.
    count: textNumber(
      batch?.shippedQuantity ? batch.packages.length : (batch?.unitCount ?? 2),
    ),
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
}
const shipped = (batch?: Batch) => Boolean(batch?.shippedQuantity);

/**
 * Shipping a unit keeps the batch revision, so a draft made before it (open
 * here or saved on this device) cannot tell it is out of date. A shipped
 * batch shows its latest server state instead, except where the saved draft
 * still has a job: a pending request or a blocked recovery needs it, and a
 * completed result is checked by `changedCompletion`.
 */
export function useShippedBatchView(draft: Draft, batch?: Batch): Draft {
  const live = useMemo(
    () => (shipped(batch) ? initialDraft(batch) : null),
    [batch],
  );
  return live && !draft.pending && !draft.recoveryBlocked && !draft.completed
    ? live
    : draft;
}

/**
 * Why a completed result no longer describes its batch, as notice copy keys;
 * null while it still does. A newer revision replaced its units, or some of
 * them shipped out. Shipping keeps the revision, and a batch with shipped
 * units refuses a whole-batch commit, so any shipped quantity came after it.
 */
export function changedCompletion(
  draft: Draft,
  batch: { revision: number; shippedQuantity?: number | undefined } | undefined,
) {
  if (!draft.completed || !batch) return null;
  if (batch.revision > (draft.revision ?? 0))
    return {
      title: "copy.a-newer-packing-revision-is-available",
      body: "copy.the-previous-result-is-part-of-history-load-the-latest-batch-before-choo",
    } as const;
  return batch.shippedQuantity
    ? ({
        title: "copy.some-units-of-this-batch-have-shipped-out",
        body: "copy.this-result-lists-units-that-have-since-shipped-out-load-the-latest-batch",
      } as const)
    : null;
}

/** The units a split makes. A shipped batch previews its live units. */
export function packingPreview(draft: Draft, unit: string, batch?: Batch) {
  if (draft.mode === "MANUAL" || shipped(batch))
    return draft.rows.map((row) => Number(row.quantity));
  return draft.mode === "CAPACITY"
    ? splitPackages(Number(draft.total), Number(draft.capacity), unit)
    : splitEqually(Number(draft.total), Number(draft.count), unit);
}

export function readDraft(
  key: string,
  fallback: Draft,
  productId: string,
): Draft {
  return drafts.read(
    key,
    (value) => {
      if (!value || typeof value !== "object") return fallback;
      const draft = value as Draft;
      const invalid = () => ({ ...fallback, recoveryBlocked: true });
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
        !draft.rows.every(
          (row) =>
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
            (row.fillPercent === undefined ||
              typeof row.fillPercent === "string"),
        ) ||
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
        const packageKeys = new Set([
          "quantity",
          "lengthMm",
          "widthMm",
          "heightMm",
          "weightKg",
          "dimensionsChecked",
          "fillPercent",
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
          !payload.packages.every(
            (p) =>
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
                  v === undefined ||
                  (typeof v === "number" && Number.isFinite(v)),
              ),
          )
        )
          return invalid();
      }
      if (
        draft.completed &&
        (!Array.isArray(draft.completed) ||
          !draft.completed.every((id) => typeof id === "string"))
      )
        return invalid();
      return {
        ...draft,
        simplePacking: draft.simplePacking ?? false,
        sameSize: draft.sameSize ?? true,
        groupFill: draft.groupFill ?? "100",
      };
    },
    { ...fallback, recoveryBlocked: true },
  );
}
