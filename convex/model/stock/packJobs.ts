/**
 * The rules of a job that is packed on pallets: how its number is compared,
 * what is still to make, whether it is late, and when it is done.
 */
import type { IsoDate } from "../hr/calendar";
import { palletCount } from "./receiving";
import { roundPieces } from "./shipping";

/** "fo 66120" and "FO66120" are the same job. */
export const numberKey = (number: string) =>
  number.replace(/\s+/g, "").toUpperCase();

/**
 * How the same number may be written on a paper sheet. Sheets keep what was
 * typed or read, and an index only finds a number that is written the same.
 */
export const numberSpellings = (number: string) => {
  const key = numberKey(number);
  return [...new Set([number.trim(), key, key.toLowerCase()])].filter(Boolean);
};

/** Pieces of a job: what was ordered, what is packed and here, what left. */
export interface JobPieces {
  readonly ordered: number;
  readonly here: number;
  readonly left: number;
}
export const packedOf = (job: Pick<JobPieces, "here" | "left">) =>
  roundPieces(job.here + job.left);
export const toMakeOf = (job: JobPieces) =>
  Math.max(0, roundPieces(job.ordered - packedOf(job)));
export const palletsToMake = (
  job: JobPieces & { readonly perPallet: number },
) => palletCount(toMakeOf(job), job.perPallet);

/** A job that was not all sent on its day, as sheets are counted. */
export const isLate = (
  job: { readonly status: "OPEN" | "CLOSED"; readonly deliveryOn: IsoDate },
  today: IsoDate,
) => job.status === "OPEN" && job.deliveryOn < today;

export type JobState =
  | {
      readonly status: "OPEN";
      readonly closedAt: undefined;
      readonly closedBecause: undefined;
    }
  | {
      readonly status: "CLOSED";
      readonly closedAt: number;
      readonly closedBecause: "ALL_LEFT" | "CANCELLED";
    };

/** A job closes by itself when all of it is packed and nothing is left here. */
export const stateOf = (job: JobPieces, now: number): JobState =>
  job.left > 0 && job.here <= 0 && toMakeOf(job) === 0
    ? { status: "CLOSED", closedAt: now, closedBecause: "ALL_LEFT" }
    : { status: "OPEN", closedAt: undefined, closedBecause: undefined };

/**
 * "Done, no more to make": what is packed is all there will be. A job with
 * nothing packed never was one, so it is cancelled.
 */
export function finished(
  job: JobPieces & { readonly orderedFirst?: number | undefined },
  now: number,
): JobState & { readonly ordered: number; readonly orderedFirst?: number } {
  const packed = packedOf(job);
  if (packed <= 0)
    return {
      ordered: job.ordered,
      status: "CLOSED",
      closedAt: now,
      closedBecause: "CANCELLED",
    };
  const fewer = packed < job.ordered;
  const ordered = fewer ? packed : job.ordered;
  return {
    ordered,
    ...(fewer ? { orderedFirst: job.orderedFirst ?? job.ordered } : {}),
    ...stateOf({ ...job, ordered }, now),
  };
}
