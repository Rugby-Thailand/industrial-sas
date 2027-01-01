/** Planning a shipment: saving it with its pallets, filling and cancelling it. */
import type { Doc, Id } from "../_generated/dataModel";
import { readWorkCustomers } from "../customers";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import { amountOk } from "../model/stock/amounts";
import type { StockChange } from "./command";
import { customerIdOf } from "./customerFloor";
import { isCount, MAX_PIECES, tooLong, typed } from "./productsShared";
import { productReader, stockRules } from "./rules";
import { seating } from "./seating";
import {
  buildingOf,
  dayOf,
  nextNumbers,
  refused,
  rowOf,
  type StockRefusal,
} from "./shared";
import {
  book,
  bookingsOf,
  freeBooked,
  type ShipmentLine,
} from "./shipmentsBooking";
import { planFill, planPicks } from "./shipmentsPicking";

type Shipment = Doc<"stockShipments">;
export type Party = NonNullable<Shipment["to"]>;
export const MAX_LINES = 20;

export interface ShipmentInput {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
  readonly shipmentId?: Id<"stockShipments"> | undefined;
  readonly rev?: number | undefined;
  readonly to?: Party | undefined;
  readonly leavesOn: string;
  readonly reference?: string | undefined;
  readonly lines: ShipmentLine[];
  readonly byHand: Id<"finishedGoodsPallets">[];
  readonly acceptShort?: boolean | undefined;
}

/** A shipment that can still be changed, or why not. */
export async function plannedShipment(
  ctx: TenantFunctionContext,
  warehouseId: string,
  shipmentId: string,
): Promise<{ shipment: Shipment } | StockRefusal> {
  const shipment = await rowOf<Shipment>(
    ctx,
    "stockShipments",
    warehouseId,
    shipmentId,
  );
  if (!shipment) return refused("SHIPMENT_NOT_FOUND");
  if (shipment.stops && shipment.status === "PLANNED")
    return refused("SHIPMENT_HAS_STOPS", { number: shipment.number });
  return shipment.status === "PLANNED"
    ? { shipment }
    : refused(NOT_PLANNED[shipment.status], { number: shipment.number });
}
const NOT_PLANNED = {
  // A truck that is being filled asks for nothing, it has what is on it.
  LOADING: "LOAD_IS_OPEN",
  SENT: "SHIPMENT_SENT",
  CANCELLED: "SHIPMENT_CANCELLED",
} as const;

/** Each product once: whole pallets, or an amount its unit allows. */
export async function lineProblem(
  ctx: TenantFunctionContext,
  warehouseId: string,
  lines: readonly ShipmentLine[],
) {
  if (lines.length > MAX_LINES)
    return refused("TOO_MANY_PRODUCTS", { most: MAX_LINES }, "lines");
  const product = productReader(ctx, warehouseId);
  const seen = new Set<string>();
  for (const { productId, unit, quantity } of lines) {
    const known = await product(productId);
    if (!known) return refused("PRODUCT_NOT_FOUND", undefined, "lines");
    if (seen.has(productId))
      return refused("PRODUCT_TWICE", { product: known.name }, "lines");
    seen.add(productId);
    const fine =
      unit === "PALLETS"
        ? isCount(quantity)
        : amountOk(quantity, known.unit, MAX_PIECES);
    if (!fine)
      return refused("QUANTITY_INVALID", { product: known.name }, "lines");
  }
  return null;
}

/** Where it goes, with the name it has today. */
async function partyOf(
  ctx: TenantFunctionContext,
  input: ShipmentInput,
  was: Party | undefined,
): Promise<{ to?: Party } | StockRefusal> {
  const { to } = input;
  if (!to) return {};
  if (to.kind === "BUILDING") {
    const building = await buildingOf(ctx, {
      warehouseId: input.warehouseId,
      buildingId: to.buildingId,
    });
    if (building?.status !== "ACTIVE" || building._id === input.buildingId)
      return refused("DESTINATION_NOT_FOUND", undefined, "to");
    return { to: { ...to, name: building.name } };
  }
  const { customerId, siteId } = to;
  if (!customerId) {
    const name = typed(to.name);
    if (siteId || !name)
      return refused("DESTINATION_NOT_FOUND", undefined, "to");
    return tooLong({ to: name }) ?? { to: { kind: "CUSTOMER", name } };
  }
  const same =
    was?.kind === "CUSTOMER" &&
    was.customerId === customerId &&
    was.siteId === siteId;
  // The customer may have been archived since; the shipment keeps its name.
  if (same) return { to: was };
  const [customer] = await readWorkCustomers(ctx, [customerId], {
    sites: siteId !== undefined,
  });
  if (!customer || (siteId && !customer.sites.some((s) => s.siteId === siteId)))
    return refused("DESTINATION_NOT_FOUND", undefined, "to");
  return {
    to: {
      kind: "CUSTOMER",
      customerId,
      ...(siteId ? { siteId } : {}),
      name: customer.name,
    },
  };
}

export async function saveShipment(
  ctx: TenantFunctionContext,
  input: ShipmentInput,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, buildingId, lines, leavesOn } = input;
  if (!(await buildingOf(ctx, input))) return refused("BUILDING_NOT_FOUND");
  let was: Shipment | undefined;
  if (input.shipmentId) {
    const found = await plannedShipment(ctx, warehouseId, input.shipmentId);
    if ("written" in found) return found;
    was = found.shipment;
    if (was.buildingId !== buildingId) return refused("SHIPMENT_NOT_FOUND");
    if (input.rev !== undefined && input.rev !== was.updatedAt)
      return refused("PLAN_CHANGED_MEANWHILE", { number: was.number });
    if (was.orderId) {
      const order = await ctx.tenantDb.getX<Doc<"salesOrders">>(
        "salesOrders",
        was.orderId,
      );
      if (
        input.to?.kind !== "CUSTOMER" ||
        input.to.customerId !== order.customerId
      )
        return refused("ORDER_SHIPMENT_CUSTOMER", undefined, "to");
    }
  }
  const today = dayOf(ctx);
  if (!isIsoDate(leavesOn))
    return refused("DATE_INVALID", undefined, "leavesOn");
  if (leavesOn < today && leavesOn !== was?.leavesOn)
    return refused("DATE_IN_THE_PAST", undefined, "leavesOn");
  const problem =
    tooLong({ reference: input.reference }) ??
    (await lineProblem(ctx, warehouseId, lines));
  if (problem) return problem;
  const party = await partyOf(ctx, input, was?.to);
  if ("written" in party) return party;

  const seats = seating(ctx, warehouseId);
  const plan = await planPicks(ctx, {
    warehouseId,
    buildingId,
    shipmentId: was?._id,
    today,
    places: seats.places,
    toBuilding: party.to?.kind === "BUILDING",
    customerId: customerIdOf(party.to),
    lines,
    byHand: input.byHand,
    was,
  });
  if ("written" in plan) return plan;
  const { picks, short } = plan;
  if (!picks.length && !short.length) return refused("NOTHING_CHOSEN");
  if (short.length) {
    const { shortShipments } = await stockRules(ctx, warehouseId);
    const products = { products: short.length };
    if (shortShipments === "BLOCK") return refused("SHORT_BLOCKED", products);
    if (!input.acceptShort) return refused("SHORT", products);
  }

  const reference = typed(input.reference);
  const fields = {
    to: party.to,
    leavesOn,
    reference,
    lines: lines.map((line) => ({ ...line })),
  };
  let number = was?.number;
  let shipmentId = was?._id;
  if (was)
    await ctx.tenantDb.patch("stockShipments", was._id, {
      ...fields,
      ...stamp(ctx),
    });
  else
    ({ number, shipmentId } = await insertShipment(ctx, {
      warehouseId,
      buildingId,
      ...(party.to ? { to: party.to } : {}),
      leavesOn,
      ...(reference ? { reference } : {}),
      lines: fields.lines,
    }));
  await rebook(
    ctx,
    { _id: shipmentId!, warehouseId, buildingId },
    picks,
    seats,
  );
  return {
    documentId: shipmentId!,
    event: {
      buildingId,
      kind: "PLANNED",
      key: was ? "flows.shipmentChanged" : "flows.shipmentPlanned",
      values: { number: number!, pallets: picks.length },
      ...(party.to ? { party: party.to.name } : {}),
    },
  };
}

/** A new shipment that has no pallets yet. */
export async function insertShipment(
  ctx: TenantFunctionContext,
  fields: Pick<Shipment, "warehouseId" | "buildingId" | "leavesOn" | "lines"> &
    Partial<Pick<Shipment, "to" | "reference" | "orderId">>,
) {
  const [number] = await nextNumbers(ctx, fields.warehouseId, "SHIPMENT");
  const shipmentId = (await ctx.tenantDb.insert("stockShipments", {
    ...fields,
    number: number!,
    status: "PLANNED",
    ...created(ctx),
  })) as Id<"stockShipments">;
  return { number: number!, shipmentId };
}

/** Frees what is not wanted any more and books what is new. */
async function rebook(
  ctx: TenantFunctionContext,
  shipment: Pick<Shipment, "_id" | "warehouseId" | "buildingId">,
  picks: readonly {
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces?: number | undefined;
    readonly byHand: boolean;
  }[],
  seats: ReturnType<typeof seating>,
) {
  const wanted = new Map(picks.map((pick) => [pick.palletId, pick]));
  const booked = await bookingsOf(ctx, shipment._id);
  await freeBooked(
    ctx,
    booked.filter(({ pallet }) => !wanted.has(pallet._id)),
    seats,
  );
  for (const { row, pallet } of booked) {
    const pick = wanted.get(pallet._id);
    if (!pick) continue;
    wanted.delete(pallet._id);
    if (row.byHand !== pick.byHand || row.pieces !== pick.pieces)
      await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
        byHand: pick.byHand,
        pieces: pick.pieces,
      });
  }
  await book(ctx, shipment, [...wanted.values()]);
}

export async function cancelShipment(
  ctx: TenantFunctionContext,
  args: { warehouseId: Id<"warehouses">; shipmentId: Id<"stockShipments"> },
): Promise<StockRefusal | StockChange> {
  const found = await plannedShipment(ctx, args.warehouseId, args.shipmentId);
  if ("written" in found) return found;
  const { shipment } = found;
  await freeBooked(
    ctx,
    await bookingsOf(ctx, shipment._id),
    seating(ctx, args.warehouseId),
  );
  await ctx.tenantDb.patch("stockShipments", shipment._id, {
    status: "CANCELLED",
    ...stamp(ctx),
  });
  return {
    documentId: shipment._id,
    event: {
      buildingId: shipment.buildingId,
      kind: "PLANNED",
      key: "flows.shipmentCancelled",
      values: { number: shipment.number },
      ...(shipment.to ? { party: shipment.to.name } : {}),
    },
  };
}

export async function fillShipment(
  ctx: TenantFunctionContext,
  args: { warehouseId: Id<"warehouses">; shipmentId: Id<"stockShipments"> },
): Promise<StockRefusal | StockChange> {
  const found = await plannedShipment(ctx, args.warehouseId, args.shipmentId);
  if ("written" in found) return found;
  const { shipment } = found;
  const seats = seating(ctx, args.warehouseId);
  const plan = await planFill(
    ctx,
    {
      warehouseId: args.warehouseId,
      buildingId: shipment.buildingId,
      today: dayOf(ctx),
      places: seats.places,
      toBuilding: shipment.to?.kind === "BUILDING",
      customerId: customerIdOf(shipment.to),
    },
    shipment,
  );
  if ("written" in plan) return plan;
  for (const { booked, pieces } of plan.more)
    await ctx.tenantDb.patch("stockShipmentPallets", booked.row._id, {
      pieces: pieces < booked.pallet.quantity ? pieces : undefined,
    });
  await book(ctx, shipment, plan.picks);
  await ctx.tenantDb.patch("stockShipments", shipment._id, stamp(ctx));
  return {
    documentId: shipment._id,
    event: {
      buildingId: shipment.buildingId,
      kind: "PLANNED",
      key: "flows.shipmentFilled",
      values: {
        number: shipment.number,
        pallets: plan.picks.length + plan.more.length,
      },
      ...(shipment.to ? { party: shipment.to.name } : {}),
    },
  };
}
