/**
 * The start screen of the floor: what waits for somebody, and what comes next
 * for the pallet that was just scanned.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { openPalletJobs } from "../lib/palletJobs";
import { queryWithOrg } from "../lib/tenantFunctions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { IsoDate } from "../model/hr/calendar";
import { dueBy, isLate, toMakeOf } from "../model/stock/packJobs";
import { notGoing } from "./fetchArea";
import { activeBuildings, fetchAim } from "./fetchReading";
import { seenBy } from "./floorScan";
import { signedCustomerReader } from "./jobsReading";
import { ownerReader } from "./palletJobs";
import { todayArg, todayOf } from "./productsShared";
import { stockRules } from "./rules";
import { ofWarehouse, warehouseArgs } from "./shared";

type Job = Doc<"stockPackJobs">;
type Pallet = Doc<"finishedGoodsPallets">;
type Building = Doc<"storageBuildings">;

const MAX_BUILDINGS = 50;
/** As many as the store page counts before it says "or more". */
const MAX_WAITING = 500;
/** Stickers shown on one row. */
const MAX_SIGNS = 3;
/** Waiting pallets looked at for the stickers of the Store row. */
const MAX_SIGNED = 6;

/** The first different customers, in the order given. */
async function signsOf(
  ctx: TenantFunctionContext,
  ids: readonly Id<"customers">[],
) {
  const customer = signedCustomerReader(ctx);
  return Promise.all([...new Set(ids)].slice(0, MAX_SIGNS).map(customer));
}

/**
 * Pack and Load, from the open jobs alone: each job knows how many pieces are
 * still to make and how many of its pallets are here. The loading page lists
 * those pallets. It leaves out one that is on its way to another building.
 * A job without a day is packed as well, after the others. It waits for no
 * truck, so only Pack counts it.
 */
async function ofJobs(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  today: IsoDate,
) {
  const open = await openPalletJobs(ctx.tenantDb, warehouseId);
  const { rows, truncated } = open.dated;
  const toMake = open.rows.filter((job) => toMakeOf(job) > 0);
  const here = rows.filter(({ palletsHere }) => palletsHere > 0);
  const sum = (jobs: readonly Job[]) =>
    jobs.reduce((total, { palletsHere }) => total + palletsHere, 0);
  const [packSigns, loadSigns] = await Promise.all(
    [toMake, here].map((jobs) =>
      signsOf(
        ctx,
        jobs.map(({ customerId }) => customerId),
      ),
    ),
  );
  return {
    pack: { jobs: toMake.length, more: open.truncated, customers: packSigns! },
    load: {
      pallets: sum(here),
      late: sum(here.filter((job) => isLate(job, today))),
      more: truncated,
      customers: loadSigns!,
    },
    /** By the day they leave, as the jobs page lists them. */
    jobs: {
      today: rows.filter(({ deliveryOn }) => deliveryOn === today).length,
      late: rows.filter((job) => isLate(job, today)).length,
      // The earliest day is read first, so only later days may be left out.
      more: truncated && dueBy(rows.at(-1)!.deliveryOn, today),
    },
  };
}

/**
 * What the store page counts as waiting: not stored, not on a truck and not on
 * hold. A pallet that does not say where it waits counts in the first building.
 */
async function toStore(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
) {
  const [buildings, groups] = await Promise.all([
    ctx.tenantDb
      .byIndex<Building>(
        "storageBuildings",
        "by_orgId_warehouseId_status_code",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "status", value: "ACTIVE" },
        ],
      )
      .take(MAX_BUILDINGS),
    Promise.all(
      (["AWAITING_MEASUREMENT", "AWAITING_PLACEMENT"] as const).map((status) =>
        ctx.tenantDb
          .byIndex<Pallet>(
            "finishedGoodsPallets",
            "by_orgId_warehouseId_waiting",
            [
              { field: "warehouseId", value: warehouseId },
              { field: "retiredAt", value: undefined, missing: true },
              { field: "status", value: status },
              { field: "transferId", value: undefined, missing: true },
            ],
          )
          .upTo(MAX_WAITING),
      ),
    ),
  ]);
  const known = new Set<string>(buildings.map(({ _id }) => _id));
  const inBuilding = new Map<string, number>();
  const counted = (pallet: Pallet, id: string | undefined) => {
    if (pallet.shipmentId || pallet.holdReason !== undefined) return false;
    if (!id || !known.has(id)) return false;
    inBuilding.set(id, (inBuilding.get(id) ?? 0) + 1);
    return true;
  };
  const waiting = groups
    .flatMap(({ rows }) => rows)
    .filter((pallet) =>
      counted(pallet, pallet.waitingBuildingId ?? buildings[0]?._id),
    );
  // Fetched to the door and not wanted there any more: they wait as well.
  for (const { _id } of buildings)
    for (const pallet of await notGoing(ctx, warehouseId, _id))
      if (counted(pallet, _id)) waiting.push(pallet);
  const owner = ownerReader(ctx);
  const owners = await Promise.all(waiting.slice(0, MAX_SIGNED).map(owner));
  return {
    pallets: Math.min(waiting.length, MAX_WAITING - 1),
    more:
      groups.some(({ truncated }) => truncated) ||
      waiting.length >= MAX_WAITING,
    customers: await signsOf(
      ctx,
      owners.flatMap((one) => (one ? [one.job.customerId] : [])),
    ),
    /** Only where pallets wait in more than one building. */
    buildings:
      inBuilding.size > 1
        ? buildings.flatMap(({ _id, name }) => {
            const pallets = inBuilding.get(_id);
            return pallets ? [{ name, pallets }] : [];
          })
        : [],
  };
}

/** For which truck or day somebody fetches now. Null: the rule is off. */
async function toFetch(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  today: IsoDate,
) {
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.fetch === "off") return null;
  const aim = await fetchAim(
    ctx,
    { warehouseId },
    await activeBuildings(ctx, warehouseId),
    today,
  );
  if (!aim || aim === "gone" || aim === "noTruck") return null;
  return {
    truck: aim.load ? { id: aim.load._id, no: aim.load.no ?? null } : null,
    day: aim.day,
  };
}

/**
 * The counts of the three rows, for the whole warehouse, and the jobs that
 * leave today or are late. Home shows the same counts. Store is null where
 * the business switched storing off.
 */
export const today = queryWithOrg({
  args: { ...warehouseArgs, ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { warehouseId } = args;
    const { flow } = await stockRules(ctx, warehouseId);
    const today = todayOf(ctx, args);
    const [{ pack, load, jobs }, store, fetch] = await Promise.all([
      ofJobs(ctx, warehouseId, today),
      flow.store === "off" ? null : toStore(ctx, warehouseId),
      toFetch(ctx, warehouseId, today),
    ]);
    return { pack, store, load, jobs, fetch };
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
