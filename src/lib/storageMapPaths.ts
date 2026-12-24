import { ROUTES } from "./navigation";

/** The storage map with one building open, on the panel page of a record. */
const mapPath = (fields: {
  readonly building?: string | undefined;
  readonly at?: "spot" | "pallet" | "product";
  readonly id?: string;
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

/** Without a building the map opens the one that was open last. */
export const mapPalletPath = (palletId: string, buildingId?: string) =>
  mapPath({ building: buildingId, at: "pallet", id: palletId });

export const mapProductPath = (productId: string, buildingId?: string) =>
  mapPath({ building: buildingId, at: "product", id: productId });
