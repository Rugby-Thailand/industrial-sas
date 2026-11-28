import { createContext, useContext } from "react";
import type { WorkspaceContextValue } from "@/components/providers/WorkspaceProvider";

const workspace: WorkspaceContextValue = {
  authenticated: true,
  readiness: { kind: "READY_TO_QUERY" },
  organization: undefined,
  warehouses: [],
  selectedWarehouseId: undefined,
  selectable: false,
  complete: true,
  loading: false,
  failed: false,
  denied: false,
  permissionsReady: true,
  navigationPermissions: [
    "masterData.warehouse.read",
    "masterData.storageLayout.manage",
  ],
  selectWarehouse: () => {},
};

const catalogueWorkspace: WorkspaceContextValue = {
  ...workspace,
  selectedWarehouseId: "fixture-warehouse",
  navigationPermissions: [
    ...workspace.navigationPermissions,
    "masterData.storageLayout.read",
    "masterData.storageLayout.activate",
  ],
};

/** Batch measurement fixture: one synthetic organization and warehouse. */
const measureWorkspace: WorkspaceContextValue = {
  ...workspace,
  organization: { id: "fixture-org", name: "Navigation fixture" },
  warehouses: [{ id: "fixture-warehouse", code: "FX", name: "Fixture" }],
  selectedWarehouseId: "fixture-warehouse",
};

export const CatalogueWorkspaceContext = createContext(false);
export const MeasureWorkspaceContext = createContext(false);

export function useWorkspace() {
  const catalogue = useContext(CatalogueWorkspaceContext);
  const measure = useContext(MeasureWorkspaceContext);
  return measure
    ? measureWorkspace
    : catalogue
      ? catalogueWorkspace
      : workspace;
}
