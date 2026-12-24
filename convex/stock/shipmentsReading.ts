/** What the shipment pages read: planned shipments, one in full, what left. */
import type { Doc, Id } from "../_generated/dataModel";
import { readWorkCustomers } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { isStaging } from "../model/stock/fit";
import {
  blockedBy,
  pickingOrder,
  roundPieces,
  shortOf,
} from "../model/stock/shipping";
import { activeMove, openPlaces } from "./places";
import { instantsOf, labelReader, nextOf, pageOf } from "./productsShared";
import { rowOf } from "./shared";
import {
  bookingsOf,
  countsAs,
  type Booked,
  type ShipmentLine,
} from "./shipmentsBooking";
import { standing, waitingAreas } from "./shipmentsLoading";
import { canFill, leavingReader } from "./shipmentsPicking";
import { peopleReader } from "./people";

type Shipment = Doc<"stockShipments">;
type Dispatch = Doc<"stockDispatches">;
type Placement = Doc<"finishedGoodsPlacements">;
type LabelReader = ReturnType<typeof labelReader>;

const MAX_LISTED = 50;
/** Booked pallets one list reads; the shipments after that are left out. */
const MAX_BOOKED = 600;
/** Places one list opens to see whether something can be added. */
const LIST_PLACES = 100;

const linesFor = (lines: readonly ShipmentLine[], label: LabelReader) =>
  Promise.all(
    lines.map(async ({ productId, unit, quantity }) => ({
      product: await label(productId),
      unit,
      quantity,
    })),
  );

const headOf = (shipment: Shipment, today: IsoDate) => ({
  id: shipment._id,
  /** Saving gives it back, so nobody overwrites another person's change. */
  rev: shipment.updatedAt,
  buildingId: shipment.buildingId,
  number: shipment.number,
  status: shipment.status,
  to: shipment.to ?? null,
  leavesOn: shipment.leavesOn,
  reference: shipment.reference ?? null,
  late: shipment.status === "PLANNED" && shipment.leavesOn < today,
});
const sumOf = (booked: readonly Pick<Booked, "pieces">[]) =>
  roundPieces(booked.reduce((sum, { pieces }) => sum + pieces, 0));

/** Planned shipments of a building, the first to leave first. */
export async function listShipments(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
  },
  today: IsoDate,
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Shipment>(
      "stockShipments",
      "by_orgId_buildingId_status_leavesOn",
      [
        { field: "buildingId", value: args.buildingId },
        { field: "status", value: "PLANNED" },
      ],
    )
    .upTo(MAX_LISTED);
  const label = labelReader(ctx, args.warehouseId);
  const staging = new Set<string>(
    (await waitingAreas(ctx, args.buildingId)).map((zone) => zone._id),
  );
  const reader = leavingReader(ctx, {
    ...args,
    today,
    places: openPlaces(ctx, args.warehouseId),
    maxOpened: LIST_PLACES,
  });
  const items = [];
  let read = 0;
  for (const shipment of rows) {
    if (read >= MAX_BOOKED) break;
    const booked = await bookingsOf(ctx, shipment._id);
    read += booked.length;
    const placements = await Promise.all(
      booked.map(({ pallet: { placementId } }) =>
        placementId
          ? ctx.tenantDb.get<Placement>("finishedGoodsPlacements", placementId)
          : null,
      ),
    );
    const short = shortOf(shipment.lines, booked.map(countsAs));
    items.push({
      ...headOf(shipment, today),
      lines: await linesFor(shipment.lines, label),
      pallets: booked.length,
      pieces: sumOf(booked),
      short: await linesFor(short, label),
      loaded: booked.filter(({ row }) => row.loadedAt !== undefined).length,
      waiting: placements.filter((at) => at && staging.has(at.zoneId)).length,
      /** "Add what came in" would find something. */
      canFill:
        short.length > 0 &&
        (await canFill(
          reader,
          short,
          new Set(booked.map(({ pallet }) => pallet._id)),
        )),
    });
  }
  return { items, more: truncated || items.length < rows.length };
}

/** One shipment with its pallets in the order to fetch them. */
export async function readShipment(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  shipmentId: string,
  today: IsoDate,
) {
  const shipment = await rowOf<Shipment>(
    ctx,
    "stockShipments",
    warehouseId,
    shipmentId,
  );
  if (!shipment) return null;
  const label = labelReader(ctx, warehouseId);
  const person = peopleReader(ctx);
  const booked = await bookingsOf(ctx, shipment._id);
  const ours = new Set<string>(booked.map(({ pallet }) => pallet._id));
  const places = openPlaces(ctx, warehouseId);
  const pallets = await Promise.all(
    booked.map(async ({ row, pallet, pieces, part }) => {
      const [at, move, product, loadedBy] = await Promise.all([
        standing(ctx, places, pallet),
        activeMove(ctx, pallet._id),
        label(pallet.productId),
        row.loadedByUserId ? person(row.loadedByUserId) : null,
      ]);
      const top = at && blockedBy(at.open, at.seat, ours);
      return {
        id: pallet._id,
        code: pallet.code,
        product,
        lot: pallet.lot ?? "",
        expiresOn: pallet.expiresOn ?? null,
        hold: pallet.holdReason ?? null,
        /** What leaves, and what is on the pallet. */
        pieces,
        onPallet: pallet.quantity,
        part,
        byHand: row.byHand,
        loadedAt: row.loadedAt ?? null,
        loadedBy,
        move: move && (move.status === "IN_TRANSIT" ? "moving" : "planned"),
        /** Stands on it and is not in this shipment. */
        onTop: top ? { id: top.id, code: top.code } : null,
        inWaitingArea: at !== null && isStaging(at.open.place),
        locationId: at?.open.place.id ?? null,
        place: at?.open.place.code ?? "",
        floor: at?.open.place.floor ?? 0,
        turn: at?.open.zone.planOrder ?? 0,
        c: at?.seat.c ?? 0,
        l: at?.seat.l ?? 0,
      };
    }),
  );
  const parts = await ctx.tenantDb
    .byIndex<Dispatch>("stockDispatches", "by_orgId_shipmentId", [
      { field: "shipmentId", value: shipment._id },
    ])
    .take(20, "desc");
  return {
    ...headOf(shipment, today),
    lines: await linesFor(shipment.lines, label),
    short: await linesFor(shortOf(shipment.lines, booked.map(countsAs)), label),
    pieces: sumOf(booked),
    loaded: booked.filter(({ row }) => row.loadedAt !== undefined).length,
    pallets: pickingOrder(pallets),
    /** What of it left before. */
    sent: parts
      .filter(({ undoneAt }) => undoneAt === undefined)
      .map((part) => ({
        id: part._id,
        number: part.number,
        sentAt: part.sentAt,
        pallets: part.pallets.length,
        pieces: sumOf(part.pallets),
      })),
    by: await person(shipment.createdByUserId),
    createdAt: shipment.createdAt,
  };
}

/** What left a building, newest first. */
export async function listSent(
  ctx: TenantFunctionContext,
  args: {
    readonly buildingId: Id<"storageBuildings">;
    readonly from?: IsoDate;
    readonly to?: IsoDate;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
) {
  const { lower, upper } = instantsOf(ctx, args);
  const page = await ctx.tenantDb
    .byIndex<Dispatch>(
      "stockDispatches",
      "by_orgId_buildingId_sentAt",
      [{ field: "buildingId", value: args.buildingId }],
      lower === undefined && upper === undefined
        ? undefined
        : {
            field: "sentAt",
            ...(lower === undefined
              ? {}
              : { lower: { value: lower, inclusive: true } }),
            ...(upper === undefined
              ? {}
              : { upper: { value: upper, inclusive: false } }),
          },
    )
    .page({ ...pageOf(args), order: "desc" });
  const person = peopleReader(ctx);
  return {
    items: await Promise.all(
      page.page
        .filter(({ undoneAt }) => undoneAt === undefined)
        .map(async (row) => ({
          id: row._id,
          shipmentId: row.shipmentId,
          number: row.number,
          to: row.to ?? null,
          reference: row.reference ?? null,
          sentAt: row.sentAt,
          by: await person(row.sentByUserId),
          pallets: row.pallets.length,
          pieces: sumOf(row.pallets),
          returned: roundPieces(
            row.pallets.reduce((sum, { returned }) => sum + returned, 0),
          ),
        })),
    ),
    cursor: nextOf(page),
  };
}

/** What a delivery note says. */
export async function readDispatch(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  dispatchId: string,
) {
  const row = await rowOf<Dispatch>(
    ctx,
    "stockDispatches",
    warehouseId,
    dispatchId,
  );
  if (!row) return null;
  const label = labelReader(ctx, warehouseId);
  const { to } = row;
  const [building, sentBy, customers] = await Promise.all([
    ctx.tenantDb.get<Doc<"storageBuildings">>(
      "storageBuildings",
      row.buildingId,
    ),
    peopleReader(ctx)(row.sentByUserId),
    to?.kind === "CUSTOMER" && to.customerId
      ? readWorkCustomers(ctx, [to.customerId], { sites: true })
      : [],
  ]);
  const site =
    to?.kind === "CUSTOMER"
      ? customers[0]?.sites.find(({ siteId }) => siteId === to.siteId)
      : undefined;
  return {
    id: row._id,
    shipmentId: row.shipmentId,
    number: row.number,
    building: { id: row.buildingId, name: building?.name ?? "—" },
    to: to ?? null,
    /** Where it was delivered, when the customer still has that site. */
    site: site ?? null,
    reference: row.reference ?? null,
    sentAt: row.sentAt,
    by: sentBy,
    undone: row.undoneAt !== undefined,
    pallets: await Promise.all(
      row.pallets.map(async ({ palletId, productId, code, ...rest }) => ({
        id: palletId,
        code,
        product: await label(productId),
        lot: rest.lot ?? "",
        pieces: rest.pieces,
        returned: rest.returned,
      })),
    ),
    pieces: sumOf(row.pallets),
  };
}
