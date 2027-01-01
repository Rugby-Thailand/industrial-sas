/**
 * Goods that a customer sends back, whether it did not take them when the
 * truck came or brings them weeks later. A pallet that comes back with all
 * that arrived of it is the same pallet: it keeps its number and its sticker.
 * Of anything less a new pallet is made. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  palletReturnPatch,
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { arrivedOf, backOf } from "../model/stock/arrivals";
import { CAME_BACK_HOLD } from "../model/stock/reasons";
import { roundPieces } from "../model/stock/shipping";
import { packedAtOf } from "./jobTimes";
import { makePallets, type NewPallet } from "./lotsShared";
import { mayHaveJob, type Part } from "./palletJobs";

type Dispatch = Doc<"stockDispatches">;
type Pallet = Doc<"finishedGoodsPallets">;
type PalletId = Id<"finishedGoodsPallets">;
export type Left = Dispatch["pallets"][number];

/** Pieces that left and did not come back yet. */
export const outOf = ({ pieces, returned }: Left) =>
  roundPieces(pieces - returned);

/**
 * Of what the customer got: pieces that came back later. What they did not
 * take came back at once, and never counted as theirs.
 */
export const sentBackOf = (left: Left) =>
  roundPieces(left.returned - backOf(left));

/** The pallet left with this truck, and nothing of it stayed or left since. */
const wentWhole = (
  { retiredAt, retirementKind }: Pallet,
  { sentAt }: Dispatch,
) => retirementKind === "SHIPPED" && retiredAt === sentAt;

interface Coming {
  readonly left: Left;
  readonly pieces: number;
  /**
   * They go back to these jobs: the customer did not take them. Left out: the
   * job is done with them, so they come back without one.
   */
  readonly jobs?: readonly Part[] | undefined;
}

/**
 * They wait in the building they left from, without a spot. Gives the pallet
 * that each of them is now, in the same order.
 */
export async function bringBack(
  ctx: TenantFunctionContext,
  dispatch: Dispatch,
  coming: readonly Coming[],
  /** Nobody may load them before somebody looked at them. */
  hold: boolean,
): Promise<PalletId[]> {
  const now = Date.now();
  const back = new Map<PalletId, PalletId>();
  const parts: (NewPallet & { readonly from: PalletId })[] = [];
  const holdReason = hold ? CAME_BACK_HOLD : undefined;
  for (const { left, pieces, jobs } of coming) {
    const { palletId, productId, lot, lotId, expiresOn } = left;
    const known = lotId
      ? await ctx.tenantDb.get<Doc<"stockLots">>("stockLots", lotId)
      : null;
    // The lot's date may have been corrected since.
    const until = known ? known.expiresOn : expiresOn;
    const pallet = await ctx.tenantDb.getX<Pallet>(
      "finishedGoodsPallets",
      palletId,
    );
    if (
      wentWhole(pallet, dispatch) &&
      // What was not taken came back at once, and never was the customer's.
      sentBackOf(left) === 0 &&
      pieces >= arrivedOf(left)
    ) {
      await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
        ...palletReturnPatch(),
        ...palletStatusPatch(unplacedStatus(pallet), now, pallet),
        quantity: pieces,
        waitingBuildingId: dispatch.buildingId,
        cameBackAt: now,
        expiresOn: until,
        holdReason,
        ...(!jobs && mayHaveJob(pallet)
          ? { noJob: true as const, jobs: undefined }
          : {}),
        ...stamp(ctx),
      });
      back.set(palletId, palletId);
      continue;
    }
    parts.push({
      from: palletId,
      productId,
      pieces,
      lot,
      lotId: known?._id,
      expiresOn: until,
      holdReason,
      jobs: jobs?.map((part) => ({
        ...part,
        packedAt: packedAtOf(pallet, part.jobId),
      })),
    });
  }
  const made = await makePallets(ctx, dispatch, parts);
  for (const [i, { from }] of parts.entries()) back.set(from, made[i]!);
  return coming.map(({ left }) => back.get(left.palletId)!);
}
