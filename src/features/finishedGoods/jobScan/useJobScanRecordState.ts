"use client";

import { useCatalogueUrlState } from "@/hooks/useCatalogueUrlState";
import type {
  JobScanFilter,
  JobScanSearchFacets,
  JobScanSearchField,
} from "../../../../convex/model/finishedGoods/jobScans";

export type JobScanRecordState = {
  filter: JobScanFilter;
  search: string;
  searchField?: JobScanSearchField | undefined;
  exactCode?: true | undefined;
  locationId?: string | undefined;
  facets?: JobScanSearchFacets | undefined;
  /**
   * A search escaped from the status queue to every record. The queue in
   * `filter` stays the remembered triage view; clearing the search ends it.
   */
  allRecords?: true | undefined;
  /**
   * Exactly the records one save inserted (its first record ID). A receipt
   * view ignores status and search and is never remembered as a preference.
   */
  receipt?: string | undefined;
  /** The archived (reversibly removed) records instead of live ones. */
  archived?: true | undefined;
};

const initial: JobScanRecordState = { filter: "UNMAPPED", search: "" };
const FILTERS: readonly JobScanFilter[] = ["ALL", "UNMAPPED", "MAPPED"];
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
  return {
    filter: FILTERS.includes(state.filter as JobScanFilter)
      ? (state.filter as JobScanFilter)
      : initial.filter,
    search,
    ...(locationId ? { locationId } : {}),
    ...(!locationId && searchField ? { searchField } : {}),
    ...(exactCode ? { exactCode: true } : {}),
    ...(facets ? { facets } : {}),
    ...((search.trim() || facets) && state.allRecords === true
      ? { allRecords: true }
      : {}),
    ...(typeof state.receipt === "string" &&
    /^[a-z0-9]+$/i.test(state.receipt) &&
    state.receipt.length <= 100
      ? { receipt: state.receipt }
      : {}),
    ...(state.archived === true ? { archived: true } : {}),
  };
}

/** The status the ledger query reads: a search escape reads every record. */
export const queriedJobScanFilter = (state: JobScanRecordState) =>
  state.allRecords ? ("ALL" as const) : state.filter;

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
    !state.receipt &&
    !state.archived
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

/** The ledger URL query that opens exactly one save's records. */
export const jobScanReceiptQuery = (receipt: string) =>
  new URLSearchParams({
    [options.parameter]: JSON.stringify({ receipt }),
  }).toString();

/** Status and search live in the URL so Back, Forward and refresh restore them. */
export function useJobScanRecordState(viewKey: string) {
  return useCatalogueUrlState(viewKey, options);
}
