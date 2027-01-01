import type { Doc, TableNames } from "../../convex/_generated/dataModel";
import { DAILY_STAT_FIELDS } from "../../convex/model/finishedGoods/dailyHistory";
import { dayNumber } from "../../convex/model/hr/calendar";
import { roundPieces } from "../../convex/model/stock/shipping";
import { arrivedJobs } from "./arrivals-work";

type Rows = {
  readonly [
    Table in Extract<
      TableNames,
      | "stockPackJobs"
      | "stockPalletLines"
      | "finishedGoodsPallets"
      | "stockDispatches"
      | "finishedGoodsDailyStats"
      | "finishedGoodsJobScans"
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

/** When the pieces of a job on a pallet were packed. */
type PackedAt = (palletId: string, jobId: string) => number;

/**
 * The work on every job, by its pallets and its sendings that count now. What
 * the job and its lines say themselves is not asked, so that this sees when
 * they are wrong: a line only tells which pallet is of which job.
 */
function workOf(
  { stockPalletLines, finishedGoodsPallets, stockDispatches }: Rows,
  packedAt: PackedAt | undefined,
): ReadonlyMap<string, Work> {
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
    const counts = new Set<string>();
    // One that came back weeks later is here, but of no job.
    if (pallet.retiredAt === undefined && !pallet.noJob)
      for (const { jobId, pieces } of pallet.jobs ?? [
        { jobId: first.jobId, pieces: pallet.quantity },
      ]) {
        if (!pieces) continue;
        of(jobId).here += pieces;
        counts.add(jobId);
      }
    for (const sending of out)
      for (const row of sending.pallets) {
        if (row.palletId !== pallet._id) continue;
        // Only what the customer has of it, as far as anybody knows.
        for (const { jobId, pieces } of arrivedJobs(
          { stockPalletLines },
          row,
        )) {
          if (!pieces) continue;
          of(jobId).gone += pieces;
          of(jobId).out.push(sending);
          counts.add(jobId);
        }
      }
    for (const jobId of counts)
      of(jobId).packed.push(
        packedAt?.(pallet._id, jobId) ?? pallet.packedAt ?? pallet.createdAt,
      );
  }
  return all;
}

/**
 * What the days have to say of jobs. On pallets it is worked out from the
 * pallets and the sendings: in on the day of the first pallet, shipped on the
 * day the last one left, on time or late by the date the job had when that
 * truck left. No row says that date, so look after every change. Of the job
 * itself only what people type is used: how much, for whom and until when. A
 * paper sheet counts on the days it says itself, until it is a pallet.
 *
 * `packedAt`: for a world where pieces go from one pallet to another, and so
 * can be older than the pallet they are on.
 */
export function jobDays(packedAt?: PackedAt) {
  /** The date a job had when a truck was the last one of it at first. */
  const dueOn = new Map<string, string | undefined>();
  return (rows: Rows): string[] => {
    const wanted = new Map<string, number>();
    const adderFor =
      (customerId: string | undefined) => (date: string, counts: object) => {
        for (const who of ["all", ...(customerId ? [customerId] : [])])
          for (const [field, count] of Object.entries(counts)) {
            const key = `${date} ${who} ${field}`;
            wanted.set(key, (wanted.get(key) ?? 0) + Number(count));
          }
      };
    const shipped = (cameOn: string, leftOn: string, due?: string) => {
      const late = due ? Math.max(0, days(due, leftOn)) : 0;
      return {
        jobsShipped: 1,
        // Without a day it left, but nobody can say on time or late.
        shippedOnTime: late || !due ? 0 : 1,
        shippedLate: late ? 1 : 0,
        daysLateSum: late,
        daysInStockSum: days(cameOn, leftOn),
      };
    };
    for (const sheet of rows.finishedGoodsJobScans) {
      if (sheet.voided) continue;
      const add = adderFor(sheet.customerId);
      const cameOn = dates.format(sheet.createdAt);
      add(cameOn, { jobsIn: 1 });
      if (sheet.shippedAt === undefined) continue;
      const leftOn = dates.format(sheet.shippedAt);
      add(leftOn, shipped(cameOn, leftOn, sheet.deliveryOn!));
    }
    const works = workOf(rows, packedAt);
    for (const { _id, customerId, ordered, deliveryOn } of rows.stockPackJobs) {
      const work = works.get(_id);
      if (!work?.packed.length) continue;
      const add = adderFor(customerId);
      const packedOn = dates.format(Math.min(...work.packed));
      add(packedOn, { jobsIn: 1 });
      const [last] = work.out.sort((a, b) => b.sentAt - a.sentAt);
      if (!last) continue;
      const truck = `${_id} ${last._id}`;
      const due = dueOn.has(truck) ? dueOn.get(truck) : deliveryOn;
      dueOn.set(truck, due);
      if (roundPieces(work.gone) < ordered || work.here > 0) continue;
      const leftOn = dates.format(last.sentAt);
      add(leftOn, shipped(packedOn, leftOn, due));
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
