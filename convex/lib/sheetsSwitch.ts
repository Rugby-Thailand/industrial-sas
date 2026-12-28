/**
 * A warehouse may stop taking new paper sheets once its work is counted by
 * the pallet. Nobody switching anything means on.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantDocumentAccess } from "./tenantDb";

export const sheetsOn = (row: Doc<"stockSettings"> | null) =>
  row?.sheets !== false;

/**
 * Asked inside the mutation that would add a sheet, so it conflicts with the
 * mutation that switches sheets off and one of the two runs again.
 */
export async function sheetsSwitchedOff(
  db: TenantDocumentAccess,
  warehouseId: string,
) {
  const row = await db
    .byIndex<Doc<"stockSettings">>("stockSettings", "by_orgId_warehouseId", [
      { field: "warehouseId", value: warehouseId },
    ])
    .unique();
  return !sheetsOn(row);
}
