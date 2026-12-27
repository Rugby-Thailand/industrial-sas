import type { Doc } from "../../convex/_generated/dataModel";
import { DAILY_STAT_FIELDS } from "../../convex/model/finishedGoods/dailyHistory";
import { dayNumber } from "../../convex/model/hr/calendar";

interface Rows {
  readonly stockPackJobs: readonly Doc<"stockPackJobs">[];
  readonly finishedGoodsDailyStats: readonly Doc<"finishedGoodsDailyStats">[];
}
const FIELDS = DAILY_STAT_FIELDS.filter((field) => !/^pallets/.test(field));
const dates = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });
const days = (from: string, to: string) => dayNumber(to)! - dayNumber(from)!;

/**
 * What the days have to say of jobs on pallets, added up from the jobs as they
 * are: in on the day of the first pallet, shipped on the day the last one
 * left, on time or late by the date each had when it had all left. That is
 * the one thing a job does not say, so look after every change. For a world
 * without sheets.
 */
export function jobDays() {
  const dueOn = new Map<string, string>();
  return ({ stockPackJobs, finishedGoodsDailyStats }: Rows): string[] => {
    const wanted = new Map<string, number>();
    for (const job of stockPackJobs) {
      const gone = job.closedBecause === "ALL_LEFT";
      if (!gone) dueOn.delete(job._id);
      else if (!dueOn.has(job._id)) dueOn.set(job._id, job.deliveryOn);
      const add = (at: number, counts: object) => {
        for (const who of ["all", job.customerId])
          for (const [field, count] of Object.entries(counts)) {
            const key = `${dates.format(at)} ${who} ${field}`;
            wanted.set(key, (wanted.get(key) ?? 0) + Number(count));
          }
      };
      if (job.firstPackedAt === undefined) continue;
      add(job.firstPackedAt, { jobsIn: 1 });
      if (!gone) continue;
      const left = dates.format(job.lastLeftAt);
      const late = Math.max(0, days(dueOn.get(job._id)!, left));
      add(job.lastLeftAt!, {
        jobsShipped: 1,
        shippedOnTime: late ? 0 : 1,
        shippedLate: late ? 1 : 0,
        daysLateSum: late,
        daysInStockSum: days(dates.format(job.firstPackedAt), left),
      });
    }
    const shown = new Map(
      finishedGoodsDailyStats.flatMap((row) =>
        FIELDS.map((field): [string, number] => [
          `${row.businessDate} ${row.customerId ?? "all"} ${field}`,
          row[field],
        ]),
      ),
    );
    return [...new Set([...wanted.keys(), ...shown.keys()])].flatMap((key) =>
      (wanted.get(key) ?? 0) === (shown.get(key) ?? 0)
        ? []
        : [
            `${key}: ${wanted.get(key) ?? 0} by the jobs, ${shown.get(key) ?? 0} by the days`,
          ],
    );
  };
}
