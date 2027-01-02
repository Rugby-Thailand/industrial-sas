/**
 * What was said of the goods that arrived at a customer. The pages that list
 * what is on the road are in `roadReading`. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { arrivedOf, backOf, missingOf } from "../model/stock/arrivals";
import { holding } from "../model/stock/palletParts";
import { roundPieces } from "../model/stock/shipping";
import { sentBackOf, type Left } from "./comingBack";
import type { FloorReader } from "./customerFloor";
import { jobLinesOf } from "./palletJobs";
import { peopleReader } from "./people";
import { labelReader } from "./productsShared";

type Dispatch = Doc<"stockDispatches">;
type Warehouse = Id<"warehouses">;

const sumOf = (pallets: readonly Left[], of: (pallet: Left) => number) =>
  roundPieces(pallets.reduce((sum, pallet) => sum + of(pallet), 0));

/**
 * What was said of a sending, or whether somebody is asked. `can`: people may
 * say it now, also of one that left before the rule was switched on.
 */
export async function arrivalView(
  ctx: TenantFunctionContext,
  floor: FloorReader,
  { to, arrival, pallets }: Dispatch,
) {
  if (!arrival) {
    const asked = await floor.arrival(to);
    return { said: null, can: asked !== "off", must: asked === "must" };
  }
  return {
    said: {
      at: arrival.at,
      by: await peopleReader(ctx)(arrival.byUserId),
      pieces: sumOf(pallets, arrivedOf),
      pallets: pallets.filter((one) => arrivedOf(one) > 0).length,
      missing: sumOf(pallets, missingOf),
      back: pallets.filter((one) => backOf(one) > 0).length,
    },
    can: false,
    must: false,
  };
}

/** The pallets of a sending, with what was said of each. */
export function palletReader(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
) {
  const label = labelReader(ctx, warehouseId);
  return async (left: Left) => {
    const { palletId, code, pieces } = left;
    const jobs = holding(left.jobs ?? []);
    const lines = jobs.length > 1 ? await jobLinesOf(ctx, palletId) : [];
    return {
      id: palletId,
      code,
      pieces,
      product: await label(left.productId),
      arrived: arrivedOf(left),
      missing: missingOf(left),
      back: backOf(left),
      /** Of what arrived: the customer brought them back since. */
      returned: sentBackOf(left),
      /** The jobs that share it, to say of which job pieces are missing. */
      shares:
        jobs.length > 1
          ? await Promise.all(
              jobs.map(async (part) => {
                const job = await ctx.tenantDb.getX<Doc<"stockPackJobs">>(
                  "stockPackJobs",
                  part.jobId,
                );
                return {
                  id: part.jobId,
                  number: job.number,
                  deliveryOn: job.deliveryOn ?? null,
                  no: lines.find(({ jobId }) => jobId === part.jobId)?.no ?? 0,
                  pieces: part.pieces,
                };
              }),
            )
          : [],
    };
  };
}
