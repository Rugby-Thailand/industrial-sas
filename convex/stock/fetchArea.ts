/**
 * The waiting area at the door: what still waits there for a truck, how much
 * more fits, and what the rule "waiting area" asks of a pallet that goes on a
 * truck. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { allAbove, isStaging } from "../model/stock/fit";
import { dueBy } from "../model/stock/packJobs";
import { goingStops } from "../model/stock/truckPlan";
import type { PalletHere } from "./handlingPallets";
import { heldParts } from "./palletJobs";
import { palletRowOf, type Places } from "./places";
import { productReader, stockRules } from "./rules";
import type { Seating } from "./seating";
import { refused, type StockRefusal } from "./shared";
import { areaFor, openAreas, waitingAreas } from "./shipmentsLoading";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
type Shipment = Doc<"stockShipments">;
type Warehouse = Id<"warehouses">;
type Building = Id<"storageBuildings">;

/** More than a waiting area holds, with what the map may have put there. */
const MAX_WAITING_THERE = 200;

/**
 * Whether a pallet that was fetched still goes: its planned truck is open and
 * has a job of it, or without a plan a job of it is still due by that day.
 */
export function goingReader(ctx: TenantFunctionContext, planOn: boolean) {
  const trucks = new Map<string, Promise<Shipment | null>>();
  const jobs = new Map<string, Promise<Job>>();
  return async (pallet: Pallet) => {
    const { fetched } = pallet;
    if (!fetched) return false;
    const parts = await heldParts(ctx, pallet);
    const { truckId, day } = fetched;
    if (truckId && planOn) {
      let truck = trucks.get(truckId);
      if (!truck) {
        truck = ctx.tenantDb.get<Shipment>("stockShipments", truckId);
        trucks.set(truckId, truck);
      }
      const load = await truck;
      if (load?.status !== "PLANNED" && load?.status !== "LOADING")
        return false;
      return goingStops(load.stops).some((stop) =>
        stop.jobs.some(({ jobId }) =>
          parts.some((part) => part.jobId === jobId),
        ),
      );
    }
    for (const { jobId } of parts) {
      let job = jobs.get(jobId);
      if (!job) {
        job = ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
        jobs.set(jobId, job);
      }
      const { status, deliveryOn } = await job;
      if (status === "OPEN" && dueBy(deliveryOn, day)) return true;
    }
    return false;
  };
}

/**
 * Pallets that stand in a waiting area of this building and are not wanted
 * there any more. They need a spot again; nothing moves by itself.
 */
export async function notGoing(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  buildingId: Building,
): Promise<Pallet[]> {
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.fetch === "off") return [];
  const going = goingReader(ctx, flow.plan !== "off");
  const stale: Pallet[] = [];
  for (const zone of await waitingAreas(ctx, buildingId)) {
    const { rows } = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsPlacements">>(
        "finishedGoodsPlacements",
        "by_orgId_zoneId_status",
        [
          { field: "zoneId", value: zone._id },
          { field: "status", value: "STORED" },
        ],
      )
      .upTo(MAX_WAITING_THERE);
    for (const { palletId } of rows) {
      const pallet = await ctx.tenantDb.get<Pallet>(
        "finishedGoodsPallets",
        palletId,
      );
      if (!pallet?.fetched || pallet.retiredAt !== undefined) continue;
      if (!pallet.shipmentId && !(await going(pallet))) stale.push(pallet);
    }
  }
  return stale;
}

/** Does this one pallet stand in a waiting area with no truck to go on? */
export async function needsSpot(ctx: TenantFunctionContext, pallet: Pallet) {
  if (
    !pallet.fetched ||
    pallet.status !== "STORED" ||
    pallet.shipmentId ||
    pallet.retiredAt !== undefined
  )
    return false;
  const { flow } = await stockRules(ctx, pallet.warehouseId);
  return (
    flow.fetch !== "off" &&
    !(await goingReader(ctx, flow.plan !== "off")(pallet))
  );
}

/**
 * Pallets that get a spot out of the waiting area give up their place there
 * first, so that storing them is what it is for any pallet that waits. False
 * when none of them stands there.
 */
export async function leaveForSpot(
  here: readonly PalletHere[],
  seats: Seating,
  buildingId: Building,
): Promise<boolean> {
  const there = here.filter(
    (item) =>
      item.pallet.fetched && inWaitingArea(item) && !underAnother(item, here),
  );
  if (!there.length) return false;
  await seats.unplace(
    there.map(({ pallet }) => pallet),
    buildingId,
  );
  await seats.settle();
  return true;
}

/** One that stays where it is stands on this one. */
function underAnother(
  { pallet, open }: PalletHere,
  moving: readonly PalletHere[],
) {
  const seat = open?.seats.find(({ pallet: { id } }) => id === pallet._id);
  return (
    !!open &&
    !!seat &&
    allAbove(open, seat).some(
      (other) => !moving.some((item) => item.pallet._id === other.pallet.id),
    )
  );
}

/** Is this a pallet that stands in a waiting area? */
export const inWaitingArea = ({
  pallet,
  open,
}: Pick<PalletHere, "pallet" | "open">) =>
  pallet.status === "STORED" && !!open && isStaging(open.place);

/**
 * How much the waiting areas of a building still take. `take` gives the area
 * for one more pallet and counts it as there.
 */
export async function waitingRoom(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  buildingId: Building,
  places: Places,
  ours: ReadonlySet<string> = new Set(),
) {
  const [{ waitPlaces }, areas] = await Promise.all([
    stockRules(ctx, warehouseId),
    openAreas(ctx, places, buildingId, ours),
  ]);
  const product = productReader(ctx, warehouseId);
  let used = areas.reduce((sum, { open }) => sum + open.seats.length, 0);
  const free = areas.reduce((sum, { room }) => sum + room, 0);
  /** The area that would take it now. Nothing is counted. */
  const fits = async (pallet: Pallet) => {
    if (used >= waitPlaces) return null;
    const condition = (await product(pallet.productId))?.condition ?? "";
    const row = { ...palletRowOf(pallet), fetched: true as const };
    return areaFor(areas, row, condition) ?? null;
  };
  return {
    areas,
    /** So many places there are at most, taken ones too. */
    places: Math.min(waitPlaces, used + free),
    fits,
    async take(pallet: Pallet) {
      const area = await fits(pallet);
      if (!area) return null;
      area.list.push(pallet);
      used++;
      return area;
    },
  };
}

/** What the rule asks of pallets that go on a truck of the loading page. */
export async function atTheDoor(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  buildingId: Building,
  seats: Seating,
) {
  const { flow } = await stockRules(ctx, warehouseId);
  let read: ReturnType<typeof waitingRoom> | undefined;
  const room = () =>
    (read ??= waitingRoom(ctx, warehouseId, buildingId, seats.places));
  /** On a spot, and it has to be fetched from there if anything has. */
  const onSpot = ({ pallet, open }: PalletHere) =>
    pallet.status === "STORED" && open && !isStaging(open.place);
  return {
    /**
     * Where fetching is a must, a pallet on a spot goes on only when the
     * waiting area takes no more. One at the bay without a spot goes on.
     */
    async stays(
      item: PalletHere,
      onTruck: boolean,
    ): Promise<StockRefusal | null> {
      if (flow.fetch !== "must" || onTruck || !onSpot(item)) return null;
      return (await (await room()).take(item.pallet))
        ? refused("FETCH_FIRST", { pallet: item.pallet.code })
        : null;
    },
    /** The same for one pallet of a list, whatever the others of it do. */
    isFetchedFirst: async (item: PalletHere) =>
      flow.fetch === "must" &&
      onSpot(item) &&
      (await (await room()).fits(item.pallet)) !== null,
    /** What went on the truck gives its place in the waiting area back. */
    async leave(added: readonly PalletHere[]) {
      const there = added.filter(
        (item) => item.pallet.fetched && inWaitingArea(item),
      );
      if (!there.length) return;
      // The booking is written by now, and unplacing keeps it.
      const pallets = await Promise.all(
        there.map(({ pallet }) =>
          ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", pallet._id),
        ),
      );
      await seats.unplace(pallets, buildingId);
      await seats.settle();
    },
  };
}
