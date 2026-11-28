import type { PackedUnit } from "../../../convex/model/finishedGoods/packing";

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
