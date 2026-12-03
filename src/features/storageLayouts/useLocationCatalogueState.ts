"use client";

import { useCatalogueUrlState } from "@/hooks/useCatalogueUrlState";

export const OCCUPANCY_FILTERS = [
  "ALL",
  "OCCUPIED",
  "RESERVED",
  "EMPTY",
] as const;
export type LocationCatalogueState = {
  view: "cards" | "table";
  search: string;
  status: "ALL" | "DRAFT" | "ACTIVE" | "ARCHIVED";
  building: string;
  floor: string;
  occupancy?: (typeof OCCUPANCY_FILTERS)[number];
  selection?:
    | {
        locationId: string;
        code: string;
        zoneId?: string;
        supportPositionId?: string;
      }
    | undefined;
};
const initial: LocationCatalogueState = {
  view: "cards",
  search: "",
  status: "ALL",
  building: "ALL",
  floor: "ALL",
};

function readSelection(value: unknown): LocationCatalogueState["selection"] {
  if (typeof value !== "object" || value === null) return;
  const { code, locationId, zoneId, supportPositionId } = value as Record<
    string,
    unknown
  >;
  if (
    typeof code !== "string" ||
    typeof locationId !== "string" ||
    !/^[a-z0-9]{1,100}$/i.test(locationId)
  )
    return;
  return {
    code: code.slice(0, 200),
    locationId,
    ...(typeof supportPositionId === "string" &&
    /^[a-z0-9]{1,100}$/i.test(supportPositionId)
      ? { supportPositionId }
      : {}),
    ...(typeof zoneId === "string" && /^[a-z0-9]{1,100}$/i.test(zoneId)
      ? { zoneId }
      : {}),
  };
}

function read(value: unknown): LocationCatalogueState {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return initial;
  const p = value as Record<string, unknown>;
  if (
    (p.view === "cards" || p.view === "table") &&
    (p.status === "ALL" ||
      p.status === "DRAFT" ||
      p.status === "ACTIVE" ||
      p.status === "ARCHIVED") &&
    typeof p.search === "string" &&
    typeof p.building === "string" &&
    typeof p.floor === "string" &&
    (p.floor === "ALL" || /^[1-9]\d*$/.test(p.floor))
  ) {
    const selection = readSelection(p.selection);
    return {
      view: p.view,
      status: p.status,
      search: p.search,
      building: p.building,
      floor: p.floor,
      ...(p.occupancy === "OCCUPIED" ||
      p.occupancy === "RESERVED" ||
      p.occupancy === "EMPTY"
        ? { occupancy: p.occupancy }
        : {}),
      ...(selection ? { selection } : {}),
    };
  }
  return initial;
}

const codec = {
  decode(encoded: string | null) {
    try {
      return encoded ? read(JSON.parse(encoded)) : initial;
    } catch {
      return initial;
    }
  },
  encode: (state: LocationCatalogueState) => JSON.stringify(state),
  readPreference: read,
  writePreference: ({
    selection: _selection,
    ...state
  }: LocationCatalogueState) => state,
};
const options = {
  parameter: "locations",
  scopeField: "locationCatalogueScope",
  event: "location-catalogue-state",
  codec,
};
const buildingsOptions = {
  ...options,
  codec: {
    ...codec,
    readPreference(value: unknown) {
      const state = read(value);
      return state.view === "cards" ? state : initial;
    },
  },
};
const locationsOptions = {
  ...options,
  codec: {
    ...codec,
    encode(state: LocationCatalogueState) {
      const { search, status, building, floor, occupancy, selection } = state;
      return !search &&
        status === "ALL" &&
        building === "ALL" &&
        floor === "ALL" &&
        (!occupancy || occupancy === "ALL") &&
        !selection
        ? null
        : codec.encode(state);
    },
  },
};
const viewOptions = {
  legacy: options,
  buildings: buildingsOptions,
  locations: locationsOptions,
};
export function useLocationCatalogueState(
  key: string,
  entry: keyof typeof viewOptions = "legacy",
) {
  return useCatalogueUrlState(key, viewOptions[entry]);
}
