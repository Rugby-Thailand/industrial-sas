/**
 * What finished goods and the dashboard have to know about jobs on pallets.
 * It is here, not in `convex/stock`, because the stock commands are built on
 * both of them and an import back would close a cycle.
 */
import type { Doc } from "../_generated/dataModel";
import { numberKey, numberSpellings } from "../model/stock/packJobs";
import type { TenantDocumentAccess } from "./tenantDb";

/**
 * The job on pallets with this number, open or closed. A job that was
 * cancelled gave its number back, so it is not found.
 */
export async function palletJobByNumber(
  db: TenantDocumentAccess,
  warehouseId: string,
  number: string,
) {
  const key = numberKey(number);
  if (!key) return null;
  return db
    .byIndex<Doc<"stockPackJobs">>(
      "stockPackJobs",
      "by_orgId_warehouseId_numberKey",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "numberKey", value: key },
      ],
    )
    .unique();
}

/** Whether a paper sheet with this number is still in the warehouse. */
export async function sheetsInStock(
  db: TenantDocumentAccess,
  warehouseId: string,
  number: string,
) {
  const sheets = await Promise.all(
    numberSpellings(number).map((factoryOrder) =>
      db
        .byIndex<Doc<"finishedGoodsJobScans">>(
          "finishedGoodsJobScans",
          "by_orgId_warehouseId_voided_shippedAt_factoryOrder",
          [
            { field: "warehouseId", value: warehouseId },
            { field: "voided", value: undefined, missing: true },
            { field: "shippedAt", value: undefined, missing: true },
            { field: "factoryOrder", value: factoryOrder },
          ],
        )
        .first(),
    ),
  );
  return sheets.some((sheet) => sheet !== null);
}
