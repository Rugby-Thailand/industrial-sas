/**
 * Trucks that the office planned: which are open, and how many pallets each
 * stop is right now. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { isExpired } from "../model/stock/leave";
import { palletsToMake } from "../model/stock/packJobs";
import {
  goingStops,
  tally,
  weightOf,
  type JobNow,
  type PalletNow,
  type PlannedStop,
  type Weight,
} from "../model/stock/truckPlan";
import type { TruckSize } from "../model/stock/trucks";
import { buildingWith } from "./handlingPallets";
import type { Load } from "./loadsShared";
import type { JobId, PalletLine } from "./palletJobs";
import { dayOf } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
type Warehouse = Id<"warehouses">;
export type Stop = PlannedStop<JobId, Id<"customers">>;
/** A plan that is being made has no record yet. */
export type Plan = Pick<Load, "leavesOn" | "truck"> & {
  readonly _id?: Load["_id"] | undefined;
  readonly stops: readonly Stop[];
};
export type OpenPlan = Omit<Load, "stops"> & {
  readonly stops: readonly Stop[];
};

/** More trucks than this are not planned at once: old ones are ended first. */
export const MAX_PLANS = 40;
/** Undoing can bring some back beside those. */
const MAX_READ = 100;
/** Pallets that are looked at one by one, of a whole plan and of one job. */
const MAX_LOOKED = 600;
const [LEAST_OF_JOB, MOST_OF_JOB] = [10, 100];

const withStops = (load: Load): OpenPlan[] =>
  load.stops ? [{ ...load, stops: load.stops }] : [];

/** The plans of one day, or of every day, with this status. */
export async function plansWith(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  status: Load["status"],
  day?: IsoDate,
) {
  const rows = await ctx.tenantDb
    .byIndex<Load>(
      "stockShipments",
      "by_orgId_warehouseId_hasStops_status_leavesOn",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "hasStops", value: true },
        { field: "status", value: status },
        ...(day === undefined ? [] : [{ field: "leavesOn", value: day }]),
      ],
    )
    .take(MAX_READ);
  return rows.flatMap(withStops);
}

/** Every plan that did not leave yet, the first to leave first. */
export async function openPlans(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
): Promise<OpenPlan[]> {
  const [planned, loading] = await Promise.all([
    plansWith(ctx, warehouseId, "PLANNED"),
    plansWith(ctx, warehouseId, "LOADING"),
  ]);
  return [...planned, ...loading].sort(
    (a, b) =>
      a.leavesOn.localeCompare(b.leavesOn) ||
      (a.no ?? 0) - (b.no ?? 0) ||
      a.createdAt - b.createdAt,
  );
}

/** What these plans take of a job. Undefined: all that is left of it. */
export const takesOf = (plans: readonly Pick<Plan, "stops">[], jobId: JobId) =>
  plans.flatMap(({ stops }) =>
    goingStops(stops).flatMap(({ jobs }) =>
      jobs.flatMap((job) => (job.jobId === jobId ? [job.pallets] : [])),
    ),
  );

/** A pallet as the plan `shipmentId` sees it. */
const stateFor = (
  { shipmentId, holdReason, expiresOn }: Pallet,
  own: Load["_id"] | undefined,
  today: IsoDate,
): PalletNow["state"] =>
  shipmentId !== undefined
    ? shipmentId === own
      ? "on"
      : "away"
    : holdReason !== undefined || isExpired({ expires: expiresOn }, today)
      ? "held"
      : "free";

export interface JobLooked {
  readonly job: Job;
  /** Those that are here, "pallet 1" first. */
  readonly pallets: readonly Pallet[];
  readonly now: JobNow;
}

/** One job, as far as the plan `own` can have it. */
export async function lookAtJob(
  ctx: TenantFunctionContext,
  jobId: JobId,
  own: Load["_id"] | undefined,
  /** Every open plan. */
  plans: readonly OpenPlan[],
  most = MOST_OF_JOB,
  today = dayOf(ctx),
): Promise<JobLooked> {
  const [job, lines] = await Promise.all([
    ctx.tenantDb.getX<Job>("stockPackJobs", jobId),
    ctx.tenantDb
      .byIndex<PalletLine>("stockPalletLines", "by_orgId_jobId_here_no", [
        { field: "jobId", value: jobId },
        { field: "here", value: true },
      ])
      .take(most),
  ]);
  const pallets = await Promise.all(
    lines.map(({ palletId }) =>
      ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", palletId),
    ),
  );
  let others = 0;
  for (const plan of plans) {
    if (plan._id === own) continue;
    for (const takes of takesOf([plan], jobId))
      if (takes !== undefined)
        others += Math.max(
          0,
          takes -
            pallets.filter(({ shipmentId }) => shipmentId === plan._id).length,
        );
  }
  return {
    job,
    pallets,
    now: {
      pallets: pallets.map((pallet) => ({
        id: pallet._id,
        state: stateFor(pallet, own, today),
      })),
      more: Math.max(0, job.palletsHere - pallets.length),
      toMake: job.status === "OPEN" ? palletsToMake(job) : 0,
      others,
    },
  };
}

/** A plan with what its jobs are now, and a way to count other stops of it. */
export async function lookAtPlan(
  ctx: TenantFunctionContext,
  plan: Pick<Plan, "_id" | "stops">,
  plans: readonly OpenPlan[],
  /** A page says which day it shows. */
  today = dayOf(ctx),
) {
  const stops = goingStops(plan.stops);
  const ids = stops.flatMap(({ jobs }) => jobs.map(({ jobId }) => jobId));
  const most = Math.min(
    MOST_OF_JOB,
    Math.max(LEAST_OF_JOB, Math.floor(MAX_LOOKED / Math.max(1, ids.length))),
  );
  const jobs = new Map<string, JobLooked>(
    await Promise.all(
      ids.map(
        async (id) =>
          [id, await lookAtJob(ctx, id, plan._id, plans, most, today)] as const,
      ),
    ),
  );
  const count = (some: readonly Stop[]) =>
    tally(some, (jobId) => jobs.get(jobId)!.now);
  return { stops, jobs, count, now: count(stops) };
}
export type LookedPlan = Awaited<ReturnType<typeof lookAtPlan>>;

/** In which building each pallet of these stops is. One on its way has none. */
export async function buildingsOf(
  ctx: TenantFunctionContext,
  { jobs, now }: Pick<LookedPlan, "jobs" | "now">,
): Promise<ReadonlyMap<string, Id<"storageBuildings"> | undefined>> {
  const pallets = new Map<string, Pallet>();
  for (const { jobId, on, next, held } of now.flatMap((stop) => stop.jobs))
    for (const pallet of jobs.get(jobId)!.pallets)
      if ([...on, ...next, ...held].includes(pallet._id))
        pallets.set(pallet._id, pallet);
  return new Map(
    await Promise.all(
      [...pallets].map(async ([id, pallet]) => {
        const placement = pallet.placementId
          ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
              "finishedGoodsPlacements",
              pallet.placementId,
            )
          : null;
        return [id, buildingWith({ pallet, placement })] as const;
      }),
    ),
  );
}

export const countIn = (
  stops: readonly Pick<LookedPlan["now"][number], "on" | "waiting">[],
  field: "on" | "waiting",
) => stops.reduce((sum, stop) => sum + stop[field], 0);

/** What its pallets weigh, as far as somebody weighed them. */
export function weighed(
  { jobs }: Pick<LookedPlan, "jobs">,
  now: LookedPlan["now"],
): Weight | null {
  const known = new Map<string, number | undefined>();
  let coming = 0;
  for (const stop of now)
    for (const job of stop.jobs) {
      coming += job.coming;
      const weights = new Map(
        jobs
          .get(job.jobId)!
          .pallets.map(({ _id, weightKg }) => [_id as string, weightKg]),
      );
      for (const id of [...job.on, ...job.next, ...job.held])
        known.set(id, weights.get(id));
    }
  return weightOf([
    ...known.values(),
    ...Array<undefined>(coming).fill(undefined),
  ]);
}

/** The size it was planned for. What Settings say about it now counts. */
export const sizeOf = (
  { truck }: Pick<Plan, "truck">,
  sizes: readonly TruckSize[],
): TruckSize => sizes.find(({ id }) => id === truck?.id) ?? truck ?? sizes[0]!;
