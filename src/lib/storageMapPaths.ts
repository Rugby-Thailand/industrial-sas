import { ROUTES } from "./navigation";

/** The storage map with one building open, on the panel page of a record. */
const mapPath = (fields: {
  readonly building?: string | undefined;
  readonly at?: "spot" | "pallet" | "product" | "todo";
  readonly id?: string;
  readonly tab?: "put";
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
export const mapPalletPath = (
  palletId: string,
  warehouseId?: string,
  buildingId?: string,
) => mapPath({ building: buildingId, at: "pallet", id: palletId, warehouseId });

export const mapProductPath = (productId: string, warehouseId?: string) =>
  mapPath({ at: "product", id: productId, warehouseId });

/** What waits for a spot. Every page of the map takes a scanned label. */
export const mapPutAwayPath = (warehouseId?: string, buildingId?: string) =>
  mapPath({ building: buildingId, at: "todo", tab: "put", warehouseId });

/** The jobs on pallets, with this one open; `warehouseId` as above. */
export const palletJobPath = (jobId: string, warehouseId?: string) =>
  `${ROUTES.palletJobs}?${new URLSearchParams({
    ...(warehouseId ? { warehouseId } : {}),
    job: jobId,
  })}`;

/** The packing screen with this job chosen. */
export const palletPackingPath = (jobId: string) =>
  `${ROUTES.palletPacking}?${new URLSearchParams({ job: jobId })}`;

/** Packing, with the list of jobs even when this device packed one before. */
export const palletPackListPath = () => `${ROUTES.palletPacking}?pick=1`;

/** "Did these leave today?" of one building. */
export const palletEveningPath = (buildingId: string) =>
  `${ROUTES.palletEvening}?${new URLSearchParams({ building: buildingId })}`;

/** The old sheets of a job, to change into pallets. */
export const oldSheetsPath = (number: string) =>
  `${ROUTES.palletSheets}?${new URLSearchParams({ number })}`;

/** Loading a truck; with an id the one that is being filled, or that left. */
export const palletLoadPath = (truckId: string) =>
  `${ROUTES.palletLoading}?${new URLSearchParams({ truck: truckId })}`;

/** Fetching to the waiting area: for one planned truck, or the next one. */
export const palletFetchPath = (
  target: {
    readonly truckId?: string | undefined;
    readonly buildingId?: string | undefined;
  } = {},
) => {
  const params = new URLSearchParams();
  if (target.truckId) params.set("truck", target.truckId);
  if (target.buildingId) params.set("building", target.buildingId);
  const query = params.toString();
  return `${ROUTES.palletFetch}${query ? `?${query}` : ""}`;
};

/** Planning the trucks; with an id the one that is planned. */
export const palletPlanPath = (truckId?: string) =>
  `${ROUTES.palletPlan}${truckId ? `?${new URLSearchParams({ truck: truckId })}` : ""}`;

/**
 * What is on the road, the customers of one truck, or one of those;
 * `warehouseId` as above.
 */
export const palletRoadPath = (
  target: {
    readonly truckId?: string | undefined;
    readonly sendingId?: string | undefined;
    readonly warehouseId?: string | undefined;
  } = {},
) => {
  const params = new URLSearchParams();
  if (target.warehouseId) params.set("warehouseId", target.warehouseId);
  if (target.truckId) params.set("truck", target.truckId);
  if (target.sendingId) params.set("sending", target.sendingId);
  const query = params.toString();
  return `${ROUTES.palletArrival}${query ? `?${query}` : ""}`;
};

/**
 * Storing with a phone. With a pallet it opens on that pallet, and with a spot
 * (its `locations` id or its code) that spot is the one offered.
 */
export const palletStorePath = (
  target: {
    readonly palletId?: string | undefined;
    readonly spot?: string | undefined;
    /** Without a pallet: whose waiting pallets come first. */
    readonly buildingId?: string | undefined;
  } = {},
) => {
  const query = new URLSearchParams();
  if (target.palletId) query.set("pallet", target.palletId);
  if (target.spot) query.set("spot", target.spot);
  if (target.buildingId) query.set("building", target.buildingId);
  const text = query.toString();
  return `${ROUTES.palletStore}${text ? `?${text}` : ""}`;
};

/** At a machine: says what comes next for this pallet. */
export const palletMachinePath = (palletId: string) =>
  `${ROUTES.palletMachine}?${new URLSearchParams({ pallet: palletId })}`;
