/**
 * A truck that is filled without a plan: a shipment that is `LOADING` and asks
 * for nothing. Who its pallets are for is on their jobs. Registers no
 * functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { businessClock } from "../model/finishedGoods/dailyHistory";
import { jobLineOf } from "./followJobs";
import { dayOf, refused, rowOf, type StockRefusal } from "./shared";
import { bookedNow, type Booked, type Booking } from "./shipmentsBooking";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
export type Load = Doc<"stockShipments">;

/** A truck without a plan, whatever became of it. */
export async function loadOf(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly shipmentId: string;
  },
): Promise<Load | null> {
  const load = await rowOf<Load>(
    ctx,
    "stockShipments",
    args.warehouseId,
    args.shipmentId,
  );
  return load?.unplanned ? load : null;
}

/** The job a pallet belongs to, with its number on the job. Null: no job. */
export function ownerReader(ctx: TenantFunctionContext) {
  const jobs = new Map<string, Promise<Job>>();
  return async ({ _id, packedAt }: Pick<Pallet, "_id" | "packedAt">) => {
    // Only a pallet that was packed on this way can have one.
    const line = packedAt === undefined ? null : await jobLineOf(ctx, _id);
    if (!line) return null;
    const job =
      jobs.get(line.jobId) ??
      ctx.tenantDb.getX<Job>("stockPackJobs", line.jobId);
    jobs.set(line.jobId, job);
    return { job: await job, no: line.no };
  };
}

/** More were put on and taken off again than anybody does with one truck. */
const MAX_TAKEN_OFF = 500;

/** What was taken off a truck again. */
export const takenOff = async (
  ctx: TenantFunctionContext,
  load: Pick<Load, "_id">,
) =>
  (
    await ctx.tenantDb
      .byIndex<Booking>("stockShipmentPallets", "by_orgId_shipmentId_active", [
        { field: "shipmentId", value: load._id },
        { field: "active", value: false },
      ])
      .upTo(MAX_TAKEN_OFF)
  ).rows;

/**
 * Pallets that were put on hold while they were on this truck. The hold took
 * their booking away, but somebody has to take them off for real: until then
 * the truck may not leave.
 */
export async function stoppedOn(
  ctx: TenantFunctionContext,
  load: Pick<Load, "_id">,
): Promise<Booked[]> {
  const stopped = new Map<string, Booked>();
  for (const row of await takenOff(ctx, load)) {
    if (row.loadedAt === undefined || stopped.has(row.palletId)) continue;
    const pallet = await ctx.tenantDb.getX<Pallet>(
      "finishedGoodsPallets",
      row.palletId,
    );
    if (
      pallet.holdReason !== undefined &&
      pallet.shipmentId === undefined &&
      pallet.retiredAt === undefined
    )
      stopped.set(row.palletId, bookedNow(row, pallet));
  }
  return [...stopped.values()];
}

/** The full stop at the truck, with the reason of the hold. */
export const onHold = ({
  code,
  holdReason = "",
}: Pick<Pallet, "code" | "holdReason">): StockRefusal =>
  refused("PALLET_ON_HOLD", { pallet: code, reason: holdReason });

/** When filling began: the time of today, or else the day. */
export const sinceOf = (
  ctx: TenantFunctionContext,
  { createdAt }: Pick<Load, "createdAt">,
) =>
  dayOf(ctx, createdAt) === dayOf(ctx)
    ? businessClock(ctx.tenant.organization.settings.timezone, createdAt).time
    : dayOf(ctx, createdAt);
