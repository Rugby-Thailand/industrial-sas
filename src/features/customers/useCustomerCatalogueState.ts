"use client";

import { preferences } from "@/lib/browser/storage";
import { useCatalogueUrlState } from "@/hooks/useCatalogueUrlState";
import {
  NO_FILTERS,
  readFilters,
  type CustomerFilterState,
} from "./customerFilterState";

export type CustomerStatusFilter = "ACTIVE" | "ARCHIVED" | "ALL";

interface CustomerCatalogueState {
  search: string;
  status: CustomerStatusFilter;
  filters: CustomerFilterState;
}

/** Active customers first: archived ones stay one filter away (plan: List). */
const initial: CustomerCatalogueState = {
  search: "",
  status: "ACTIVE",
  filters: NO_FILTERS,
};

function read(value: unknown): CustomerCatalogueState {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return initial;
  const state = value as Record<string, unknown>;
  return typeof state.search === "string" &&
    (state.status === "ACTIVE" ||
      state.status === "ARCHIVED" ||
      state.status === "ALL")
    ? {
        search: state.search,
        status: state.status,
        filters: readFilters(state.filters),
      }
    : initial;
}

const options = {
  parameter: "customers",
  scopeField: "customerCatalogueScope",
  event: "customer-catalogue-state",
  codec: {
    decode(encoded: string | null) {
      try {
        return encoded ? read(JSON.parse(encoded)) : initial;
      } catch {
        return initial;
      }
    },
    encode: (state: CustomerCatalogueState) => JSON.stringify(state),
    // A remembered search from any earlier build is ignored, never restored.
    readPreference: (value: unknown) => ({
      ...read(value),
      search: "",
      filters: NO_FILTERS,
    }),
    // Only the status filter is remembered between visits. A search can be
    // an exact tax ID, and filters belong to one task, so both live only in
    // this page's history entry.
    writePreference: (state: CustomerCatalogueState) => ({
      search: "",
      status: state.status,
    }),
  },
};

/** Search, status and filters live in the URL, so Back to the list restores them; only the status is remembered between visits. */
export function useCustomerCatalogueState(scope: string) {
  return useCatalogueUrlState(scope, options);
}

export function readRememberedCustomerStatus(
  scope: string,
): CustomerStatusFilter {
  return preferences.read(scope, options.codec.readPreference, initial).status;
}
