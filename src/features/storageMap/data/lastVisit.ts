import { preferences } from "@/lib/browser/storage";

/** The building this browser had open last in a warehouse. */
export interface LastVisit {
  /** "" on the first visit. */
  readonly buildingId: string;
  /**
   * The areas of its stock, as `partsOf` gave them. Only the layout knows
   * them, so without this the stock is asked for after the layout is drawn.
   */
  readonly parts: readonly (readonly string[])[];
}
const FIRST_VISIT: LastVisit = { buildingId: "", parts: [] };
const keyOf = (warehouseId: string) => `storage-map:last:${warehouseId}`;

const isText = (value: unknown): value is string => typeof value === "string";
function decode(saved: unknown): LastVisit {
  if (typeof saved !== "object" || saved === null) return FIRST_VISIT;
  const { buildingId, parts } = saved as Record<string, unknown>;
  if (!isText(buildingId)) return FIRST_VISIT;
  const known =
    Array.isArray(parts) &&
    parts.every((part) => Array.isArray(part) && part.every(isText));
  return { buildingId, parts: known ? (parts as string[][]) : [] };
}

export const readLastVisit = (warehouseId: string) =>
  preferences.read(keyOf(warehouseId), decode, FIRST_VISIT);
export const writeLastVisit = (warehouseId: string, visit: LastVisit) =>
  preferences.write(keyOf(warehouseId), visit);

export const sameVisit = (a: LastVisit, b: LastVisit) =>
  a.buildingId === b.buildingId &&
  a.parts.length === b.parts.length &&
  a.parts.every(
    (part, i) =>
      part.length === b.parts[i]!.length &&
      part.every((zone, j) => zone === b.parts[i]![j]),
  );
