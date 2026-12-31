import type { PackJob } from "@/lib/convex/stockApi";
import { byLeaving, isLate } from "../../../convex/model/stock/packJobs";

export type DatedJob = Pick<PackJob, "status" | "deliveryOn">;
export interface JobDay<Job extends DatedJob> {
  /** Null: no day yet. They are one group, after all days. */
  readonly day: string | null;
  readonly late: boolean;
  readonly jobs: readonly Job[];
}

/**
 * Jobs under the day they leave. They come sorted by that day, those without
 * one at the end.
 */
export function jobDays<Job extends DatedJob>(
  jobs: readonly Job[],
  today: string,
): readonly JobDay<Job>[] {
  const days = new Map<string | null, Job[]>();
  for (const job of jobs) {
    const known = days.get(job.deliveryOn);
    if (known) known.push(job);
    else days.set(job.deliveryOn, [job]);
  }
  return [...days].map(([day, its]) => ({
    day,
    late: isPast(day, today),
    jobs: its,
  }));
}

/** Before today. No day at all never is. */
export const isPast = (deliveryOn: string | null, today: string) =>
  isLate({ status: "OPEN", deliveryOn }, today);

/** All late days are one tab: what matters is that they are late. */
export const LATE = "late";
export const ALL = "all";
/** Those that nobody knows the day of yet. */
export const NO_DAY = "noDay";
export const tabOf = ({ day, late }: JobDay<DatedJob>) =>
  late ? LATE : (day ?? NO_DAY);
export const inOrder = (a: JobDay<DatedJob>, b: JobDay<DatedJob>) =>
  byLeaving(a.day, b.day);
