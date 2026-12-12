/**
 * Job-scan reads for the inventory dashboard. A job is in stock while it is
 * neither voided nor shipped; every range fixes both as missing, so voided
 * and shipped rows never consume a read. Filters that no index covers
 * (building, storage type, late only) are checked on the rows read.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type {
  TenantDocumentAccess,
  TenantIndexBound,
  TenantIndexEqualityTerm,
} from "../lib/tenantDb";
import {
  businessDate,
  businessDayStart,
} from "../model/finishedGoods/dailyHistory";
import { addDays, inclusiveDayCount } from "../model/hr/calendar";
import type { DashboardFilters } from "./shared";

const TABLE = "finishedGoodsJobScans";
export type Scan = Doc<typeof TABLE>;
/** Most job rows one widget reads; beyond it the widget reports `capped`. */
export const MAX_JOB_ROWS = 2_000;

const LIVE = { field: "voided", value: undefined, missing: true } as const;
const IN_STOCK = {
  field: "shippedAt",
  value: undefined,
  missing: true,
} as const;
const BY_DELIVERY = "by_orgId_warehouseId_voided_shippedAt_deliveryOn";
const warehouse = (warehouseId: Id<"warehouses">): TenantIndexEqualityTerm => ({
  field: "warehouseId",
  value: warehouseId,
});

/** Jobs in stock whose delivery date is within the bounds, earliest first. */
export function jobsByDeliveryDate(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  bounds: { lower: TenantIndexBound; upper: TenantIndexBound },
) {
  return db.byIndex<Scan>(
    TABLE,
    BY_DELIVERY,
    [warehouse(warehouseId), LIVE, IN_STOCK],
    { field: "deliveryOn", ...bounds },
  );
}

/** Late: a delivery date before today. The empty string sorts before every date. */
export const LATE = (today: string) => ({
  lower: { value: "", inclusive: true },
  upper: { value: today, inclusive: false },
});
/** Due soon: today through `soonDays` from today. */
export const DUE_SOON = (today: string, soonDays: number) => ({
  lower: { value: today, inclusive: true },
  upper: { value: addDays(today, soonDays), inclusive: true },
});

/** Jobs in stock without a readable delivery date (missing, unreadable or never read). */
export function undatedJobs(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
) {
  return db.byIndex<Scan>(TABLE, BY_DELIVERY, [
    warehouse(warehouseId),
    LIVE,
    IN_STOCK,
    { field: "deliveryOn", value: undefined, missing: true },
  ]);
}

/**
 * Jobs in stock, oldest scan first: one range per filtered customer, or the
 * whole warehouse. `scannedBefore` keeps only scans before that instant.
 */
export function stockJobs(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerIds: readonly Id<"customers">[] | undefined,
  scannedBefore?: number,
) {
  const range =
    scannedBefore === undefined
      ? undefined
      : {
          field: "createdAt",
          upper: { value: scannedBefore, inclusive: false },
        };
  if (!customerIds?.length)
    return [
      db.byIndex<Scan>(
        TABLE,
        "by_orgId_warehouseId_voided_shippedAt_createdAt",
        [warehouse(warehouseId), LIVE, IN_STOCK],
        range,
      ),
    ];
  return [...new Set(customerIds)].map((customerId) =>
    db.byIndex<Scan>(
      TABLE,
      "by_orgId_warehouseId_customerId_voided_shippedAt_createdAt",
      [
        warehouse(warehouseId),
        { field: "customerId", value: customerId },
        LIVE,
        IN_STOCK,
      ],
      range,
    ),
  );
}

/** Jobs in stock with a mapped location (zone), oldest scan first. */
export const mappedStockJobs = (
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
) =>
  db.byIndex<Scan>(
    TABLE,
    "by_orgId_warehouseId_voided_shippedAt_mapped_createdAt",
    [warehouse(warehouseId), LIVE, IN_STOCK, { field: "mapped", value: true }],
  );

/** Scans before this instant have been in stock at least `days` days. */
export const inStockSince = (timezone: string, today: string, days: number) =>
  businessDayStart(timezone, addDays(today, 1 - days));

export function matchesFilters(
  scan: Scan,
  filters: DashboardFilters,
  today: string,
) {
  const has = <T>(list: readonly T[] | undefined, value: T | undefined) =>
    !list?.length || (value !== undefined && list.includes(value));
  return (
    has(filters.customerIds, scan.customerId) &&
    has(filters.buildingIds, scan.buildingId) &&
    has(filters.storageFormats, scan.storageFormat) &&
    (!filters.lateOnly ||
      (scan.deliveryOn !== undefined && scan.deliveryOn < today))
  );
}

/** Whole business days between two dates; 0 when `to` is not later. */
export const daysAfter = (from: string, to: string) =>
  Math.max(0, inclusiveDayCount(from, to) - 1);

export const daysInStock = (scan: Scan, timezone: string, today: string) =>
  daysAfter(businessDate(timezone, scan.createdAt), today);

/** One job as the dashboard lists it. */
export function jobRow(
  scan: Scan,
  timezone: string,
  today: string,
  customerNames: ReadonlyMap<string, string>,
) {
  return {
    id: scan._id,
    factoryOrder: scan.factoryOrder,
    customerId: scan.customerId ?? null,
    customerName:
      (scan.customerId && customerNames.get(scan.customerId)) ??
      scan.customer ??
      null,
    partName: scan.partName ?? null,
    quantity: scan.quantity ?? null,
    deliveryOn: scan.deliveryOn ?? null,
    daysLate:
      scan.deliveryOn === undefined ? 0 : daysAfter(scan.deliveryOn, today),
    scannedOn: businessDate(timezone, scan.createdAt),
    daysInStock: daysInStock(scan, timezone, today),
    buildingId: scan.buildingId ?? null,
    zoneId: scan.zoneId ?? null,
    location: scan.locationCode ?? scan.locationText,
    storageFormat: scan.storageFormat ?? null,
  };
}
