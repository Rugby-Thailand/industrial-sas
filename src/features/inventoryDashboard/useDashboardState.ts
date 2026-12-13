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
  // Tabs, filters and the period are not steps: Back leaves the dashboard.
  history: "replace" as const,
  // A bookmark or the menu link opens with the remembered filters: the link
  // shows them too, so copying it reproduces the screen.
  linkRemembered: true,
};

/** Tab, filters and period live in the page link, so a reload or a shared link restores them. */
export function useDashboardState(scope: string) {
  return useCatalogueUrlState(scope, options);
}
