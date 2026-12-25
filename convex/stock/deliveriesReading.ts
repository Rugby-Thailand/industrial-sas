/** What the pages about goods coming in read. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION,
} from "../model/authorization/navigationPermissions";
import { addDays, type IsoDate } from "../model/hr/calendar";
import { dueOf, usualLot } from "../model/stock/receiving";
import { openDeliveries } from "./productsLevels";
import { buildingReader, labelReader, nextOf, pageOf } from "./productsShared";
import { productReader } from "./rules";
import { rowOf } from "./shared";
import { type Person, peopleReader } from "./people";

type Delivery = Doc<"stockDeliveries">;
type LabelReader = ReturnType<typeof labelReader>;

const MAX_LISTED = 200;
/** Enough to pass over a few that were undone. */
const LAST_RECEIPTS = 10;

async function deliveryView(
  row: Delivery,
  label: LabelReader,
  person: (id: Id<"users">) => Promise<Person>,
  today: IsoDate,
) {
  return {
    id: row._id,
    /** Saving gives it back, so nobody overwrites another person's change. */
    rev: row.updatedAt,
    buildingId: row.buildingId,
    number: row.number,
    status: row.status,
    supplierName: row.supplierName,
    supplierId: row.supplierId ?? null,
    expectedOn: row.expectedOn,
    late:
      (row.status === "EXPECTED" || row.status === "REQUESTED") &&
      row.expectedOn < today,
    reference: row.reference ?? null,
    purchaseOrderId: row.purchaseOrderId ?? null,
    note: row.note ?? null,
    closedReason: row.closedReason ?? null,
    /** When its last goods came. Only the list of finished ones says it. */
    cameAt: null as number | null,
    lines: await Promise.all(
      row.lines.map(async (line) => ({
        product: await label(line.productId),
        quantity: line.quantity,
        received: line.received,
        refused: line.refused,
        due: dueOf(line),
      })),
    ),
    by: await person(row.createdByUserId),
  };
}

const readers = (ctx: TenantFunctionContext, warehouseId: string) =>
  [labelReader(ctx, warehouseId), peopleReader(ctx)] as const;

/** Open deliveries and requests, the first to come first. */
export async function listOpen(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: string; readonly buildingId: string },
  today: IsoDate,
) {
  const open = await openDeliveries(ctx, args.buildingId);
  const rows = open.rows.sort((a, b) =>
    a.expectedOn < b.expectedOn ? -1 : a.expectedOn > b.expectedOn ? 1 : 0,
  );
  const [label, person] = readers(ctx, args.warehouseId);
  return {
    items: await Promise.all(
      rows
        .slice(0, MAX_LISTED)
        .map((row) => deliveryView(row, label, person, today)),
    ),
    cursor: null,
    more: open.more || rows.length > MAX_LISTED,
  };
}

async function lastCame(ctx: TenantFunctionContext, deliveryId: string) {
  const receipts = await ctx.tenantDb
    .byIndex<Doc<"stockReceipts">>("stockReceipts", "by_orgId_deliveryId", [
      { field: "deliveryId", value: deliveryId },
    ])
    .take(LAST_RECEIPTS, "desc");
  return (
    receipts.find(({ undoneAt }) => undoneAt === undefined)?.receivedAt ?? null
  );
}

/** Finished deliveries, the last expected first. */
export async function listClosed(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: string;
    readonly buildingId: string;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
  today: IsoDate,
) {
  const page = await ctx.tenantDb
    .byIndex<Delivery>(
      "stockDeliveries",
      "by_orgId_buildingId_status_expectedOn",
      [
        { field: "buildingId", value: args.buildingId },
        { field: "status", value: "DONE" },
      ],
    )
    .page({ ...pageOf(args), order: "desc" });
  const [label, person] = readers(ctx, args.warehouseId);
  return {
    items: await Promise.all(
      page.page.map(async (row) => ({
        ...(await deliveryView(row, label, person, today)),
        cameAt: await lastCame(ctx, row._id),
      })),
    ),
    cursor: nextOf(page),
    more: !page.isDone,
  };
}

/** One delivery with what came, and what to fill in when the rest comes. */
export async function readDelivery(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  deliveryId: string,
  today: IsoDate,
) {
  const row = await rowOf<Delivery>(
    ctx,
    "stockDeliveries",
    warehouseId,
    deliveryId,
  );
  if (!row) return null;
  const [label, person] = readers(ctx, warehouseId);
  const product = productReader(ctx, warehouseId);
  const receipts = await ctx.tenantDb
    .byIndex<Doc<"stockReceipts">>("stockReceipts", "by_orgId_deliveryId", [
      { field: "deliveryId", value: row._id },
    ])
    .take(50, "desc");
  const view = await deliveryView(row, label, person, today);
  return {
    ...view,
    building: await buildingReader(ctx)(row.buildingId),
    lines: await Promise.all(
      view.lines.map(async (line) => {
        const known = await product(line.product.productId);
        const life = known?.shelfLifeDays;
        return {
          ...line,
          suggested: {
            piecesPerPallet: known?.perPallet ?? null,
            lot: usualLot(
              { name: line.product.name, sku: line.product.sku },
              today,
            ),
            /** Null: its lots have no date. */
            expiresOn: life === undefined ? null : addDays(today, life),
          },
        };
      }),
    ),
    came: await Promise.all(
      receipts
        .filter(({ undoneAt }) => undoneAt === undefined)
        .map(async (receipt) => ({
          id: receipt._id,
          at: receipt.receivedAt,
          by: await person(receipt.receivedByUserId),
          deliveryNote: receipt.deliveryNote ?? null,
          lines: await Promise.all(
            receipt.lines.map(async ({ productId, ...line }) => ({
              product: await label(productId),
              ...line,
            })),
          ),
        })),
    ),
  };
}

/** Goods kept apart that somebody has to decide about, the oldest first. */
export async function listKept(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: string; readonly buildingId: string },
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Doc<"stockKeptApart">>(
      "stockKeptApart",
      "by_orgId_buildingId_status",
      [
        { field: "buildingId", value: args.buildingId },
        { field: "status", value: "WAITING" },
      ],
    )
    .upTo(MAX_LISTED);
  const [label, person] = readers(ctx, args.warehouseId);
  return {
    items: await Promise.all(
      rows.map(async (row) => ({
        id: row._id,
        number: row.number,
        product: await label(row.productId),
        pieces: row.pieces,
        lot: row.lot,
        supplierName: row.supplierName,
        reason: row.reason,
        deliveryId: row.deliveryId ?? null,
        at: row.createdAt,
        by: await person(row.createdByUserId),
      })),
    ),
    more: truncated,
  };
}

/** Purchase orders that still wait for goods, for people who receive them. */
export async function listOrders(
  ctx: TenantFunctionContext,
  warehouseId: string,
) {
  const denial = await ctx.permissionDenial?.({
    permissionCode: PROCUREMENT_PERMISSION.receiptRecord,
    target: { table: "procurementOrders" },
    entitlementKey: PROCUREMENT_ENTITLEMENT,
  });
  if (denial !== null) return null;
  const lists = await Promise.all(
    (["AWAITING", "PARTIAL"] as const).map((receivingStatus) =>
      ctx.tenantDb
        .byIndex<Doc<"procurementOrders">>(
          "procurementOrders",
          "by_orgId_status_dispatchStatus_receivingStatus_updatedAt",
          [
            { field: "status", value: "ACTIVE" },
            { field: "dispatchStatus", value: "ISSUED" },
            { field: "receivingStatus", value: receivingStatus },
          ],
        )
        .take(100, "desc"),
    ),
  );
  return {
    items: lists
      .flat()
      .filter((order) => order.destinationWarehouseId === warehouseId)
      .map((order) => ({
        id: order._id,
        number: order.number,
        supplierId: order.supplierId,
        supplierName: order.supplierName,
      })),
    more: lists.some(({ length }) => length === 100),
  };
}
