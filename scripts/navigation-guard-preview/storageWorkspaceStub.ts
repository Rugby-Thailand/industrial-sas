import { createContext, useContext } from "react";
import type { WorkspaceContextValue } from "@/components/providers/WorkspaceProvider";
// The real provider and warehouse store, for the opt-in warehouse-scope
// fixtures. Imported by path, so the alias above still stubs every caller.
import {
  useWorkspace as useStoreWorkspace,
  WorkspaceProvider as StoreWorkspaceProvider,
} from "../../src/components/providers/WorkspaceProvider";

export { StoreWorkspaceProvider };
/** True below the real provider: callers then read the real workspace. */
export const StoreWorkspaceContext = createContext(false);

const workspace: WorkspaceContextValue = {
  authenticated: true,
  readiness: { kind: "READY_TO_QUERY" },
  // A ready workspace always has its active organization (synthetic here).
  organization: { id: "fixture-org", name: "Navigation fixture" },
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
  const store = useStoreWorkspace();
  const storeMode = useContext(StoreWorkspaceContext);
  const catalogue = useContext(CatalogueWorkspaceContext);
  const measure = useContext(MeasureWorkspaceContext);
  if (storeMode) return store;
  if (measure) return measureWorkspace;
  return catalogue ? catalogueWorkspace : workspace;
}
