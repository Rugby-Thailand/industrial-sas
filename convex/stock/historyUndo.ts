/** Who may take a change back, and what its own records do not show. */
import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { HistoryKind } from "./command";
import { fieldsChanged, placesPallet } from "../model/stock/undo";
import { palletsOfLot } from "./lotsReading";
import { activeMove } from "./places";
import {
  laterChange,
  recordsOf,
  undoProblem,
  type StoredRecord,
  type UndoProblem,
} from "./undoing";

type History = Doc<"stockHistory">;
type Shipment = Doc<"stockShipments">;
type Booking = Doc<"stockShipmentPallets">;

const {
  movePallets,
  handleGoods,
  countStock,
  planWork,
  approveStock,
  changePlaces,
} = CODE.stock;
/** Any of these lets somebody report a problem. */
export const WORK_RIGHTS = [
  movePallets,
  handleGoods,
  countStock,
  planWork,
  approveStock,
  changePlaces,
] as const;

/** Taking a change back needs the right that making it needed. */
const RIGHT_BY_KIND: Readonly<Record<HistoryKind, string>> = {
  RECEIVED: handleGoods,
  SHIPPED: handleGoods,
  SENT_TO_BUILDING: handleGoods,
  CAME_FROM_BUILDING: handleGoods,
  CUSTOMER_RETURN: handleGoods,
  PUT_AWAY: movePallets,
  MOVED: movePallets,
  FOUND: movePallets,
  PLANNED: planWork,
  SUPPLIER_RETURN: approveStock,
  USED: approveStock,
  WRITTEN_OFF: approveStock,
  COUNTED: approveStock,
  HOLD: approveStock,
  CORRECTED: approveStock,
  SETTINGS: changePlaces,
};
/** Messages whose change needed another right than its kind says. */
const RIGHT_BY_KEY: Readonly<Record<string, readonly string[]>> = {
  "flows.kept": [approveStock],
  "flows.lost": [handleGoods],
  "flows.lostWithNote": [handleGoods],
  "pallets.reported": WORK_RIGHTS,
  "pallets.settled": [approveStock],
  "pallets.measured": [movePallets],
  "pallets.split": [movePallets],
  "pallets.merged": [movePallets],
};

/** The rights that let somebody take this back; one of them is enough. */
export function rightsToUndo({
  kind,
  text: { key },
}: Pick<History, "kind" | "text">): readonly string[] {
  const own = RIGHT_BY_KEY[key];
  if (own) return own;
  if (kind === "PLANNED" && key.startsWith("pallets.")) return [movePallets];
  if (kind === "PLANNED" && key.startsWith("counts.")) return [countStock];
  // Opening stock comes in with the import, which needs approval.
  if (kind === "RECEIVED" && key.startsWith("counts.")) return [approveStock];
  return [RIGHT_BY_KIND[kind]];
}

export const holdsOneOf = async (
  ctx: TenantFunctionContext,
  codes: readonly string[],
) => (await grantedPermissionsAmong(ctx, codes)).length > 0;

/** Why this change cannot be taken back now, or null when it can. */
export async function whyNotUndo(
  ctx: TenantFunctionContext,
  entry: History,
): Promise<UndoProblem | { readonly code: "NOT_ALLOWED" } | null> {
  if (!(await holdsOneOf(ctx, rightsToUndo(entry))))
    return { code: "NOT_ALLOWED" };
  const problem = await undoProblem(ctx, entry);
  if (problem) return problem;
  const records = (await recordsOf(ctx, entry)) ?? [];
  const subject =
    (await movedOn(ctx, records)) ??
    (await bookedOn(ctx, entry, records)) ??
    (await datedOn(ctx, records));
  if (subject === null) return null;
  const later = await laterChange(ctx, entry, [subject]);
  return { code: "CHANGED_SINCE", ...(later ? { later } : {}) };
}

/*
 * What was built on a change without touching its own records. Each answers
 * with the record that stands in the way, or null.
 */

/** A pallet got a move since: going back would leave it in two places. */
async function movedOn(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  const own = new Set(records.map(({ id }) => id));
  const pallets = new Set<string>();
  for (const record of records)
    if (record.table === "finishedGoodsPallets") {
      if (placesPallet(record)) pallets.add(record.id);
    } else if (
      record.table === "finishedGoodsPlacements" ||
      record.table === "finishedGoodsMoves"
    ) {
      const row = await ctx.tenantDb.get<
        Doc<"finishedGoodsPlacements" | "finishedGoodsMoves">
      >(record.table, record.id);
      if (row) pallets.add(row.palletId);
    }
  for (const id of pallets) {
    const move = await activeMove(ctx, id);
    if (move && !own.has(move._id)) return id;
  }
  return null;
}

/**
 * A pallet that was taken off a shipment goes back onto it only while the
 * shipment still waits for it: it has not left, and nobody booked another
 * pallet instead. And what a shipment asks for only goes back while nothing
 * was booked for it since.
 */
async function bookedOn(
  ctx: TenantFunctionContext,
  entry: History,
  records: readonly StoredRecord[],
) {
  const db = ctx.tenantDb;
  const changed = new Set(records.map(({ id }) => id));
  const shipments = new Set<string>();
  for (const record of records)
    if (record.table === "stockShipments") {
      const fields = fieldsChanged(record);
      if (
        record.was === "CREATED" ||
        fields.includes("lines") ||
        fields.includes("status")
      )
        shipments.add(record.id);
    } else if (
      record.table === "stockShipmentPallets" &&
      record.was === "CHANGED"
    ) {
      const booking = await db.get<Booking>("stockShipmentPallets", record.id);
      if (booking && !booking.active) shipments.add(booking.shipmentId);
    }
  for (const id of shipments) {
    // Of one that the change wrote itself, the record says enough.
    if (!changed.has(id)) {
      const shipment = await db.get<Shipment>("stockShipments", id);
      if (shipment?.status !== "PLANNED") return id;
    }
    const { rows, truncated } = await db
      .byIndex<Booking>("stockShipmentPallets", "by_orgId_shipmentId_active", [
        { field: "shipmentId", value: id },
        { field: "active", value: true },
      ])
      .upTo(500);
    if (truncated || rows.some(({ createdAt }) => createdAt > entry.at))
      return id;
  }
  return null;
}

/**
 * A lot of many pallets gets its new date in parts. The date of the lot goes
 * back last, or the pallets of the other parts would keep the new one.
 */
async function datedOn(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  const own = new Set(records.map(({ id }) => id));
  for (const record of records) {
    if (
      record.table !== "stockLots" ||
      record.was === "CREATED" ||
      !fieldsChanged(record).includes("expiresOn")
    )
      continue;
    const lot = await ctx.tenantDb.get<Doc<"stockLots">>(
      "stockLots",
      record.id,
    );
    if (!lot) continue;
    const { items } = await palletsOfLot(ctx, lot);
    if (
      items.some(
        ({ pallet }) =>
          !own.has(pallet._id) && pallet.expiresOn === lot.expiresOn,
      )
    )
      return lot._id;
  }
  return null;
}
