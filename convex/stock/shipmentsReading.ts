/** What the shipment pages read: planned shipments, one in full, what left. */
import type { Doc, Id } from "../_generated/dataModel";
import { readWorkCustomers } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { backOf, missingOf } from "../model/stock/arrivals";
import { isStaging } from "../model/stock/fit";
import {
  blockedBy,
  pickingOrder,
  roundPieces,
  shortOf,
} from "../model/stock/shipping";
import { arrivalView } from "./arrivalsReading";
import { floorReader } from "./customerFloor";
import { activeMove, openPlaces } from "./places";
import { labelReader, nextOf, pageOf } from "./productsShared";
import { rowOf } from "./shared";
import {
  activeBookings,
  bookedPallets,
  bookingsOf,
  countsAs,
  type Booked,
  type ShipmentLine,
} from "./shipmentsBooking";
import { standing, waitingAreas } from "./shipmentsLoading";
import { peopleReader } from "./people";

type Shipment = Doc<"stockShipments">;
type Dispatch = Doc<"stockDispatches">;
type Placement = Doc<"finishedGoodsPlacements">;
type LabelReader = ReturnType<typeof labelReader>;

const MAX_LISTED = 50;
/** Booked pallets one list reads; the shipments after that are left out. */
const MAX_BOOKED = 600;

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
  /** Planned with its stops, so it is changed and loaded on other pages. */
  hasStops: shipment.stops !== undefined,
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
      "by_orgId_buildingId_hasStops_status_leavesOn",
      [
        { field: "buildingId", value: args.buildingId },
        // Those with stops are on the page where trucks are planned.
        { field: "hasStops", value: undefined, missing: true },
        { field: "status", value: "PLANNED" },
      ],
    )
    .upTo(MAX_LISTED);
  const label = labelReader(ctx, args.warehouseId);
  const staging = new Set<string>(
    (await waitingAreas(ctx, args.buildingId)).map((zone) => zone._id),
  );
  const booking = await Promise.all(
    rows.map(({ _id }) => activeBookings(ctx, _id)),
  );
  let read = 0;
  const shown = rows.filter((_, i) => {
    const before = read;
    read += booking[i]!.length;
    return before < MAX_BOOKED;
  });
  const items = await Promise.all(
    shown.map(async (shipment, i) => {
      const booked = await bookedPallets(ctx, booking[i]!);
      const placements = await Promise.all(
        booked.map(({ pallet: { placementId } }) =>
          placementId
            ? ctx.tenantDb.get<Placement>(
                "finishedGoodsPlacements",
                placementId,
              )
            : null,
        ),
      );
      return {
        ...headOf(shipment, today),
        lines: await linesFor(shipment.lines, label),
        pallets: booked.length,
        pieces: sumOf(booked),
        short: await linesFor(
          shortOf(shipment.lines, booked.map(countsAs)),
          label,
        ),
        /** Products with a pallet that leaves only in part. */
        parts: [
          ...new Set(
            booked.flatMap(({ row, pallet, part }) =>
              part && !row.byHand ? [pallet.productId] : [],
            ),
          ),
        ],
        loaded: booked.filter(({ row }) => row.loadedAt !== undefined).length,
        waiting: placements.filter((at) => at && staging.has(at.zoneId)).length,
      };
    }),
  );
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
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
) {
  const page = await ctx.tenantDb
    .byIndex<Dispatch>("stockDispatches", "by_orgId_buildingId_sentAt", [
      { field: "buildingId", value: args.buildingId },
    ])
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
          /** The customer said that so many never came. */
          missing: roundPieces(
            row.pallets.reduce((sum, pallet) => sum + missingOf(pallet), 0),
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
    /** What the customer got, or whether somebody still says it. */
    ...(await arrivalView(ctx, floorReader(ctx, warehouseId), row)),
    pallets: await Promise.all(
      row.pallets.map(async (pallet) => {
        const { palletId, productId, code, ...rest } = pallet;
        return {
          id: palletId,
          code,
          product: await label(productId),
          lot: rest.lot ?? "",
          pieces: rest.pieces,
          returned: rest.returned,
          missing: missingOf(pallet),
          back: backOf(pallet),
        };
      }),
    ),
    pieces: sumOf(row.pallets),
  };
}
