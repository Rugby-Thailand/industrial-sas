/**
 * Shipping jobs out of the warehouse. A shipped job keeps its record (Delete
 * is for scans made by mistake), leaves every in-stock list, and can return
 * to stock for 24 hours after it left.
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { refreshCustomerLatestJob } from "../customers";
import { inventoryWriter } from "../lib/inventoryWriter";
import { diffFields } from "../lib/masterDataStore";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { writeOutcomeValidator } from "../lib/writeEnvelope";
import { CODE } from "../model/authorization/featureRegistry";
import { siteName } from "../model/customers/places";
import {
  canReturnToStock,
  MAX_SHIPMENT_REF_LENGTH,
} from "../model/finishedGoods/jobShipments";
import { command, failure } from "./commands";
import { ticketMoveRefusal } from "./jobScanLocations";
import { palletJobRefusal } from "./jobScanPallets";
import { readJobScanSelection, reviewedVersions } from "./jobScanSelection";

const TABLE = "finishedGoodsJobScans";
type JobScan = Doc<typeof TABLE>;

export const jobScanListFilter = v.union(
  v.literal("ALL"),
  v.literal("UNMAPPED"),
  v.literal("MAPPED"),
  v.literal("SHIPPED"),
);

/** Delete refuses shipped jobs: return them to stock first. */
export function shippedRecordRefusal(records: readonly JobScan[]) {
  return records.some((scan) => scan.shippedAt !== undefined)
    ? failure("SHIPPED_RECORD", "ids")
    : null;
}

const selectionArgs = {
  warehouseId: v.id("warehouses"),
  requestId: v.string(),
  ids: v.array(v.id(TABLE)),
  /** The reviewed selection, checked atomically before any write. */
  expectedVersions: reviewedVersions,
};

/** The reviewed rows; voided scans are not stock and are refused as missing. */
async function readShipmentSelection(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly ids: readonly Id<typeof TABLE>[];
    readonly expectedVersions: Infer<typeof reviewedVersions>;
  },
) {
  const selection = await readJobScanSelection(
    ctx,
    args.warehouseId,
    args.ids,
    args.expectedVersions,
  );
  if ("written" in selection) return selection;
  return selection.records.some((scan) => scan.voided)
    ? failure("NOT_FOUND")
    : selection;
}

type Shipment = {
  shippedAt: number | undefined;
  shippedByUserId: Id<"users"> | undefined;
  shipmentRef: string | undefined;
  shipmentSiteId: Id<"customerSites"> | undefined;
  shipmentSiteName: string | undefined;
};
type Sent = Pick<
  Shipment,
  "shipmentRef" | "shipmentSiteId" | "shipmentSiteName"
>;
const NOT_NAMED: Sent = {
  shipmentRef: undefined,
  shipmentSiteId: undefined,
  shipmentSiteName: undefined,
};

/** One customer's part of a shipment; null is every job without a customer. */
const customerShipment = v.object({
  customerId: v.union(v.id("customers"), v.null()),
  /** Optional delivery note or other reference for this customer's goods. */
  shipmentRef: v.optional(v.string()),
  siteId: v.optional(v.id("customerSites")),
});

/**
 * What each customer's jobs are shipped with. Every customer in the selection
 * has exactly one entry and no other is named: a job linked to someone else
 * since the review must not leave with the wrong reference. A customer that no
 * longer exists counts as none, as it does in `jobRequirements.forJobs`.
 */
async function shipmentsByCustomer(
  ctx: TenantFunctionContext,
  records: readonly JobScan[],
  shipments: readonly Infer<typeof customerShipment>[],
) {
  const linked = await Promise.all(
    [...new Set(records.map((scan) => scan.customerId ?? null))].map(
      async (customerId) => ({
        customerId,
        owner:
          customerId && (await ctx.tenantDb.get("customers", customerId))
            ? customerId
            : null,
      }),
    ),
  );
  const customers = new Set(linked.map(({ owner }) => owner));
  if (
    shipments.length !== customers.size ||
    new Set(shipments.map((entry) => entry.customerId)).size !==
      customers.size ||
    shipments.some((entry) => !customers.has(entry.customerId))
  )
    return failure("STALE_REVISION");
  const sent = new Map<Id<"customers"> | null, Sent>();
  for (const { customerId, siteId, ...entry } of shipments) {
    const shipmentRef = entry.shipmentRef?.trim() || undefined;
    if (shipmentRef && shipmentRef.length > MAX_SHIPMENT_REF_LENGTH)
      return failure("FIELD_TOO_LONG", "shipmentRef");
    const site = siteId
      ? await ctx.tenantDb.get<Doc<"customerSites">>("customerSites", siteId)
      : undefined;
    if (
      siteId &&
      (!site || site.customerId !== customerId || site.status !== "ACTIVE")
    )
      return failure("SITE_UNAVAILABLE", "siteId");
    sent.set(customerId, {
      shipmentRef,
      shipmentSiteId: site?._id,
      // Kept as it is today, so a later rename leaves this shipment alone.
      shipmentSiteName: site ? siteName(site) : undefined,
    });
  }
  // Keyed by the link each job carries, whether or not it still resolves.
  return new Map(
    linked.map(({ customerId, owner }) => [customerId, sent.get(owner)!]),
  );
}

/** Patch every reviewed row, audit it and refresh its customer's latest job. */
async function writeShipment(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  records: readonly JobScan[],
  shipmentOf: (scan: JobScan) => Shipment,
) {
  const now = Date.now();
  const auditEntries = [];
  const customers = new Set<Id<"customers">>();
  for (const before of records) {
    const fields = {
      ...shipmentOf(before),
      version: (before.version ?? 1) + 1,
    };
    await ctx.tenantDb.patch(TABLE, before._id, {
      ...fields,
      updatedAt: Math.max(now, before.updatedAt + 1),
      updatedByUserId: ctx.tenant.actor._id,
    });
    auditEntries.push({
      documentId: before._id,
      changes: diffFields(before, fields),
    });
    if (before.customerId) customers.add(before.customerId);
  }
  if (customers.size > 0)
    await Promise.all(
      [...customers].map((customerId) =>
        refreshCustomerLatestJob(ctx.tenantDb, warehouseId, customerId),
      ),
    );
  return { documentId: records[0]!._id, auditEntries };
}

export const shipJobScans = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    ...selectionArgs,
    /** One reference for the whole selection, from clients before `shipments`. */
    shipmentRef: v.optional(v.string()),
    /** One entry per customer in the selection; saved together or not at all. */
    shipments: v.optional(v.array(customerShipment)),
  },
  returns: writeOutcomeValidator,
  permissionCode: CODE.scanRecords.update,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.ship", TABLE, async () => {
      const shipmentRef = args.shipmentRef?.trim() || undefined;
      if (shipmentRef && shipmentRef.length > MAX_SHIPMENT_REF_LENGTH)
        return failure("FIELD_TOO_LONG", "shipmentRef");
      const selection = await readShipmentSelection(ctx, args);
      if ("written" in selection) return selection;
      if (selection.records.some((scan) => scan.shippedAt !== undefined))
        return failure("ALREADY_SHIPPED", "ids");
      const refusal = await ticketMoveRefusal(ctx, selection.records);
      if (refusal) return failure(refusal, "ids");
      const sent = args.shipments
        ? await shipmentsByCustomer(ctx, selection.records, args.shipments)
        : null;
      if (sent && "written" in sent) return sent;
      const shippedAt = Date.now();
      return writeShipment(
        ctx,
        args.warehouseId,
        selection.records,
        (scan) => ({
          shippedAt,
          shippedByUserId: ctx.tenant.actor._id,
          ...(sent?.get(scan.customerId ?? null) ?? {
            ...NOT_NAMED,
            shipmentRef,
          }),
        }),
      );
    }),
});

export const returnJobScansToStock = mutationWithOrg({
  writer: inventoryWriter,
  args: selectionArgs,
  returns: writeOutcomeValidator,
  permissionCode: CODE.scanRecords.update,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.return", TABLE, async () => {
      const selection = await readShipmentSelection(ctx, args);
      if ("written" in selection) return selection;
      const now = Date.now();
      for (const scan of selection.records) {
        if (scan.shippedAt === undefined) return failure("NOT_SHIPPED", "ids");
        if (!canReturnToStock(scan.shippedAt, now))
          return failure("RETURN_WINDOW_CLOSED", "ids");
      }
      if (await palletJobRefusal(ctx, args.warehouseId, selection.records))
        return failure("JOB_ON_PALLETS", "ids");
      // A closed spot takes them back: they are put where they were, and after
      // a day they could not come back at all.
      const refusal = await ticketMoveRefusal(
        ctx,
        selection.records.map((scan) => ({ ...scan, shippedAt: undefined })),
      );
      if (refusal) return failure(refusal, "ids");
      return writeShipment(ctx, args.warehouseId, selection.records, () => ({
        shippedAt: undefined,
        shippedByUserId: undefined,
        ...NOT_NAMED,
      }));
    }),
});
