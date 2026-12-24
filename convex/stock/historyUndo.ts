/** Who may take a change back, and what its own records do not show. */
import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { HistoryKind } from "./command";
import { undoProblem, type UndoProblem } from "./undoing";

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
  return (
    (await undoProblem(ctx, entry)) ??
    ((await bookingsMovedOn(ctx, entry)) ? { code: "CHANGED_SINCE" } : null)
  );
}

/**
 * A pallet that was taken off a shipment goes back onto it. That works only
 * while the shipment still waits for it: it has not left, and nobody booked
 * another pallet instead.
 */
async function bookingsMovedOn(ctx: TenantFunctionContext, entry: History) {
  const db = ctx.tenantDb;
  const undo =
    entry.undoId &&
    (await db.get<Doc<"stockHistoryUndo">>("stockHistoryUndo", entry.undoId));
  if (!undo) return false;
  const changed = new Set(undo.records.map(({ id }) => id));
  const freed = undo.records.filter(
    ({ table, was }) => table === "stockShipmentPallets" && was === "CHANGED",
  );
  const shipments = new Set<Booking["shipmentId"]>();
  for (const { id } of freed) {
    const booking = await db.get<Booking>("stockShipmentPallets", id);
    if (booking && !booking.active) shipments.add(booking.shipmentId);
  }
  for (const id of shipments) {
    if (!changed.has(id)) {
      const shipment = await db.get<Shipment>("stockShipments", id);
      if (shipment?.status !== "PLANNED") return true;
    }
    const { rows, truncated } = await db
      .byIndex<Booking>("stockShipmentPallets", "by_orgId_shipmentId_active", [
        { field: "shipmentId", value: id },
        { field: "active", value: true },
      ])
      .upTo(500);
    if (truncated || rows.some(({ createdAt }) => createdAt > entry.at))
      return true;
  }
  return false;
}
