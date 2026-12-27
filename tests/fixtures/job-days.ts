import type { Doc, TableNames } from "../../convex/_generated/dataModel";
import { DAILY_STAT_FIELDS } from "../../convex/model/finishedGoods/dailyHistory";
import { dayNumber } from "../../convex/model/hr/calendar";
import { roundPieces } from "../../convex/model/stock/shipping";

type Rows = {
  readonly [
    Table in Extract<
      TableNames,
      | "stockPackJobs"
      | "stockPalletLines"
      | "finishedGoodsPallets"
      | "stockDispatches"
      | "finishedGoodsDailyStats"
    >
  ]: readonly Doc<Table>[];
};
const FIELDS = DAILY_STAT_FIELDS.filter((field) => !/^pallets/.test(field));
const dates = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });
const days = (from: string, to: string) => dayNumber(to)! - dayNumber(from)!;

/** What the pallets and the trucks say of one job. */
interface Work {
  here: number;
  gone: number;
  /** When the pallets that are here or left were packed. */
  readonly packed: number[];
  /** The delivery notes with some of it that nobody took back. */
  readonly out: Doc<"stockDispatches">[];
}

/**
 * The work on every job, by its pallets and its sendings that count now. What
 * the job and its lines say themselves is not asked, so that this sees when
 * they are wrong: a line only tells which pallet is of which job.
 */
function workOf({
  stockPalletLines,
  finishedGoodsPallets,
  stockDispatches,
}: Rows): ReadonlyMap<string, Work> {
  const all = new Map<string, Work>();
  const of = (jobId: string) => {
    const work = all.get(jobId) ?? { here: 0, gone: 0, packed: [], out: [] };
    all.set(jobId, work);
    return work;
  };
  const out = stockDispatches.filter(
    ({ transferId, undoneAt }) => !transferId && undoneAt === undefined,
  );
  for (const pallet of finishedGoodsPallets) {
    // Without `jobs` all of it is of the job that it was packed for.
    const first = stockPalletLines.find((row) => row.palletId === pallet._id);
    if (!first) continue;
    const partsOf = (row: {
      readonly jobs?: Doc<"finishedGoodsPallets">["jobs"];
      readonly pieces: number;
    }) =>
      (row.jobs ?? [{ jobId: first.jobId, pieces: row.pieces }]).filter(
        ({ pieces }) => pieces > 0,
      );
    const counts = new Set<string>();
    if (pallet.retiredAt === undefined)
      for (const { jobId, pieces } of partsOf({
        ...(pallet.jobs ? { jobs: pallet.jobs } : {}),
        pieces: pallet.quantity,
      })) {
        of(jobId).here += pieces;
        counts.add(jobId);
      }
    for (const sending of out)
      for (const row of sending.pallets) {
        if (row.palletId !== pallet._id) continue;
        for (const { jobId, pieces } of partsOf(row)) {
          of(jobId).gone += pieces;
          of(jobId).out.push(sending);
          counts.add(jobId);
        }
      }
    for (const jobId of counts)
      of(jobId).packed.push(pallet.packedAt ?? pallet.createdAt);
  }
  return all;
}

/**
 * What the days have to say of jobs on pallets, worked out from the pallets
 * and the sendings: in on the day of the first pallet, shipped on the day the
 * last one left, on time or late by the date the job had when that truck
 * left. No row says that date, so look after every change. Of the job itself
 * only what people type is used: how much, for whom and until when. For a
 * world without sheets.
 */
export function jobDays() {
  /** The date a job had when a truck was the last one of it at first. */
  const dueOn = new Map<string, string>();
  return (rows: Rows): string[] => {
    const wanted = new Map<string, number>();
    const works = workOf(rows);
    for (const { _id, customerId, ordered, deliveryOn } of rows.stockPackJobs) {
      const work = works.get(_id);
      if (!work?.packed.length) continue;
      const add = (date: string, counts: object) => {
        for (const who of ["all", customerId])
          for (const [field, count] of Object.entries(counts)) {
            const key = `${date} ${who} ${field}`;
            wanted.set(key, (wanted.get(key) ?? 0) + Number(count));
          }
      };
      const packedOn = dates.format(Math.min(...work.packed));
      add(packedOn, { jobsIn: 1 });
      const [last] = work.out.sort((a, b) => b.sentAt - a.sentAt);
      if (!last) continue;
      const truck = `${_id} ${last._id}`;
      const due = dueOn.get(truck) ?? deliveryOn;
      dueOn.set(truck, due);
      if (roundPieces(work.gone) < ordered || work.here > 0) continue;
      const leftOn = dates.format(last.sentAt);
      const late = Math.max(0, days(due, leftOn));
      add(leftOn, {
        jobsShipped: 1,
        shippedOnTime: late ? 0 : 1,
        shippedLate: late ? 1 : 0,
        daysLateSum: late,
        daysInStockSum: days(packedOn, leftOn),
      });
    }
    const shown = new Map(
      rows.finishedGoodsDailyStats.flatMap((row) =>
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
            `${key}: ${wanted.get(key) ?? 0} by the pallets, ${shown.get(key) ?? 0} by the days`,
          ],
    );
  };
}
