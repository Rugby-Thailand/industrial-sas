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
import {
  canReturnToStock,
  MAX_SHIPMENT_REF_LENGTH,
} from "../model/finishedGoods/jobShipments";
import { command, failure } from "./commands";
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
};

/** Patch every reviewed row, audit it and refresh its customer's latest job. */
async function writeShipment(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  records: readonly JobScan[],
  shipment: Shipment,
) {
  const now = Date.now();
  const auditEntries = [];
  const customers = new Set<Id<"customers">>();
  for (const before of records) {
    const fields = { ...shipment, version: (before.version ?? 1) + 1 };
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
  for (const customerId of customers)
    await refreshCustomerLatestJob(ctx.tenantDb, warehouseId, customerId);
  return { documentId: records[0]!._id, auditEntries };
}

export const shipJobScans = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    ...selectionArgs,
    /** Optional delivery note or other reference for this shipment. */
    shipmentRef: v.optional(v.string()),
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
      return writeShipment(ctx, args.warehouseId, selection.records, {
        shippedAt: Date.now(),
        shippedByUserId: ctx.tenant.actor._id,
        shipmentRef,
      });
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
      return writeShipment(ctx, args.warehouseId, selection.records, {
        shippedAt: undefined,
        shippedByUserId: undefined,
        shipmentRef: undefined,
      });
    }),
});
