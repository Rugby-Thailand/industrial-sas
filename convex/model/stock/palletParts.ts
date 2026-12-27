/**
 * A pallet that several jobs share: the rest of one job and the rest of
 * another, of the same product and for the same customer, leave under one
 * number. Its parts say how many pieces are of which job, and always add up to
 * what is on it.
 */
import { roundPieces } from "./shipping";

export interface JobPart<J extends string = string> {
  readonly jobId: J;
  readonly pieces: number;
}

/** So many jobs share one pallet at most. One with nothing on it does not. */
export const MAX_JOBS = 4;

/** What a pallet says about its goods. */
export interface Goods<J extends string = string> {
  readonly quantity: number;
  /** Only when several jobs share it. Without it all is of its one job. */
  readonly jobs?: readonly JobPart<J>[] | undefined;
}

/** The jobs that have pieces on it now. */
export const holding = <J extends string>(parts: readonly JobPart<J>[]) =>
  parts.filter(({ pieces }) => pieces > 0);
export const isShared = (goods: Goods) => holding(goods.jobs ?? []).length > 1;

export const totalOf = (parts: readonly JobPart[]) =>
  parts.reduce((sum, { pieces }) => roundPieces(sum + pieces), 0);
export const piecesOf = (parts: readonly JobPart[], jobId: string) =>
  parts.find((part) => part.jobId === jobId)?.pieces ?? 0;

/**
 * These parts with more or fewer pieces of some jobs. One that has nothing on
 * it any more stays with 0, and a new one comes last.
 */
export function partsWith<J extends string>(
  parts: readonly JobPart<J>[],
  more: readonly JobPart<J>[],
): JobPart<J>[] {
  const known = new Set<string>(parts.map(({ jobId }) => jobId));
  return [
    ...parts.map(({ jobId, pieces }) => ({
      jobId,
      pieces: roundPieces(pieces + piecesOf(more, jobId)),
    })),
    ...more.filter(({ jobId }) => !known.has(jobId)),
  ];
}
export const partsWithout = <J extends string>(
  parts: readonly JobPart<J>[],
  less: readonly JobPart<J>[],
) =>
  partsWith(
    parts,
    less.map(({ jobId, pieces }) => ({ jobId, pieces: -pieces })),
  );

/** What a pallet with these parts says about its goods. */
export const goodsOf = <J extends string>(
  parts: readonly JobPart<J>[],
): { quantity: number; jobs?: JobPart<J>[] } =>
  parts.length > 1
    ? { quantity: totalOf(parts), jobs: [...parts] }
    : { quantity: totalOf(parts) };

/**
 * Other pieces were counted on it, and nobody can see of which job. Those that
 * are missing are of the job that leaves last, then of the one before it: the
 * job that is due first gets all of its pieces while they are there. One more
 * is of the job that leaves last too. `lastFirst` are all its jobs in that
 * order.
 */
export function partsCounted<J extends string>(
  parts: readonly JobPart<J>[],
  pieces: number,
  lastFirst: readonly J[],
): JobPart<J>[] {
  let more = roundPieces(pieces - totalOf(parts));
  const changes: JobPart<J>[] = [];
  for (const jobId of lastFirst) {
    const has = piecesOf(parts, jobId);
    if (!more || has <= 0) continue;
    const change = more > 0 ? more : Math.max(more, -has);
    changes.push({ jobId, pieces: change });
    more = roundPieces(more - change);
  }
  return partsWith(parts, changes);
}

/** The same pieces of the same jobs, in whatever order. */
export const sameParts = (a: Goods, b: Goods) =>
  a.jobs === b.jobs ||
  (a.jobs !== undefined &&
    b.jobs !== undefined &&
    a.jobs.length === b.jobs.length &&
    a.jobs.every(({ jobId, pieces }) =>
      b.jobs!.some((part) => part.jobId === jobId && part.pieces === pieces),
    ));
