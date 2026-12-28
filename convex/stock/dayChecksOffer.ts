/**
 * What "Did these leave today?" asks about in one building: the pallets of jobs
 * due up to today that are still here, and the trucks that are being filled.
 * Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { palletState } from "./handlingPages";
import { signedCustomerReader } from "./jobsReading";
import { palletsOfJobs } from "./loadsReading";
import type { Load } from "./loadsShared";
import { truckStays } from "./loadsWriting";
import { ownerReader } from "./palletJobs";
import { peopleReader } from "./people";
import { stillReader } from "./places";
import { seating } from "./seating";
import { bookingsOf } from "./shipmentsBooking";
import { mayNotLeave } from "./shipmentsLoading";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
type Warehouse = Id<"warehouses">;
type Building = Id<"storageBuildings">;

/** More due jobs than this in one evening is not one question. */
const MAX_DUE = 200;
const MAX_TRUCKS = 30;
/**
 * The most pallets one answer can send: each costs about thirty reads of the
 * 4,096 a change may do. The rest is asked again.
 */
export const MAX_ANSWER = 100;

/**
 * Pallets of jobs due up to today that are in each of these buildings, the
 * oldest day first.
 */
export async function duePallets(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  today: IsoDate,
  buildingIds: readonly Building[],
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Job>(
      "stockPackJobs",
      "by_orgId_warehouseId_status_deliveryOn",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "status", value: "OPEN" },
      ],
      { field: "deliveryOn", upper: { value: today, inclusive: true } },
    )
    .upTo(MAX_DUE);
  const listed = await palletsOfJobs(
    ctx,
    rows.filter(({ palletsHere }) => palletsHere > 0),
    buildingIds,
  );
  return new Map(
    [...listed].map(([id, { pallets, more }]) => [
      id,
      {
        pallets: pallets.flatMap(({ pallet, owner }) =>
          owner &&
          ["stored", "waiting", "reserved"].includes(palletState(pallet))
            ? [{ pallet, job: owner.job }]
            : [],
        ),
        more: truncated || more,
      },
    ]),
  );
}

/** The trucks of a building that have something on them. */
export async function fillingIn(
  ctx: TenantFunctionContext,
  buildingId: Building,
) {
  const loads = await ctx.tenantDb
    .byIndex<Load>("stockShipments", "by_orgId_buildingId_status_leavesOn", [
      { field: "buildingId", value: buildingId },
      { field: "status", value: "LOADING" },
    ])
    .take(MAX_TRUCKS, "desc");
  const trucks = await Promise.all(
    loads.map(async (load) => {
      // Also those that were put on hold while they were on it.
      const booked = await bookingsOf(ctx, load._id);
      return { load, booked, pallets: booked.length };
    }),
  );
  return trucks
    .filter(({ pallets }) => pallets > 0)
    .sort((a, b) => a.load.createdAt - b.load.createdAt);
}

/** Why a pallet that nobody loaded cannot be said to have left. */
export async function blockerOf(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  isStill: ReturnType<typeof stillReader>,
) {
  if (pallet.shipmentId) return "PALLET_IS_PLANNED";
  const problem = await mayNotLeave(ctx, pallet);
  if (problem) return problem.error.code;
  const placement = pallet.placementId
    ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
        "finishedGoodsPlacements",
        pallet.placementId,
      )
    : null;
  return placement?.status === "STORED" && (await isStill(placement))
    ? "PLACE_BEING_COUNTED"
    : null;
}

/** Everything the question of one building shows, and may be answered with. */
export async function offerOf(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  buildingId: Building,
  today: IsoDate,
) {
  const [listed, filling] = await Promise.all([
    duePallets(ctx, warehouseId, today, [buildingId]),
    fillingIn(ctx, buildingId),
  ]);
  const due = listed.get(buildingId)!;
  const { places } = seating(ctx, warehouseId);
  const isStill = stillReader(ctx);
  const onTruck = new Set(
    filling.flatMap(({ booked }) => booked.map(({ pallet }) => pallet._id)),
  );
  const customers = new Map<
    Id<"customers">,
    { palletIds: Id<"finishedGoodsPallets">[]; blocked: Map<string, number> }
  >();
  let free = 0;
  let more = due.more;
  for (const { pallet, job } of due.pallets) {
    if (onTruck.has(pallet._id)) continue;
    const why = await blockerOf(ctx, pallet, isStill);
    if (!why && free >= MAX_ANSWER) {
      more = true;
      continue;
    }
    const row = customers.get(job.customerId) ?? {
      palletIds: [],
      blocked: new Map<string, number>(),
    };
    customers.set(job.customerId, row);
    if (why) row.blocked.set(why, (row.blocked.get(why) ?? 0) + 1);
    else {
      row.palletIds.push(pallet._id);
      free += 1;
    }
  }

  const customer = signedCustomerReader(ctx);
  const owner = ownerReader(ctx);
  const person = peopleReader(ctx);
  const trucks = await Promise.all(
    filling.map(async ({ load, booked, pallets }) => {
      const [stays, owners] = await Promise.all([
        truckStays(ctx, load, booked, places, true),
        Promise.all(booked.map(({ pallet }) => owner(pallet))),
      ]);
      const ids = new Set(owners.flatMap((one) => one?.job.customerId ?? []));
      return {
        id: load._id,
        number: load.number,
        since: load.createdAt,
        by: await person(load.createdByUserId),
        pallets,
        customers: await Promise.all([...ids].map(customer)),
        /** Why it cannot have left as it is. */
        blocked: stays?.error.code ?? null,
        unscanned: booked.filter(({ row }) => row.scannedAt === undefined)
          .length,
      };
    }),
  );
  const rows = await Promise.all(
    [...customers].map(async ([id, { palletIds, blocked }]) => ({
      customer: await customer(id),
      palletIds,
      blocked: [...blocked].map(([code, count]) => ({ code, count })),
    })),
  );
  return {
    customers: rows.sort((a, b) =>
      a.customer.name.localeCompare(b.customer.name),
    ),
    trucks,
    more,
  };
}
