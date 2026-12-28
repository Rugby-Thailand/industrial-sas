/**
 * When a job was first packed and when it last left, by the pieces and the
 * trucks that count now. People take things back in any order, so what the
 * job said before a change does not tell it.
 *
 * The time belongs to the pieces: it goes with them onto another pallet, and
 * the pallet keeps it (`jobsPackedAt`), so undoing brings the old one back.
 * Every line keeps both times while its pieces count, and an index finds the
 * first and the last of a job in one read, however many pallets it has. Lines
 * from before they kept them are looked up. Registers no functions.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { TenantIndexEquality, TenantIndexRange } from "../lib/tenantDb";
import { packedOf, type PalletPart } from "../model/stock/packJobs";
import { holding } from "../model/stock/palletParts";
import { jobLinesOf, type JobId, type PalletLine } from "./palletJobs";

type Pallet = Doc<"finishedGoodsPallets">;
type Dispatch = Doc<"stockDispatches">;
type Booking = Doc<"stockShipmentPallets">;

/** More trucks than one pallet is ever put on. */
const MOST_TRUCKS = 100;
/** So many lines without a time one change looks at, for all its jobs. */
const MOST_OLD_LINES = 1_000;

/** Pieces that were taken off, lost or undone are not packed any more. */
export const counts = ({ pieces, left }: Omit<PalletPart, "here">) =>
  packedOf({ here: pieces, left }) > 0;

/** When the pieces of this job on a pallet were packed. */
export const packedAtOf = (
  {
    packedAt,
    createdAt,
    jobsPackedAt = [],
  }: Pick<Pallet, "packedAt" | "createdAt" | "jobsPackedAt">,
  jobId: JobId,
) =>
  jobsPackedAt.find((one) => one.jobId === jobId)?.at ?? packedAt ?? createdAt;

/**
 * What a pallet says about its times once these jobs have pieces from `from`
 * on it. With pieces of the same job that count there, the first time stays.
 */
export function timesTogether(
  pallet: Pallet,
  lines: readonly PalletLine[],
  from: Pallet,
  jobIds: readonly JobId[],
): Pallet["jobsPackedAt"] {
  const times = new Map(
    pallet.jobsPackedAt?.map(({ jobId, at }) => [jobId, at]),
  );
  for (const jobId of jobIds) {
    const at = packedAtOf(from, jobId);
    const line = lines.find((one) => one.jobId === jobId);
    times.set(
      jobId,
      line && counts(line)
        ? Math.min(at, line.packedAt ?? packedAtOf(pallet, jobId))
        : at,
    );
  }
  return times.size
    ? [...times].map(([jobId, at]) => ({ jobId, at }))
    : undefined;
}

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

  /**
   * Lines without a time, the oldest first. The index leaves out those that
   * do not count, so only old ones use up what one change may read. One of
   * each kind is looked at whatever the other jobs of the change needed.
   */
  const old = async (
    index: string,
    equality: TenantIndexEquality,
    range?: TenantIndexRange,
  ) => {
    const { rows } = await db
      .byIndex<PalletLine>("stockPalletLines", index, equality, range)
      .upTo(Math.max(1, most));
    most -= rows.length;
    return rows;
  };
  const LEFT = { field: "left", lower: { value: 0, inclusive: false } };
  return {
    leftFrom,
    firstPacked: async (jobId: JobId) => {
      const index = "by_orgId_jobId_packedAt_here_left";
      const ofJob = { field: "jobId", value: jobId } as const;
      const first = await db
        .byIndex<PalletLine>("stockPalletLines", index, [ofJob], {
          field: "packedAt",
          lower: { value: 0, inclusive: true },
        })
        .first();
      const untold = [
        ofJob,
        { field: "packedAt", value: undefined, missing: true },
      ] as const;
      const [oldest] = [
        ...(await old(index, [...untold, { field: "here", value: true }])),
        ...(await old(
          index,
          [...untold, { field: "here", value: false }],
          LEFT,
        )),
      ].sort((a, b) => a._creationTime - b._creationTime);
      // Back then a line was made when its pallet was packed, so the oldest
      // one is of the pallet that was packed first.
      const pallet =
        oldest &&
        (await db.getX<Pallet>("finishedGoodsPallets", oldest.palletId));
      return firstOf([first?.packedAt, pallet && packedAtOf(pallet, jobId)]);
    },
    lastLeft: async (jobId: JobId) => {
      const index = "by_orgId_jobId_leftAt_left";
      const ofJob = { field: "jobId", value: jobId } as const;
      const [last] = await db
        .byIndex<PalletLine>("stockPalletLines", index, [ofJob])
        .take(1, "desc");
      const times = [last?.leftAt];
      for (const line of await old(
        index,
        [ofJob, { field: "leftAt", value: undefined, missing: true }],
        LEFT,
      ))
        times.push(await leftFrom(line));
      return lastOf(times);
    },
  };
}
export type JobTimes = ReturnType<typeof jobTimes>;
