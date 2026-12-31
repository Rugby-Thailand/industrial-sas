/** What the pages of one pallet and one place show. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  allAbove,
  fitOf,
  hasBoards,
  levelHeight,
  roomFor,
} from "../model/stock/fit";
import { unitCostOf } from "./command";
import { lotByCode } from "./lotsShared";
import { buildingWith, type Pallet } from "./handlingPallets";
import { entryViews, pageAbout } from "./historyEntries";
import {
  activeCountLines,
  activeMove,
  openPlaces,
  palletRowOf,
  placeIdOf,
  placeSettingsRow,
  type OpenPlace,
} from "./places";
import { openProblems } from "./problemsView";
import { boardProduct, stockProductRow } from "./rules";
import { rowOf } from "./shared";
import { bookingOf } from "./shipmentsBooking";
import { jobLinesOf, ownerReader, sharesOf, wasPacked } from "./palletJobs";
import { mayRead, peopleReader } from "./people";
import { arrivalOf, lastSending } from "./sendings";
import { isUncounted } from "./storingRules";

type Placement = Doc<"finishedGoodsPlacements">;
const LATEST = 5;
const MAX_TICKETS = 20;

const shortPlace = ({ place, zone }: OpenPlace) => ({
  id: place.id,
  code: place.code,
  floor: place.floor,
  buildingId: zone.buildingId,
});

export type PalletState =
  | "stored"
  | "reserved"
  | "waiting"
  /** On the way between two buildings. */
  | "travelling"
  | "missing"
  /** Shipped, used, written off, or put together with another pallet. */
  | "gone";
export function palletState(pallet: Pallet): PalletState {
  if (pallet.retiredAt !== undefined)
    return pallet.retirementKind === "MISSING" ? "missing" : "gone";
  if (pallet.transferId) return "travelling";
  if (pallet.status === "STORED") return "stored";
  return pallet.status === "RESERVED" ? "reserved" : "waiting";
}

export async function palletPage(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly palletId: Id<"finishedGoodsPallets">;
  },
) {
  const { warehouseId, palletId } = args;
  const db = ctx.tenantDb;
  const pallet = await rowOf<Pallet>(
    ctx,
    "finishedGoodsPallets",
    warehouseId,
    palletId,
  );
  if (!pallet) return null;
  const state = palletState(pallet);
  const here = state === "stored" || state === "reserved";
  const places = openPlaces(ctx, warehouseId);
  const placement =
    here && pallet.placementId
      ? await db.get<Placement>("finishedGoodsPlacements", pallet.placementId)
      : null;
  const open = placement && (await places.openFor(placement));
  const buildingId = buildingWith({ pallet, placement });
  const person = peopleReader(ctx);
  const seat = open?.seats.find(({ holdId }) => holdId === placement?._id);
  const [
    product,
    more,
    move,
    lot,
    shipment,
    transfer,
    problems,
    by,
    lastPlace,
    job,
    sent,
    madeFor,
  ] = await Promise.all([
    db.get<Doc<"finishedGoodsProducts">>(
      "finishedGoodsProducts",
      pallet.productId,
    ),
    stockProductRow(ctx, pallet.productId),
    here ? activeMove(ctx, pallet._id) : null,
    lotView(ctx, pallet),
    shipmentView(ctx, pallet),
    pallet.transferId
      ? db.get<Doc<"stockTransfers">>("stockTransfers", pallet.transferId)
      : null,
    buildingId
      ? openProblems(ctx, buildingId, (p) => p.palletId === pallet._id)
      : [],
    person(pallet.createdByUserId),
    pallet.missingFromLocationId
      ? db.get<Doc<"locations">>("locations", pallet.missingFromLocationId)
      : null,
    jobView(ctx, pallet),
    sentView(ctx, pallet),
    madeForView(ctx, pallet),
  ]);
  const costs = await mayRead(ctx, CODE.stock.seeCosts);
  const unitCost = costs
    ? await unitCostOf(ctx, pallet.productId, pallet.lotId)
    : 0;
  const below =
    open &&
    seat &&
    !hasBoards(open.place) &&
    open.seats.find(({ c, l }) => c === seat.c && l === seat.l - 1)?.pallet;
  const brief = ({ id, code }: { id: string; code: string }) => ({ id, code });
  return {
    pallet: palletRowOf(pallet, move),
    state,
    /** Packed here and never stored: somebody may have to count it first. */
    ...(isUncounted(pallet) ? { uncounted: true } : {}),
    ...(buildingId ? { buildingId } : {}),
    product: product && boardProduct(product, more),
    added: { at: pallet.arrivedAt ?? pallet.createdAt, by },
    ...(lot ? { lot } : {}),
    ...(costs ? { unitCost, value: unitCost * pallet.quantity } : {}),
    ...(open ? { place: shortPlace(open) } : {}),
    ...(seat ? { seat: { column: seat.c, level: seat.l } } : {}),
    /** What stands on it, the highest first. */
    onTop:
      open && seat
        ? allAbove(open, seat)
            .filter((other) => other.state === "stored")
            .map((other) => brief(other.pallet))
        : [],
    ...(below ? { below: brief(below) } : {}),
    ...(move ? { move: await moveView(ctx, move) } : {}),
    ...(shipment ? { shipment } : {}),
    ...(job ? { job } : {}),
    ...(sent ? { sent } : {}),
    ...(madeFor.length ? { madeFor } : {}),
    /** It was packed at the bay or is for a job, so it has a sticker. */
    ...(wasPacked(pallet) ? { packed: true } : {}),
    ...(transfer
      ? {
          transfer: {
            id: transfer._id,
            number: transfer.number,
            toBuildingId: transfer.toBuildingId,
          },
        }
      : {}),
    ...(pallet.retiredAt === undefined
      ? {}
      : {
          ended: {
            at: pallet.retiredAt,
            kind: pallet.retirementKind ?? "OTHER",
            ...(pallet.retirementReason === undefined
              ? {}
              : { reason: pallet.retirementReason }),
          },
        }),
    ...(lastPlace
      ? { lastPlace: { id: lastPlace._id, code: lastPlace.code } }
      : {}),
    problems,
  };
}

/** Pallet 3 of a job, and the jobs that share it. */
async function jobView(ctx: TenantFunctionContext, pallet: Pallet) {
  const owner = await ownerReader(ctx)(pallet);
  return (
    owner && {
      id: owner.job._id,
      number: owner.job.number,
      deliveryOn: owner.day,
      /** Whose it is, while it has no day: it is kept until they need it. */
      keptFor:
        owner.day === null
          ? ((
              await ctx.tenantDb.get<Doc<"customers">>(
                "customers",
                owner.job.customerId,
              )
            )?.name ?? "—")
          : null,
      no: owner.no,
      shares: sharesOf(owner),
    }
  );
}

/** The last time it left, what arrived, and since when it is back again. */
async function sentView(ctx: TenantFunctionContext, pallet: Pallet) {
  const { retirementKind, cameBackAt } = pallet;
  if (retirementKind !== "SHIPPED" && cameBackAt === undefined) return null;
  const last = await lastSending(ctx, pallet._id);
  return (
    last && {
      at: last.sending.sentAt,
      to: last.sending.to?.name ?? "",
      truckId: last.sending.shipmentId,
      arrival: await arrivalOf(ctx, last),
      /** It stands here again, under the number it left with. */
      ...(pallet.retiredAt === undefined && cameBackAt !== undefined
        ? { cameBackAt }
        : {}),
    }
  );
}

/** The jobs it was packed for, when it came back and is of none any more. */
async function madeForView(ctx: TenantFunctionContext, pallet: Pallet) {
  if (!pallet.noJob) return [];
  const lines = await jobLinesOf(ctx, pallet._id);
  return Promise.all(
    lines.map(async ({ jobId, no }) => {
      const job = await ctx.tenantDb.getX<Doc<"stockPackJobs">>(
        "stockPackJobs",
        jobId,
      );
      return { id: jobId, number: job.number, no };
    }),
  );
}

async function lotView(ctx: TenantFunctionContext, pallet: Pallet) {
  if (pallet.lot === undefined) return null;
  // Pallets from before lots had a row only have the text.
  const known = pallet.lotId
    ? await ctx.tenantDb.get<Doc<"stockLots">>("stockLots", pallet.lotId)
    : await lotByCode(ctx, pallet.warehouseId, pallet.lot);
  if (known?.productId !== pallet.productId) return { code: pallet.lot };
  return {
    id: known._id,
    code: known.code,
    receivedOn: known.receivedOn,
    ...(known.expiresOn === undefined ? {} : { expiresOn: known.expiresOn }),
    ...(known.supplierName === undefined
      ? {}
      : { supplierName: known.supplierName }),
  };
}

async function shipmentView(ctx: TenantFunctionContext, pallet: Pallet) {
  if (!pallet.shipmentId) return null;
  const [shipment, booking] = await Promise.all([
    ctx.tenantDb.get<Doc<"stockShipments">>(
      "stockShipments",
      pallet.shipmentId,
    ),
    bookingOf(ctx, pallet._id),
  ]);
  return (
    shipment && {
      id: shipment._id,
      number: shipment.number,
      /** It is on a truck that is being filled now. */
      ...(shipment.status === "LOADING" ? { loading: true as const } : {}),
      leavesOn: shipment.leavesOn,
      ...(shipment.to ? { to: shipment.to.name } : {}),
      /** Only this many pieces leave. */
      ...(booking?.pieces === undefined ? {} : { pieces: booking.pieces }),
      loaded: booking?.loadedAt !== undefined,
    }
  );
}

/** Only the code: a list of moves would open far too many places in full. */
export async function placeOf(
  ctx: TenantFunctionContext,
  placementId: Id<"finishedGoodsPlacements">,
) {
  const placement = await ctx.tenantDb.get<Placement>(
    "finishedGoodsPlacements",
    placementId,
  );
  if (!placement) return null;
  const id = await placeIdOf(ctx, placement);
  const location = await ctx.tenantDb.get<Doc<"locations">>("locations", id);
  return { id, code: location?.code ?? "", buildingId: placement.buildingId };
}

/** One planned or running move, for the pallet's page and the list of moves. */
export async function moveView(
  ctx: TenantFunctionContext,
  move: Doc<"finishedGoodsMoves">,
) {
  const moving = move.status === "IN_TRANSIT";
  const [from, to, by] = await Promise.all([
    placeOf(ctx, move.sourcePlacementId),
    placeOf(ctx, move.targetPlacementId),
    /** Who planned it, or who has it now. */
    peopleReader(ctx)(moving ? move.updatedByUserId : move.ownerUserId),
  ]);
  return {
    id: move._id,
    state: moving ? ("moving" as const) : ("planned" as const),
    from,
    to,
    by,
    since: move.pickedUpAt ?? move.createdAt,
    ...(move.reason === undefined ? {} : { reason: move.reason }),
    ...(move.issue === undefined ? {} : { note: move.issue }),
  };
}

export async function placePage(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly locationId: Id<"locations">;
  },
) {
  const { warehouseId, locationId } = args;
  const open = await openPlaces(ctx, warehouseId).open(locationId);
  if (!open) return null;
  const { place, settings, zone } = open;
  const person = peopleReader(ctx);
  const [row, lines, problems, latest, tickets] = await Promise.all([
    placeSettingsRow(ctx, locationId),
    activeCountLines(ctx, locationId),
    openProblems(ctx, zone.buildingId, (p) => p.locationId === locationId),
    pageAbout(ctx, warehouseId, locationId, { limit: LATEST }),
    ticketsAt(ctx, open),
  ]);
  // An older count can wait for its approval while a new one is under way.
  const line = lines.find(({ status }) => status !== "COUNTED") ?? lines.at(-1);
  const count =
    line &&
    (await ctx.tenantDb.get<Doc<"stockCounts">>("stockCounts", line.countId));
  const fit = fitOf(place, settings);
  return {
    place: shortPlace(open),
    active: open.active,
    settings,
    /** What the plan says, for "back to the plan". */
    plan: { load: place.load, condition: place.condition },
    fit: {
      columns: fit.cols,
      rows: fit.rows,
      high: fit.up,
      room: roomFor(fit),
      levelMm: Math.floor(levelHeight(place, fit)),
    },
    ...(row?.countedAt === undefined
      ? {}
      : {
          lastCount: {
            at: row.countedAt,
            ...(row.countedByUserId
              ? { by: await person(row.countedByUserId) }
              : {}),
          },
        }),
    ...(line && count
      ? {
          counting: {
            countId: count._id,
            number: count.number,
            status: line.status,
            still: open.counting === true,
            startedBy: await person(count.createdByUserId),
          },
        }
      : {}),
    problems,
    history: await entryViews(ctx, warehouseId, latest.items),
    ...(tickets ? { tickets } : {}),
  };
}

/** Job tickets scanned here, for people who may read scan records. */
async function ticketsAt(
  ctx: TenantFunctionContext,
  { zone, position }: OpenPlace,
) {
  if (!(await mayRead(ctx, CODE.scanRecords.read))) return null;
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Doc<"finishedGoodsJobScans">>(
      "finishedGoodsJobScans",
      "by_orgId_zoneId_voided_shippedAt_createdAt",
      [
        { field: "zoneId", value: zone._id },
        { field: "voided", value: undefined, missing: true },
        { field: "shippedAt", value: undefined, missing: true },
      ],
    )
    .upTo(MAX_TICKETS);
  const exact = position && !position.isDefault ? position._id : null;
  return {
    items: rows
      .filter((scan) => !exact || scan.supportPositionId === exact)
      .map((scan) => ({
        id: scan._id,
        order: scan.factoryOrder,
        at: scan.createdAt,
        ...(scan.partName === undefined ? {} : { part: scan.partName }),
        ...(scan.customer === undefined ? {} : { customer: scan.customer }),
        ...(scan.quantity === undefined ? {} : { quantity: scan.quantity }),
        ...(scan.deliveryOn === undefined
          ? {}
          : { deliveryOn: scan.deliveryOn }),
      })),
    more: truncated,
  };
}
