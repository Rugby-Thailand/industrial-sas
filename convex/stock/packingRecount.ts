/**
 * Other pieces than were said, at the bay or at a machine: the rules and the
 * writes. Registers no functions: `packing.ts` does.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { nextSignOf, type NextChoice } from "../model/stock/nextSigns";
import { packedOf, toMakeOf } from "../model/stock/packJobs";
import {
  goodsOf,
  isShared,
  piecesOf,
  sameParts,
  totalOf,
} from "../model/stock/palletParts";
import { roundPieces } from "../model/stock/shipping";
import type { StockChange } from "./command";
import {
  endJob,
  openShortJob,
  type LastPallet,
  type OrderChange,
} from "./followJobs";
import {
  buildingWith,
  isRefusal,
  isStored,
  palletsHere,
  piecesOk,
} from "./handlingPallets";
import {
  MACHINED,
  MACHINED_COUNTED,
  partsOf,
  partsText,
  RECOUNTED,
  RECOUNTED_SHARED,
  strangerAmong,
  type Part,
} from "./palletJobs";
import { productReader, stockRules } from "./rules";
import { seating } from "./seating";
import { refused, type StockRefusal } from "./shared";

type Job = Doc<"stockPackJobs">;

/**
 * Asks once, with the number the packer has to agree to: `over` is what they
 * agreed to, and no more than that goes through.
 */
export function moreThanOrdered(
  job: Pick<Job, "ordered" | "here" | "left">,
  pieces: number,
  over = 0,
): StockRefusal | null {
  const more = roundPieces(pieces - toMakeOf(job));
  return more > over
    ? refused("MORE_THAN_ORDERED", { more, ordered: job.ordered }, "pieces")
    : null;
}

/** More of one of several jobs than can be on this pallet. */
export const jobNeedsFewer = (job: Job, most: number, field: string) =>
  refused("JOB_NEEDS_FEWER", { job: job.number, pieces: most }, field);

interface RecountArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly palletId: Id<"finishedGoodsPallets">;
  readonly pieces: number;
  readonly over?: number | undefined;
  readonly jobs?: readonly Part[] | undefined;
  readonly rev?: number | undefined;
  readonly last?: LastPallet | undefined;
}

export async function recount(
  ctx: TenantFunctionContext,
  args: RecountArgs,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, palletId, pieces } = args;
  const { places } = seating(ctx, warehouseId);
  const here = await palletsHere(ctx, args, [palletId], places);
  if (isRefusal(here)) return here;
  const item = here[0]!;
  const { pallet } = item;
  const { code: name, quantity: was } = pallet;
  if (args.rev !== undefined && args.rev !== pallet.updatedAt)
    return refused("CHANGED_MEANWHILE", { pallet: name });
  // Its place counts on what stands there: it is corrected on the map.
  if (isStored(item)) return refused("PALLET_IS_STORED", { pallet: name });
  if (pallet.shipmentId) return refused("PALLET_BOOKED", { pallet: name });
  const buildingId = buildingWith(item);
  if (!buildingId) return refused("PALLET_NOT_PLACED", { pallet: name });
  const product = await productReader(ctx, warehouseId)(pallet.productId);
  if (!piecesOk(pieces, product?.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  const parts = await partsOf(ctx, pallet);
  const shared = isShared(pallet);
  if (shared && !args.jobs)
    return refused("SAY_WHICH_JOB", { pallet: name }, "jobs");
  const now = partsSaid(parts, args, product?.unit);
  if (!now) return refused("PIECES_INVALID", undefined, "pieces");
  const { jobs } = goodsOf(now);
  const goods = { quantity: pieces, jobs };
  if (pieces === was && sameParts(pallet, goods))
    return refused("NOTHING_CHANGED");
  const differ = await strangerAmong(ctx, now);
  if (differ) return refused("JOBS_DO_NOT_MATCH", differ);
  // What is said of its end is about the job that was said first.
  const about =
    args.jobs?.[0]?.jobId ?? now.find((part) => part.pieces > 0)?.jobId;
  // The order of a job only changes when all of them can be as they were said.
  let done: { readonly job: Job; readonly last: LastPallet } | undefined;
  const cameOff: Job[] = [];
  for (const [i, { jobId, pieces: some }] of now.entries()) {
    const had = parts[i]!.pieces;
    const last = jobId === about ? args.last : undefined;
    if (some === had && !last) continue;
    const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
    const others = { ...job, here: roundPieces(job.here - had) };
    // Of one of several nobody is asked: the office can order more.
    const several = shared || isShared(goods);
    const more =
      some > had && moreThanOrdered(others, some, several ? 0 : args.over);
    if (more)
      return several ? jobNeedsFewer(job, toMakeOf(others), "jobs") : more;
    const all = { ...job, here: roundPieces(others.here + some) };
    // The job was done with this pallet, and still is with fewer on it. With
    // nothing packed at all it is not.
    if (last && packedOf(all) > 0) done = { job: all, last };
    else if (had > 0 && some === 0) cameOff.push(job);
  }
  const ended = done ? await endJob(ctx, done.job, done.last) : null;
  if (ended && isRefusal(ended)) return ended;
  const openedJobs: OrderChange[] = [];
  for (const job of cameOff) {
    const opened = await openShortJob(ctx, job);
    if (opened) openedJobs.push(opened);
  }
  await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
    quantity: pieces,
    jobs,
    ...stamp(ctx),
  });
  return {
    documentId: palletId,
    event: {
      buildingId,
      kind: "CORRECTED",
      key: shared ? RECOUNTED_SHARED : RECOUNTED,
      ...(ended ? { endedJob: ended } : {}),
      openedJobs,
      values: {
        pallet: name,
        from: was,
        to: pieces,
        unit: product?.unit ?? "",
        ...(shared ? { jobs: await partsText(ctx, now) } : {}),
      },
    },
  };
}

/**
 * The parts of a pallet with these pieces on it. Null: what was said does not
 * add up, says a job twice, or is of one that is not on it. One job alone gets
 * them all.
 */
function partsSaid(
  parts: readonly Part[],
  { pieces, jobs }: Pick<RecountArgs, "pieces" | "jobs">,
  unit: string | undefined,
): readonly Part[] | null {
  if (!parts.length) return parts;
  const alone = parts.find((part) => part.pieces > 0)?.jobId;
  const said = jobs ?? (alone ? [{ jobId: alone, pieces }] : []);
  const ok =
    new Set(said.map(({ jobId }) => jobId)).size === said.length &&
    said.every(
      (one) =>
        (one.pieces === 0 || piecesOk(one.pieces, unit)) &&
        parts.some(({ jobId }) => jobId === one.jobId),
    );
  const now = parts.map(({ jobId }) => ({
    jobId,
    pieces: piecesOf(said, jobId),
  }));
  return ok && totalOf(now) === pieces ? now : null;
}

export async function machined(
  ctx: TenantFunctionContext,
  args: Omit<RecountArgs, "pieces"> & {
    readonly pieces?: number | undefined;
    readonly next: NextChoice;
    readonly rev: number;
  },
): Promise<StockRefusal | StockChange> {
  const { warehouseId, palletId, pieces } = args;
  const { places } = seating(ctx, warehouseId);
  const here = await palletsHere(ctx, args, [palletId], places);
  if (isRefusal(here)) return here;
  const item = here[0]!;
  const { pallet } = item;
  const { code: name, quantity: was } = pallet;
  // Two machines can scan one pallet: the second reads the new sign first.
  if (args.rev !== pallet.updatedAt)
    return refused("CHANGED_MEANWHILE", { pallet: name });
  const buildingId = buildingWith(item);
  if (!buildingId) return refused("PALLET_NOT_PLACED", { pallet: name });
  const { nextSigns } = await stockRules(ctx, warehouseId);
  const next = nextSigns.find((sign) => sign === args.next);
  if (args.next !== "READY" && !next)
    return refused("SIGN_IS_OFF", undefined, "next");
  const before = nextSignOf(nextSigns, pallet);
  const all = pieces ?? was;
  let recounted = all !== was;
  // Said parts are checked, also when the total is the one it has.
  if (args.jobs) {
    const parts = await partsOf(ctx, pallet);
    const product = await productReader(ctx, warehouseId)(pallet.productId);
    const said = { pieces: all, jobs: args.jobs };
    const now = partsSaid(parts, said, product?.unit);
    if (!now || (!parts.length && args.jobs.length))
      return refused("PIECES_INVALID", undefined, "pieces");
    recounted ||= now.some((part, i) => part.pieces !== parts[i]!.pieces);
  }
  if (!recounted && (next ?? null) === before)
    return refused("NOTHING_CHANGED");
  const counted = recounted
    ? await recount(ctx, { ...args, pieces: all })
    : null;
  if (counted && isRefusal(counted)) return counted;
  await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
    next,
    ...stamp(ctx),
  });
  return {
    documentId: palletId,
    event: {
      buildingId,
      kind: "CORRECTED",
      key: counted ? MACHINED_COUNTED : MACHINED,
      openedJobs: counted?.event?.openedJobs,
      values: {
        ...counted?.event?.values,
        pallet: name,
        before: before ?? "READY",
        after: next ?? "READY",
      },
    },
  };
}
