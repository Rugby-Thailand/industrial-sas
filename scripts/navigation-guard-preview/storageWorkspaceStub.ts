import { useSearchParams } from "next/navigation";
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
    "masterData.storageLayout.activate",
  ],
};

export const CatalogueWorkspaceContext = createContext(false);

/** `?fixture-scope=warehouse`: an organization with two open warehouses. */
const scopedWorkspace: WorkspaceContextValue = {
  ...workspace,
  organization: { id: "fixture-org", name: "Navigation fixture" },
  warehouses: [
    { id: "fixture-warehouse", code: "WH-01", name: "Main fixture warehouse" },
    { id: "fixture-overflow", code: "WH-02", name: "Overflow" },
  ],
  selectedWarehouseId: "fixture-warehouse",
  selectable: true,
};

export function useWorkspace() {
  const catalogue = useContext(CatalogueWorkspaceContext);
  const scoped = useSearchParams().get("fixture-scope") === "warehouse";
  return catalogue ? catalogueWorkspace : scoped ? scopedWorkspace : workspace;
}
