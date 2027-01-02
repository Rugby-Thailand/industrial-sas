import type { Doc } from "../_generated/dataModel";
import type { JobScanListFilter } from "../model/finishedGoods/jobShipments";
import type { TenantDocumentAccess, TenantIndexEquality } from "./tenantDb";

const TABLE = "finishedGoodsJobScans";
const LIVE = { field: "voided", value: undefined, missing: true } as const;
const IN_STOCK = {
  field: "shippedAt",
  value: undefined,
  missing: true,
} as const;

/**
 * One filter's scans, newest scan first. In-stock filters fix `voided` and
 * `shippedAt` as missing, so voided and shipped jobs never consume their
 * reads. `SHIPPED` keeps scan order over all rows; callers recheck each row
 * with `inJobScanListFilter`.
 */
export function jobScanHistoryRange(
  warehouseId: string,
  filter: JobScanListFilter,
): { index: string; equality: TenantIndexEquality } {
  const warehouse = { field: "warehouseId", value: warehouseId };
  if (filter === "SHIPPED")
    return { index: "by_orgId_warehouseId_createdAt", equality: [warehouse] };
  if (filter === "ALL")
    return {
      index: "by_orgId_warehouseId_voided_shippedAt_createdAt",
      equality: [warehouse, LIVE, IN_STOCK],
    };
  return {
    index: "by_orgId_warehouseId_voided_shippedAt_mapped_createdAt",
    equality: [
      warehouse,
      LIVE,
      IN_STOCK,
      { field: "mapped", value: filter === "MAPPED" },
    ],
  };
}

/** Jobs in stock with a delivery date through `dueBy`, for one customer or all. */
function dueJobs(
  db: TenantDocumentAccess,
  warehouseId: string,
  customerId: string | undefined,
  dueBy: string,
) {
  return db.byIndex<Doc<typeof TABLE>>(
    TABLE,
    customerId === undefined
      ? "by_orgId_warehouseId_voided_shippedAt_deliveryOn"
      : "by_orgId_warehouse_customer_voided_shippedAt_deliveryOn",
    [
      { field: "warehouseId", value: warehouseId },
      ...(customerId === undefined
        ? []
        : [{ field: "customerId", value: customerId }]),
      LIVE,
      IN_STOCK,
    ],
    {
      field: "deliveryOn",
      // The empty string sorts before every date and after a missing one.
      lower: { value: "", inclusive: true },
      upper: { value: dueBy, inclusive: true },
    },
  );
}

/**
 * The records list: newest scan first in stock, newest shipment first when
 * shipped. `customerId` and `dueBy` narrow the range itself, so other jobs
 * never consume the read.
 */
export function jobScanListReader(
  db: TenantDocumentAccess,
  warehouseId: string,
  filter: JobScanListFilter,
  {
    customerId,
    dueBy,
    shippedSince = 0,
  }: {
    readonly customerId?: string | undefined;
    readonly dueBy?: string | undefined;
    /** Of one customer: shipped then or later. */
    readonly shippedSince?: number | undefined;
  } = {},
) {
  if (filter !== "SHIPPED" && dueBy !== undefined)
    return dueJobs(db, warehouseId, customerId, dueBy);
  if (customerId !== undefined)
    return filter === "SHIPPED"
      ? db.byIndex<Doc<typeof TABLE>>(
          TABLE,
          "by_orgId_warehouseId_customerId_voided_shippedAt_createdAt",
          [
            { field: "warehouseId", value: warehouseId },
            { field: "customerId", value: customerId },
            LIVE,
          ],
          {
            field: "shippedAt",
            lower: { value: shippedSince, inclusive: true },
          },
        )
      : customerStockJobs(
          db,
          customerId,
          warehouseId,
          filter === "ALL" ? undefined : filter === "MAPPED",
        );
  if (filter !== "SHIPPED") {
    const { index, equality } = jobScanHistoryRange(warehouseId, filter);
    return db.byIndex<Doc<typeof TABLE>>(TABLE, index, equality);
  }
  return db.byIndex<Doc<typeof TABLE>>(
    TABLE,
    "by_orgId_warehouseId_voided_shippedAt_createdAt",
    [{ field: "warehouseId", value: warehouseId }, LIVE],
    { field: "shippedAt", lower: { value: 0, inclusive: true } },
  );
}

/** A customer's live jobs in stock in one warehouse, newest scan first. */
export function customerStockJobs(
  db: TenantDocumentAccess,
  customerId: string,
  warehouseId: string,
  mapped?: boolean,
) {
  const equality: TenantIndexEquality = [
    { field: "warehouseId", value: warehouseId },
    { field: "customerId", value: customerId },
    LIVE,
    IN_STOCK,
  ];
  return mapped === undefined
    ? db.byIndex<Doc<typeof TABLE>>(
        TABLE,
        "by_orgId_warehouseId_customerId_voided_shippedAt_createdAt",
        equality,
      )
    : db.byIndex<Doc<typeof TABLE>>(
        TABLE,
        // Convex limits index names to 64 characters.
        "by_orgId_warehouse_customer_voided_shippedAt_mapped_createdAt",
        [...equality, { field: "mapped", value: mapped }],
      );
}
