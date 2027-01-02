/**
 * Filling a truck: pallets go on and off, then it leaves with one sending for
 * each customer. What a plan adds to that is in `plansLoading`. Registers no
 * functions.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { standsOn } from "../model/stock/leave";
import { roundPieces } from "../model/stock/shipping";
import { TRUCK_LEFT } from "../model/stock/trucks";
import type { StockChange } from "./command";
import { floorReader, scanFirst } from "./customerFloor";
import {
  buildingWith,
  isRefusal,
  isStored,
  palletRows,
  palletsHere,
  piecesOk,
  topFirst,
  type PalletHere,
} from "./handlingPallets";
import { atTheDoor } from "./fetchArea";
import { signedCustomerReader } from "./jobsReading";
import {
  fillingSince,
  goesOn,
  loadOf,
  onHold,
  sinceText,
  type Load,
} from "./loadsShared";
import { jobTaken, keptHere, ownerReader, type JobId } from "./palletJobs";
import { byStop, offThePlan, planRules } from "./plansLoading";
import { productReader, stockRules, unitOf } from "./rules";
import { seating } from "./seating";
import {
  buildingOf,
  dayOf,
  MAX_PALLETS,
  nextNumbers,
  refused,
  type StockRefusal,
} from "./shared";
import {
  book,
  bookingsOf,
  freeBooked,
  NOT_LOADED,
  openWhileFilled,
  putAwaySince,
  stoppedOn,
  type Booked,
} from "./shipmentsBooking";
import {
  mayNotLeave,
  nextSending,
  standing,
  takeAway,
} from "./shipmentsLoading";
import { mustStandSomewhere } from "./storingRules";

type Pallet = Doc<"finishedGoodsPallets">;
type PalletId = Id<"finishedGoodsPallets">;
type Dispatched = Doc<"stockDispatches">["pallets"][number];
type Answer = Promise<StockRefusal | StockChange>;

interface OnLoad {
  readonly warehouseId: Id<"warehouses">;
  readonly shipmentId: Id<"stockShipments">;
}

/** What somebody is asked once. The answer comes back in `anyway`. */
export const asked = v.union(
  v.literal("SAME_COLOUR"),
  v.literal("OTHER_DAY"),
  v.literal("TOO_EARLY"),
  v.literal("ON_A_PLAN"),
);
export type Asked = Infer<typeof asked>;

export interface PutArgs {
  readonly warehouseId: Id<"warehouses">;
  /** Where the truck stands. One that is being filled keeps its building. */
  readonly buildingId: Id<"storageBuildings">;
  /** Left out: this is the first pallet, so a truck is opened. */
  readonly shipmentId?: Id<"stockShipments"> | undefined;
  readonly palletIds: readonly PalletId[];
  /** The sticker was read, by a camera or by its number. */
  readonly scanned?: boolean | undefined;
  /** Of one pallet only so many pieces go; the rest stays on it. */
  readonly pieces?: number | undefined;
  /** Of this job, when several have pieces on it. */
  readonly jobId?: JobId | undefined;
  readonly anyway?: readonly Asked[] | undefined;
  /** All of them or none: one that stays is refused with its reason. */
  readonly whole?: boolean | undefined;
  /** A driver said them, and nobody here has read which day they are for. */
  readonly said?: boolean | undefined;
}

const hasLeft = (load: Load) =>
  refused("TRUCK_HAS_LEFT", { number: load.number });

/**
 * Puts pallets on a truck. One pallet is refused with its reason. Of several,
 * those that can go are put on: the answer says how many were `skipped` and
 * how many are `left`, because one tap or one truck takes no more. With
 * `whole` they all go, or nothing happens.
 */
export async function putOn(ctx: TenantFunctionContext, args: PutArgs): Answer {
  const { warehouseId } = args;
  const known = args.shipmentId
    ? await loadOf(ctx, { warehouseId, shipmentId: args.shipmentId })
    : undefined;
  if (known === null) return refused("LOAD_NOT_FOUND");
  if (known?.status === "SENT") return hasLeft(known);
  const load = known && goesOn(ctx, known, args) ? known : undefined;
  const buildingId = load?.buildingId ?? args.buildingId;
  const building = await buildingOf(ctx, { warehouseId, buildingId });
  if (building?.status !== "ACTIVE") return refused("BUILDING_NOT_FOUND");
  const booked = load ? await bookingsOf(ctx, load._id) : [];
  const on = new Map(booked.map((item) => [item.pallet._id, item]));
  const plan = await planRules(ctx, warehouseId, known, booked);
  if ("written" in plan) return plan;
  // A customer can have more than one truck takes. Those that are not on yet
  // go first, and what is left over is said.
  const wanted = [...new Set(args.palletIds)].sort(
    (a, b) => Number(on.has(a)) - Number(on.has(b)),
  );
  const rows = await palletRows(ctx, warehouseId, wanted.slice(0, MAX_PALLETS));
  if (isRefusal(rows)) return rows;

  const seats = seating(ctx, warehouseId);
  const problems: StockRefusal[] = [];
  const here: PalletHere[] = [];
  for (const { _id } of rows) {
    const found = await palletsHere(
      ctx,
      { warehouseId, buildingId },
      [_id],
      seats.places,
    );
    if (isRefusal(found)) problems.push(found);
    else here.push(...found);
  }
  const door = await atTheDoor(ctx, warehouseId, buildingId, seats);
  const going: PalletHere[] = [];
  const leaves = new Set<string>(on.keys());
  // When all go or none, the plan counts them in the order they are given.
  const planned = new Map<PalletHere, StockRefusal | null>();
  if (args.whole)
    for (const item of here) planned.set(item, await plan.stays(item.pallet));
  // The top of a stack first: what stands below it can follow then.
  for (const item of topFirst(here)) {
    const problem =
      (args.whole ? planned.get(item) : await plan.stays(item.pallet)) ??
      (await staysHere(ctx, item, leaves, on.get(item.pallet._id))) ??
      (await door.stays(item, on.has(item.pallet._id)));
    if (problem) problems.push(problem);
    else {
      going.push(item);
      leaves.add(item.pallet._id);
    }
  }
  if (!going.length || (args.whole && problems.length)) return problems[0]!;
  const parts = await piecesFor(ctx, args, going);
  if (isRefusal(parts)) return parts;
  const fresh = going.filter(({ pallet }) => !on.has(pallet._id));
  const room = MAX_PALLETS - on.size;
  if (fresh.length && (args.whole ? fresh.length > room : room <= 0))
    return refused("TRUCK_IS_FULL", { most: MAX_PALLETS });
  const added = fresh.slice(0, room);
  const news = added.map(({ pallet }) => pallet);
  const question =
    (await plan.asks(news, args.anyway ?? [])) ??
    (plan.decided && !args.said
      ? null
      : await asksFirst(ctx, args, {
          added: news,
          on: booked.map(({ pallet }) => pallet),
          decided: plan.decided,
        }));
  if (question) return question;

  const loadId = load?._id ?? (await openLoad(ctx, warehouseId, buildingId));
  const now = Date.now();
  const scan = args.scanned ? { scannedAt: now } : {};
  for (const { pallet } of going) {
    const row = on.get(pallet._id)?.row;
    if (!row) continue;
    await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
      // Tapping it again says that it is on the truck now.
      loadedAt: now,
      loadedByUserId: ctx.tenant.actor._id,
      ...scan,
      ...(args.pieces === undefined ? {} : parts),
    });
  }
  await book(
    ctx,
    { _id: loadId, warehouseId, buildingId },
    added.map(({ pallet }) => ({
      palletId: pallet._id,
      byHand: true,
      loaded: scan,
      ...parts,
    })),
  );
  await openWhileFilled(ctx, loadId);
  // Of a part that goes, the rest stays where it is.
  if (parts.pieces === undefined) await door.leave(added);
  // Older pallets do not say where they wait. This one is here.
  for (const item of added)
    if (!buildingWith(item))
      await ctx.tenantDb.patch("finishedGoodsPallets", item.pallet._id, {
        waitingBuildingId: buildingId,
        ...stamp(ctx),
      });
  return {
    documentId: loadId,
    answer: {
      skipped: problems.length,
      left:
        fresh.length -
        added.length +
        wanted.slice(MAX_PALLETS).filter((id) => !on.has(id)).length,
      room: room - added.length,
    },
  };
}

/** The number of a truck is given when its first pallet goes on. */
export async function openLoad(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId: Id<"storageBuildings">,
) {
  const [number] = await nextNumbers(ctx, warehouseId, "SHIPMENT");
  return (await ctx.tenantDb.insert("stockShipments", {
    warehouseId,
    buildingId,
    number: number!,
    status: "LOADING",
    unplanned: true,
    leavesOn: dayOf(ctx),
    lines: [],
    ...created(ctx),
  })) as Id<"stockShipments">;
}

/** Another truck or a shipment has this pallet. */
export async function bookedElsewhere(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  shipmentId: Id<"stockShipments">,
): Promise<StockRefusal> {
  const other = await ctx.tenantDb.getX<Load>("stockShipments", shipmentId);
  return other.status === "LOADING"
    ? refused("PALLET_ON_OTHER_TRUCK", {
        pallet: pallet.code,
        since: sinceText(
          ctx,
          fillingSince(other, await bookingsOf(ctx, other._id)),
        ),
      })
    : refused("PALLET_IS_PLANNED", {
        pallet: pallet.code,
        number: other.number,
      });
}

/** Why a pallet does not go on this truck now. */
async function staysHere(
  ctx: TenantFunctionContext,
  item: PalletHere,
  leaves: ReadonlySet<string>,
  /** Set when it is on this truck already. */
  booked: Booked | undefined,
): Promise<StockRefusal | null> {
  const { pallet, open } = item;
  if (pallet.holdReason !== undefined) return onHold(pallet);
  if (pallet.shipmentId && !booked)
    return bookedElsewhere(ctx, pallet, pallet.shipmentId);
  const problem =
    (await mayNotLeave(ctx, pallet)) ??
    (booked ? null : await keptHere(ctx, await ownerReader(ctx)(pallet)));
  if (problem) return problem;
  const unstored =
    !booked && (await mustStandSomewhere(ctx, pallet.warehouseId, pallet));
  if (unstored) return unstored;
  if (!open || !isStored(item)) return null;
  const onIt = booked && !(await putAwaySince(ctx, booked));
  if (open.counting && !onIt)
    return refused("PLACE_BEING_COUNTED", { place: open.place.code });
  if (booked) return null;
  const seat = open.seats.find(
    ({ pallet: { id }, state }) => id === pallet._id && state === "stored",
  );
  const top = seat && standsOn(open, seat, leaves);
  return top
    ? refused("PALLET_ON_TOP", { pallet: pallet.code, top: top.code })
    : null;
}

/** The pieces that go of one pallet. All of them is the same as nothing. */
async function piecesFor(
  ctx: TenantFunctionContext,
  { warehouseId, palletIds, pieces, jobId }: PutArgs,
  going: readonly PalletHere[],
): Promise<
  | {
      readonly pieces?: number | undefined;
      readonly jobId?: JobId | undefined;
    }
  | StockRefusal
> {
  if (pieces === undefined) return {};
  const { pallet } = going[0]!;
  const product = await productReader(ctx, warehouseId)(pallet.productId);
  if (new Set(palletIds).size !== 1 || !piecesOk(pieces, product?.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  if (pieces > pallet.quantity)
    return refused(
      "NOT_ENOUGH_PIECES",
      { pallet: pallet.code, pieces: pallet.quantity },
      "pieces",
    );
  const ofJob = await jobTaken(ctx, pallet, pieces, jobId);
  if (ofJob && typeof ofJob !== "string") return ofJob;
  return {
    pieces: pieces < pallet.quantity ? pieces : undefined,
    // A pallet of one job says itself whose they are.
    jobId: (pallet.jobs && ofJob) ?? undefined,
  };
}

/**
 * Two things look wrong at a truck but may be right, so somebody is asked
 * once: a second customer with the same colour, and goods for a later day than
 * all that is on it.
 */
async function asksFirst(
  ctx: TenantFunctionContext,
  { warehouseId, anyway = [], scanned, said }: PutArgs,
  pallets: {
    readonly added: readonly Pallet[];
    readonly on: readonly Pallet[];
    /** The office decided whose goods go together. */
    readonly decided: boolean;
  },
): Promise<StockRefusal | null> {
  const sameColour = !pallets.decided && !anyway.includes("SAME_COLOUR");
  if (!sameColour && anyway.includes("OTHER_DAY")) return null;
  const owner = ownerReader(ctx);
  const customer = signedCustomerReader(ctx);
  const read = async (pallet: Pallet) => {
    const own = await owner(pallet);
    return own
      ? [{ pallet, job: { ...own.job, deliveryOn: own.day ?? "" } }]
      : [];
  };
  const added = (await Promise.all(pallets.added.map(read))).flat();
  if (!added.length) return null;
  const on = (await Promise.all(pallets.on.map(read))).flat();
  const customers = new Set(on.map(({ job }) => job.customerId));

  if (sameColour)
    for (const { pallet, job } of added) {
      if (customers.has(job.customerId)) continue;
      const { id, name, colour } = await customer(job.customerId);
      // Those that go on with the same tap are compared as well.
      const others = [...customers];
      customers.add(job.customerId);
      if (colour === null) continue;
      for (const otherId of others) {
        const other = await customer(otherId);
        if (other.colour === colour)
          return refused("SAME_COLOUR", {
            pallet: pallet.code,
            customer: name,
            customerId: id,
            other: other.name,
            otherId: other.id,
          });
      }
    }
  if (anyway.includes("OTHER_DAY")) return null;
  const today = dayOf(ctx);
  // What is on the truck says nothing about the days of what a driver said.
  const latest = (said ? [] : on).reduce(
    (day, { job }) => (job.deliveryOn > day ? job.deliveryOn : day),
    today,
  );
  const later = added.find(({ job }) => job.deliveryOn > latest);
  // Whoever taps the first goods of an empty truck has just read their day.
  if (!later || (!pallets.on.length && !scanned && !said)) return null;
  const { name } = await customer(later.job.customerId);
  const product = await productReader(ctx, warehouseId)(later.pallet.productId);
  return refused("OTHER_DAY", {
    pallet: later.pallet.code,
    customer: name,
    product: product?.name ?? "",
    day: later.job.deliveryOn,
  });
}

/** Pallets do not go after all. An empty truck is over. */
export async function takeOffLoad(
  ctx: TenantFunctionContext,
  args: OnLoad & { readonly palletIds: readonly PalletId[] },
): Answer {
  const load = await loadOf(ctx, args);
  if (!load) return refused("LOAD_NOT_FOUND");
  if (load.status === "SENT") return hasLeft(load);
  const done = { documentId: load._id };
  // Somebody else took the last one off already.
  if (load.status !== "LOADING") return done;
  const wanted = new Set<string>(args.palletIds);
  const mine = (await bookingsOf(ctx, load._id)).filter(({ pallet }) =>
    wanted.has(pallet._id),
  );
  await freeBooked(ctx, mine, seating(ctx, args.warehouseId));
  for (const { row } of mine)
    await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
      ...NOT_LOADED,
      scannedAt: undefined,
    });
  await openWhileFilled(ctx, load._id);
  return done;
}

/** Why the truck cannot leave with these now. */
export async function truckStays(
  ctx: TenantFunctionContext,
  load: Load,
  leaving: readonly Booked[],
  places: ReturnType<typeof seating>["places"],
  /** Nobody can scan a truck that is gone already, or take something off. */
  toldLater = false,
): Promise<StockRefusal | null> {
  const [stopped] = stoppedOn(leaving);
  if (stopped) return onHold(stopped.pallet);
  if (!leaving.length) return refused("NOTHING_ON_TRUCK");
  const { flow } = await stockRules(ctx, load.warehouseId);
  const unread = leaving.filter(({ row }) => row.scannedAt === undefined);
  if (!toldLater && flow.scan === "must" && unread.length)
    return refused("SCAN_THE_TRUCK", { pallets: unread.length });
  const off = toldLater ? null : await offThePlan(ctx, load, flow, leaving);
  if (off) return off;
  const today = dayOf(ctx);
  for (const item of leaving) {
    const { pallet } = item;
    const problem =
      (await mayNotLeave(ctx, pallet, today)) ??
      // Its day can be taken off while it is on the truck.
      (toldLater ? null : await keptHere(ctx, await ownerReader(ctx)(pallet)));
    if (problem) return problem;
    const at = await standing(ctx, places, pallet);
    // What stands on it does not matter any more: it comes down by itself.
    if (!at) continue;
    if (at.open.zone.buildingId !== load.buildingId)
      return refused("PALLET_ELSEWHERE", { pallet: pallet.code });
    if (await putAwaySince(ctx, item))
      return refused("PALLET_PUT_AWAY", {
        pallet: pallet.code,
        place: at.open.place.code,
      });
  }
  return null;
}

/**
 * The truck leaves with what is on it: one sending for each customer, all
 * under the number of the truck, and one entry in the book.
 */
export async function truckLeaves(
  ctx: TenantFunctionContext,
  args: OnLoad & { readonly toldLater?: boolean },
): Answer {
  const db = ctx.tenantDb;
  const { warehouseId } = args;
  const load = await loadOf(ctx, args);
  if (!load) return refused("LOAD_NOT_FOUND");
  if (load.status === "SENT") return hasLeft(load);
  const leaving =
    load.status === "LOADING" ? await bookingsOf(ctx, load._id) : [];
  const seats = seating(ctx, warehouseId);
  const problem = await truckStays(
    ctx,
    load,
    leaving,
    seats.places,
    args.toldLater,
  );
  if (problem) return problem;

  const sendings = byStop(load, await byCustomer(ctx, leaving));
  const floor = floorReader(ctx, warehouseId);
  // Nobody can scan a truck that is gone already.
  const unread = !args.toldLater && (await scanFirst(floor, leaving, sendings));
  if (unread) return unread;
  const now = Date.now();
  const gone = new Map(
    (await takeAway(ctx, leaving, seats, now)).map((one) => [
      one.palletId,
      one,
    ]),
  );
  const pieces = [...gone.values()].reduce((sum, p) => sum + p.pieces, 0);
  await db.patch("stockShipments", load._id, {
    status: "SENT",
    ...stamp(ctx),
  });
  const numberOf = await nextSending(ctx, load);
  for (const [i, { to, palletIds }] of sendings.entries())
    await db.insert("stockDispatches", {
      warehouseId,
      buildingId: load.buildingId,
      shipmentId: load._id,
      number: numberOf(i),
      ...(to ? { to } : {}),
      sentAt: now,
      sentByUserId: ctx.tenant.actor._id,
      pallets: palletIds.map((id): Dispatched => gone.get(id)!),
      ...(await floor.leaves(to, now)),
    });
  await seats.settle();
  const names = sendings.flatMap(({ to }) => (to ? [to.name] : []));
  return {
    documentId: load._id,
    event: {
      buildingId: load.buildingId,
      kind: "SHIPPED",
      key: TRUCK_LEFT,
      values: {
        number: load.number,
        pallets: gone.size,
        pieces: roundPieces(pieces),
        unit: await unitOf(
          ctx,
          warehouseId,
          leaving.map(({ pallet }) => pallet.productId),
        ),
        customers: names.length,
        to: names[0] ?? "",
      },
      ...(names.length ? { party: names.join(", ") } : {}),
    },
  };
}

/** Whose pallets these are, in the order they went on. */
async function byCustomer(
  ctx: TenantFunctionContext,
  leaving: readonly Booked[],
) {
  const owner = ownerReader(ctx);
  const customer = signedCustomerReader(ctx);
  const sendings = new Map<
    string,
    { to?: Load["to"]; palletIds: PalletId[] }
  >();
  for (const { pallet } of leaving) {
    const customerId = (await owner(pallet))?.job.customerId;
    const known = sendings.get(customerId ?? "");
    if (known) known.palletIds.push(pallet._id);
    else
      sendings.set(customerId ?? "", {
        ...(customerId
          ? {
              to: {
                kind: "CUSTOMER",
                customerId,
                name: (await customer(customerId)).name,
              },
            }
          : {}),
        palletIds: [pallet._id],
      });
  }
  return [...sendings.values()];
}
