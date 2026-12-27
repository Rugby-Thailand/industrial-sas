import type { Doc, Id } from "../_generated/dataModel";
import { customerStockJobs } from "../lib/jobScanStock";
import { customerActivityRow, saysNothing } from "../lib/latestPalletJob";
import type { TenantDocumentAccess } from "../lib/tenantDb";

const MAX_ALIAS_SEARCH_TEXT = 16_000;

/**
 * Single source of truth for whether a job scan belongs in the "Names to
 * review" queue: non-voided, named, and without any link or skip decision.
 */
export function isReviewPendingScan(scan: {
  readonly voided?: true | undefined;
  readonly customer?: string | undefined;
  readonly customerId?: Id<"customers"> | undefined;
  readonly customerLinkSource?: "AUTO" | "MANUAL" | "UNLINKED" | undefined;
}): boolean {
  return (
    scan.voided !== true &&
    scan.customerId === undefined &&
    scan.customerLinkSource === undefined &&
    Boolean(scan.customer?.trim())
  );
}

/**
 * Stored `customerReviewPending` value: `true` for a ticket waiting in review,
 * `false` for an undecided ticket with nothing to review (blank or voided), so
 * it leaves the legacy stream, and `undefined` once a link decision exists.
 */
export function customerReviewState(
  scan: Parameters<typeof isReviewPendingScan>[0],
): boolean | undefined {
  if (isReviewPendingScan(scan)) return true;
  return scan.customerId === undefined && scan.customerLinkSource === undefined
    ? false
    : undefined;
}

/** Alias rows and their search text are written together in each mutation. */
export function appendSearchableAlias(
  customer: Doc<"customers">,
  normalizedAlias: string,
): string | null {
  const next = customer.aliasSearchText
    ? `${customer.aliasSearchText}\n${normalizedAlias}`
    : normalizedAlias;
  return next.length <= MAX_ALIAS_SEARCH_TEXT ? next : null;
}

export async function removeCustomerAliasFromSearchText(
  tenantDb: TenantDocumentAccess,
  customerId: Id<"customers">,
  removedNormalizedAlias: string,
): Promise<void> {
  const customer = await tenantDb.get<Doc<"customers">>(
    "customers",
    customerId,
  );
  if (!customer?.aliasSearchText) return;
  const next = customer.aliasSearchText
    .split("\n")
    .filter((line) => line !== removedNormalizedAlias)
    .join("\n");
  const nextValue = next || undefined;
  if (nextValue === customer.aliasSearchText) return;
  await tenantDb.patch("customers", customerId, {
    aliasSearchText: nextValue,
  });
}

/** Increment or decrement the linked product count for one (customer, warehouse). */
export async function adjustCustomerProductCount(
  tenantDb: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
  delta: 1 | -1,
): Promise<void> {
  const existing = await customerActivityRow(tenantDb, warehouseId, customerId);
  if (!existing) {
    if (delta <= 0) return;
    await tenantDb.insert("customerWarehouseActivity", {
      warehouseId,
      customerId,
      linkedProductCount: delta,
    });
    return;
  }
  const nextCount = Math.max(0, existing.linkedProductCount + delta);
  if (saysNothing({ ...existing, linkedProductCount: nextCount })) {
    await tenantDb.delete("customerWarehouseActivity", existing._id);
    return;
  }
  await tenantDb.patch("customerWarehouseActivity", existing._id, {
    linkedProductCount: nextCount,
  });
}

/** Fast O(1) latest-job update when a non-voided scan in stock is linked to a customer. */
export async function recordCustomerJobLink(
  tenantDb: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
  scan: {
    readonly jobScanId: Id<"finishedGoodsJobScans">;
    readonly factoryOrder: string;
    readonly createdAt: number;
    readonly shippedAt?: number | undefined;
  },
): Promise<void> {
  // A shipped job is no longer in the warehouse, so it is never the latest one.
  if (scan.shippedAt !== undefined) return;
  const existing = await customerActivityRow(tenantDb, warehouseId, customerId);
  if (!existing) {
    await tenantDb.insert("customerWarehouseActivity", {
      warehouseId,
      customerId,
      linkedProductCount: 0,
      latestJobScanId: scan.jobScanId,
      latestJobFactoryOrder: scan.factoryOrder,
      latestJobCreatedAt: scan.createdAt,
    });
    return;
  }
  if (
    existing.latestJobCreatedAt === undefined ||
    scan.createdAt >= existing.latestJobCreatedAt
  ) {
    if (
      existing.latestJobScanId === scan.jobScanId &&
      existing.latestJobFactoryOrder === scan.factoryOrder &&
      existing.latestJobCreatedAt === scan.createdAt
    )
      return;
    await tenantDb.patch("customerWarehouseActivity", existing._id, {
      latestJobScanId: scan.jobScanId,
      latestJobFactoryOrder: scan.factoryOrder,
      latestJobCreatedAt: scan.createdAt,
    });
  }
}

/** Update each (warehouse, customer) activity row once with its newest in-stock scan. */
export async function recordNewestCustomerJobLinks(
  tenantDb: TenantDocumentAccess,
  links: readonly {
    readonly warehouseId: Id<"warehouses">;
    readonly customerId: Id<"customers">;
    readonly jobScanId: Id<"finishedGoodsJobScans">;
    readonly factoryOrder: string;
    readonly createdAt: number;
    readonly shippedAt?: number | undefined;
  }[],
): Promise<void> {
  const newest = new Map<string, (typeof links)[number]>();
  for (const link of links) {
    if (link.shippedAt !== undefined) continue;
    const key = `${link.warehouseId}:${link.customerId}`;
    const prior = newest.get(key);
    if (!prior || link.createdAt >= prior.createdAt) newest.set(key, link);
  }
  if (newest.size === 0) return;
  await Promise.all(
    [...newest.values()].map((link) =>
      recordCustomerJobLink(tenantDb, link.warehouseId, link.customerId, link),
    ),
  );
}

/**
 * Recompute the latest non-voided job scan in stock for one (customer,
 * warehouse) when a scan is unlinked, reassigned, deleted, shipped, returned
 * to stock, or its factoryOrder changes.
 */
export async function refreshCustomerLatestJob(
  tenantDb: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers">,
): Promise<void> {
  const existing = await customerActivityRow(tenantDb, warehouseId, customerId);
  // Exact in one read: the index fixes `voided` and `shippedAt` as missing, so
  // any number of newer voided or shipped scans can never hide the latest one.
  const [latest] = await customerStockJobs(
    tenantDb,
    customerId,
    warehouseId,
  ).take(1, "desc");

  if (!latest) {
    if (!existing) return;
    if (saysNothing({ ...existing, latestJobScanId: undefined })) {
      await tenantDb.delete("customerWarehouseActivity", existing._id);
    } else if (
      existing.latestJobScanId !== undefined ||
      existing.latestJobFactoryOrder !== undefined ||
      existing.latestJobCreatedAt !== undefined
    ) {
      await tenantDb.patch("customerWarehouseActivity", existing._id, {
        latestJobScanId: undefined,
        latestJobFactoryOrder: undefined,
        latestJobCreatedAt: undefined,
      });
    }
    return;
  }

  if (!existing) {
    await tenantDb.insert("customerWarehouseActivity", {
      warehouseId,
      customerId,
      linkedProductCount: 0,
      latestJobScanId: latest._id,
      latestJobFactoryOrder: latest.factoryOrder,
      latestJobCreatedAt: latest.createdAt,
    });
    return;
  }
  if (
    existing.latestJobScanId === latest._id &&
    existing.latestJobFactoryOrder === latest.factoryOrder &&
    existing.latestJobCreatedAt === latest.createdAt
  )
    return;
  await tenantDb.patch("customerWarehouseActivity", existing._id, {
    latestJobScanId: latest._id,
    latestJobFactoryOrder: latest.factoryOrder,
    latestJobCreatedAt: latest.createdAt,
  });
}

/** The newer of the latest ticket and the latest job on pallets in a warehouse. */
export function latestJobOf(row: Doc<"customerWarehouseActivity">) {
  const { warehouseId, latestPalletJob: job } = row;
  const ticket =
    row.latestJobScanId !== undefined &&
    row.latestJobFactoryOrder !== undefined &&
    row.latestJobCreatedAt !== undefined
      ? {
          jobScanId: row.latestJobScanId,
          factoryOrder: row.latestJobFactoryOrder,
          createdAt: row.latestJobCreatedAt,
          warehouseId,
        }
      : undefined;
  return job && (!ticket || job.createdAt > ticket.createdAt)
    ? { factoryOrder: job.number, createdAt: job.createdAt, warehouseId }
    : ticket;
}
