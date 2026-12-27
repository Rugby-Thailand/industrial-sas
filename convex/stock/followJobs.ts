/**
 * Jobs keep describing the pallets they are packed on. Every stock change and
 * every undo ends here: it looks at the pallets that were written, moves the
 * pieces of their lines and adds up the jobs. Nothing else writes those
 * numbers, so no command has to remember that a pallet has a job.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  packedOf,
  partAfter,
  stateOf,
  sumsAfter,
  type PalletPart,
} from "../model/stock/packJobs";
import type { HistoryKind } from "./command";
import { changesOf, type RecordedChange } from "./recorder";
import { refused, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
type PalletLine = Doc<"stockPalletLines">;

/** What a pallet holds of a job. Null: it has no job. */
export const jobLineOf = (ctx: TenantFunctionContext, palletId: string) =>
  ctx.tenantDb
    .byIndex<PalletLine>("stockPalletLines", "by_orgId_palletId", [
      { field: "palletId", value: palletId },
    ])
    .unique();

/**
 * The number on a pallet stands for one job, so its pieces go nowhere without
 * it, and no others come to it. Null when none of these has a job.
 */
export async function refuseJobPallets(
  ctx: TenantFunctionContext,
  pallets: readonly Pick<Pallet, "_id" | "code" | "packedAt">[],
): Promise<StockRefusal | null> {
  for (const { _id, code, packedAt } of pallets)
    if (packedAt !== undefined && (await jobLineOf(ctx, _id)))
      return refused("PALLET_HAS_A_JOB", { pallet: code });
  return null;
}

/** The book's word for the change, and whether it is being taken back. */
interface Change {
  readonly kind?: HistoryKind | undefined;
  readonly undone?: boolean;
}

interface Moved {
  readonly before: PalletPart;
  readonly after: PalletPart;
  readonly packedAt: number;
}

/**
 * Call it once, after everything else of the change is written. It never
 * stamps `updatedAt`: that is the `rev` of the job on an open office page, and
 * a pallet that is packed is no reason to refuse what the office saves.
 */
export async function followJobs(
  ctx: TenantFunctionContext,
  changes: readonly RecordedChange[],
  change: Change,
) {
  const jobs = new Map<Id<"stockPackJobs">, Moved[]>();
  for (const { before, after } of changesOf<Pallet>(
    changes,
    "finishedGoodsPallets",
  )) {
    // Most changes only move pallets, and most pallets have no job: neither
    // costs a read.
    if (after.packedAt === undefined || live(before) === live(after)) continue;
    const line = await jobLineOf(ctx, after._id);
    if (!line) continue;
    const part = partAfter(line, {
      pieces: live(after),
      here: after.retiredAt === undefined,
      byTruck: byTruck(before, after, change),
    });
    await ctx.tenantDb.patch("stockPalletLines", line._id, { ...part });
    jobs.set(line.jobId, [
      ...(jobs.get(line.jobId) ?? []),
      { before: line, after: part, packedAt: after.packedAt },
    ]);
  }
  for (const [jobId, moved] of jobs) await addUp(ctx, jobId, moved);
}

const live = (pallet: Pallet | null) =>
  pallet && pallet.retiredAt === undefined ? pallet.quantity : 0;

/** Did these pieces go out on a truck, or is that being taken back? */
function byTruck(before: Pallet | null, after: Pallet, change: Change) {
  if (after.retiredAt !== undefined) return after.retirementKind === "SHIPPED";
  if (before?.retiredAt !== undefined)
    return before.retirementKind === "SHIPPED";
  // Only a part of the pallet: more on it again is only an undone truck.
  const more = live(after) > live(before);
  return change.kind === "SHIPPED" && more === (change.undone ?? false);
}

async function addUp(
  ctx: TenantFunctionContext,
  jobId: Id<"stockPackJobs">,
  moved: readonly Moved[],
) {
  const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  const now = Date.now();
  const sums = sumsAfter(job, moved);
  const packed = packedOf(sums) > 0;
  const first = Math.min(...moved.map(({ packedAt }) => packedAt));
  await ctx.tenantDb.patch("stockPackJobs", jobId, {
    ...sums,
    firstPackedAt: packed ? (job.firstPackedAt ?? first) : undefined,
    lastLeftAt:
      sums.left > job.left ? now : sums.left ? job.lastLeftAt : undefined,
    // A cancelled job stays that way until a pallet of it turns up after all.
    ...(job.closedBecause === "CANCELLED" && !packed
      ? {}
      : stateOf({ ordered: job.ordered, ...sums }, job.closedAt ?? now)),
  });
}
