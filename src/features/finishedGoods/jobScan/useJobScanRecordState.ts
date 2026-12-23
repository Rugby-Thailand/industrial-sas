"use client";

import { useCatalogueUrlState } from "@/hooks/useCatalogueUrlState";
import type {
  JobScanSearchFacets,
  JobScanSearchField,
} from "../../../../convex/model/finishedGoods/jobScans";
import { isIsoDate } from "../../../../convex/model/hr/calendar";
import {
  JOB_SCAN_LIST_FILTERS,
  type JobScanListFilter,
} from "../../../../convex/model/finishedGoods/jobShipments";

export type JobScanRecordState = {
  filter: JobScanListFilter;
  search: string;
  searchField?: JobScanSearchField | undefined;
  exactCode?: true | undefined;
  locationId?: string | undefined;
  facets?: JobScanSearchFacets | undefined;
  /** One linked customer's jobs. The link never carries their name. */
  customerId?: string | undefined;
  /** In-stock jobs to be delivered by this business date, earliest first. */
  dueBy?: string | undefined;
  /** Opened to ship what is due: tick the jobs the first answer lists. */
  pick?: true | undefined;
};

const initial: JobScanRecordState = { filter: "UNMAPPED", search: "" };
const FILTERS: readonly JobScanListFilter[] = JOB_SCAN_LIST_FILTERS;
const SEARCH_FIELDS: readonly JobScanSearchField[] = [
  "location",
  "factoryOrder",
  "productBarcodeText",
  "partName",
  "customer",
];

function readFacets(value: unknown): JobScanSearchFacets | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { building, floor, storageFormat } = value as Record<string, unknown>;
  const facets: JobScanSearchFacets = {};
  if (typeof building === "string" && building.trim())
    facets.building = building.trim().slice(0, 200);
  if (typeof floor === "number" && Number.isSafeInteger(floor) && floor >= 0)
    facets.floor = floor;
  if (
    storageFormat === "PALLET" ||
    storageFormat === "BOX" ||
    storageFormat === "OTHER"
  )
    facets.storageFormat = storageFormat;
  return Object.keys(facets).length ? facets : undefined;
}

function read(value: unknown): JobScanRecordState {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return initial;
  const state = value as Record<string, unknown>;
  const search =
    typeof state.search === "string" ? state.search.slice(0, 200) : "";
  const facets = readFacets(state.facets);
  const locationId =
    search.trim() &&
    typeof state.locationId === "string" &&
    /^[a-z0-9]+$/i.test(state.locationId) &&
    state.locationId.length <= 100
      ? state.locationId
      : undefined;
  const searchField = search.trim()
    ? SEARCH_FIELDS.find((field) => field === state.searchField)
    : undefined;
  const exactCode =
    !locationId &&
    search.trim() &&
    state.exactCode === true &&
    (!searchField ||
      searchField === "factoryOrder" ||
      searchField === "productBarcodeText");
  const customerId =
    typeof state.customerId === "string" &&
    /^[\w-]{1,64}$/.test(state.customerId)
      ? state.customerId
      : undefined;
  const filter = FILTERS.includes(state.filter as JobScanListFilter)
    ? (state.filter as JobScanListFilter)
    : initial.filter;
  // A shipped job is not due any more.
  const dueBy =
    filter !== "SHIPPED" &&
    typeof state.dueBy === "string" &&
    isIsoDate(state.dueBy)
      ? state.dueBy
      : undefined;
  return {
    filter,
    search,
    ...(locationId ? { locationId } : {}),
    ...(!locationId && searchField ? { searchField } : {}),
    ...(exactCode ? { exactCode: true } : {}),
    ...(facets ? { facets } : {}),
    ...(customerId ? { customerId } : {}),
    ...(dueBy ? { dueBy } : {}),
    ...(dueBy && state.pick === true ? { pick: true } : {}),
  };
}

const codec = {
  decode(encoded: string | null) {
    try {
      return encoded ? read(JSON.parse(encoded)) : initial;
    } catch {
      return initial;
    }
  },
  encode: (state: JobScanRecordState) =>
    state.filter === initial.filter &&
    !state.search &&
    !state.facets &&
    !state.customerId &&
    !state.dueBy
      ? null
      : JSON.stringify(state),
  readPreference: read,
  // Only the status view is remembered; a search is restored from history.
  writePreference: (state: JobScanRecordState) => ({ filter: state.filter }),
};
const options = {
  parameter: "scans",
  scopeField: "jobScanRecordsScope",
  event: "job-scan-records-state",
  codec,
};

/** Status and search live in the URL so Back, Forward and refresh restore them. */
export function useJobScanRecordState(viewKey: string) {
  return useCatalogueUrlState(viewKey, options);
}
