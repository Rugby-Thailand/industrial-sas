/**
 * Boxes that were made for a customer who does not take them any more: their
 * pallets are free for others, with the same sticker and on the same place.
 * It is what already happens to a pallet that came back from a customer. The
 * caller checks the rights, runs with `inventoryWriter`, and gives up as a
 * whole when something is refused. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { recordedChange } from "./command";
import { heldParts, type PalletLine } from "./palletJobs";
import { refused, type StockRefusal } from "./shared";
import { bookingOf } from "./shipmentsBooking";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;

/** Pallets that one change frees at most. */
export const MAX_FREED = 200;

/**
 * The pallets of these jobs that are here, when all of them can be freed. Not
 * one that is on its way out, and not one that has pieces of another job.
 */
export async function planFreeing(
  ctx: TenantFunctionContext,
  jobs: readonly Pick<Job, "_id">[],
): Promise<
  StockRefusal | { readonly palletIds: Id<"finishedGoodsPallets">[] }
> {
  const own = new Set<string>(jobs.map(({ _id }) => _id));
  const palletIds = new Set<Id<"finishedGoodsPallets">>();
  for (const { _id } of jobs) {
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<PalletLine>("stockPalletLines", "by_orgId_jobId_here_no", [
        { field: "jobId", value: _id },
        { field: "here", value: true },
      ])
      .upTo(MAX_FREED);
    for (const { palletId } of rows) palletIds.add(palletId);
    if (truncated || palletIds.size > MAX_FREED)
      return refused("TOO_MANY_PALLETS", { most: MAX_FREED });
  }
  for (const palletId of palletIds) {
    const pallet = await ctx.tenantDb.getX<Pallet>(
      "finishedGoodsPallets",
      palletId,
    );
    if (pallet.transferId)
      return refused("PALLET_ON_THE_WAY", { pallet: pallet.code });
    if (await bookingOf(ctx, palletId))
      return refused("PALLET_BOOKED", { pallet: pallet.code });
    if ((await heldParts(ctx, pallet)).some(({ jobId }) => !own.has(jobId)))
      return refused("PALLET_IS_SHARED", { pallet: pallet.code });
  }
  return { palletIds: [...palletIds] };
}

/** Takes them off their jobs, which then have fewer here. */
export const freePallets = (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  palletIds: readonly Id<"finishedGoodsPallets">[],
) =>
  recordedChange(ctx, warehouseId, async (inner) => {
    for (const palletId of palletIds)
      await inner.tenantDb.patch("finishedGoodsPallets", palletId, {
        noJob: true,
        jobs: undefined,
        ...stamp(inner),
      });
    return { documentId: palletIds[0]! };
  });
