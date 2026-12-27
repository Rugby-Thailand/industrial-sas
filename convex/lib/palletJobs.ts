/**
 * What finished goods and the dashboard have to know about jobs on pallets.
 * It is here, not in `convex/stock`, because the stock commands are built on
 * both of them and an import back would close a cycle.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { numberKey } from "../model/stock/packJobs";
import type {
  TenantDocumentAccess,
  TenantIndexEquality,
  TenantIndexRange,
} from "./tenantDb";

export type PalletJob = Doc<"stockPackJobs">;

/** Open jobs one read holds, as many as the Jobs page lists. A row is small. */
export const MAX_OPEN_PALLET_JOBS = 500;

const OPEN = { field: "status", value: "OPEN" } as const;
const inWarehouse = (value: Id<"warehouses">) => ({
  field: "warehouseId",
  value,
});

/**
 * Open jobs on pallets by delivery day, the earliest first: what still has to
 * be delivered, from the day a job is added until all of it left. `within`
 * fixes the day (and when it was added), `range` is on what follows.
 */
export const palletJobsByDay = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  within: TenantIndexEquality = [],
  range?: TenantIndexRange,
) =>
  db.byIndex<PalletJob>(
    "stockPackJobs",
    "by_orgId_warehouseId_status_deliveryOn",
    [inWarehouse(warehouseId), OPEN, ...within],
    range,
  );

/** The same for one customer. */
export const customerPalletJobsByDay = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
  range?: TenantIndexRange,
) =>
  db.byIndex<PalletJob>(
    "stockPackJobs",
    "by_orgId_warehouseId_customerId_status_deliveryOn",
    [
      inWarehouse(warehouseId),
      { field: "customerId", value: customerId },
      OPEN,
    ],
    range,
  );

/**
 * Whether a warehouse has or had a job on pallets, or one customer there.
 * Reads one row.
 */
export const everHadPalletJob = async (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId?: Id<"customers">,
) =>
  (await db
    .byIndex<PalletJob>(
      "stockPackJobs",
      "by_orgId_warehouseId_customerId_status_deliveryOn",
      [
        inWarehouse(warehouseId),
        ...(customerId ? [{ field: "customerId", value: customerId }] : []),
      ],
    )
    .first()) !== null;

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
    .byIndex<PalletJob>("stockPackJobs", "by_orgId_warehouseId_numberKey", [
      { field: "warehouseId", value: warehouseId },
      { field: "numberKey", value: key },
    ])
    .unique();
}

/**
 * Read at once. An old sheet is a few kB with its AI text, and one change may
 * read 16 MiB.
 */
export const MAX_WITHOUT_KEY = 2_000;

/**
 * Whether a paper sheet with a number is still in the warehouse, however it is
 * written there. Sheets from before they had a `numberKey` are compared one by
 * one until `finishedGoods/jobScanNumberKeys` has filled it in; with more of
 * them than one read allows, nobody can tell. They are read once, for a change
 * that asks about many numbers and writes no sheet.
 */
export function sheetChecker(db: TenantDocumentAccess, warehouseId: string) {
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
  let without: ReturnType<ReturnType<typeof inStock>["upTo"]> | undefined;
  return async (number: string): Promise<"NONE" | "HERE" | "UNKNOWN"> => {
    const key = numberKey(number);
    const [same, old] = await Promise.all([
      inStock({ value: key }).first(),
      (without ??= inStock("MISSING").upTo(MAX_WITHOUT_KEY)),
    ]);
    if (same || old.rows.some((sheet) => numberKey(sheet.factoryOrder) === key))
      return "HERE";
    return old.truncated ? "UNKNOWN" : "NONE";
  };
}

export const sheetsInStock = (
  db: TenantDocumentAccess,
  warehouseId: string,
  number: string,
) => sheetChecker(db, warehouseId)(number);
