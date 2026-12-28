/**
 * Jobs keep describing the pallets they are packed on. Every stock change and
 * every undo ends here: it looks at the pallets that were written, moves the
 * pieces of their lines and adds up the jobs. Nothing else writes those
 * numbers, so no command has to remember that a pallet has a job. Only a
 * command that changes the pieces of a pallet that jobs share says of which
 * job they are, on the pallet itself.
 */
import type { Doc } from "../_generated/dataModel";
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
import {
  holding,
  piecesOf,
  sameParts,
  totalOf,
} from "../model/stock/palletParts";
import { roundPieces } from "../model/stock/shipping";
import type { HistoryKind } from "./command";
import {
  counts,
  firstOf,
  jobTimes,
  packedAtOf,
  type JobTimes,
} from "./jobTimes";
import {
  jobLinesOf,
  mayHaveJob,
  partsAmong,
  strangerAmong,
  type JobId,
  type PalletLine,
} from "./palletJobs";
import { changesOf, type RecordedChange } from "./recorder";
import { refused, rollBack, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
export type OrderChange = NonNullable<Doc<"stockHistory">["endedJob"]>;

/** The book's word for the change, and whether it is being taken back. */
interface Change {
  readonly kind?: HistoryKind | undefined;
  readonly undone?: boolean;
  /** Jobs of which more or fewer pieces are ordered since. */
  readonly orders?: readonly OrderChange[];
}

/** The orders that a line of the book changed, or changes back. */
export const ordersOf = (
  event:
    | {
        readonly endedJob?: OrderChange | undefined;
        readonly openedJobs?: readonly OrderChange[] | undefined;
      }
    | undefined,
): readonly OrderChange[] =>
  [event?.endedJob ?? [], event?.openedJobs ?? []].flat();

interface Moved {
  readonly before: PalletLine;
  readonly after: PalletPart;
  readonly packedAt: number;
}

const NOTHING: PalletPart = { pieces: 0, left: 0, here: false };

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
  const now = Date.now();
  const times = jobTimes(ctx);
  const jobs = new Map<JobId, Moved[]>();
  for (const { before, after } of changesOf<Pallet>(
    changes,
    "finishedGoodsPallets",
  )) {
    // Most changes only move pallets, and most pallets have no job: neither
    // costs a read.
    if (!mayHaveJob(after) || sameGoods(before, after)) continue;
    const lines = await jobLinesOf(ctx, after._id);
    if (!lines.length) continue;
    const parts = partsAmong(after, lines);
    if (
      totalOf(parts) !== roundPieces(after.quantity) ||
      parts.some(({ jobId }) => !lines.some((line) => line.jobId === jobId))
    )
      throw new Error(`The jobs of ${after.code} are not what is on it`);
    const here = after.retiredAt === undefined;
    const sent = byTruck(before, after, change);
    // The jobs that share it, also once they left with it: it is on a paper.
    const held =
      here || after.retirementKind === "SHIPPED" ? holding(parts) : [];
    if (here) await oneCustomer(ctx, held);
    for (const line of lines) {
      const pieces = here ? piecesOf(parts, line.jobId) : 0;
      const part = partAfter(line, {
        pieces,
        // A job whose pieces all came off is not on it any more.
        here: here && pieces > 0,
        byTruck: sent,
      });
      const same =
        part.pieces === line.pieces &&
        part.left === line.left &&
        part.here === line.here;
      const shares =
        held.length > 1 && held.some(({ jobId }) => jobId === line.jobId)
          ? (true as const)
          : undefined;
      const known = parts.some(({ jobId }) => jobId === line.jobId);
      // Pieces that came from another pallet brought their time along, and
      // took it away again. Those that left keep theirs.
      const told = packedAtOf(after, line.jobId);
      const other =
        part.pieces > 0 && (!before || packedAtOf(before, line.jobId) !== told);
      const packedAt = (other ? undefined : line.packedAt) ?? told;
      // It came with pieces that were put on here, and that was undone.
      const gone = !part.left && !known;
      if (gone) await ctx.tenantDb.delete("stockPalletLines", line._id);
      else if (same) {
        // Only the others on it are not the same.
        if (shares !== line.shares)
          await ctx.tenantDb.patch("stockPalletLines", line._id, { shares });
        continue;
      } else
        await ctx.tenantDb.patch("stockPalletLines", line._id, {
          ...part,
          shares,
          packedAt: counts(part) ? packedAt : undefined,
          leftAt: await lastTime(
            { was: line.left, is: part.left, at: line.leftAt, now },
            () => times.leftFrom(line),
          ),
        });
      jobs.set(line.jobId, [
        ...(jobs.get(line.jobId) ?? []),
        { before: line, after: gone ? NOTHING : part, packedAt },
      ]);
    }
  }
  // All of it can have left before somebody says that no more is made, with a
  // pallet that has none of it any more: no piece moves, and it is done now.
  for (const { jobId } of change.orders ?? [])
    if (!jobs.has(jobId)) jobs.set(jobId, []);
  for (const [jobId, moved] of jobs) await addUp(ctx, jobId, moved, now, times);
}

/**
 * A pallet goes to one customer. Undoing could bring pieces back to a pallet
 * whose job went to another customer meanwhile.
 */
async function oneCustomer(
  ctx: TenantFunctionContext,
  parts: Parameters<typeof strangerAmong>[1],
) {
  const differ = await strangerAmong(ctx, parts);
  if (differ) rollBack("JOBS_DO_NOT_MATCH", differ);
}

const live = (pallet: Pallet | null) =>
  pallet && pallet.retiredAt === undefined ? pallet.quantity : 0;

/** As many pieces in stock as before, of the same jobs. */
const sameGoods = (before: Pallet | null, after: Pallet) =>
  live(before) === live(after) &&
  (!before || live(after) === 0 || sameParts(before, after));

/** Did these pieces go out on a truck, or is that being taken back? */
function byTruck(before: Pallet | null, after: Pallet, change: Change) {
  if (after.retiredAt !== undefined) return after.retirementKind === "SHIPPED";
  if (before?.retiredAt !== undefined)
    return before.retirementKind === "SHIPPED";
  // Only a part of the pallet: more on it again is only an undone truck.
  const more = live(after) > live(before);
  return change.kind === "SHIPPED" && more === (change.undone ?? false);
}

/**
 * When the last of it left: now, if more is out than before. Trucks can come
 * back in any order, so what is still out says it, not what was known before
 * the last one. That is only asked when some of it came back, and not all.
 */
const lastTime = async (
  {
    was,
    is,
    at,
    now,
  }: {
    readonly was: number;
    readonly is: number;
    readonly at: number | undefined;
    readonly now: number;
  },
  stillOut: () => Promise<number | undefined>,
) => {
  if (is > was) return now;
  if (!is) return undefined;
  return is === was ? at : ((await stillOut()) ?? at);
};

async function addUp(
  ctx: TenantFunctionContext,
  jobId: JobId,
  moved: readonly Moved[],
  now: number,
  times: JobTimes,
) {
  const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  const sums = sumsAfter(job, moved);
  const packed = packedOf(sums) > 0;
  const first = firstOf([
    job.firstPackedAt,
    ...moved.flatMap(({ after, packedAt }) => (counts(after) ? packedAt : [])),
  ]);
  // The pieces that were packed first may be those that do not count now.
  const fewer = moved.some(
    ({ before, after, packedAt }) =>
      counts(before) &&
      (!counts(after) || packedAt > (before.packedAt ?? packedAt)),
  );
  await ctx.tenantDb.patch("stockPackJobs", jobId, {
    ...sums,
    firstPackedAt: !packed
      ? undefined
      : fewer
        ? ((await times.firstPacked(jobId)) ?? first)
        : first,
    lastLeftAt: await lastTime(
      { was: job.left, is: sums.left, at: job.lastLeftAt, now },
      () => times.lastLeft(jobId),
    ),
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
): Promise<StockRefusal | OrderChange | null> {
  if (!(await mayEndJobs(ctx))) return refused("NOT_ALLOWED");
  // Somebody else packed or changed the job: that was another question.
  if (told.packed !== packedOf(job) || told.ordered !== job.ordered)
    return refused("CHANGED_MEANWHILE", { pallet: job.number });
  if (toMakeOf(job) === 0) return null;
  const { ordered, orderedFirst } = finished(job, Date.now());
  return changeOrder(ctx, job, { ordered, orderedFirst });
}

/**
 * A job was done with fewer than were ordered, and now all of its pieces come
 * off a pallet again: they never were on it. So it is not done after all, and
 * asks for what was ordered first. Give the job as it is before that. Null
 * when it was not done with fewer.
 */
export const openShortJob = async (ctx: TenantFunctionContext, job: Job) =>
  job.orderedFirst === undefined || toMakeOf(job) > 0
    ? null
    : changeOrder(ctx, job, { ordered: job.orderedFirst });

/** Writes it, and says what undoing it needs. */
async function changeOrder(
  ctx: TenantFunctionContext,
  job: Job,
  to: Order,
): Promise<OrderChange> {
  await setOrdered(ctx, job, to);
  return {
    jobId: job._id,
    ordered: job.ordered,
    ...(job.orderedFirst === undefined
      ? {}
      : { orderedFirst: job.orderedFirst }),
    became: to.ordered,
  };
}

export const mayEndJobs = async (ctx: TenantFunctionContext) =>
  (await grantedPermissionsAmong(ctx, [CODE.stock.planWork])).length > 0;

/** Undo of the two above, before `followJobs`: it asks for as many as before. */
export async function orderAsBefore(
  ctx: TenantFunctionContext,
  { jobId, ordered, orderedFirst, became }: OrderChange,
) {
  const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  // The office ordered something else since. That stays.
  if (job.ordered === became)
    await setOrdered(ctx, job, { ordered, orderedFirst });
}

type Order = Pick<Job, "ordered"> & {
  readonly orderedFirst?: number | undefined;
};
/** Unlike a pallet, this is what the office sets, so it renews the `rev`. */
const setOrdered = (ctx: TenantFunctionContext, job: Job, fields: Order) =>
  ctx.tenantDb.patch("stockPackJobs", job._id, {
    ordered: fields.ordered,
    orderedFirst: fields.orderedFirst,
    updatedAt: Math.max(Date.now(), job.updatedAt + 1),
    updatedByUserId: ctx.tenant.actor._id,
  });
