/**
 * The storekeeper fetches the goods of the next truck to the door. One scan
 * moves a pallet to the waiting area, or onto the truck once that is full. It
 * books nothing: a pallet is on a truck only when it stands on it.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { IsoDate } from "../model/hr/calendar";
import { isStaging } from "../model/stock/fit";
import { standsOn } from "../model/stock/leave";
import { inTheWay } from "../model/stock/truckPlan";
import { stockCommand, type StockChange } from "./command";
import { goingReader, waitingRoom } from "./fetchArea";
import {
  activeBuildings,
  dueJobs,
  fetchAim,
  inOrder,
  notThereReports,
  onTruck,
  readFetch,
  standsThere,
  type Entry,
  type FetchTarget,
} from "./fetchReading";
import { isRefusal, palletsHere } from "./handlingPallets";
import { signedCustomerReader } from "./jobsReading";
import { sinceText, type Load } from "./loadsShared";
import { bookedElsewhere, putOn } from "./loadsWriting";
import { heldParts, keptHere, ownerReader } from "./palletJobs";
import { peopleReader } from "./people";
import { todayArg, todayOf } from "./productsShared";
import { stockRules } from "./rules";
import { seating } from "./seating";
import {
  ofWarehouse,
  refused,
  rowOf,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { mayNotLeave } from "./shipmentsLoading";
import { mustStandSomewhere } from "./storingRules";

type Pallet = Doc<"finishedGoodsPallets">;
type Warehouse = Id<"warehouses">;

const MAX_TRUCKS = 30;

const fetchArgs = {
  ...warehouseArgs,
  /** From an address: it may be gone. Left out: the next one. */
  truckId: v.optional(v.string()),
  buildingId: v.optional(v.string()),
  ...todayArg,
};

export const screen = queryWithOrg({
  args: fetchArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockShipments" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => fetchScreen(ctx, args, todayOf(ctx, args)),
});

async function fetchScreen(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Warehouse;
    readonly truckId?: string | undefined;
    readonly buildingId?: string | undefined;
  },
  today: IsoDate,
) {
  const { warehouseId } = args;
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.fetch === "off") return { kind: "off" as const };
  const buildings = await activeBuildings(ctx, warehouseId);
  const aim = await fetchAim(ctx, args, buildings, today);
  const names = buildings.map(({ _id, code, name }) => ({
    id: _id,
    code,
    name,
  }));
  if (aim === "gone" || aim === "noTruck" || !aim)
    return { kind: aim ?? ("noTruck" as const), buildings: names };
  const { entries, coming, instead, places, stops } = await readFetch(
    ctx,
    warehouseId,
    aim,
  );
  const room = await waitingRoom(ctx, warehouseId, aim.buildingId, places);
  const customer = signedCustomerReader(ctx);
  const owner = ownerReader(ctx);
  const person = peopleReader(ctx);
  const signOf = async (id: Id<"customers"> | undefined) =>
    id ? await customer(id) : null;
  const ours = new Map(entries.map((entry) => [entry.pallet._id, entry]));
  const listed = await inOrder(
    ctx,
    places,
    entries.filter(({ state }) => state === "fetch"),
    async (pallet) => (await room.take(pallet)) !== null,
  );
  const codes = new Set(listed.map(({ entry }) => entry.pallet._id));
  const spot = async (pallet: Pallet) => {
    const placement = pallet.placementId
      ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
          "finishedGoodsPlacements",
          pallet.placementId,
        )
      : null;
    const open = placement ? await places.openFor(placement) : null;
    return open && pallet.status === "STORED" ? open.place.code : null;
  };
  /** What stands in the waiting area now, of this truck or not. */
  const waiting = await Promise.all(
    room.areas.flatMap(({ open }) =>
      [...open.seats]
        .filter(({ state }) => state === "stored")
        .sort((a, b) => a.c - b.c || a.l - b.l)
        .map(async ({ pallet: { id } }) => {
          const pallet = await ctx.tenantDb.getX<Pallet>(
            "finishedGoodsPallets",
            id,
          );
          const entry = ours.get(pallet._id);
          const of = entry?.owner ?? (await owner(pallet));
          return {
            id: pallet._id,
            code: pallet.code,
            customer: await signOf(of?.job.customerId),
            stop: entry?.stop ?? null,
            ours: entry?.state === "waits",
            by: pallet.fetched ? await person(pallet.fetched.by) : null,
          };
        }),
    ),
  );
  const done = (state: Entry["state"]) =>
    entries.filter((entry) => entry.state === state);
  const [waits, onIt] = [done("waits"), done("on")];
  /** The truck refuses the first of the list until later stops are on. */
  const [first] = listed;
  const at = first?.entry.stop;
  const before =
    flow.order === "must" && first?.straight && at
      ? inTheWay(stops, at - 1)
      : 0;
  return {
    kind: "ready" as const,
    rule: flow.fetch,
    scan: flow.scan,
    /** Whether a pallet that goes in later may go in anyway. */
    order: flow.order,
    buildingId: aim.buildingId,
    buildings: names,
    truck: aim.load ? { id: aim.load._id, no: aim.load.no ?? null } : null,
    day: aim.day,
    places: room.places,
    waiting,
    onTruck: await Promise.all(
      onIt.map(async ({ pallet, owner: of, stop }) => ({
        id: pallet._id,
        code: pallet.code,
        stop,
        customer: await signOf(of?.job.customerId),
      })),
    ),
    fetched: waits.length + onIt.length,
    total: waits.length + onIt.length + done("fetch").length,
    list: await Promise.all(
      listed.map(async (one) => {
        const { entry, place, above, front, straight, looked } = one;
        const { pallet, owner: of, stop } = entry;
        const other = looked ? instead(pallet._id) : null;
        return {
          id: pallet._id,
          code: pallet.code,
          place,
          stop,
          job: of?.job.number ?? null,
          customer: await signOf(of?.job.customerId),
          /** It goes straight on the truck. */
          straight,
          /** On top of it, then in front of it, in the order to move them. */
          behind: [...above, ...front].map((one) => ({
            ...one,
            ofTruck: codes.has(one.id),
          })),
          under: above.length,
          instead: other
            ? {
                id: other._id,
                code: other.code,
                place: await spot(other),
              }
            : null,
        };
      }),
    ),
    cannot: await Promise.all(
      done("cannot").map(async ({ pallet, why, owner: of, stop }) => ({
        id: pallet._id,
        code: pallet.code,
        why: why!,
        place: await spot(pallet),
        stop,
        customer: await signOf(of?.job.customerId),
      })),
    ),
    coming,
    truckWaits: before
      ? {
          pallets: before,
          atDoor: waits.filter(({ stop }) => stop! > at!).length,
        }
      : null,
  };
}

export const fetch = mutationWithOrg({
  args: {
    ...writeArgs,
    truckId: v.optional(v.string()),
    buildingId: v.id("storageBuildings"),
    ...todayArg,
    palletId: v.id("finishedGoodsPallets"),
    scanned: v.optional(v.boolean()),
    /** What somebody was asked and said yes to, at the truck. */
    anyway: v.optional(
      v.array(
        v.union(
          v.literal("SAME_COLOUR"),
          v.literal("OTHER_DAY"),
          v.literal("TOO_EARLY"),
          v.literal("ON_A_PLAN"),
        ),
      ),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "finishedGoodsPallets", id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.fetching.fetch",
      "finishedGoodsPallets",
      (inner) => fetchPallet(inner, args, todayOf(inner, args)),
    ),
});

interface FetchOne {
  readonly warehouseId: Warehouse;
  readonly buildingId: Id<"storageBuildings">;
  readonly truckId?: string | undefined;
  readonly palletId: Id<"finishedGoodsPallets">;
  readonly scanned?: boolean | undefined;
  readonly anyway?:
    | readonly ("SAME_COLOUR" | "OTHER_DAY" | "TOO_EARLY" | "ON_A_PLAN")[]
    | undefined;
}

/** Why this pallet is not one that this truck still wants. */
async function notWanted(
  ctx: TenantFunctionContext,
  target: FetchTarget,
  pallet: Pallet,
): Promise<StockRefusal | null> {
  const { load, day } = target;
  const parts = await heldParts(ctx, pallet);
  const own = await ownerReader(ctx)(pallet);
  const customer = own
    ? await signedCustomerReader(ctx)(own.job.customerId)
    : null;
  const notOurs = () =>
    refused("NOT_THIS_TRUCK", {
      pallet: pallet.code,
      number: load?.number ?? "",
      no: load?.no ?? 0,
      customer: customer?.name ?? "",
      customerId: customer?.id ?? "",
    });
  if (!parts.length) return notOurs();
  if (load) {
    const { counts } = await readFetch(
      ctx,
      pallet.warehouseId,
      target,
      pallet._id,
    );
    const mine = parts.flatMap(({ jobId }) => {
      const count = counts.get(jobId);
      return count ? [{ jobId, ...count }] : [];
    });
    if (!mine.length) return notOurs();
    if (mine.every(({ done, takes }) => done >= takes)) {
      const [first] = mine;
      const { number } = await ctx.tenantDb.getX<Doc<"stockPackJobs">>(
        "stockPackJobs",
        first!.jobId,
      );
      return refused("JOB_IS_ON", {
        pallet: pallet.code,
        job: number,
        pallets: first!.takes,
      });
    }
    return null;
  }
  const due = new Set<string>(
    (await dueJobs(ctx, pallet.warehouseId, day)).map(({ _id }) => _id),
  );
  if (parts.some(({ jobId }) => due.has(jobId))) return null;
  return (
    (await keptHere(ctx, own)) ??
    refused("NOT_DUE", {
      pallet: pallet.code,
      day: own?.day ?? "",
      customer: customer?.name ?? "",
    })
  );
}

/** The truck without a plan that is being filled here now, if any. */
async function fillingTruck(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
) {
  const rows = await ctx.tenantDb
    .byIndex<Load>("stockShipments", "by_orgId_buildingId_status_leavesOn", [
      { field: "buildingId", value: buildingId },
      { field: "status", value: "LOADING" },
    ])
    .take(MAX_TRUCKS, "desc");
  return rows.find(({ unplanned }) => unplanned)?._id;
}

async function fetchPallet(
  ctx: TenantFunctionContext,
  args: FetchOne,
  today: IsoDate,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, palletId } = args;
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.fetch === "off") return refused("FETCH_OFF");
  const buildings = await activeBuildings(ctx, warehouseId);
  if (!buildings.some(({ _id }) => _id === args.buildingId))
    return refused("BUILDING_NOT_FOUND");
  const aim = await fetchAim(ctx, args, buildings, today);
  if (aim === "gone") return refused("TRUCK_HAS_LEFT", { number: "" });
  if (aim === "noTruck" || !aim) return refused("PLAN_FIRST");
  const row = await rowOf<Pallet>(
    ctx,
    "finishedGoodsPallets",
    warehouseId,
    palletId,
  );
  if (!row) return refused("PALLET_NOT_FOUND");
  const code = { pallet: row.code };
  const seats = seating(ctx, warehouseId);
  const here = await palletsHere(
    ctx,
    { warehouseId, buildingId: aim.buildingId },
    [palletId],
    seats.places,
  );
  if (isRefusal(here)) return here;
  const [{ pallet, open, placement }] = here as [(typeof here)[number]];
  // Somebody else was here first.
  if (pallet.shipmentId) {
    const booked = aim.load
      ? await onTruck(ctx, aim.load, palletId)
      : await onDayTruck(ctx, pallet);
    if (!booked) return bookedElsewhere(ctx, pallet, pallet.shipmentId);
    return refused("ON_TRUCK_ALREADY", {
      ...code,
      by: booked.loadedByUserId
        ? (await peopleReader(ctx)(booked.loadedByUserId)).name
        : "",
      time: booked.loadedAt ? sinceText(ctx, booked.loadedAt) : "",
    });
  }
  const there = await standsThere(seats.places, pallet, placement);
  // Somebody has it in front of them: it was found.
  const reports = (await notThereReports(ctx, aim.buildingId)).filter(
    (one) => one.palletId === palletId,
  );
  const found = async () => {
    for (const { _id } of reports)
      await ctx.tenantDb.patch("stockProblems", _id, {
        status: "SETTLED",
        settledAt: Date.now(),
        settledByUserId: ctx.tenant.actor._id,
        ...stamp(ctx),
      });
  };
  const { fetched } = pallet;
  const mine = aim.load
    ? fetched?.truckId === aim.load._id
    : fetched !== undefined;
  if (
    !reports.length &&
    there &&
    mine &&
    fetched &&
    (await goingReader(ctx, flow.plan !== "off")(pallet))
  )
    return refused("FETCHED_ALREADY", {
      ...code,
      by: (await peopleReader(ctx)(fetched.by)).name,
      time: sinceText(ctx, fetched.at),
    });
  const unwanted = await notWanted(ctx, aim, pallet);
  if (unwanted) return unwanted;
  const stays = await mayNotLeave(ctx, pallet);
  if (stays) return stays;
  const unstored = await mustStandSomewhere(ctx, warehouseId, pallet);
  if (unstored) return unstored;
  if (flow.scan === "must" && !args.scanned)
    return refused("SCAN_THE_PALLET", code);
  if (open && pallet.status === "STORED") {
    if (open.counting)
      return refused("PLACE_BEING_COUNTED", { place: open.place.code });
    const seat = open.seats.find(
      (one) => one.pallet.id === palletId && one.state === "stored",
    );
    // What is on a truck does not stand on anything any more.
    const gone = open.seats.filter((one) => one.pallet.shipmentId);
    const top =
      seat && standsOn(open, seat, new Set(gone.map((one) => one.pallet.id)));
    if (top && !there)
      return refused("PALLET_ON_TOP", { ...code, top: top.code });
  }
  const mark = {
    fetched: {
      ...(aim.load ? { truckId: aim.load._id } : {}),
      day: aim.load?.leavesOn ?? aim.day,
      at: Date.now(),
      by: ctx.tenant.actor._id,
    },
  };
  const fetchedEvent = (place: string) => ({
    buildingId: aim.buildingId,
    kind: "MOVED" as const,
    key: "flows.fetched",
    values: { ...code, place },
  });
  // It stands at the door already: only for whom it waits is new.
  if (there && open && isStaging(open.place)) {
    await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
      fetched: mark.fetched,
      ...stamp(ctx),
    });
    await found();
    return {
      documentId: palletId,
      answer: { straight: 0 },
      event: fetchedEvent(open.place.code),
    };
  }
  const room = await waitingRoom(
    ctx,
    warehouseId,
    aim.buildingId,
    seats.places,
  );
  const area = await room.take(pallet);
  if (!area) {
    const put = await putOn(ctx, {
      warehouseId,
      buildingId: aim.buildingId,
      shipmentId: aim.load?._id ?? (await fillingTruck(ctx, aim.buildingId)),
      palletIds: [palletId],
      scanned: args.scanned,
      anyway: args.anyway,
    });
    if (isRefusal(put)) return put;
    await found();
    return { ...put, answer: { ...put.answer, straight: 1 } };
  }
  await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
    fetched: mark.fetched,
    ...stamp(ctx),
  });
  // Seated from the row as it is now, so that the mark stays on it.
  await seats.store(
    [await ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", palletId)],
    area.open,
    { verified: args.scanned ? "SCAN" : undefined },
  );
  await seats.settle();
  await found();
  return {
    documentId: palletId,
    answer: { straight: 0 },
    event: fetchedEvent(area.open.place.code),
  };
}

/** Its booking, when it is on a truck of the loading page. */
async function onDayTruck(ctx: TenantFunctionContext, pallet: Pallet) {
  const load = await ctx.tenantDb.get<Load>(
    "stockShipments",
    pallet.shipmentId!,
  );
  return load?.unplanned && load.status === "LOADING"
    ? onTruck(ctx, load, pallet._id)
    : null;
}
