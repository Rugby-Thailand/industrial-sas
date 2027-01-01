/**
 * What a customer's order does with jobs besides adding and changing them: a
 * part of a job goes earlier than the rest, and boxes from free stock are kept
 * for a job. The caller checks the rights, runs with `inventoryWriter`, and
 * gives up as a whole when something is refused. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { nextSignOf } from "../model/stock/nextSigns";
import { stateOf } from "../model/stock/packJobs";
import { holding, MAX_JOBS, partsWith } from "../model/stock/palletParts";
import { isExpired, roundPieces } from "../model/stock/shipping";
import { recordedChange } from "./command";
import { insertJob, jobProblem } from "./jobs";
import { packedAtOf } from "./jobTimes";
import {
  jobLinesOf,
  MOST_LINES,
  numberOnJob,
  partsAmong,
  type JobId,
  type PalletLine,
} from "./palletJobs";
import { stockRules } from "./rules";
import { dayOf, refused, type StockRefusal } from "./shared";

type Job = Doc<"stockPackJobs">;
type Pallet = Doc<"finishedGoodsPallets">;
type PalletId = Id<"finishedGoodsPallets">;

/** More than one job has, see `MAX_JOB_PALLETS`. */
const MAX_LINES = 900;
/**
 * Pallets that go from one job to another in one change. The smaller part of a
 * job moves, so this is a delivery of 100 pallets, or all but 100 of them.
 */
export const MAX_MOVED = 100;

interface Standing {
  readonly pallet: Pallet;
  /** Of this job on it. */
  readonly pieces: number;
  /** Nothing holds it back: it could go to the customer now. */
  readonly ready: boolean;
  /** Shares planned on this pallet in earlier parts of the same split. */
  readonly added?: number;
}
/** The pallets of a job that are here, the first number first. */
export async function palletsOfJob(
  ctx: TenantFunctionContext,
  { _id, warehouseId }: Pick<Job, "_id" | "warehouseId">,
): Promise<readonly Standing[]> {
  const lines = await ctx.tenantDb
    .byIndex<PalletLine>("stockPalletLines", "by_orgId_jobId_here_no", [
      { field: "jobId", value: _id },
      { field: "here", value: true },
    ])
    .all(MAX_LINES);
  if (!lines.length) return [];
  const { nextSigns } = await stockRules(ctx, warehouseId);
  const today = dayOf(ctx);
  return Promise.all(
    lines.map(async ({ palletId, pieces }) => {
      const pallet = await ctx.tenantDb.getX<Pallet>(
        "finishedGoodsPallets",
        palletId,
      );
      return {
        pallet,
        pieces,
        ready:
          pallet.holdReason === undefined &&
          !isExpired({ expires: pallet.expiresOn }, today) &&
          !nextSignOf(nextSigns, pallet),
      };
    }),
  );
}

/** Pieces of a job that could go to the customer now. */
export const readyIn = (standing: readonly Standing[]) =>
  standing.reduce(
    (sum, { ready, pieces }) => (ready ? roundPieces(sum + pieces) : sum),
    0,
  );

/** Whether a pallet of a job is on a truck, or booked for one. */
export const isOnTruck = async (
  ctx: TenantFunctionContext,
  job: Pick<Job, "_id" | "warehouseId">,
) =>
  (await palletsOfJob(ctx, job)).some(
    ({ pallet }) => pallet.shipmentId !== undefined,
  );

export interface JobSplit {
  readonly job: Job;
  readonly fields: {
    readonly number: string;
    readonly ordered: number;
    readonly deliveryOn: string | undefined;
  };
  /** What the old job has after it. */
  readonly keeps: Pick<Job, "ordered"> & { readonly deliveryOn?: string };
  /** The new job is the part that goes, else the part that stays. */
  readonly newGoes: boolean;
  readonly moves: readonly { readonly pallet: Pallet; pieces: number }[];
  /** Only when another part of the same job follows. */
  readonly rest?: { job: Job; standing: readonly Standing[] };
}

/**
 * How a job gives `pieces` of what it still has to deliver to a job of their
 * own with a day. What is packed goes first, whole pallets before a part of
 * one; pallets that are on hold go last. The part with fewer pallets gets the
 * new job, so most stickers stay as they are. `packed` are those that go with
 * it, when not as many as there are. Writes nothing.
 */
export async function planJobSplit(
  ctx: TenantFunctionContext,
  job: Job,
  {
    standing,
    pieces,
    on,
    number,
    sheetsOf,
    packed = Math.min(pieces, roundPieces(job.here)),
    more = false,
  }: {
    readonly standing: readonly Standing[];
    readonly pieces: number;
    /** Missing: it waits without a day. Only when something of it has left. */
    readonly on: string | undefined;
    readonly number: string;
    /** As in `jobProblem`, for who looked at the old sheets already. */
    readonly sheetsOf?: Parameters<typeof jobProblem>[4];
    readonly packed?: number;
    /** Keep the original job for the next split. */
    readonly more?: boolean;
  },
): Promise<StockRefusal | JobSplit> {
  const out = job.left;
  const stays = roundPieces(job.ordered - out - pieces);
  // All of the rest may go when some has left: the old job is done then.
  if (pieces <= 0 || stays < 0 || (stays === 0 && out <= 0))
    return refused("PIECES_INVALID");
  const order = [...standing].sort((a, b) => Number(b.ready) - Number(a.ready));
  let need = packed;
  const goes: { pallet: Pallet; pieces: number }[] = [];
  const rest: Standing[] = [];
  for (const one of order)
    if (one.pieces <= need) {
      goes.push({ pallet: one.pallet, pieces: one.pieces });
      need = roundPieces(need - one.pieces);
    } else rest.push(one);
  if (need > 0) {
    const from = rest.find(
      ({ pallet, added = 0 }) =>
        (pallet.jobs ? holding(pallet.jobs).length : 1) + added < MAX_JOBS,
    );
    if (!from) return refused("SHARED_PALLET_GOES_WHOLE");
    goes.push({ pallet: from.pallet, pieces: need });
  }
  const behind = standing.flatMap((one) => {
    const { pallet, pieces: has } = one;
    const gone = goes.find((one) => one.pallet._id === pallet._id)?.pieces ?? 0;
    const left = roundPieces(has - gone);
    return left > 0
      ? [{ ...one, pieces: left, added: (one.added ?? 0) + Number(gone > 0) }]
      : [];
  });
  // What left is on the papers of the old job, so then that one stays.
  const newGoes = more || out > 0 || goes.length <= behind.length;
  const moves = newGoes ? goes : behind;
  if (moves.length > MAX_MOVED)
    return refused("TOO_MANY_PALLETS", { most: MAX_MOVED });
  const fields = {
    number,
    ordered: newGoes ? pieces : stays,
    deliveryOn: newGoes ? on : undefined,
  };
  const problem = await jobProblem(
    ctx,
    job.warehouseId,
    { ...ofJob(job), ...fields, deliveryOn: on },
    undefined,
    sheetsOf,
  );
  if (problem) return problem;
  for (const { pallet } of moves)
    if (
      (pallet.jobs?.length ?? 1) +
        (standing.find((one) => one.pallet._id === pallet._id)?.added ?? 0) >=
      MOST_LINES - 1
    )
      return refused("SHARED_PALLET_GOES_WHOLE", { pallet: pallet.code });
  return {
    job,
    fields,
    keeps: newGoes
      ? { ordered: roundPieces(out + stays) }
      : {
          ordered: roundPieces(out + pieces),
          ...(on === undefined ? {} : { deliveryOn: on }),
        },
    newGoes,
    moves,
    ...(more
      ? {
          rest: {
            job: {
              ...job,
              ordered: roundPieces(out + stays),
              here: roundPieces(job.here - packed),
            },
            standing: behind,
          },
        }
      : {}),
  };
}
const ofJob = ({ customerId, productId, perPallet }: Job) => ({
  customerId,
  productId: productId!,
  perPallet,
});

/** Does it. The packed pieces count for the job they are of now. */
export async function splitJob(
  ctx: TenantFunctionContext,
  { job, fields, keeps, newGoes, moves }: JobSplit,
): Promise<{ readonly goes: JobId; readonly stays: JobId }> {
  let made: JobId | undefined;
  await checked(
    recordedChange(ctx, job.warehouseId, async (inner) => {
      const db = inner.tenantDb;
      const newId = (await insertJob(
        inner,
        job.warehouseId,
        { ...ofJob(job), ...fields },
        {
          source: "ORDER",
          ...(job.orderId ? { orderId: job.orderId } : {}),
        },
      )) as JobId;
      made = newId;
      for (const [index, { pallet: planned, pieces }] of moves.entries()) {
        // An earlier split may have added a share since the plan was read.
        const pallet = await db.getX<Pallet>(
          "finishedGoodsPallets",
          planned._id,
        );
        await db.insert("stockPalletLines", {
          warehouseId: job.warehouseId,
          palletId: pallet._id,
          jobId: newId,
          no: index + 1,
          pieces: 0,
          left: 0,
          here: false,
        });
        const parts = partsAmong(pallet, await jobLinesOf(inner, pallet._id));
        const times = pallet.jobsPackedAt;
        await db.patch("finishedGoodsPallets", pallet._id, {
          jobs: partsWith(parts, [
            { jobId: job._id, pieces: -pieces },
            { jobId: newId, pieces },
          ]),
          ...(times
            ? {
                jobsPackedAt: [
                  ...times,
                  { jobId: newId, at: packedAtOf(pallet, job._id) },
                ],
              }
            : {}),
          ...stamp(inner),
        });
      }
      if (moves.length)
        await db.patch("stockPackJobs", newId, { lastNo: moves.length });
      await db.patch("stockPackJobs", job._id, {
        ordered: keeps.ordered,
        orderedFirst: undefined,
        ...(keeps.deliveryOn === undefined
          ? {}
          : { deliveryOn: keeps.deliveryOn }),
        ...(keeps.ordered === job.left
          ? stateOf({ ...job, here: 0, ordered: keeps.ordered }, Date.now())
          : {}),
        updatedAt: Math.max(Date.now(), job.updatedAt + 1),
        updatedByUserId: ctx.tenant.actor._id,
      });
      return { documentId: newId };
    }),
  );
  return newGoes
    ? { goes: made!, stays: job._id }
    : { goes: job._id, stays: made! };
}

/**
 * Whole pallets from free stock are kept for a job, as if they were packed for
 * it: that is how boxes are kept for a customer. They stay where they stand.
 */
export const keepForJob = (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  jobId: JobId,
  palletIds: readonly PalletId[],
) =>
  checked(
    recordedChange(ctx, warehouseId, async (inner) => {
      for (const palletId of palletIds) {
        await numberOnJob(inner, { _id: palletId, warehouseId }, jobId);
        await inner.tenantDb.patch("finishedGoodsPallets", palletId, {
          ofJob: true,
          ...stamp(inner),
        });
      }
      return { documentId: jobId };
    }),
  );

/** Everything was checked before the first write, so nothing is refused now. */
export async function checked<T extends object>(
  change: Promise<T | StockRefusal>,
): Promise<T> {
  const answer = await change;
  if ("written" in answer)
    throw new Error(`A checked change was refused: ${answer.error.code}`);
  return answer as T;
}
