import { ROUTES } from "./navigation";

/** The storage map with one building open, on the panel page of a record. */
const mapPath = (fields: {
  readonly building?: string | undefined;
  readonly at?: "spot" | "pallet" | "product";
  readonly id?: string;
  readonly warehouseId?: string | undefined;
}) => {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(fields))
    if (value) query.set(name, value);
  return `${ROUTES.storageMap}?${query}`;
};

export const mapBuildingPath = (buildingId: string) =>
  mapPath({ building: buildingId });

/** `locationId` is the `locations` row, the one the printed label names. */
export const mapSpotPath = (buildingId: string, locationId: string) =>
  mapPath({ building: buildingId, at: "spot", id: locationId });

/**
 * Without a building the map opens the one that was open last. `warehouseId`
 * is for links between warehouses: the map opens that one.
 */
export const mapPalletPath = (palletId: string, warehouseId?: string) =>
  mapPath({ at: "pallet", id: palletId, warehouseId });

export const mapProductPath = (productId: string, warehouseId?: string) =>
  mapPath({ at: "product", id: productId, warehouseId });

/** What waits for a spot. Every page of the map takes a scanned label. */
export const MAP_SCAN_PATH = `${ROUTES.storageMap}?at=todo&tab=put`;
