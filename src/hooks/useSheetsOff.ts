import { useWorkspace } from "@/components/providers/WorkspaceProvider";

/**
 * True while a warehouse takes no new paper sheets: the chosen one, or the one
 * named. Display only; the server refuses the save itself.
 */
export function useSheetsOff(warehouseId?: string): boolean {
  const { warehouses, selectedWarehouseId } = useWorkspace();
  const id = warehouseId ?? selectedWarehouseId;
  // Several screens' own tests give a workspace without its warehouses.
  return (
    warehouses?.some(
      (warehouse) => warehouse.id === id && warehouse.sheetsOff === true,
    ) === true
  );
}
