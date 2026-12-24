/** Taking a pallet off the shipment it is booked for. */
import type { Doc } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { StockSettingsValues } from "../model/stock/settings";
import { lessPieces, type Pallet } from "./handlingPallets";

type Shipment = Doc<"stockShipments">;
type Line = Shipment["lines"][number];
export type Booking = Doc<"stockShipmentPallets">;

/** What books this pallet now, if anything. */
export async function bookingOf(ctx: TenantFunctionContext, palletId: string) {
  return ctx.tenantDb
    .byIndex<Booking>("stockShipmentPallets", "by_orgId_palletId_active", [
      { field: "palletId", value: palletId },
      { field: "active", value: true },
    ])
    .first();
}

/** The lines after one pallet more is missing. */
function linesWithout(
  lines: readonly Line[],
  pallet: Pallet,
  booking: Booking,
  short: StockSettingsValues["shortShipments"],
): Line[] {
  const { productId } = pallet;
  const pieces = booking.pieces ?? pallet.quantity;
  const line = (unit: Line["unit"]) =>
    lines.find((l) => l.productId === productId && l.unit === unit);
  if (short === "KEEP") {
    // A line counts its pallets itself, so it is short by one now. A pallet
    // picked by hand had no line that asks for it: it gets one.
    if (!booking.byHand) return [...lines];
    const unit = booking.pieces === undefined ? "PALLETS" : "PIECES";
    const more = unit === "PALLETS" ? 1 : pieces;
    const known = line(unit);
    return known
      ? lines.map((l) =>
          l === known ? { ...l, quantity: lessPieces(l.quantity, -more) } : l,
        )
      : [...lines, { productId, unit, quantity: more }];
  }
  // Nothing may be short, so the shipment asks for less.
  if (booking.byHand) return [...lines];
  const asked =
    (booking.pieces === undefined ? line("PALLETS") : undefined) ??
    line("PIECES");
  return lines.flatMap((l) => {
    if (l !== asked) return [l];
    const quantity = lessPieces(l.quantity, l.unit === "PALLETS" ? 1 : pieces);
    return quantity > 0 ? [{ ...l, quantity }] : [];
  });
}

/**
 * The pallets are free again. Their shipments are short of them, or ask for
 * less when the warehouse allows no short shipments. A shipment that nothing
 * is left of ends. Returns the pallets as they are now.
 */
export async function unbook(
  ctx: TenantFunctionContext,
  pallets: readonly Pallet[],
  short: StockSettingsValues["shortShipments"],
): Promise<Pallet[]> {
  const db = ctx.tenantDb;
  const free: Pallet[] = [];
  for (const pallet of pallets) {
    const { shipmentId, ...rest } = pallet;
    if (!shipmentId) {
      free.push(pallet);
      continue;
    }
    free.push(rest);
    await db.patch("finishedGoodsPallets", pallet._id, {
      shipmentId: undefined,
      ...stamp(ctx),
    });
    const booking = await bookingOf(ctx, pallet._id);
    if (!booking) continue;
    await db.patch("stockShipmentPallets", booking._id, { active: false });
    const shipment = await db.get<Shipment>("stockShipments", shipmentId);
    if (shipment?.status !== "PLANNED") continue;
    const lines = linesWithout(shipment.lines, pallet, booking, short);
    const left =
      lines.length > 0 ||
      (await db
        .byIndex<Booking>(
          "stockShipmentPallets",
          "by_orgId_shipmentId_active",
          [
            { field: "shipmentId", value: shipmentId },
            { field: "active", value: true },
          ],
        )
        .first()) !== null;
    await db.patch("stockShipments", shipmentId, {
      lines,
      ...(left ? {} : { status: "CANCELLED" as const }),
      ...stamp(ctx),
    });
  }
  return free;
}
