/**
 * The rules of a job that is packed on pallets: how its number is compared,
 * what is still to make, whether it is late, and when it is done.
 */
import { addDays, isIsoDate, type IsoDate } from "../hr/calendar";
import { palletCount } from "./receiving";
import { roundPieces } from "./shipping";

/** "fo 66120" and "FO66120" are the same job. */
export const numberKey = (number: string) =>
  number.replace(/\s+/g, "").toUpperCase();

/**
 * The production day read from a sheet, or nothing: a day later than today or
 * more than a year back is a misread one, and it would be on every sticker.
 */
export const keptMadeDay = (day: string | undefined, today: IsoDate) =>
  day && isIsoDate(day) && day <= today && day >= addDays(today, -366)
    ? day
    : undefined;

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

/**
 * A job in pallets: how many left, and how many still have to, packed or not.
 * A pallet of which only a part left still has to.
 */
export const palletsOf = (
  job: JobPieces & {
    readonly perPallet: number;
    readonly palletsHere: number;
    readonly palletsLeft: number;
  },
) => {
  const due = job.palletsHere + palletsToMake(job);
  return { left: job.palletsLeft, due, all: job.palletsLeft + due };
};

/** What one pallet holds of a job. */
export interface PalletPart {
  /** Pieces on it now: 0 once it is not in stock any more. */
  readonly pieces: number;
  /** Pieces that left from it on a truck, and arrived as far as known. */
  readonly left: number;
  /** Pieces that left from it and did not arrive. */
  readonly missing?: number | undefined;
  /** It is in stock. */
  readonly here: boolean;
}

/**
 * The part after its pallet changed. Pieces that go by truck are counted as
 * left, and not any more when that truck is undone. All others were lost,
 * found or counted again: they only change what is here.
 */
export const partAfter = (
  part: PalletPart,
  now: Omit<PalletPart, "left" | "missing"> & {
    readonly byTruck: boolean;
    /** What was said of the pieces that arrived, or taken back again. */
    readonly said?:
      { readonly left: number; readonly missing: number } | undefined;
  },
): PalletPart => ({
  pieces: now.pieces,
  here: now.here,
  left: Math.max(
    0,
    roundPieces(
      part.left +
        (now.byTruck ? part.pieces - now.pieces : 0) +
        (now.said?.left ?? 0),
    ),
  ),
  missing:
    roundPieces((part.missing ?? 0) + (now.said?.missing ?? 0)) || undefined,
});

/** What a job says about its pallets, as sums over them. */
export interface PalletSums {
  readonly here: number;
  readonly left: number;
  readonly palletsHere: number;
  readonly palletsLeft: number;
  readonly missing?: number | undefined;
}
const sumsOf = ({ pieces, left, here, missing }: PalletPart) => ({
  here: pieces,
  left,
  palletsHere: Number(here),
  palletsLeft: Number(!here && left > 0),
  missing: missing ?? 0,
});

/** The sums of a job after some of its pallets changed. */
export const sumsAfter = (
  job: PalletSums,
  parts: readonly { readonly before: PalletPart; readonly after: PalletPart }[],
): PalletSums =>
  parts.reduce<PalletSums>(
    (sum, { before, after }) => {
      const [was, is] = [sumsOf(before), sumsOf(after)];
      return {
        here: roundPieces(sum.here + is.here - was.here),
        left: roundPieces(sum.left + is.left - was.left),
        palletsHere: sum.palletsHere + is.palletsHere - was.palletsHere,
        palletsLeft: sum.palletsLeft + is.palletsLeft - was.palletsLeft,
        missing:
          roundPieces((sum.missing ?? 0) + is.missing - was.missing) ||
          undefined,
      };
    },
    {
      here: job.here,
      left: job.left,
      palletsHere: job.palletsHere,
      palletsLeft: job.palletsLeft,
      missing: job.missing,
    },
  );

/**
 * The day a job leaves. None (a page gets `null`): the customer has not said
 * when they need it, and it is kept for them until then.
 */
export type LeavesOn = IsoDate | null | undefined;

/**
 * Whether a job has to go by this day. One without a day never has to: text
 * and nothing do not compare, so every question about the day comes here.
 */
export const dueBy = (deliveryOn: LeavesOn, day: IsoDate) =>
  deliveryOn != null && deliveryOn <= day;

/** A job that was not all sent on its day, as sheets are counted. */
export const isLate = (
  job: { readonly status: "OPEN" | "CLOSED"; readonly deliveryOn?: LeavesOn },
  today: IsoDate,
) => job.status === "OPEN" && job.deliveryOn != null && job.deliveryOn < today;

/** The earliest day first. A job without a day leaves after all others. */
export const byLeaving = (a: LeavesOn, b: LeavesOn) =>
  Number(a == null) - Number(b == null) || (a ?? "").localeCompare(b ?? "");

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
