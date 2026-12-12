"use client";

import { useCatalogueUrlState } from "@/hooks/useCatalogueUrlState";
import {
  decodeDashboardState,
  readDashboardState,
  serializeDashboardState,
  type DashboardLinkState,
} from "./dashboardState";

const codec = {
  decode: decodeDashboardState,
  encode: (state: DashboardLinkState) => serializeDashboardState(state) || null,
  readPreference: readDashboardState,
  // Filters and tab are remembered; the period follows today unless linked.
  writePreference: (state: DashboardLinkState) => {
    const encoded = serializeDashboardState({ ...state, period: null });
    return encoded ? JSON.parse(encoded) : {};
  },
};
const options = {
  parameter: "d",
  scopeField: "inventoryDashboardScope",
  event: "inventory-dashboard-state",
  codec,
};

/** Tab, filters and period live in the page link, so Back and shared links restore them. */
export function useDashboardState(scope: string) {
  return useCatalogueUrlState(scope, options);
}
