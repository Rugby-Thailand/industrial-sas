/**
 * Whose pieces are on a pallet. Mostly all of them are of one job. Several
 * jobs of one customer can share it: then the pallet says how many are of
 * each, see `palletParts`. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { byLeaving, toMakeOf } from "../model/stock/packJobs";
import {
  goodsOf,
  holding,
  isShared,
  partsCounted,
  type JobPart,
} from "../model/stock/palletParts";
import { refused, rowOf, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
export type JobId = Id<"stockPackJobs">;
export type PalletLine = Doc<"stockPalletLines">;
export type Part = JobPart<JobId>;
type Packed = Pick<
  Pallet,
  "_id" | "quantity" | "packedAt" | "ofJob" | "jobs" | "noJob"
>;

/**
 * More than a pallet ever has: `MAX_JOBS` can share it, besides those that
 * were on it before.
 */
export const MOST_LINES = 20;

/** What it holds of each job, the job that got it first in front. */
export const jobLinesOf = (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  palletId: string,
): Promise<readonly PalletLine[]> =>
  ctx.tenantDb
    .byIndex<PalletLine>("stockPalletLines", "by_orgId_palletId", [
      { field: "palletId", value: palletId },
    ])
    .take(MOST_LINES);

/** It was packed at the bay or for a job, so it has a sticker. */
export const wasPacked = ({
  packedAt,
  ofJob,
}: Pick<Packed, "packedAt" | "ofJob">) =>
  ofJob === true || packedAt !== undefined;

/**
 * Most pallets have no job, and that costs no read. One that came back weeks
 * later has none any more, although it has lines.
 */
export const mayHaveJob = (pallet: Omit<Packed, "_id">) =>
  !pallet.noJob && wasPacked(pallet);

/** The pieces of each job, as the pallet itself says it. */
export const partsAmong = (
  { quantity, jobs, noJob }: Pick<Pallet, "quantity" | "jobs" | "noJob">,
  [first]: readonly PalletLine[],
): readonly Part[] =>
  jobs ?? (first && !noJob ? [{ jobId: first.jobId, pieces: quantity }] : []);

/** The same for one pallet. Empty: it has no job. */
export async function partsOf(
  ctx: TenantFunctionContext,
  pallet: Packed,
): Promise<readonly Part[]> {
  if (pallet.jobs) return pallet.jobs;
  return mayHaveJob(pallet)
    ? partsAmong(pallet, await jobLinesOf(ctx, pallet._id))
    : [];
}

/** Only the jobs that still have pieces on it: a count can leave one with 0. */
export const heldParts = async (ctx: TenantFunctionContext, pallet: Packed) =>
  holding(await partsOf(ctx, pallet));

/**
 * The first of these pallets of which a plan only sends all: one that jobs
 * share, as a plan does not say whose pieces go. And to one of our own
 * buildings any pallet with a job, because its number stands for the job.
 */
export async function wholeOnly<P extends Packed>(
  ctx: TenantFunctionContext,
  pallets: readonly P[],
  toBuilding: boolean,
): Promise<P | null> {
  for (const pallet of pallets)
    if (isShared(pallet) || (toBuilding && (await partsOf(ctx, pallet)).length))
      return pallet;
  return null;
}
export const goesWhole = (
  { code }: Pick<Pallet, "code">,
  toBuilding: boolean,
  field?: string,
) =>
  toBuilding
    ? refused("JOB_PALLET_GOES_WHOLE", { pallet: code }, field)
    : refused("SHARED_PALLET_GOES_WHOLE", { pallet: code }, field);

/**
 * Of which job these pieces are. A job that somebody names is the one, or it
 * is refused: they looked at a pallet that has changed since. Nobody has to
 * name one while only one job has pieces on the pallet, and all of the pallet
 * is of all its jobs: that is `null`.
 */
export async function jobTaken(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  pieces: number,
  named: JobId | undefined,
): Promise<JobId | null | StockRefusal> {
  const parts = await heldParts(ctx, pallet);
  if (!named && (pieces >= pallet.quantity || !parts.length)) return null;
  const said = named ?? (parts.length === 1 ? parts[0]!.jobId : undefined);
  const part = parts.find((one) => one.jobId === said);
  if (!part) {
    const job =
      named &&
      (await rowOf<Job>(ctx, "stockPackJobs", pallet.warehouseId, named));
    return job
      ? refused(
          "NOTHING_LEFT_OF_JOB",
          {
            pallet: pallet.code,
            job: job.number,
            now: parts.length
              ? await partsText(ctx, parts)
              : String(pallet.quantity),
          },
          "jobId",
        )
      : refused("SAY_WHICH_JOB", { pallet: pallet.code }, "jobId");
  }
  if (pieces <= part.pieces)
    return pieces < pallet.quantity ? part.jobId : null;
  const { number } = await ctx.tenantDb.getX<Job>("stockPackJobs", part.jobId);
  return refused(
    "NOT_ENOUGH_OF_JOB",
    { pallet: pallet.code, job: number, pieces: part.pieces },
    "pieces",
  );
}

/**
 * The numbers of two of these jobs that are not for the same customer. A
 * pallet goes to one, so only jobs that have pieces on it are compared.
 */
export async function strangerAmong(
  ctx: TenantFunctionContext,
  parts: readonly Part[],
) {
  const [first, ...others] = holding(parts);
  if (!first || !others.length) return null;
  const read = ({ jobId }: Part) =>
    ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  const job = await read(first);
  const all = await Promise.all(others.map(read));
  const stranger = all.find(({ customerId }) => customerId !== job.customerId);
  return stranger ? { job: job.number, other: stranger.number } : null;
}

/**
 * What a pallet says about its goods when all of it was counted again. Nobody
 * can see of which job the difference is: see `partsCounted`.
 */
export async function countedAgain(
  ctx: TenantFunctionContext,
  pallet: Pick<Pallet, "jobs">,
  pieces: number,
): Promise<Pick<Pallet, "quantity" | "jobs">> {
  if (!pallet.jobs) return { quantity: pieces };
  const jobs = await Promise.all(
    pallet.jobs.map(({ jobId }) =>
      ctx.tenantDb.getX<Job>("stockPackJobs", jobId),
    ),
  );
  const lastFirst = jobs
    .reverse()
    .sort((a, b) => byLeaving(b.deliveryOn, a.deliveryOn))
    .map(({ _id }) => _id);
  return goodsOf(partsCounted(pallet.jobs, pieces, lastFirst));
}

/**
 * The next "pallet 4" of a job goes to this pallet. `followJobs` counts the
 * pieces. The job keeps its `updatedAt`, so an open office page can still save.
 */
export async function numberOnJob(
  ctx: TenantFunctionContext,
  { _id: palletId, warehouseId }: Pick<Pallet, "_id" | "warehouseId">,
  jobId: JobId,
) {
  const { lastNo } = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
  const no = lastNo + 1;
  await ctx.tenantDb.insert("stockPalletLines", {
    ...{ warehouseId, palletId, jobId, no },
    ...{ pieces: 0, left: 0, here: false },
  });
  await ctx.tenantDb.patch("stockPackJobs", jobId, { lastNo: no });
  return no;
}

/** One job on a pallet: "pallet 3", and its pieces. */
export interface Share {
  readonly job: Job;
  readonly no: number;
  readonly pieces: number;
}
export interface Owner extends Share {
  /** With the first one, the jobs that have pieces on it. */
  readonly all: readonly Share[];
  /** The first day one of them leaves. Null: none of them has a day yet. */
  readonly day: IsoDate | null;
}

/**
 * Whose pallet it is, as its sticker says it: the first of its jobs that has
 * pieces on it, with its number there. Null: it has no job.
 */
export function ownerReader(ctx: TenantFunctionContext) {
  const jobs = new Map<string, Promise<Job>>();
  const jobOf = (jobId: JobId) => {
    const job =
      jobs.get(jobId) ?? ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
    jobs.set(jobId, job);
    return job;
  };
  return async (pallet: Packed): Promise<Owner | null> => {
    if (!mayHaveJob(pallet)) return null;
    const lines = await jobLinesOf(ctx, pallet._id);
    const parts = partsAmong(pallet, lines);
    const all = await Promise.all(
      // What is left of one that was mixed is mostly of one job again.
      (pallet.jobs ? holding(parts) : parts).map(async ({ jobId, pieces }) => ({
        job: await jobOf(jobId),
        no: lines.find((line) => line.jobId === jobId)!.no,
        pieces,
      })),
    );
    const [first] = all;
    const [day = null] = all.flatMap(({ job }) => job.deliveryOn ?? []).sort();
    return first ? { ...first, all, day } : null;
  };
}

/**
 * Why a pallet does not go on a truck: none of its jobs has a day, so it is
 * kept here until the customer says when they need it. The office gives the
 * job its day first.
 */
export const keptHere = async (
  ctx: TenantFunctionContext,
  owner: Owner | null,
  field?: string,
) => (owner && owner.day === null ? hasNoDay(ctx, owner.job, field) : null);
export const hasNoDay = async (
  ctx: TenantFunctionContext,
  { number, customerId }: Pick<Job, "number" | "customerId">,
  field?: string,
) =>
  refused(
    "JOB_HAS_NO_DAY",
    {
      job: number,
      customer:
        (await ctx.tenantDb.get<Doc<"customers">>("customers", customerId))
          ?.name ?? "—",
    },
    field,
  );

/**
 * It was made for a customer's order, and would go to somebody else. What
 * leaves counts for the order of every job on the pallet, whatever shipment it
 * leaves with. Boxes too many are freed by closing the order.
 */
export const isOfOtherOrder = (
  owner: Owner | null,
  customerId: Id<"customers"> | undefined,
) =>
  owner?.all.some(({ job }) => job.orderId && job.customerId !== customerId) ??
  false;

/** What a page shows of the jobs that share a pallet. Empty: only one. */
export const sharesOf = (owner: Owner | null) =>
  owner && owner.all.length > 1
    ? owner.all.map(({ job, no, pieces }) => ({
        id: job._id,
        number: job.number,
        deliveryOn: job.deliveryOn ?? null,
        ...{ no, pieces },
      }))
    : [];

/** The same for somebody who counts it: how far each of them can go. */
export const sharesToCount = (owner: Owner | null) =>
  sharesOf(owner).map((share, i) => ({
    ...share,
    toMake: toMakeOf(owner!.all[i]!.job),
  }));

/** "FO66120 300, FO66121 200", for the book. */
export async function partsText(
  ctx: TenantFunctionContext,
  parts: readonly Part[],
) {
  const texts = await Promise.all(
    parts.map(async ({ jobId, pieces }) => {
      const { number } = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
      return `${number} ${pieces}`;
    }),
  );
  return texts.join(", ");
}

/** What the book calls other pieces that were said at the bay. */
export const RECOUNTED = "pallets.recounted";
export const RECOUNTED_SHARED = "pallets.recountedShared";
export const isBayRecount = (key: string) =>
  key === RECOUNTED || key === RECOUNTED_SHARED;
/** A pallet goes on to another machine, or is finished. */
export const MACHINED = "pallets.machined";
/** The same, with fewer or more pieces said after the machine. */
export const MACHINED_COUNTED = "pallets.machinedCounted";
/** Pieces were counted again, at the bay or at a machine. */
export const isRecount = (key: string) =>
  isBayRecount(key) || key === MACHINED_COUNTED;
