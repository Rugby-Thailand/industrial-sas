import {
  MAX_FG_PACKAGES,
  quantityToMinor,
  validatePacking,
  type PackedUnit,
} from "../../../convex/model/finishedGoods/packing";

export type PackageDraft = Partial<Omit<PackedUnit, "dimensionsChecked">> & {
  dimensionsChecked: boolean;
};
export type PackingRow = {
  id: string;
  quantity: string;
  length: string;
  width: string;
  height: string;
  weight: string;
  checked: boolean;
  fillPercent?: string;
  /** The saved physical unit this row was loaded from, when that is proven. */
  unitId?: string;
  /**
   * The chosen saved unit deliberately has no fullness, so simple packing must
   * not substitute the group value. An explicit `fillPercent` still wins.
   */
  noFill?: true;
};
/** The row exactly as a simple-packing write sends it. */
export const effectiveRow = <T extends PackingRow>(
  row: T,
  simplePacking: boolean,
  groupFill: string,
): T =>
  simplePacking && row.fillPercent === undefined && !row.noFill
    ? { ...row, fillPercent: groupFill }
    : row;
export const textNumber = (value: number | undefined, divisor = 1) =>
  value === undefined ? "" : String(value / divisor);
export const newPackingRow = (quantity = ""): PackingRow => ({
  id: crypto.randomUUID(),
  quantity,
  length: "",
  width: "",
  height: "",
  weight: "",
  checked: false,
});
export const rowFromPackage = (
  unit: PackageDraft,
  unitId?: string,
): PackingRow => ({
  ...newPackingRow(textNumber(unit.quantity)),
  ...(unitId ? { unitId } : {}),
  length: textNumber(unit.lengthMm, 1000),
  width: textNumber(unit.widthMm, 1000),
  height: textNumber(unit.heightMm, 1000),
  weight: textNumber(unit.weightKg),
  checked: unit.dimensionsChecked,
  ...(unit.fillPercent === undefined
    ? {}
    : { fillPercent: String(unit.fillPercent) }),
});
/** Remove floating-point noise, but preserve sub-mm values so validation rejects them. */
export const millimetres = (value: string) => {
  const n = Number(value) * 1000;
  return Math.abs(n - Math.round(n)) < 1e-7 ? Math.round(n) : n;
};
export const packageDraft = (row: PackingRow): PackageDraft => ({
  ...(row.quantity.trim() ? { quantity: Number(row.quantity) } : {}),
  ...(row.length.trim() ? { lengthMm: millimetres(row.length) } : {}),
  ...(row.width.trim() ? { widthMm: millimetres(row.width) } : {}),
  ...(row.height.trim() ? { heightMm: millimetres(row.height) } : {}),
  ...(row.weight.trim() ? { weightKg: Number(row.weight) } : {}),
  dimensionsChecked: row.checked,
  ...(row.fillPercent === undefined
    ? {}
    : { fillPercent: row.fillPercent.trim() ? Number(row.fillPercent) : 0 }),
});
export const packedUnit = (row: PackingRow): PackedUnit => ({
  quantity: 0,
  ...packageDraft(row),
});

/** Group the exact values sent in the write, while retaining label order. */
export function packingReviewGroups(packages: readonly PackageDraft[]) {
  const groups = new Map<string, { unit: PackageDraft; labels: number[] }>();
  packages.forEach((unit, index) => {
    const key = JSON.stringify([
      unit.quantity,
      unit.lengthMm,
      unit.widthMm,
      unit.heightMm,
      unit.weightKg,
      unit.fillPercent,
      unit.dimensionsChecked,
    ]);
    const group = groups.get(key);
    if (group) group.labels.push(index);
    else groups.set(key, { unit, labels: [index] });
  });
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.unit.dimensionsChecked) - Number(b.unit.dimensionsChecked) ||
      a.labels.length - b.labels.length ||
      a.labels[0]! - b.labels[0]!,
  );
}
export function updatePackingRow<T extends PackingRow>(
  row: T,
  changes: Partial<PackingRow>,
): T {
  const { noFill: _noFill, ...rest } = row;
  return {
    // An explicit fullness replaces a deliberate saved absence.
    ...("fillPercent" in changes ? (rest as T) : row),
    ...changes,
    ...(["quantity", "length", "width", "height"].some(
      (field) => field in changes,
    )
      ? { checked: false }
      : {}),
    ...("quantity" in changes ? { weight: "" } : {}),
  };
}

/**
 * The exact values a write sends (or the saved batch holds) at one revision.
 * Comparing the common baseline, the local draft and the authoritative batch
 * separates local edits from saved changes.
 */
export type PackingSnapshot = {
  /** The revision these values were saved at (baseline/authoritative only). */
  revision?: number;
  total: string;
  capacity: string;
  count: string;
  storageFormat: "PALLET" | "BOX" | "OTHER";
  lot: string;
  mode: "CAPACITY" | "EQUAL" | "MANUAL";
  simplePacking: boolean;
  sameSize: boolean;
  packages: PackageDraft[];
  /**
   * Physical unit per package, present only when identity is proven. Without
   * it, units are never matched by position.
   */
  unitIds?: string[];
};
/** Compared values. `mode` includes its capacity or unit count. */
export const PACKING_MERGE_FIELDS = [
  "total",
  "storageFormat",
  "lot",
  "mode",
  "simplePacking",
  "sameSize",
] as const;
export type PackingMergeField = (typeof PACKING_MERGE_FIELDS)[number];
const compared = (s: PackingSnapshot | undefined, field: PackingMergeField) =>
  field === "mode" && s ? `${s.mode}:${s.capacity}:${s.count}` : s?.[field];
export type PackingMergeKey = PackingMergeField | "packages" | `unit:${string}`;
export type PackingMerge = {
  /** Local edits the saved version did not touch. */
  kept: PackingMergeKey[];
  /** Saved changes the draft did not touch. */
  updated: PackingMergeKey[];
  /** Both sides changed the same value differently: an explicit choice. */
  conflicts: PackingMergeKey[];
};
const canonical = (value: string) =>
  value.trim() && Number.isFinite(Number(value))
    ? String(Number(value))
    : value.trim();
const scalarSnapshot = (fields: {
  total: string;
  capacity: string;
  count: string;
  storageFormat: PackingSnapshot["storageFormat"];
  lot: string;
  mode: PackingSnapshot["mode"];
  simplePacking: boolean;
  sameSize: boolean;
}) => ({
  total: canonical(fields.total),
  capacity: fields.mode === "CAPACITY" ? canonical(fields.capacity) : "",
  count: fields.mode === "EQUAL" ? canonical(fields.count) : "",
  storageFormat: fields.storageFormat,
  lot: fields.lot.trim(),
  mode: fields.mode,
  simplePacking: fields.simplePacking,
  sameSize: fields.sameSize,
});
/**
 * The local draft as its next write would send it: simple packing fills each
 * unit's fullness from the group value exactly as the save payload does.
 */
export function packingSnapshot(fields: {
  total: string;
  capacity: string;
  count: string;
  storageFormat: PackingSnapshot["storageFormat"];
  lot: string;
  mode: PackingSnapshot["mode"];
  simplePacking: boolean;
  sameSize: boolean;
  groupFill: string;
  rows: readonly PackingRow[];
}): PackingSnapshot {
  const ids = fields.rows.map((row) => row.unitId);
  return {
    ...scalarSnapshot(fields),
    packages: fields.rows.map((row) =>
      packageDraft(effectiveRow(row, fields.simplePacking, fields.groupFill)),
    ),
    ...(ids.every((id): id is string => Boolean(id)) && ids.length
      ? { unitIds: ids }
      : {}),
  };
}
/** The saved values of a batch revision (or of the exact payload just written). */
export function savedSnapshot(
  saved: {
    totalQuantity?: number | undefined;
    capacity?: number | undefined;
    unitCount?: number | undefined;
    storageFormat: PackingSnapshot["storageFormat"];
    lot?: string | undefined;
    splitMode?: PackingSnapshot["mode"] | undefined;
    simplePacking?: boolean | undefined;
    sameSize?: boolean | undefined;
    packages: readonly PackageDraft[];
  },
  revision: number,
  unitIds?: readonly string[],
): PackingSnapshot {
  return {
    revision,
    ...scalarSnapshot({
      total: textNumber(saved.totalQuantity),
      capacity: textNumber(saved.capacity),
      count: textNumber(saved.unitCount ?? 2),
      storageFormat: saved.storageFormat,
      lot: saved.lot ?? "",
      mode: saved.splitMode ?? "CAPACITY",
      simplePacking: saved.simplePacking ?? false,
      sameSize: saved.sameSize ?? true,
    }),
    packages: saved.packages.map((unit) => ({ ...unit })),
    ...(unitIds && unitIds.length === saved.packages.length
      ? { unitIds: [...unitIds] }
      : {}),
  };
}
type SavedUnit = {
  _id: string;
  quantity: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  weightKg?: number;
  fillPercent?: number;
};
/**
 * Prove which physical unit holds each saved package. Both writers create the
 * current units in package order (a partial repack writes retained units
 * first, then replacements), and the current-unit index reads in creation
 * order. The proof additionally requires the same count and the same stored
 * values at every position; anything else is unknown identity.
 */
export function provenUnitIds(
  packages: readonly PackageDraft[],
  units: readonly SavedUnit[] | undefined,
) {
  if (!units?.length || units.length !== packages.length) return undefined;
  const fields = [
    "quantity",
    "lengthMm",
    "widthMm",
    "heightMm",
    "weightKg",
    "fillPercent",
  ] as const;
  return units.every((unit, i) =>
    fields.every((field) => unit[field] === packages[i]![field]),
  )
    ? units.map((unit) => unit._id)
    : undefined;
}
export const packageIdentity = (unit: PackageDraft) =>
  JSON.stringify([
    unit.quantity,
    unit.lengthMm,
    unit.widthMm,
    unit.heightMm,
    unit.weightKg,
    unit.fillPercent,
    unit.dimensionsChecked,
  ]);
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);
/** Same values in the same order, and the same physical units when both are known. */
const sameSequence = (a: PackingSnapshot, b: PackingSnapshot) =>
  a.packages.length === b.packages.length &&
  a.packages.every(
    (unit, i) => packageIdentity(unit) === packageIdentity(b.packages[i]!),
  ) &&
  (!a.unitIds || !b.unitIds || sameIds(a.unitIds, b.unitIds));
/**
 * Three-way comparison. Without a baseline (a legacy draft) every difference
 * is a conflict. Units are compared one by one only with proven identity on
 * every side and the same set of physical units; otherwise the whole unit
 * sequence is one explicit choice. Positions are never treated as identity.
 */
export function mergePacking(
  base: PackingSnapshot | undefined,
  local: PackingSnapshot,
  remote: PackingSnapshot,
): PackingMerge {
  const merge: PackingMerge = { kept: [], updated: [], conflicts: [] };
  const decide = (
    key: PackingMergeKey,
    same: (
      a: PackingSnapshot | undefined,
      b: PackingSnapshot | undefined,
    ) => boolean,
  ) => {
    if (same(local, remote)) return;
    if (base && same(local, base)) merge.updated.push(key);
    else if (base && same(remote, base)) merge.kept.push(key);
    else merge.conflicts.push(key);
  };
  for (const field of PACKING_MERGE_FIELDS)
    decide(field, (a, b) => compared(a, field) === compared(b, field));
  if (sameSequence(local, remote)) return merge;
  const baseIds = base?.unitIds;
  if (
    baseIds &&
    remote.unitIds &&
    local.unitIds &&
    sameIds(local.unitIds, baseIds) &&
    remote.unitIds.length === baseIds.length &&
    remote.unitIds.every((id) => baseIds.includes(id))
  ) {
    const byId = (s: PackingSnapshot | undefined, id: string) => {
      const i = s?.unitIds?.indexOf(id) ?? -1;
      return i < 0 ? undefined : packageIdentity(s!.packages[i]!);
    };
    for (const id of remote.unitIds)
      decide(`unit:${id}`, (a, b) => byId(a, id) === byId(b, id));
    return merge;
  }
  decide("packages", (a, b) => Boolean(a && b && sameSequence(a, b)));
  return merge;
}
const DIMENSIONS = [
  "lengthMm",
  "widthMm",
  "heightMm",
  "weightKg",
  "fillPercent",
  "quantity",
] as const;
/**
 * A stored baseline is trusted only when well formed and recorded at the
 * draft's own revision: an older client can keep an unknown `base` while its
 * edit advances `revision`. Anything else is treated as a legacy draft.
 */
export function trustedBaseline(
  value: unknown,
  revision: number | undefined,
): value is PackingSnapshot {
  if (!value || typeof value !== "object" || revision === undefined)
    return false;
  const s = value as PackingSnapshot;
  return (
    s.revision === revision &&
    [s.total, s.capacity, s.count, s.lot].every((v) => typeof v === "string") &&
    ["PALLET", "BOX", "OTHER"].includes(s.storageFormat) &&
    ["CAPACITY", "EQUAL", "MANUAL"].includes(s.mode) &&
    typeof s.simplePacking === "boolean" &&
    typeof s.sameSize === "boolean" &&
    Array.isArray(s.packages) &&
    s.packages.length <= MAX_FG_PACKAGES &&
    s.packages.every(
      (p) =>
        p &&
        typeof p === "object" &&
        typeof p.dimensionsChecked === "boolean" &&
        DIMENSIONS.every(
          (k) =>
            p[k] === undefined ||
            (typeof p[k] === "number" && Number.isFinite(p[k])),
        ),
    ) &&
    (s.unitIds === undefined ||
      (Array.isArray(s.unitIds) &&
        s.unitIds.length === s.packages.length &&
        s.unitIds.every((id) => typeof id === "string" && id.length > 0)))
  );
}

/** Why locally edited units cannot be saved separately. */
export type ReapplyBlock =
  /** Unit identity is not proven on every side. */
  | "IDENTITY"
  /** Units were added or removed locally. */
  | "ROWS"
  /** A batch-wide value differs; a partial repack must not change it. */
  | "GLOBAL"
  /** The saved version also changed, replaced or retired an edited unit. */
  | "CONFLICT"
  /** The eligible units' new quantities do not add up to their current ones. */
  | "SUBTOTAL";
export type ReapplyPlan = {
  /** Edited units that are still eligible, in saved order. */
  eligible: { unitId: string; index: number; next: PackageDraft }[];
  /** Edited units that are reserved, moving, stored or supporting now. */
  locked: { unitId: string; index: number }[];
  blocks: ReapplyBlock[];
  /** validatePacking code for the eligible subset, when invalid. */
  issue: string | null;
  ready: boolean;
};
const sameBatchWide = (a: PackingSnapshot, b: PackingSnapshot) =>
  a.total === b.total &&
  a.storageFormat === b.storageFormat &&
  a.lot === b.lot &&
  a.simplePacking === b.simplePacking &&
  a.sameSize === b.sameSize;
/**
 * Which local unit edits a partial repack (`repackAvailable`) may write, and
 * only where that is provable: proven unit IDs on the baseline, the draft and
 * the saved version; no added or removed units; every batch-wide value equal
 * to the saved one (the partial repack never receives them); each edited
 * unit unchanged on the server since the baseline; and a conserved subtotal.
 */
export function reapplyPlan(
  base: PackingSnapshot | undefined,
  local: PackingSnapshot,
  remote: PackingSnapshot,
  editable: (unitId: string) => boolean,
  unit: string,
): ReapplyPlan {
  const plan: ReapplyPlan = {
    eligible: [],
    locked: [],
    blocks: [],
    issue: null,
    ready: false,
  };
  const baseIds = base?.unitIds,
    localIds = local.unitIds,
    remoteIds = remote.unitIds;
  if (!base || !baseIds || !localIds || !remoteIds) {
    plan.blocks.push("IDENTITY");
    return plan;
  }
  if (
    localIds.length !== baseIds.length ||
    new Set(localIds).size !== localIds.length ||
    !localIds.every((id) => baseIds.includes(id))
  )
    plan.blocks.push("ROWS");
  if (!sameBatchWide(local, remote)) plan.blocks.push("GLOBAL");
  const at = (s: PackingSnapshot, id: string) => {
    const i = s.unitIds!.indexOf(id);
    return i < 0 ? undefined : s.packages[i]!;
  };
  remoteIds.forEach((id, index) => {
    const l = at(local, id),
      r = remote.packages[index]!,
      b = at(base, id);
    if (!l) return;
    const localValue = packageIdentity(l);
    const remoteValue = packageIdentity(r);
    const startingValue = b && packageIdentity(b);
    // An untouched row has no local intent, even if a concurrent save
    // normalized its confirmation or another saved field.
    if (localValue === remoteValue || localValue === startingValue) return;
    if (startingValue !== remoteValue) {
      if (!plan.blocks.includes("CONFLICT")) plan.blocks.push("CONFLICT");
      return;
    }
    if (editable(id)) plan.eligible.push({ unitId: id, index, next: l });
    else plan.locked.push({ unitId: id, index });
  });
  // A unit the saved version no longer has matters only if this draft edited
  // it; unchanged units another session replaced are never remapped.
  if (
    localIds.some(
      (id) =>
        !remoteIds.includes(id) &&
        packageIdentity(at(local, id)!) !==
          packageIdentity(at(base, id) ?? { dimensionsChecked: false }),
    ) &&
    !plan.blocks.includes("CONFLICT")
  )
    plan.blocks.push("CONFLICT");
  const minor = (packages: readonly PackageDraft[]) =>
    packages.reduce(
      (sum, p) => sum + (quantityToMinor(p.quantity ?? NaN, unit) ?? NaN),
      0,
    );
  if (plan.eligible.length) {
    const before = minor(plan.eligible.map((e) => remote.packages[e.index]!));
    const after = minor(plan.eligible.map((e) => e.next));
    if (before !== after) plan.blocks.push("SUBTOTAL");
    else
      plan.issue = validatePacking(
        before / 1000,
        plan.eligible.map((e) => ({ quantity: 0, ...e.next })),
        unit,
        remote.simplePacking ? "SIMPLE" : "GEOMETRIC",
      );
  }
  plan.ready =
    plan.eligible.length > 0 && !plan.blocks.length && plan.issue === null;
  return plan;
}
/**
 * The exact `repackAvailable` arguments for a ready plan: only the eligible
 * unit IDs and their packages. Batch-wide values (`simplePacking`, `sameSize`)
 * are deliberately omitted so the server keeps the batch's own.
 */
export function repackPayload(
  plan: ReapplyPlan,
  batchId: string,
  expectedRevision: number,
  requestId: string,
) {
  if (!plan.ready) throw new Error("Partial repack plan is not ready");
  return {
    batchId,
    expectedRevision,
    unitIds: plan.eligible.map((entry) => entry.unitId),
    // A ready plan passed validatePacking: every quantity is set.
    packages: plan.eligible.map((entry) => ({
      ...entry.next,
      quantity: entry.next.quantity!,
    })),
    requestId,
  };
}
