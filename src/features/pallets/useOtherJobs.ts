"use client";

import { useState } from "react";
import type { PackBay } from "@/lib/convex/stockApi";
import { MAX_JOBS } from "../../../convex/model/stock/palletParts";
import { roundPieces } from "../../../convex/model/stock/shipping";

type Match = PackBay["matches"][number];
interface Chosen {
  readonly id: string;
  readonly number: string;
  readonly pieces: number | null;
}

/**
 * The other jobs somebody put on the last pallet of this one, with the pieces
 * of each. `matches` is what the server lets stand on it at this moment.
 */
export function useOtherJobs(
  { job: { perPallet }, matches }: Pick<PackBay, "job" | "matches">,
  /** What is on it of the job itself. */
  own: number | null,
) {
  const [chosen, setChosen] = useState<readonly Chosen[]>([]);
  const jobs = chosen.map((one) => ({
    ...one,
    /** Null: somebody closed, changed or packed it meanwhile. */
    toMake: matches.find(({ id }) => id === one.id)?.toMake ?? null,
  }));
  const total = roundPieces(
    chosen.reduce((sum, { pieces }) => sum + (pieces ?? 0), own ?? 0),
  );
  const room = roundPieces(perPallet - total);
  return {
    jobs,
    total,
    /** Every one may go as it is. */
    ready: jobs.every(
      ({ pieces, toMake }) => pieces && toMake !== null && pieces <= toMake,
    ),
    /** What can still be put on it. Empty when it is full. */
    free:
      room > 0 && chosen.length < MAX_JOBS - 1
        ? matches.filter(({ id }) => chosen.every((one) => one.id !== id))
        : [],
    add: ({ id, number, toMake }: Match) =>
      setChosen([...chosen, { id, number, pieces: Math.min(toMake, room) }]),
    set: (id: string, pieces: number | null) =>
      setChosen(
        chosen.map((one) => (one.id === id ? { ...one, pieces } : one)),
      ),
    remove: (id: string) => setChosen(chosen.filter((one) => one.id !== id)),
    clear: () => setChosen([]),
  };
}
