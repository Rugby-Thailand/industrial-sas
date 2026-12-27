import { deviceMemory } from "./deviceMemory";
import { loadMemory } from "./loadMemory";
import { packMemory } from "./packMemory";

/** The building somebody chose on the storing page. */
export const storeMemory = deviceMemory("store", ["buildingId"]);

/**
 * The building this phone works in: the newest choice made while storing,
 * loading or packing. Choices from before their time was kept count in the
 * order loading, packing.
 */
export function phoneBuilding(warehouseId: string): string | null {
  const [newest] = [storeMemory, loadMemory, packMemory]
    .map((memory) => memory.building(warehouseId))
    .filter(({ id }) => id !== null)
    .sort((a, b) => b.at - a.at);
  return newest?.id ?? null;
}
