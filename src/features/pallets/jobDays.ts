import type { PackJob } from "@/lib/convex/stockApi";
import { isLate } from "../../../convex/model/stock/packJobs";

export type DatedJob = Pick<PackJob, "status" | "deliveryOn">;
export interface JobDay<Job extends DatedJob> {
  readonly day: string;
  readonly late: boolean;
  readonly jobs: readonly Job[];
}

/** Jobs under the day they leave. They come sorted by that day. */
export function jobDays<Job extends DatedJob>(
  jobs: readonly Job[],
  today: string,
): readonly JobDay<Job>[] {
  const days = new Map<string, Job[]>();
  for (const job of jobs) {
    const known = days.get(job.deliveryOn);
    if (known) known.push(job);
    else days.set(job.deliveryOn, [job]);
  }
  return [...days].map(([day, its]) => ({
    day,
    late: isLate({ status: "OPEN", deliveryOn: day }, today),
    jobs: its,
  }));
}

/** All late days are one tab: what matters is that they are late. */
export const LATE = "late";
export const ALL = "all";
export const tabOf = (day: JobDay<DatedJob>) => (day.late ? LATE : day.day);
