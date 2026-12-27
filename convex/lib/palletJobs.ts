/**
 * What finished goods and the dashboard have to know about jobs on pallets.
 * It is here, not in `convex/stock`, because the stock commands are built on
 * both of them and an import back would close a cycle.
 */
import type { Doc } from "../_generated/dataModel";
import { numberKey } from "../model/stock/packJobs";
import type { TenantDocumentAccess } from "./tenantDb";

/**
 * The job on pallets with this number, open or closed. A job that was
 * cancelled gave its number back, so it is not found; unless a pallet of it is
 * missing or written off and can still turn up.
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

/**
 * Read at once. An old sheet is a few kB with its AI text, and one change may
 * read 16 MiB.
 */
const MAX_WITHOUT_KEY = 2_000;

/**
 * Whether a paper sheet with this number is still in the warehouse, however
 * it is written there. Sheets from before they had a `numberKey` are compared
 * one by one until `finishedGoods/jobScanNumberKeys` has filled it in; with
 * more of them than one read allows, nobody can tell.
 */
export async function sheetsInStock(
  db: TenantDocumentAccess,
  warehouseId: string,
  number: string,
): Promise<"NONE" | "HERE" | "UNKNOWN"> {
  const key = numberKey(number);
  const inStock = (numberKeyIs: { value: string } | "MISSING") =>
    db.byIndex<Doc<"finishedGoodsJobScans">>(
      "finishedGoodsJobScans",
      "by_orgId_warehouseId_voided_shippedAt_numberKey",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "voided", value: undefined, missing: true },
        { field: "shippedAt", value: undefined, missing: true },
        numberKeyIs === "MISSING"
          ? { field: "numberKey", value: undefined, missing: true }
          : { field: "numberKey", ...numberKeyIs },
      ],
    );
  const [same, old] = await Promise.all([
    inStock({ value: key }).first(),
    inStock("MISSING").upTo(MAX_WITHOUT_KEY),
  ]);
  if (same || old.rows.some((sheet) => numberKey(sheet.factoryOrder) === key))
    return "HERE";
  return old.truncated ? "UNKNOWN" : "NONE";
}
