/**
 * Loading a planned shipment: bringing its pallets to the waiting area,
 * ticking what is on the truck, and sending it to a customer or to one of our
 * own buildings.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  palletRetirementPatch,
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import type { BoardPallet } from "../model/stock/board";
import { freeSeats, isStaging, roomIn } from "../model/stock/fit";
import { goodsOf, holding, partsWithout } from "../model/stock/palletParts";
import {
  alsoUnloaded,
  blockedBy,
  isExpired,
  roundPieces,
  shortOf,
} from "../model/stock/shipping";
import type { HistoryKind, StockChange } from "./command";
import { customerIdOf, floorReader } from "./customerFloor";
import { goesWhole, ownerReader, wholeOnly } from "./palletJobs";
import { activeMove, type OpenPlace, type Places } from "./places";
import { tooLong, typed } from "./productsShared";
import { productReader, unitOf } from "./rules";
import { seating, type Seating } from "./seating";
import {
  buildingOf,
  dayOf,
  MAX_AREAS,
  MAX_PLACES,
  nextNumbers,
  nextPalletCodes,
  refused,
  type StockRefusal,
} from "./shared";
import {
  bookingsOf,
  countsAs,
  freeBooked,
  type Booked,
  type Booking,
  NOT_LOADED,
  notFinished,
} from "./shipmentsBooking";
import { plannedShipment } from "./shipmentsPlanning";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Zone = Doc<"storageZones">;
type Shipment = Doc<"stockShipments">;
interface ShipmentArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly shipmentId: Id<"stockShipments">;
}

/** The areas of a building where goods wait for the truck, as planned. */
export async function waitingAreas(
  ctx: TenantFunctionContext,
  buildingId: string,
) {
  const zones = await ctx.tenantDb
    .byIndex<Zone>("storageZones", "by_orgId_buildingId_code", [
      { field: "buildingId", value: buildingId },
    ])
    .all(MAX_AREAS);
  return zones
    .filter((zone) => zone.use === "STAGING" && zone.status === "ACTIVE")
    .sort((a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0));
}

/** Where a stored pallet stands, with everything else in that place. */
export async function standing(
  ctx: TenantFunctionContext,
  places: Places,
  pallet: Pick<Pallet, "_id" | "placementId">,
) {
  const placement = pallet.placementId
    ? await ctx.tenantDb.get<Placement>(
        "finishedGoodsPlacements",
        pallet.placementId,
      )
    : null;
  const open = placement && (await places.openFor(placement));
  const seat = open?.seats.find(
    (item) => item.pallet.id === pallet._id && item.state === "stored",
  );
  return open && seat ? { open, seat } : null;
}

export interface Area {
  readonly open: OpenPlace;
  /** Free spots on its floor. */
  readonly room: number;
  /** What was chosen for it now. */
  readonly list: Pallet[];
}

/** The waiting areas of a building in use, the one with our goods first. */
export async function openAreas(
  ctx: TenantFunctionContext,
  places: Places,
  buildingId: string,
  ours: ReadonlySet<string>,
): Promise<Area[]> {
  const areas: Area[] = [];
  for (const zone of (await waitingAreas(ctx, buildingId)).slice(
    0,
    MAX_PLACES,
  )) {
    const open = await places.open(zone.locationId);
    if (!open?.active) continue;
    const room = freeSeats(open).filter(({ l }) => l === 0).length;
    areas.push({ open, room, list: [] });
  }
  const holdsOurs = ({ open }: Area) =>
    open.seats.some(({ pallet }) => ours.has(pallet.id));
  return areas.sort((a, b) => Number(holdsOurs(b)) - Number(holdsOurs(a)));
}

/** The first area that still takes this pallet. */
export const areaFor = (
  areas: readonly Area[],
  row: BoardPallet,
  condition: string,
) =>
  areas.find(
    ({ open, room, list }) =>
      room > list.length && roomIn(open, [row], () => condition).free > 0,
  );

/** Plans to bring what is booked to the waiting area, on the floor only. */
export async function bringShipmentOut(
  ctx: TenantFunctionContext,
  args: ShipmentArgs,
): Promise<StockRefusal | StockChange> {
  const found = await plannedShipment(ctx, args.warehouseId, args.shipmentId);
  if ("written" in found) return found;
  const { shipment } = found;
  const booked = await bookingsOf(ctx, shipment._id);
  const ours = new Set<string>(booked.map(({ pallet }) => pallet._id));
  const seats = seating(ctx, args.warehouseId);

  const inside: { pallet: Pallet; row: BoardPallet; level: number }[] = [];
  let left = 0;
  for (const { pallet } of booked) {
    const at = await standing(ctx, seats.places, pallet);
    if (!at || isStaging(at.open.place)) continue;
    if (await activeMove(ctx, pallet._id)) continue;
    if (at.open.counting || blockedBy(at.open, at.seat, ours)) left++;
    else inside.push({ pallet, row: at.seat.pallet, level: at.seat.l });
  }
  if (!inside.length && !left) return refused("NOTHING_TO_BRING");

  const areas = await openAreas(ctx, seats.places, shipment.buildingId, ours);
  if (!areas.length) return refused("NO_WAITING_AREA");

  const product = productReader(ctx, args.warehouseId);
  // The top of a stack first, so it is planned in the order it can be moved.
  inside.sort((a, b) => b.level - a.level);
  for (const { pallet, row } of inside) {
    const condition = (await product(pallet.productId))?.condition ?? "";
    const area = areaFor(areas, row, condition);
    if (area) area.list.push(pallet);
    else left++;
  }
  const planned = areas.reduce((sum, { list }) => sum + list.length, 0);
  if (!planned) return refused("WAITING_AREA_FULL", { pallets: left });
  for (const { open, list } of areas)
    if (list.length) await seats.plan(list, open);
  return {
    documentId: shipment._id,
    answer: { left },
    event: {
      buildingId: shipment.buildingId,
      kind: "PLANNED",
      key: "flows.broughtOut",
      values: { number: shipment.number, pallets: planned },
      ...(shipment.to ? { party: shipment.to.name } : {}),
    },
  };
}

/** Marks a pallet as loaded, or takes the mark off again. */
export async function tickPallet(
  ctx: TenantFunctionContext,
  args: ShipmentArgs & {
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly on: boolean;
    readonly scanned?: "SCAN" | "MANUAL" | undefined;
  },
): Promise<StockRefusal | StockChange> {
  const found = await plannedShipment(ctx, args.warehouseId, args.shipmentId);
  if ("written" in found) return found;
  const { shipment } = found;
  const booked = await bookingsOf(ctx, shipment._id);
  const mine = booked.find(({ pallet }) => pallet._id === args.palletId);
  if (!mine) {
    const other = await ctx.tenantDb.get<Pallet>(
      "finishedGoodsPallets",
      args.palletId,
    );
    return refused("PALLET_NOT_IN_SHIPMENT", {
      pallet: other?.warehouseId === args.warehouseId ? other.code : "",
    });
  }
  const { pallet } = mine;
  if ((await activeMove(ctx, pallet._id))?.status === "IN_TRANSIT")
    return refused("PALLET_IN_HAND", { pallet: pallet.code });
  const { places } = seating(ctx, args.warehouseId);
  const at = await standing(ctx, places, pallet);
  const loaded = new Set<string>(
    booked.flatMap(({ row, pallet: { _id } }) => (row.loadedAt ? [_id] : [])),
  );
  if (args.on) {
    const unfinished =
      shipment.to?.kind !== "BUILDING" && (await notFinished(ctx, pallet));
    if (unfinished) return unfinished;
    if (at && at.open.zone.buildingId !== shipment.buildingId)
      return refused("PALLET_NOT_IN_A_SPOT", { pallet: pallet.code });
    if (
      !args.scanned &&
      !loaded.has(pallet._id) &&
      (await floorReader(ctx, args.warehouseId).scans(
        customerIdOf(shipment.to),
      ))
    )
      return refused("SCAN_THE_PALLET", { pallet: pallet.code });
    const top = at && blockedBy(at.open, at.seat, loaded);
    if (top)
      return refused("PALLET_ON_TOP", { pallet: pallet.code, top: top.code });
    if (!mine.row.loadedAt)
      await ctx.tenantDb.patch("stockShipmentPallets", mine.row._id, {
        loadedAt: Date.now(),
        loadedByUserId: ctx.tenant.actor._id,
      });
  } else {
    // It stands on the ones below again, so those are not loaded either.
    const back = new Set(at ? alsoUnloaded(at.open, at.seat) : [pallet._id]);
    for (const { row, pallet: other } of booked)
      if (row.loadedAt && back.has(other._id))
        await ctx.tenantDb.patch("stockShipmentPallets", row._id, NOT_LOADED);
  }
  return { documentId: shipment._id };
}
/** Why this pallet may not leave now, wherever it stands. */
export async function mayNotLeave(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  today = dayOf(ctx),
  /** It goes to one of our own buildings, not to a customer. */
  toBuilding = false,
) {
  const values = { pallet: pallet.code };
  if (isExpired({ expires: pallet.expiresOn }, today))
    return refused("PALLET_EXPIRED", values);
  if (pallet.holdReason !== undefined) return refused("PALLET_ON_HOLD", values);
  const unfinished = !toBuilding && (await notFinished(ctx, pallet));
  if (unfinished) return unfinished;
  return (await activeMove(ctx, pallet._id))?.status === "IN_TRANSIT"
    ? refused("PALLET_IN_HAND", values)
    : null;
}

/** Why these pallets cannot leave now. */
async function loadProblem(
  ctx: TenantFunctionContext,
  {
    warehouseId,
    buildingId,
    to,
  }: Pick<Shipment, "warehouseId" | "buildingId" | "to">,
  leaving: readonly Booked[],
  places: Places,
) {
  if (
    leaving.some(({ row }) => !row.loadedAt) &&
    (await floorReader(ctx, warehouseId).scans(customerIdOf(to)))
  )
    return refused("SCAN_THE_PALLETS");
  const today = dayOf(ctx);
  const owner = ownerReader(ctx);
  const ids = new Set<string>(leaving.map(({ pallet }) => pallet._id));
  for (const { pallet } of leaving) {
    const values = { pallet: pallet.code };
    const toBuilding = to?.kind === "BUILDING";
    // What leaves counts for the order of every job on the pallet, whatever
    // shipment it leaves with. Boxes too many are freed by closing the order.
    // One of our own buildings is not leaving.
    if (
      !toBuilding &&
      (await owner(pallet))?.all.some(
        ({ job }) => job.orderId && job.customerId !== customerIdOf(to),
      )
    )
      return refused("ORDER_SHIPMENT_CUSTOMER", undefined, "to");
    const stays = await mayNotLeave(ctx, pallet, today, toBuilding);
    if (stays) return stays;
    const at = await standing(ctx, places, pallet);
    // The older pages may have moved it to another building meanwhile.
    if (at?.open.zone.buildingId !== buildingId)
      return refused("PALLET_NOT_IN_A_SPOT", values);
    if (at.open.counting)
      return refused("PLACE_BEING_COUNTED", { place: at.open.place.code });
    const top = blockedBy(at.open, at.seat, ids);
    if (top) return refused("PALLET_ON_TOP", { ...values, top: top.code });
  }
  return null;
}

/** Sends all or a part of a shipment. */
export async function sendShipment(
  ctx: TenantFunctionContext,
  args: ShipmentArgs & {
    readonly palletIds: readonly Id<"finishedGoodsPallets">[];
    readonly rest: "KEEP" | "DROP";
    readonly reference?: string | undefined;
  },
): Promise<StockRefusal | StockChange> {
  const db = ctx.tenantDb;
  const { warehouseId } = args;
  const found = await plannedShipment(ctx, warehouseId, args.shipmentId);
  if ("written" in found) return found;
  const { shipment } = found;
  const long = tooLong({ reference: args.reference });
  if (long) return long;
  const booked = await bookingsOf(ctx, shipment._id);
  const chosen = new Set(args.palletIds);
  for (const id of chosen)
    if (!booked.some(({ pallet }) => pallet._id === id)) {
      const other = await db.get<Pallet>("finishedGoodsPallets", id);
      return refused("PALLET_NOT_IN_SHIPMENT", {
        pallet: other?.warehouseId === warehouseId ? other.code : "",
      });
    }
  const leaves = ({ pallet }: Booked) => !chosen.size || chosen.has(pallet._id);
  const leaving = booked.filter(leaves);
  const rest = booked.filter((item) => !leaves(item));
  if (!leaving.length) return refused("NOTHING_TO_SEND");
  const { to } = shipment;
  const target =
    to?.kind === "BUILDING"
      ? await buildingOf(ctx, { warehouseId, buildingId: to.buildingId })
      : undefined;
  if (target === null || (target && target.status !== "ACTIVE"))
    return refused("DESTINATION_NOT_FOUND");
  const seats = seating(ctx, warehouseId);
  const problem = await loadProblem(ctx, shipment, leaving, seats.places);
  if (problem) return problem;
  const whole = await wholeOnly(
    ctx,
    leaving.flatMap(({ part, pallet }) => (part ? [pallet] : [])),
    !!target,
  );
  if (whole) return goesWhole(whole, !!target);

  const now = Date.now();
  const reference = typed(args.reference) ?? shipment.reference;
  const transferId = target
    ? await startTransfer(ctx, shipment, target._id, reference)
    : undefined;
  const gone = await takeAway(ctx, leaving, seats, now, transferId);
  if (transferId)
    await db.patch("stockTransfers", transferId, {
      palletIds: gone.map(({ palletId }) => palletId),
    });

  const missing = shortOf(shipment.lines, booked.map(countsAs));
  const open = args.rest === "KEEP" && (rest.length > 0 || missing.length > 0);
  if (open)
    for (const { row } of rest)
      await db.patch("stockShipmentPallets", row._id, NOT_LOADED);
  else await freeBooked(ctx, rest, seats);
  await db.patch("stockShipments", shipment._id, {
    ...(open
      ? { lines: shortOf(shipment.lines, leaving.map(countsAs)) }
      : { status: "SENT" as const }),
    ...stamp(ctx),
  });
  const number = (await nextSending(ctx, shipment))(0);
  const dispatchId = await db.insert("stockDispatches", {
    warehouseId,
    buildingId: shipment.buildingId,
    shipmentId: shipment._id,
    number,
    ...(to ? { to } : {}),
    ...(reference ? { reference } : {}),
    sentAt: now,
    sentByUserId: ctx.tenant.actor._id,
    pallets: gone,
    ...(await floorReader(ctx, warehouseId).awaits(to)),
    ...(transferId ? { transferId } : {}),
  });
  await seats.settle();
  const [kind, key]: [HistoryKind, string] = target
    ? ["SENT_TO_BUILDING", "flows.sentToBuilding"]
    : ["SHIPPED", to ? "flows.shipped" : "flows.shippedOpen"];
  return {
    documentId: shipment._id,
    answer: { dispatchId },
    event: {
      buildingId: shipment.buildingId,
      kind,
      key,
      values: {
        pallets: gone.length,
        pieces: roundPieces(gone.reduce((sum, p) => sum + p.pieces, 0)),
        unit: await unitOf(
          ctx,
          warehouseId,
          gone.map(({ productId }) => productId),
        ),
        ...(to ? { to: to.name } : {}),
        reference: reference ?? number,
      },
      ...(to ? { party: to.name } : {}),
    },
  };
}

/**
 * What the next sendings of a shipment are called: its own number, then with
 * -2 and so on. One that was undone keeps its number.
 */
export async function nextSending(
  ctx: TenantFunctionContext,
  { _id, number }: Pick<Shipment, "_id" | "number">,
) {
  const { length } = await ctx.tenantDb
    .byIndex<Doc<"stockDispatches">>("stockDispatches", "by_orgId_shipmentId", [
      { field: "shipmentId", value: _id },
    ])
    .all(1_000);
  return (i: number) => (length + i ? `${number}-${length + i + 1}` : number);
}

async function startTransfer(
  ctx: TenantFunctionContext,
  shipment: Shipment,
  toBuildingId: Id<"storageBuildings">,
  reference: string | undefined,
) {
  const { warehouseId } = shipment;
  const [number] = await nextNumbers(ctx, warehouseId, "TRANSFER");
  return (await ctx.tenantDb.insert("stockTransfers", {
    warehouseId,
    number: number!,
    fromBuildingId: shipment.buildingId,
    toBuildingId,
    status: "ON_THE_WAY",
    ...(reference ? { reference } : {}),
    palletIds: [],
    sentAt: Date.now(),
    sentByUserId: ctx.tenant.actor._id,
    ...created(ctx),
  })) as Id<"stockTransfers">;
}

/**
 * The pallets leave the building. Of a pallet that is only needed in part the
 * pieces leave and the rest stays where it is; on the way to one of our own
 * buildings those pieces are a pallet of their own, as old as the first.
 */
export async function takeAway(
  ctx: TenantFunctionContext,
  leaving: readonly Booked[],
  seats: Seating,
  /** When it left, on the paper and on the pallets. */
  now: number,
  transferId?: Id<"stockTransfers">,
): Promise<Doc<"stockDispatches">["pallets"]> {
  const db = ctx.tenantDb;
  const parts = leaving.filter(({ part }) => part).length;
  const codes =
    transferId && parts
      ? await nextPalletCodes(ctx, leaving[0]!.pallet.warehouseId, parts)
      : [];
  const gone: Doc<"stockDispatches">["pallets"] = [];
  for (const { row, pallet, pieces, part } of leaving) {
    let { _id: palletId, code } = pallet;
    await db.patch("stockShipmentPallets", row._id, { active: false });
    const parts = pallet.noJob
      ? []
      : pallet.jobs && partsLeaving(row, pallet, pieces, part);
    if (part) {
      await db.patch("finishedGoodsPallets", pallet._id, {
        quantity: roundPieces(pallet.quantity - pieces),
        jobs:
          pallet.jobs && parts
            ? goodsOf(partsWithout(pallet.jobs, parts)).jobs
            : undefined,
        shipmentId: undefined,
        ...stamp(ctx),
      });
      // Its planned way to the waiting area ends with the booking.
      const move = await activeMove(ctx, pallet._id);
      if (move) await seats.cancel([move]);
      if (transferId) {
        code = codes.shift()!;
        palletId = await splitForTransfer(ctx, pallet, {
          code,
          pieces,
          transferId,
        });
      }
    } else {
      await seats.letGo(pallet);
      await db.patch("finishedGoodsPallets", pallet._id, {
        placementId: undefined,
        waitingBuildingId: undefined,
        shipmentId: undefined,
        fetched: undefined,
        ...palletStatusPatch(unplacedStatus(pallet), now, pallet),
        ...(transferId
          ? { transferId }
          : { ...palletRetirementPatch("SHIPPED", now) }),
        ...stamp(ctx),
      });
    }
    gone.push({
      palletId,
      code,
      productId: pallet.productId,
      ...(pallet.lot === undefined ? {} : { lot: pallet.lot }),
      ...(pallet.lotId === undefined ? {} : { lotId: pallet.lotId }),
      ...(pallet.expiresOn === undefined
        ? {}
        : { expiresOn: pallet.expiresOn }),
      pieces,
      returned: 0,
      ...(parts ? { jobs: parts } : {}),
    });
  }
  return gone;
}

/** Of which jobs these pieces are, on a pallet that jobs share. */
const partsLeaving = (
  { jobId }: Booking,
  { jobs = [] }: Pallet,
  pieces: number,
  part: boolean,
) => {
  const there = holding(jobs);
  if (!part) return there;
  const mine = jobId ?? there[0]!.jobId;
  return [{ jobId: mine, pieces }];
};

async function splitForTransfer(
  ctx: TenantFunctionContext,
  from: Pallet,
  part: {
    readonly code: string;
    readonly pieces: number;
    readonly transferId: Id<"stockTransfers">;
  },
) {
  return (await ctx.tenantDb.insert("finishedGoodsPallets", {
    warehouseId: from.warehouseId,
    productId: from.productId,
    code: part.code,
    quantity: part.pieces,
    transferId: part.transferId,
    ...(from.lot === undefined ? {} : { lot: from.lot }),
    ...(from.lotId === undefined ? {} : { lotId: from.lotId }),
    ...(from.expiresOn === undefined ? {} : { expiresOn: from.expiresOn }),
    ...(from.storageFormat === undefined
      ? {}
      : { storageFormat: from.storageFormat }),
    ...(from.next === undefined ? {} : { next: from.next }),
    arrivedAt: from.arrivedAt ?? from.createdAt,
    // Fewer pieces are lower than the pallet they came from: measure it there.
    ...palletStatusPatch("AWAITING_MEASUREMENT", Date.now()),
    ...created(ctx),
  })) as Id<"finishedGoodsPallets">;
}
