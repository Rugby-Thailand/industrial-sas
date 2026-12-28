/**
 * Plans follow their jobs. When the day of a job moves, when it goes to
 * another customer or nothing of it is left to send, it leaves its truck by
 * itself. When that is taken back it stands where it stood, unless somebody
 * planned it anew since. Every stock change and every undo ends here, after
 * `followJobs`. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { palletsOf } from "../model/stock/packJobs";
import {
  followed,
  goingStops,
  overPlanned,
  type OffReason,
} from "../model/stock/truckPlan";
import { fieldsBefore, fieldsChanged } from "../model/stock/undo";
import type { StockEvent } from "./command";
import type { Load } from "./loadsShared";
import { heldParts, type JobId } from "./palletJobs";
import {
  lookAtJob,
  openPlans,
  plansWith,
  takesOf,
  type OpenPlan,
  type Stop,
} from "./plansReading";
import { changesOf, type RecordedChange } from "./recorder";
import { bookingsOf } from "./shipmentsBooking";
import type { StoredRecord } from "./undoing";

type Job = Doc<"stockPackJobs">;
type Planned = Stop["jobs"][number];
type Warehouse = Id<"warehouses">;

/** An entry of the book about a plan that changed by itself. */
export interface PlanFollowed {
  readonly planId: Load["_id"];
  readonly event: StockEvent;
}

const LEFT = "flows.planJobOff";
const CAME_BACK = "flows.planJobBack";
/** Whether an entry of the book only says what a plan did by itself. */
export const isFollowed = ({ text }: Pick<Doc<"stockHistory">, "text">) =>
  text.key === LEFT || text.key === CAME_BACK;

/** The trucks with stops that a change wrote. */
export const plansAmong = (changes: readonly RecordedChange[]) =>
  changesOf<Load>(changes, "stockShipments").flatMap(({ after }) =>
    after.stops ? [after._id] : [],
  );

export async function followPlans(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  {
    jobIds,
    planIds = [],
  }: {
    /** Jobs whose day, customer or status changed. */
    readonly jobIds: Iterable<string>;
    /** Plans that came back: their jobs may have changed meanwhile. */
    readonly planIds?: readonly Load["_id"][];
  },
): Promise<readonly PlanFollowed[]> {
  const changed = new Set(jobIds);
  const back = new Set<string>(planIds);
  if (!changed.size && !back.size) return [];
  const plans = await openPlans(ctx, warehouseId);
  const jobs = new Map<string, Job>();
  /** Which jobs of a plan are looked at. */
  const looked = plans.map(({ _id, stops }) =>
    stops
      .flatMap((stop) => stop.jobs.map(({ jobId }) => jobId))
      .filter((id) => changed.has(id) || back.has(_id)),
  );
  for (const id of new Set(looked.flat()))
    jobs.set(id, await ctx.tenantDb.getX<Job>("stockPackJobs", id));
  const now = [...plans];
  const at = Date.now();
  const follow = (i: number, mayReturn: (job: Planned) => boolean) => {
    const own = new Map(looked[i]!.map((id) => [id as string, jobs.get(id)!]));
    const after = followed(now[i]!, own, mayReturn, at);
    if (after) now[i] = { ...now[i]!, stops: after.stops };
    return after;
  };
  // One truck may lose a job that another one gets back.
  const off = plans.map((_, i) => follow(i, () => false)?.off ?? []);
  const returned = plans.map(
    (plan, i) =>
      follow(
        i,
        ({ jobId, pallets }) =>
          !overPlanned(
            [
              pallets,
              ...takesOf(
                now.filter(({ _id }) => _id !== plan._id),
                jobId,
              ),
            ],
            palletsOf(jobs.get(jobId)!).due,
          ),
      )?.back ?? [],
  );
  const written: PlanFollowed[] = [];
  for (const [i, plan] of plans.entries()) {
    if (back.has(plan._id)) {
      const no = await stillFree(ctx, plan);
      now[i] = {
        ...now[i]!,
        stops: await onlyItsOwn(ctx, plan, now[i]!.stops, now),
        ...(no === undefined ? {} : { no }),
      };
    }
    const { stops, no } = now[i]!;
    if (stops === plan.stops && no === plan.no) continue;
    await ctx.tenantDb.patch("stockShipments", plan._id, {
      ...{ stops, no },
      ...nextRev(ctx, plan),
    });
    const say = (key: string, some: readonly JobId[], why?: OffReason) =>
      written.push({
        planId: plan._id,
        event: {
          buildingId: plan.buildingId,
          kind: "PLANNED",
          key,
          values: {
            number: plan.number,
            jobs: some.map((id) => jobs.get(id)!.number).join(", "),
            count: some.length,
            ...(why ? { why } : {}),
          },
        },
      });
    for (const why of new Set(off[i]!.map((one) => one.why)))
      say(
        LEFT,
        off[i]!.flatMap((one) => (one.why === why ? [one.jobId] : [])),
        why,
      );
    if (returned[i]!.length) say(CAME_BACK, returned[i]!);
  }
  return written;
}

/** Two changes in one millisecond still have two revisions. */
export const nextRev = (
  ctx: TenantFunctionContext,
  { updatedAt }: Pick<Load, "updatedAt">,
) => {
  const now = stamp(ctx);
  return { ...now, updatedAt: Math.max(now.updatedAt, updatedAt + 1) };
};

/**
 * A truck came back after the office planned what it had left behind on
 * another one. Then it only takes what is on it.
 */
async function onlyItsOwn(
  ctx: TenantFunctionContext,
  plan: OpenPlan,
  stops: readonly Stop[],
  plans: readonly OpenPlan[],
): Promise<readonly Stop[]> {
  const others = plans.filter(({ _id }) => _id !== plan._id);
  let changed = false;
  const next: Stop[] = [];
  for (const stop of stops) {
    const jobs: Stop["jobs"][number][] = [];
    for (const planned of stop.jobs) {
      const takes = takesOf(others, planned.jobId);
      if (planned.off || !takes.length) {
        jobs.push(planned);
        continue;
      }
      const { job, now } = await lookAtJob(ctx, planned.jobId, plan._id, plans);
      if (!overPlanned([planned.pallets, ...takes], palletsOf(job).due)) {
        jobs.push(planned);
        continue;
      }
      changed = true;
      const on = now.pallets.filter(({ state }) => state === "on").length;
      if (on) jobs.push({ ...planned, pallets: on });
    }
    if (jobs.length) next.push({ ...stop, jobs });
  }
  return changed ? next : stops;
}

/** Statuses in which "Truck 1" of a day is taken. */
const NUMBERED = ["PLANNED", "LOADING", "SENT"] as const;

/** The numbers that other trucks of this day have. */
export async function numbersOn(
  ctx: TenantFunctionContext,
  { warehouseId, leavesOn }: Pick<Load, "warehouseId" | "leavesOn">,
  except?: string,
) {
  const rows = await Promise.all(
    NUMBERED.map((status) => plansWith(ctx, warehouseId, status, leavesOn)),
  );
  return rows
    .flat()
    .flatMap(({ _id, no }) => (no === undefined || _id === except ? [] : [no]));
}
export const nextNo = (taken: readonly number[]) => Math.max(0, ...taken) + 1;

/** The number it has, or the next one when another truck got it since. */
async function stillFree(ctx: TenantFunctionContext, plan: OpenPlan) {
  const taken = await numbersOn(ctx, plan, plan._id);
  return plan.no !== undefined && taken.includes(plan.no)
    ? nextNo(taken)
    : plan.no;
}

/**
 * What was built on a change of a plan without touching the plan: its jobs
 * are on another truck by now, or pallets went on that would not be of this
 * truck any more. Null: nothing, so the change can be taken back.
 */
export async function plannedSince(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  records: readonly StoredRecord[],
): Promise<string | null> {
  for (const record of records) {
    if (record.table !== "stockShipments") continue;
    const now = await ctx.tenantDb.get<Load>("stockShipments", record.id);
    // One that left comes back as it is: `followPlans` makes room for it.
    if (!now?.stops || now.status === "SENT") continue;
    const on = await bookingsOf(ctx, now._id);
    if (record.was === "CREATED") {
      if (on.length) return now._id;
      continue;
    }
    const fields = fieldsChanged(record);
    if (!fields.includes("stops") && !fields.includes("status")) continue;
    const stops = goingStops({ ...now, ...fieldsBefore(record) }.stops);
    const has = new Set<JobId>(
      stops.flatMap(({ jobs }) => jobs.map(({ jobId }) => jobId)),
    );
    for (const { pallet } of on) {
      const parts = await heldParts(ctx, pallet);
      if (parts.length && !parts.some(({ jobId }) => has.has(jobId)))
        return now._id;
    }
    const others = (await openPlans(ctx, warehouseId)).filter(
      ({ _id }) => _id !== now._id,
    );
    for (const { jobs } of stops)
      for (const { jobId, pallets } of jobs) {
        const other = others.find(({ stops }) =>
          goingStops(stops).some((stop) =>
            stop.jobs.some((job) => job.jobId === jobId),
          ),
        );
        if (!other) continue;
        const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
        if (
          overPlanned([pallets, ...takesOf(others, jobId)], palletsOf(job).due)
        )
          return other._id;
      }
  }
  return null;
}
