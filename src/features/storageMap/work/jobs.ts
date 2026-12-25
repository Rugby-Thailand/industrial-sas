"use client";

import { useDesk } from "../desk/DeskContext";
import { useWaiting } from "./useWaiting";
import { useWork } from "./useWork";
import { palletsOf, type BoardWork } from "./waiting";

/** The lists of "To do", by kind, in the order the work is usually done. */
const KIND_OF = {
  shipments: "ship",
  deliveries: "receive",
  coming: "receive",
  keptApart: "receive",
  unplaced: "put",
  unmeasured: "put",
  reserved: "put",
  moves: "move",
  counts: "count",
  due: "count",
  problems: "problems",
  onHold: "problems",
  missing: "problems",
  low: "order",
  expired: "dates",
  expiring: "dates",
  old: "dates",
} as const;
export type JobList = keyof typeof KIND_OF;
export const JOB_LISTS = Object.keys(KIND_OF) as readonly JobList[];
export const JOB_KINDS = [
  "ship",
  "receive",
  "put",
  "move",
  "count",
  "problems",
  "order",
  "dates",
] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export const kindOf = (list: JobList): JobKind => KIND_OF[list];

export type JobCounts = Readonly<Record<JobList, number>>;
/** How many jobs, of one kind or of all. */
export const jobsOf = (counts: JobCounts, kind?: JobKind) =>
  JOB_LISTS.reduce(
    (sum, list) =>
      kind === undefined || kind === KIND_OF[list] ? sum + counts[list] : sum,
    0,
  );

/**
 * Everything that waits, and how many jobs that is. The page and the number
 * on its tab read it here, so they cannot say something different.
 */
export function useJobs() {
  const { board, today } = useDesk();
  const work = useWork();
  const waiting = useWaiting();
  // Only asked for: somebody still has to order it. That is not due.
  const due = waiting.deliveries.items.filter(
    ({ status, expectedOn }) => status === "EXPECTED" && expectedOn <= today,
  );
  const { missing } = board.unplaced;
  const counts: JobCounts = {
    ...onTheMap(work),
    shipments: waiting.shipments.items.length,
    deliveries: due.length,
    coming: waiting.coming.items.length,
    keptApart: waiting.keptApart.items.length,
    moves: waiting.moves.items.length,
    counts: waiting.counts.items.length,
    problems: waiting.problems.items.length,
    low: waiting.low.items.length,
    missing: missing.length,
  };
  const lists = Object.values(waiting);
  /** Kinds with something that should have been done already. */
  const late: ReadonlySet<JobKind> = new Set([
    ...(waiting.shipments.items.some((one) => one.late)
      ? (["ship"] as const)
      : []),
    ...(due.some((one) => one.late) ? (["receive"] as const) : []),
    ...(work.expired.length ? (["dates"] as const) : []),
  ]);
  return {
    work,
    waiting,
    due,
    missing,
    counts,
    late,
    lists,
    /** Nothing is still coming in. */
    ready:
      !board.stock.loading &&
      !board.unplacedLoading &&
      lists.every(({ loading }) => !loading),
  };
}

const onTheMap = (work: BoardWork) => ({
  unplaced: palletsOf(work.unplaced),
  unmeasured: palletsOf(work.unmeasured),
  reserved: palletsOf(work.reserved),
  expired: work.expired.length,
  // One round, however many spots it has.
  due: work.due.length ? 1 : 0,
  expiring: work.expiring.length,
  onHold: work.onHold.length,
  old: work.old.length,
});
