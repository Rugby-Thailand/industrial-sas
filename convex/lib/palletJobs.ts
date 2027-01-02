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
 * Every day there is. A job without one sorts before all of them, so a range
 * on the day that has no lower end would take it for the latest one of all.
 */
export const ANY_DAY: TenantIndexRange = {
  field: "deliveryOn",
  // The empty string sorts before every day and after a missing one.
  lower: { value: "", inclusive: true },
};
const NO_DAY = {
  field: "deliveryOn",
  value: undefined,
  missing: true,
} as const;

/**
 * Open jobs on pallets by delivery day, the earliest first: what still has to
 * be delivered, from the day a job is added until all of it left. `within`
 * fixes the day (and when it was added), `range` is on what follows. Those
 * without a day are in `undatedPalletJobs`.
 */
export const palletJobsByDay = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  within: TenantIndexEquality = [],
  range: TenantIndexRange | undefined = within.length ? undefined : ANY_DAY,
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
  range: TenantIndexRange = ANY_DAY,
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
 * Open jobs that have no delivery day yet, as they were added: a warehouse's,
 * or one customer's there. They are never late and never due.
 */
export const undatedPalletJobs = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId?: Id<"customers">,
) =>
  db.byIndex<PalletJob>(
    "stockPackJobs",
    customerId
      ? "by_orgId_warehouseId_customerId_status_deliveryOn"
      : "by_orgId_warehouseId_status_deliveryOn",
    [
      inWarehouse(warehouseId),
      ...(customerId ? [{ field: "customerId", value: customerId }] : []),
      OPEN,
      NO_DAY,
    ],
  );

/**
 * All open jobs, the earliest day first and those without a day at the end.
 * Each kind has its own limit, so one never takes the place of the other.
 */
export async function openPalletJobs(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
) {
  const [dated, undated] = await Promise.all([
    palletJobsByDay(db, warehouseId).upTo(MAX_OPEN_PALLET_JOBS),
    undatedPalletJobs(db, warehouseId).upTo(MAX_OPEN_PALLET_JOBS),
  ]);
  return {
    dated,
    undated,
    rows: [...dated.rows, ...undated.rows],
    truncated: dated.truncated || undated.truncated,
  };
}

/**
 * Open jobs of a product that customers' orders made. Their boxes go to the
 * customer of the order and to nobody else.
 */
export const orderedPalletJobs = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  productId: string,
) =>
  db.byIndex<PalletJob>(
    "stockPackJobs",
    "by_orgId_warehouseId_productId_status_orderId",
    [inWarehouse(warehouseId), { field: "productId", value: productId }, OPEN],
    // A job without an order sorts before the empty string.
    { field: "orderId", lower: { value: "", inclusive: true } },
  );

/** A customer's open jobs by when they were added. Read them from the end. */
export const newestPalletJobs = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
) =>
  db.byIndex<PalletJob>(
    "stockPackJobs",
    "by_orgId_warehouseId_customerId_status_createdAt",
    [
      inWarehouse(warehouseId),
      { field: "customerId", value: customerId },
      OPEN,
    ],
  );

/**
 * Open jobs of which a pallet was packed, the one that was packed first at the
 * top: a warehouse's, or one customer's there. `packedBefore` keeps only those
 * from before that instant. Every job in stock is among them (`isInStock`);
 * one of which everything left that was made so far is too.
 */
export const startedPalletJobs = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId?: Id<"customers">,
  packedBefore?: number,
) =>
  db.byIndex<PalletJob>(
    "stockPackJobs",
    customerId
      ? "by_orgId_warehouseId_customerId_status_firstPackedAt"
      : "by_orgId_warehouseId_status_firstPackedAt",
    [
      inWarehouse(warehouseId),
      ...(customerId ? [{ field: "customerId", value: customerId }] : []),
      OPEN,
    ],
    {
      field: "firstPackedAt",
      // Without one nothing is packed yet; that sorts before every number.
      lower: { value: 0, inclusive: true },
      ...(packedBefore === undefined
        ? {}
        : { upper: { value: packedBefore, inclusive: false } }),
    },
  );

/**
 * A customer's closed jobs of which something left, by the last time some of
 * it did. A job that was cancelled is not among them: nothing of it is out.
 * `OPEN`: those of which a part left and the rest is still to come.
 */
export const leftPalletJobs = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
  status: "OPEN" | "CLOSED" = "CLOSED",
  since = 0,
) =>
  db.byIndex<PalletJob>(
    "stockPackJobs",
    "by_orgId_warehouseId_customerId_status_lastLeftAt",
    [
      inWarehouse(warehouseId),
      { field: "customerId", value: customerId },
      { field: "status", value: status },
    ],
    { field: "lastLeftAt", lower: { value: since, inclusive: true } },
  );

/** A job is in stock while a pallet of it is here, once, however many. */
export const isInStock = ({ palletsHere }: Pick<PalletJob, "palletsHere">) =>
  palletsHere > 0;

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
const MAX_WITHOUT_KEY = 2_000;

type Sheet = Doc<"finishedGoodsJobScans">;

/** The paper sheets that are still in the warehouse, by the number in the index. */
const stockSheets =
  (db: TenantDocumentAccess, warehouseId: string) =>
  (numberKeyIs: { value: string } | "MISSING") =>
    db.byIndex<Sheet>(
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

/**
 * The paper sheets with this number that are still in the warehouse, however
 * it is written there, the first `most` of them. Sheets from before they had
 * a `numberKey` are compared one by one until
 * `finishedGoods/jobScanNumberKeys` has filled it in; with more of them than
 * one read allows, `unknown` says that there may be others.
 */
export async function sheetsHere(
  db: TenantDocumentAccess,
  warehouseId: string,
  number: string,
  most: number,
): Promise<{
  readonly rows: readonly Sheet[];
  readonly truncated: boolean;
  readonly unknown: boolean;
}> {
  const key = numberKey(number);
  const inStock = stockSheets(db, warehouseId);
  const [same, old] = await Promise.all([
    inStock({ value: key }).upTo(most),
    inStock("MISSING").upTo(MAX_WITHOUT_KEY),
  ]);
  const rows = [
    ...same.rows,
    ...old.rows.filter((sheet) => numberKey(sheet.factoryOrder) === key),
  ];
  return {
    rows: rows.slice(0, most),
    truncated: same.truncated || rows.length > most,
    unknown: old.truncated,
  };
}

/**
 * Whether a paper sheet with a number is still in the warehouse. The sheets
 * without a `numberKey` are read once, for a change that asks about many
 * numbers and writes no sheet.
 */
export function sheetChecker(db: TenantDocumentAccess, warehouseId: string) {
  const inStock = stockSheets(db, warehouseId);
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

/** Whether a paper sheet with this number is still in the warehouse. */
export const sheetsInStock = (
  db: TenantDocumentAccess,
  warehouseId: string,
  number: string,
) => sheetChecker(db, warehouseId)(number);
