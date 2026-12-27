/**
 * Jobs keep describing the pallets they are packed on. Every stock change and
 * every undo ends here: it looks at the pallets that were written, moves the
 * pieces of their lines and adds up the jobs. Nothing else writes those
 * numbers, so no command has to remember that a pallet has a job.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  finished,
  packedOf,
  partAfter,
  stateOf,
  sumsAfter,
  toMakeOf,
  type PalletPart,
} from "../model/stock/packJobs";
import type { HistoryKind } from "./command";
import { changesOf, type RecordedChange } from "./recorder";
import { refused, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
type PalletLine = Doc<"stockPalletLines">;
type EndedJob = NonNullable<Doc<"stockHistory">["endedJob"]>;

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
  const pallet = await jobPalletAmong(ctx, pallets);
  return pallet && refused("PALLET_HAS_A_JOB", { pallet: pallet.code });
}

/** The first of these pallets that was packed for a job. */
export async function jobPalletAmong<
  P extends Pick<Pallet, "_id" | "packedAt">,
>(ctx: TenantFunctionContext, pallets: readonly P[]): Promise<P | null> {
  for (const pallet of pallets)
    if (pallet.packedAt !== undefined && (await jobLineOf(ctx, pallet._id)))
      return pallet;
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

/** What somebody was told who says "that was the last pallet". */
export interface LastPallet {
  /** Pieces of the job that are packed with it. */
  readonly packed: number;
  readonly ordered: number;
}

/**
 * The job is done with what is packed then, in the same change as its last
 * pallet: it is both or neither. Give the job as it is with that pallet. Null
 * when nothing was left to make anyway.
 */
export async function endJob(
  ctx: TenantFunctionContext,
  job: Job,
  told: LastPallet,
): Promise<StockRefusal | EndedJob | null> {
  if (!(await mayEndJobs(ctx))) return refused("NOT_ALLOWED");
  // Somebody else packed or changed the job: that was another question.
  if (told.packed !== packedOf(job) || told.ordered !== job.ordered)
    return refused("CHANGED_MEANWHILE", { pallet: job.number });
  if (toMakeOf(job) === 0) return null;
  const { ordered, orderedFirst } = finished(job, Date.now());
  await setOrdered(ctx, job, { ordered, orderedFirst });
  return {
    jobId: job._id,
    ordered: job.ordered,
    ...(job.orderedFirst === undefined
      ? {}
      : { orderedFirst: job.orderedFirst }),
    became: ordered,
  };
}

export const mayEndJobs = async (ctx: TenantFunctionContext) =>
  (await grantedPermissionsAmong(ctx, [CODE.stock.planWork])).length > 0;

/** Undo of `endJob`, before `followJobs`: the job asks for all of it again. */
export async function openJobAgain(
  ctx: TenantFunctionContext,
  { jobId, ordered, orderedFirst, became }: EndedJob,
) {
  const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  // The office ordered something else since. That stays.
  if (job.ordered === became)
    await setOrdered(ctx, job, { ordered, orderedFirst });
}

/** Unlike a pallet, this is what the office sets, so it renews the `rev`. */
const setOrdered = (
  ctx: TenantFunctionContext,
  job: Job,
  fields: Pick<Job, "ordered"> & { readonly orderedFirst?: number | undefined },
) =>
  ctx.tenantDb.patch("stockPackJobs", job._id, {
    ordered: fields.ordered,
    orderedFirst: fields.orderedFirst,
    updatedAt: Math.max(Date.now(), job.updatedAt + 1),
    updatedByUserId: ctx.tenant.actor._id,
  });
