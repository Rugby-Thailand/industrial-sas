/**
 * When a job was first packed and when it last left, by the pallets and the
 * trucks that count now. People take things back in any order, so what the
 * job said before a change does not tell it.
 *
 * Every line keeps both times while its pieces count, and an index finds the
 * first and the last of a job in one read, however many pallets it has. Lines
 * from before they kept them are looked up. Registers no functions.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { packedOf, type PalletPart } from "../model/stock/packJobs";
import { holding } from "../model/stock/palletParts";
import { jobLinesOf, type JobId, type PalletLine } from "./palletJobs";

type Pallet = Doc<"finishedGoodsPallets">;
type Dispatch = Doc<"stockDispatches">;
type Booking = Doc<"stockShipmentPallets">;

/** More trucks than one pallet is ever put on. */
const MOST_TRUCKS = 100;
/**
 * So many lines without a time one change looks at, for all its jobs. When
 * there are more, a job may keep the time that it had.
 */
const MOST_OLD_LINES = 1_000;

/** Pieces that were taken off, lost or undone are not packed any more. */
export const counts = ({ pieces, left }: Omit<PalletPart, "here">) =>
  packedOf({ here: pieces, left }) > 0;
export const packedAtOf = ({
  packedAt,
  createdAt,
}: Pick<Pallet, "packedAt" | "createdAt">) => packedAt ?? createdAt;

type Time = number | undefined;
const known = (times: readonly Time[]) =>
  times.filter((at) => at !== undefined);
export const firstOf = (times: readonly Time[]): Time =>
  known(times).length ? Math.min(...known(times)) : undefined;
const lastOf = (times: readonly Time[]): Time =>
  known(times).length ? Math.max(...known(times)) : undefined;

/** One pallet on a truck that is still out. */
interface Gone {
  readonly at: number;
  readonly jobs: readonly JobId[];
}

/**
 * Ask it only about what a change took away, after the lines are written.
 * Undefined: it could not be found. Jobs share pallets and pallets share
 * trucks, so one change reads each of them once.
 */
export function jobTimes(ctx: TenantFunctionContext) {
  const db = ctx.tenantDb;
  const sendings = new Map<string, readonly Dispatch[]>();
  const pallets = new Map<string, readonly Gone[]>();
  let most = MOST_OLD_LINES;

  const sendingsOf = async (shipmentId: string) => {
    const found =
      sendings.get(shipmentId) ??
      (await db
        .byIndex<Dispatch>("stockDispatches", "by_orgId_shipmentId", [
          { field: "shipmentId", value: shipmentId },
        ])
        .all(1_000));
    sendings.set(shipmentId, found);
    return found;
  };
  const goneFrom = async (palletId: string) => {
    // Without `jobs` on the paper all of it was of the pallet's first job.
    const [first] = await jobLinesOf(ctx, palletId);
    const bookings = await db
      .byIndex<Booking>("stockShipmentPallets", "by_orgId_palletId_active", [
        { field: "palletId", value: palletId },
        { field: "active", value: false },
      ])
      .take(MOST_TRUCKS, "desc");
    const gone: Gone[] = [];
    for (const id of new Set(bookings.map(({ shipmentId }) => shipmentId)))
      for (const sending of await sendingsOf(id)) {
        if (sending.undoneAt !== undefined || sending.transferId) continue;
        for (const { jobs, ...one } of sending.pallets)
          if (one.palletId === palletId)
            gone.push({
              at: sending.sentAt,
              jobs: jobs
                ? holding(jobs).map(({ jobId }) => jobId)
                : first
                  ? [first.jobId]
                  : [],
            });
      }
    return gone;
  };
  /** When pieces of its job last left from the pallet of this line. */
  const leftFrom = async ({ palletId, jobId }: PalletLine) => {
    const gone = pallets.get(palletId) ?? (await goneFrom(palletId));
    pallets.set(palletId, gone);
    return lastOf(
      gone.filter(({ jobs }) => jobs.includes(jobId)).map(({ at }) => at),
    );
  };

  /** Lines of a job that say no such time, the oldest first. */
  const without = async (jobId: JobId, field: "packedAt" | "leftAt") => {
    const { rows, truncated } = await db
      .byIndex<PalletLine>("stockPalletLines", `by_orgId_jobId_${field}`, [
        { field: "jobId", value: jobId },
        { field, value: undefined, missing: true },
      ])
      .upTo(most);
    most -= rows.length;
    return { rows, truncated };
  };
  return {
    leftFrom,
    firstPacked: async (jobId: JobId) => {
      const first = await db
        .byIndex<PalletLine>(
          "stockPalletLines",
          "by_orgId_jobId_packedAt",
          [{ field: "jobId", value: jobId }],
          { field: "packedAt", lower: { value: 0, inclusive: true } },
        )
        .first();
      // Back then a line was made when its pallet was packed, so the first
      // one that counts is of the pallet that was packed first.
      const { rows, truncated } = await without(jobId, "packedAt");
      const old = rows.find(counts);
      if (!old && truncated) return undefined;
      return firstOf([
        first?.packedAt,
        old &&
          packedAtOf(
            await db.getX<Pallet>("finishedGoodsPallets", old.palletId),
          ),
      ]);
    },
    lastLeft: async (jobId: JobId) => {
      const [last] = await db
        .byIndex<PalletLine>("stockPalletLines", "by_orgId_jobId_leftAt", [
          { field: "jobId", value: jobId },
        ])
        .take(1, "desc");
      const times = [last?.leftAt];
      for (const line of (await without(jobId, "leftAt")).rows)
        if (line.left) times.push(await leftFrom(line));
      return lastOf(times);
    },
  };
}
export type JobTimes = ReturnType<typeof jobTimes>;
