import {
  MAX_FG_PACKAGES,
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
};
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
export const rowFromPackage = (unit: PackageDraft): PackingRow => ({
  ...newPackingRow(textNumber(unit.quantity)),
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
  return {
    ...row,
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
 * The saved values a draft was started from. Comparing it with the local
 * draft and the authoritative batch separates local edits from saved changes.
 */
export type PackingSnapshot = {
  total: string;
  capacity: string;
  count: string;
  storageFormat: "PALLET" | "BOX" | "OTHER";
  lot: string;
  mode: "CAPACITY" | "EQUAL" | "MANUAL";
  simplePacking: boolean;
  sameSize: boolean;
  packages: PackageDraft[];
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
export type PackingMergeKey =
  PackingMergeField | "packages" | `package:${number}`;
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
/** Normalise a draft-shaped value so only what a write would send is compared. */
export function packingSnapshot(fields: {
  total: string;
  capacity: string;
  count: string;
  storageFormat: PackingSnapshot["storageFormat"];
  lot: string;
  mode: PackingSnapshot["mode"];
  simplePacking: boolean;
  sameSize: boolean;
  rows: readonly PackingRow[];
}): PackingSnapshot {
  return {
    total: canonical(fields.total),
    capacity: fields.mode === "CAPACITY" ? canonical(fields.capacity) : "",
    count: fields.mode === "EQUAL" ? canonical(fields.count) : "",
    storageFormat: fields.storageFormat,
    lot: fields.lot.trim(),
    mode: fields.mode,
    simplePacking: fields.simplePacking,
    sameSize: fields.sameSize,
    packages: fields.rows.map(packageDraft),
  };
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
const sameList = (a: readonly PackageDraft[], b: readonly PackageDraft[]) =>
  a.length === b.length &&
  a.every((unit, i) => packageIdentity(unit) === packageIdentity(b[i]!));
/**
 * Three-way comparison. Without a baseline (a legacy draft) every difference
 * is a conflict, so nothing is silently taken from either side.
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
      a: "local" | "remote" | "base",
      b: "local" | "remote" | "base",
    ) => boolean,
  ) => {
    if (same("local", "remote")) return;
    if (base && same("local", "base")) merge.updated.push(key);
    else if (base && same("remote", "base")) merge.kept.push(key);
    else merge.conflicts.push(key);
  };
  const sides = { local, remote, base };
  for (const field of PACKING_MERGE_FIELDS)
    decide(
      field,
      (a, b) => compared(sides[a], field) === compared(sides[b], field),
    );
  const lists = {
    local: local.packages,
    remote: remote.packages,
    base: base?.packages ?? [],
  };
  if (sameList(local.packages, remote.packages)) return merge;
  if (
    base &&
    !sameList(local.packages, base.packages) &&
    !sameList(remote.packages, base.packages) &&
    local.packages.length === base.packages.length &&
    remote.packages.length === base.packages.length
  ) {
    // Same unit count on every side: positions are the saved unit identity,
    // so unrelated edits to different units can both be kept.
    base.packages.forEach((_, i) =>
      decide(
        `package:${i}`,
        (a, b) =>
          packageIdentity(lists[a][i]!) === packageIdentity(lists[b][i]!),
      ),
    );
    return merge;
  }
  decide("packages", (a, b) => sameList(lists[a], lists[b]));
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
/** Legacy drafts have no baseline; a damaged one is dropped, never trusted. */
export function isPackingSnapshot(value: unknown): value is PackingSnapshot {
  if (!value || typeof value !== "object") return false;
  const s = value as PackingSnapshot;
  return (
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
    )
  );
}
