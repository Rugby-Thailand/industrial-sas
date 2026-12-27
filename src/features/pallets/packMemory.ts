import { preferences } from "@/lib/browser/storage";

/** What this device packs: chosen once, and kept for the next pallet. */
export interface PackChoice {
  readonly jobId: string | null;
  readonly buildingId: string | null;
}
const NOTHING: PackChoice = { jobId: null, buildingId: null };
const keyOf = (warehouseId: string) => `pallets:pack:${warehouseId}`;

const textOf = (value: unknown) => (typeof value === "string" ? value : null);
function decode(saved: unknown): PackChoice {
  if (typeof saved !== "object" || saved === null) return NOTHING;
  const { jobId, buildingId } = saved as Record<string, unknown>;
  return { jobId: textOf(jobId), buildingId: textOf(buildingId) };
}

export const readPackChoice = (warehouseId: string) =>
  preferences.read(keyOf(warehouseId), decode, NOTHING);
export const writePackChoice = (warehouseId: string, choice: PackChoice) =>
  preferences.write(keyOf(warehouseId), choice);
