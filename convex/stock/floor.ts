/**
 * The start screen of the floor: what waits for somebody, and what comes next
 * for the pallet that was just scanned.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { queryWithOrg } from "../lib/tenantFunctions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { IsoDate } from "../model/hr/calendar";
import { toMakeOf } from "../model/stock/packJobs";
import { waitingPallets } from "./board";
import { seenBy } from "./floorScan";
import { palletState } from "./handlingPages";
import { MAX_OPEN } from "./jobs";
import { signedCustomerReader } from "./jobsReading";
import { jobsHere, palletsOfJobs } from "./loadsReading";
import { ownerReader } from "./loadsShared";
import { todayArg, todayOf } from "./productsShared";
import { ofWarehouse, warehouseArgs } from "./shared";

type Job = Doc<"stockPackJobs">;
type Placement = Doc<"finishedGoodsPlacements">;

const MAX_BUILDINGS = 50;
/** More than this many wait for a place only in a warehouse that is stuck. */
const MAX_WAITING = 500;
/** Stickers shown on one row. */
const MAX_SIGNS = 4;
/** Pallets looked at for the stickers of a row. */
const MAX_SIGNED = 40;

/** The first different customers, in the order given. */
async function signsOf(
  ctx: TenantFunctionContext,
  ids: readonly Id<"customers">[],
) {
  const customer = signedCustomerReader(ctx);
  return Promise.all([...new Set(ids)].slice(0, MAX_SIGNS).map(customer));
}

/** Jobs that still need pallets: the list of the packing page. */
async function toPack(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
) {
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Job>("stockPackJobs", "by_orgId_warehouseId_status_deliveryOn", [
      { field: "warehouseId", value: warehouseId },
      { field: "status", value: "OPEN" },
    ])
    .upTo(MAX_OPEN);
  const jobs = rows.filter((job) => toMakeOf(job) > 0);
  return {
    jobs: jobs.length,
    more: truncated,
    customers: await signsOf(
      ctx,
      jobs.map(({ customerId }) => customerId),
    ),
  };
}

/** What waits for a place in a building: the list of the storage map. */
async function toStore(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId: Id<"storageBuildings">,
) {
  const { waiting, truncated } = await waitingPallets(
    ctx,
    warehouseId,
    buildingId,
    MAX_WAITING,
  );
  const owner = ownerReader(ctx);
  const owners = await Promise.all(waiting.slice(0, MAX_SIGNED).map(owner));
  return {
    pallets: waiting.length,
    more: truncated,
    customers: await signsOf(
      ctx,
      owners.flatMap((one) => (one ? [one.job.customerId] : [])),
    ),
  };
}

/**
 * What the loading page lists in each building: the pallets of open jobs that
 * are in it (`loadScreen`), read once for all buildings.
 */
async function toLoad(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  today: IsoDate,
) {
  const here = await jobsHere(ctx, warehouseId);
  const { pallets, more } = await palletsOfJobs(ctx, here.jobs);
  const listed = await Promise.all(
    pallets.map(async ({ pallet, owner }) => {
      const state = palletState(pallet);
      if (!["stored", "waiting", "reserved"].includes(state)) return [];
      const placement =
        state === "stored" && pallet.placementId
          ? await ctx.tenantDb.get<Placement>(
              "finishedGoodsPlacements",
              pallet.placementId,
            )
          : null;
      const buildingId = placement?.buildingId ?? pallet.waitingBuildingId;
      return buildingId ? [{ buildingId, job: owner.job }] : [];
    }),
  );
  return { listed: listed.flat(), more: here.truncated || more, today };
}

async function loadOfBuilding(
  ctx: TenantFunctionContext,
  { listed, more, today }: Awaited<ReturnType<typeof toLoad>>,
  buildingId: Id<"storageBuildings">,
) {
  const own = listed
    .filter((item) => item.buildingId === buildingId)
    .sort((a, b) => a.job.deliveryOn.localeCompare(b.job.deliveryOn));
  return {
    pallets: own.length,
    late: own.filter(({ job }) => job.deliveryOn < today).length,
    more,
    customers: await signsOf(
      ctx,
      own.map(({ job }) => job.customerId),
    ),
  };
}

/**
 * The counts of the three rows. Each one is the length of the list behind it.
 * A rule that switches a step off (step 8) takes its row out here.
 */
export const today = queryWithOrg({
  args: { ...warehouseArgs, ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { warehouseId } = args;
    const buildings = await ctx.tenantDb
      .byIndex<Doc<"storageBuildings">>(
        "storageBuildings",
        "by_orgId_warehouseId_status_code",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "status", value: "ACTIVE" },
        ],
      )
      .take(MAX_BUILDINGS);
    const [pack, loads] = await Promise.all([
      toPack(ctx, warehouseId),
      toLoad(ctx, warehouseId, todayOf(ctx, args)),
    ]);
    return {
      pack,
      buildings: await Promise.all(
        buildings.map(async ({ _id, name }) => {
          const [store, load] = await Promise.all([
            toStore(ctx, warehouseId, _id),
            loadOfBuilding(ctx, loads, _id),
          ]);
          return { id: _id, name, store, load };
        }),
      ),
    };
  },
});

/** What a scanned or typed code is, and what comes next for it. */
export const seen = queryWithOrg({
  args: { ...warehouseArgs, code: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => seenBy(ctx, args),
});
