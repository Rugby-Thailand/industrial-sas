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

const finishedGoodsWorkspace: WorkspaceContextValue = {
  ...catalogueWorkspace,
  warehouses: [
    { id: "fixture-warehouse", code: "WH", name: "Fixture warehouse" },
  ],
  navigationPermissions: [
    ...catalogueWorkspace.navigationPermissions,
    "masterData.storageLayout.read",
  ],
};

export const FinishedGoodsWorkspaceContext = createContext(false);
export const CatalogueWorkspaceContext = createContext(false);

export function useWorkspace() {
  const finishedGoods = useContext(FinishedGoodsWorkspaceContext);
  const catalogue = useContext(CatalogueWorkspaceContext);
  return finishedGoods
    ? finishedGoodsWorkspace
    : catalogue
      ? catalogueWorkspace
      : workspace;
}
