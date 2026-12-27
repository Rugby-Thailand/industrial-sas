/**
 * What arrived at the customer. A truck leaves with one sending for each of
 * them, and somebody says of each what the customer got: all of it with one
 * tap, or fewer pieces, or that a pallet comes back on the truck. It is kept
 * on the sending, so a pallet that leaves twice has two of them.
 */
import type { CustomerFloor } from "../customers/floor";
import type { StepState } from "./flow";
import { holding, partsWithout, type JobPart } from "./palletParts";
import { roundPieces } from "./shipping";

/** A sending that can be confirmed only waits in the list for these days. */
export const OFFERED_DAYS = 3;

/** How the book calls it. */
export const ARRIVED = "flows.atCustomer";
export const ARRIVED_SHORT = "flows.atCustomerShort";
export const isArrival = (key: string) =>
  key === ARRIVED || key === ARRIVED_SHORT;

/** Whether somebody has to say what arrived there, can, or is not asked. */
export const arrivalFor = (
  rule: StepState,
  customer: { readonly floor?: CustomerFloor | undefined } | null,
): StepState => (customer?.floor?.arrive ? "must" : rule);

/** One pallet of a sending, as far as it matters here. */
export interface SentPallet<J extends string = string> {
  readonly palletId: string;
  readonly pieces: number;
  readonly jobs?: readonly JobPart<J>[] | undefined;
  readonly short?:
    | {
        readonly pieces: number;
        readonly jobs?: readonly JobPart<J>[] | undefined;
        readonly back?: { readonly palletId: string } | undefined;
      }
    | undefined;
}

/** The pieces the customer got, as far as anybody knows. */
export const arrivedOf = ({ pieces, short }: SentPallet) =>
  roundPieces(pieces - (short?.pieces ?? 0));
/** Pieces that nobody knows where they are. */
export const missingOf = ({ short }: SentPallet) =>
  short && !short.back ? short.pieces : 0;
/** Pieces that came back on the truck. */
export const backOf = ({ short }: SentPallet) =>
  short?.back ? short.pieces : 0;

/**
 * The jobs whose pieces the customer has. Without `jobs` on the paper all of
 * it was of one job, `first`.
 */
export function jobsArrived<J extends string>(
  sent: SentPallet<J>,
  first: J | undefined,
): readonly J[] {
  if (sent.jobs)
    return holding(partsWithout(sent.jobs, sent.short?.jobs ?? [])).map(
      ({ jobId }) => jobId,
    );
  return first && arrivedOf(sent) > 0 ? [first] : [];
}

/** How many pieces of a job left more or fewer, and how many are missing. */
export interface ArrivalChange<J extends string = string> {
  readonly palletId: string;
  readonly jobId: J;
  readonly left: number;
  readonly missing: number;
}

/**
 * What a sending says of the jobs' pieces now, against what it said before.
 * A pallet that came back whole is in stock again under its own number, and
 * says itself that its pieces did not leave.
 */
export function arrivalChanges<J extends string>(
  before: readonly SentPallet<J>[],
  after: readonly SentPallet<J>[],
): ArrivalChange<J>[] {
  const sums = new Map<string, ArrivalChange<J>>();
  const add = (pallets: readonly SentPallet<J>[], sign: 1 | -1) => {
    for (const { palletId, short } of pallets) {
      if (!short || short.back?.palletId === palletId) continue;
      for (const { jobId, pieces } of holding(short.jobs ?? [])) {
        const key = `${palletId} ${jobId}`;
        const sum = sums.get(key);
        sums.set(key, {
          palletId,
          jobId,
          left: roundPieces((sum?.left ?? 0) - sign * pieces),
          missing: roundPieces(
            (sum?.missing ?? 0) + (short.back ? 0 : sign * pieces),
          ),
        });
      }
    }
  };
  add(before, -1);
  add(after, 1);
  return [...sums.values()].filter(({ left, missing }) => left || missing);
}
