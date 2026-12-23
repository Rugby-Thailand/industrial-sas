"use client";

import { preferences } from "@/lib/browser/storage";
import { useCatalogueUrlState } from "@/hooks/useCatalogueUrlState";
import {
  NO_FILTERS,
  readFilters,
  type CustomerFilterState,
} from "./customerFilterState";

export type CustomerStatusFilter = "ACTIVE" | "ARCHIVED" | "ALL";

/** The whole directory, or only customers with something due. */
type CustomerListMode = "ALL" | "DUE";

interface CustomerCatalogueState {
  mode: CustomerListMode;
  search: string;
  status: CustomerStatusFilter;
  filters: CustomerFilterState;
}

/** Active customers first: archived ones stay one filter away (plan: List). */
const initial: CustomerCatalogueState = {
  mode: "ALL",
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
        mode: state.mode === "DUE" ? "DUE" : "ALL",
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
    encode: ({ mode, ...state }: CustomerCatalogueState) =>
      JSON.stringify(mode === "ALL" ? state : { mode, ...state }),
    // A remembered search from any earlier build is ignored, never restored.
    readPreference: (value: unknown) => ({
      ...read(value),
      mode: "ALL" as const,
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

/** Mode, search, status and filters live in the URL, so Back to the list restores them; only the status is remembered between visits. */
export function useCustomerCatalogueState(scope: string) {
  return useCatalogueUrlState(scope, options);
}

export function readRememberedCustomerStatus(
  scope: string,
): CustomerStatusFilter {
  return preferences.read(scope, options.codec.readPreference, initial).status;
}
