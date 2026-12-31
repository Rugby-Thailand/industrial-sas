/**
 * The office plans a truck: which jobs go on it, in which order it visits
 * their customers, when it leaves and how large it is. Every tap is saved by
 * itself and can be undone. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { created } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { palletsOf } from "../model/stock/packJobs";
import {
  followed,
  goingStops,
  MAX_PLAN_JOBS,
  MAX_STOPS,
  overPlanned,
  palletsIn,
} from "../model/stock/truckPlan";
import type { StockChange } from "./command";
import { trucksOf } from "./dayChecksRules";
import { dayOk } from "./jobs";
import { loadOf, type Load } from "./loadsShared";
import { hasNoDay, type JobId } from "./palletJobs";
import { nextNo, nextRev, numbersOn } from "./plansFollowing";
import {
  buildingsOf,
  lookAtPlan,
  MAX_PLANS,
  openPlans,
  takesOf,
  type LookedPlan,
  type OpenPlan,
  type Stop,
} from "./plansReading";
import { stockRules } from "./rules";
import {
  buildingOf,
  dayOf,
  MAX_PALLETS,
  nextNumbers,
  refused,
  rowOf,
  type StockRefusal,
} from "./shared";
import { bookingsOf } from "./shipmentsBooking";

type Job = Doc<"stockPackJobs">;
type Answer = Promise<StockRefusal | StockChange>;

export interface PlanSet {
  readonly leavesOn?: IsoDate | undefined;
  readonly sizeId?: string | undefined;
  readonly buildingId?: Id<"storageBuildings"> | undefined;
  /** All of them, in the order the truck visits them. */
  readonly stops?:
    | readonly {
        readonly customerId: Id<"customers">;
        readonly jobs: readonly {
          readonly jobId: JobId;
          readonly pallets?: number | undefined;
        }[];
      }[]
    | undefined;
}
export interface SavePlanArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
  /** Left out: a new truck. */
  readonly shipmentId?: Id<"stockShipments"> | undefined;
  /** The `rev` of the plan that was changed. */
  readonly rev?: number | undefined;
  readonly set: PlanSet;
}

/** A plan that can still be changed, or why not. */
async function planOf(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly shipmentId: Id<"stockShipments">;
    readonly rev?: number | undefined;
  },
): Promise<OpenPlan | StockRefusal> {
  const load = await loadOf(ctx, args);
  if (!load?.stops) return refused("LOAD_NOT_FOUND");
  const { number, status, stops } = load;
  if (status === "SENT") return refused("TRUCK_HAS_LEFT", { number });
  if (status === "CANCELLED") return refused("SHIPMENT_CANCELLED", { number });
  if (load.updatedAt !== args.rev)
    return refused("PLAN_CHANGED_MEANWHILE", { number });
  return { ...load, stops };
}

export async function savePlan(
  ctx: TenantFunctionContext,
  { warehouseId, buildingId, shipmentId, rev, set }: SavePlanArgs,
): Answer {
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.plan === "off") return refused("PLANNING_OFF");
  const was = shipmentId
    ? await planOf(ctx, { warehouseId, shipmentId, rev })
    : null;
  if (was && "written" in was) return was;
  const plans = await openPlans(ctx, warehouseId);
  if (!was && plans.length >= MAX_PLANS)
    return refused("TOO_MANY_PLANS", { most: MAX_PLANS });

  let standsIn = set.buildingId ?? was?.buildingId ?? buildingId;
  if (standsIn !== was?.buildingId) {
    if (!(await isOpen(ctx, warehouseId, standsIn)))
      return refused("BUILDING_NOT_FOUND");
    // The truck stands where it is being filled.
    if (was?.status === "LOADING")
      return refused("TRUCK_HAS_PALLETS", { number: was.number });
  }
  const today = dayOf(ctx);
  const leavesOn = set.leavesOn ?? was?.leavesOn ?? today;
  if (leavesOn !== was?.leavesOn) {
    if (!dayOk(ctx, leavesOn))
      return refused("DATE_INVALID", undefined, "leavesOn");
    if (leavesOn < today)
      return refused("DATE_IN_THE_PAST", undefined, "leavesOn");
  }
  const { sizes } = await trucksOf(ctx, warehouseId);
  const truck =
    set.sizeId === undefined
      ? (was?.truck ?? sizes[0]!)
      : [...sizes, ...(was?.truck ? [was.truck] : [])].find(
          ({ id }) => id === set.sizeId,
        );
  if (!truck) return refused("TRUCK_SIZE_GONE", undefined, "sizeId");

  const others = plans.filter(({ _id }) => _id !== was?._id);
  const given = set.stops
    ? await stopsSaved(ctx, { warehouseId, was, others, stops: set.stops })
    : (was?.stops ?? []);
  if ("written" in given) return given;
  if (!was && !given.length) return refused("NOTHING_CHOSEN");
  const stops =
    !was || leavesOn === was.leavesOn
      ? given
      : await onItsNewDay(ctx, { stops: given, leavesOn }, others);
  if (set.stops) {
    const looked = await lookAtPlan(ctx, { _id: was?._id, stops }, plans);
    const tooBig = await tooManyPallets(ctx, was, looked, plans);
    if (tooBig) return tooBig;
    // Nobody chose yet where a new truck stands.
    const most = was || set.buildingId ? null : await mostIn(ctx, looked);
    if (most && (await isOpen(ctx, warehouseId, most))) standsIn = most;
  }

  const fields = {
    leavesOn,
    buildingId: standsIn,
    truck,
    stops,
    hasStops: true as const,
  };
  if (!was) {
    const [number] = await nextNumbers(ctx, warehouseId, "SHIPMENT");
    const no = nextNo(await numbersOn(ctx, { warehouseId, leavesOn }));
    const made = created(ctx);
    const documentId = await ctx.tenantDb.insert("stockShipments", {
      warehouseId,
      ...fields,
      number: number!,
      no,
      status: "PLANNED",
      lines: [],
      ...made,
    });
    return {
      documentId,
      answer: { rev: made.updatedAt },
      event: planEvent("flows.truckPlanned", {
        buildingId: standsIn,
        number: number!,
        leavesOn,
        no,
      }),
    };
  }
  const what = set.stops
    ? sameStops(was.stops, stops)
      ? null
      : reordered(was.stops, stops)
        ? "ORDER"
        : "JOBS"
    : leavesOn !== was.leavesOn
      ? "DAY"
      : truck !== was.truck && truck.id !== was.truck?.id
        ? "SIZE"
        : standsIn !== was.buildingId
          ? "BUILDING"
          : null;
  // A tap on what is chosen already.
  if (!what) return { documentId: was._id, answer: { rev: was.updatedAt } };
  const no =
    leavesOn === was.leavesOn
      ? was.no
      : nextNo(await numbersOn(ctx, { warehouseId, leavesOn }, was._id));
  const next = nextRev(ctx, was);
  await ctx.tenantDb.patch("stockShipments", was._id, {
    ...fields,
    no,
    ...next,
  });
  return {
    documentId: was._id,
    answer: { rev: next.updatedAt },
    event: planEvent(
      "flows.truckPlanChanged",
      { buildingId: standsIn, number: was.number, leavesOn, no },
      { what },
    ),
  };
}

const planEvent = (
  key: string,
  {
    buildingId,
    number,
    leavesOn,
    no = 0,
  }: Pick<Load, "buildingId" | "number" | "leavesOn"> & {
    readonly no?: number | undefined;
  },
  more: Readonly<Record<string, string>> = {},
) => ({
  buildingId,
  kind: "PLANNED" as const,
  key,
  values: { number, day: leavesOn, no, ...more },
});

const jobsIn = (stops: readonly Stop[]) =>
  stops.flatMap(({ jobs }) =>
    jobs.map(({ jobId, pallets }) => [jobId, pallets]),
  );
const sameStops = (a: readonly Stop[], b: readonly Stop[]) =>
  JSON.stringify(jobsIn(a)) === JSON.stringify(jobsIn(b));
/** The same jobs with the same pallets, in another order. */
const reordered = (a: readonly Stop[], b: readonly Stop[]) =>
  JSON.stringify(jobsIn(goingStops(a)).sort()) ===
  JSON.stringify(jobsIn(b).sort());

/**
 * The stops as somebody saved them. What left the plan by itself is read by
 * then: the `rev` says that they saw it. So only what goes along is kept.
 */
async function stopsSaved(
  ctx: TenantFunctionContext,
  {
    warehouseId,
    was,
    others,
    stops,
  }: {
    readonly warehouseId: Id<"warehouses">;
    readonly was: OpenPlan | null;
    readonly others: readonly OpenPlan[];
    readonly stops: NonNullable<PlanSet["stops"]>;
  },
): Promise<readonly Stop[] | StockRefusal> {
  const going = stops.filter(({ jobs }) => jobs.length);
  const ids = going.flatMap(({ jobs }) => jobs.map(({ jobId }) => jobId));
  if (going.length > MAX_STOPS)
    return refused("TOO_MANY_STOPS", { most: MAX_STOPS }, "stops");
  if (ids.length > MAX_PLAN_JOBS)
    return refused("TOO_MANY_PLAN_JOBS", { most: MAX_PLAN_JOBS }, "stops");
  const twice =
    new Set(ids).size < ids.length ||
    new Set(going.map(({ customerId }) => customerId)).size < going.length;
  if (twice)
    return refused("PLAN_CHANGED_MEANWHILE", { number: was?.number ?? "" });
  const known = new Map(
    goingStops(was?.stops).flatMap(({ jobs }) =>
      jobs.map((job) => [job.jobId as string, job] as const),
    ),
  );
  const saved: Stop[] = [];
  for (const { customerId, jobs } of going) {
    const planned: Stop["jobs"][number][] = [];
    for (const { jobId, pallets } of jobs) {
      const job = await rowOf<Job>(ctx, "stockPackJobs", warehouseId, jobId);
      if (!job) return refused("JOB_NOT_FOUND");
      if (
        pallets !== undefined &&
        !(Number.isInteger(pallets) && pallets >= 1 && pallets <= MAX_PALLETS)
      )
        return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS }, "stops");
      const before = known.get(jobId);
      if (!before) {
        const { due } = palletsOf(job);
        if (job.status !== "OPEN" || due <= 0)
          return refused("JOB_CLOSED_FOR_PLAN", { job: job.number });
        // It is kept until the customer needs it: no truck is for it yet.
        if (job.deliveryOn === undefined) return hasNoDay(ctx, job, "stops");
      }
      if (job.customerId !== customerId)
        return refused("CHANGED_MEANWHILE", { pallet: job.number });
      if (before?.pallets !== pallets || !before) {
        const other = tookIt(job, pallets, others);
        if (other)
          return refused("JOB_ON_OTHER_TRUCK", {
            job: job.number,
            no: other.no ?? 0,
            day: other.leavesOn,
          });
      }
      planned.push({
        jobId,
        ...(pallets === undefined ? {} : { pallets }),
        day: before?.day ?? job.deliveryOn!,
      });
    }
    saved.push({ customerId, jobs: planned });
  }
  return saved;
}

/** The truck that already takes what this one would. */
function tookIt(
  job: Job,
  pallets: number | undefined,
  others: readonly OpenPlan[],
) {
  const { due } = palletsOf(job);
  return overPlanned([pallets, ...takesOf(others, job._id)], due)
    ? others.find((plan) => takesOf([plan], job._id).length)
    : undefined;
}

/**
 * The truck goes on another day. Its jobs go along with the day they have by
 * now, and a job that left because of its day is right again when that is the
 * truck's new one.
 */
async function onItsNewDay(
  ctx: TenantFunctionContext,
  plan: { readonly stops: readonly Stop[]; readonly leavesOn: IsoDate },
  others: readonly OpenPlan[],
): Promise<readonly Stop[]> {
  const jobs = new Map(
    await Promise.all(
      plan.stops
        .flatMap((stop) => stop.jobs)
        .map(
          async ({ jobId }) =>
            [
              jobId as string,
              await ctx.tenantDb.getX<Job>("stockPackJobs", jobId),
            ] as const,
        ),
    ),
  );
  const stops = plan.stops.map((stop) => ({
    ...stop,
    jobs: stop.jobs.map((job) =>
      job.off
        ? job
        : { ...job, day: jobs.get(job.jobId)!.deliveryOn ?? job.day },
    ),
  }));
  return (
    followed(
      { ...plan, stops },
      jobs,
      ({ jobId, pallets }) => !tookIt(jobs.get(jobId)!, pallets, others),
      Date.now(),
    )?.stops ?? stops
  );
}

/** One truck holds so many in the app, whatever its size is. */
async function tooManyPallets(
  ctx: TenantFunctionContext,
  was: OpenPlan | null,
  { now }: Pick<LookedPlan, "now">,
  plans: readonly OpenPlan[],
) {
  const pallets = palletsIn(now);
  if (pallets <= MAX_PALLETS) return null;
  // Fewer than before is always right, also when a job grew meanwhile.
  const before = was ? palletsIn((await lookAtPlan(ctx, was, plans)).now) : 0;
  return pallets > before
    ? refused("PLAN_TOO_BIG", { pallets, most: MAX_PALLETS }, "stops")
    : null;
}

const isOpen = async (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId: Id<"storageBuildings">,
) => (await buildingOf(ctx, { warehouseId, buildingId }))?.status === "ACTIVE";

/** The building where most of its pallets are. Null: none is packed yet. */
async function mostIn(ctx: TenantFunctionContext, looked: LookedPlan) {
  const count = new Map<Id<"storageBuildings">, number>();
  for (const id of (await buildingsOf(ctx, looked)).values())
    if (id) count.set(id, (count.get(id) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

interface OnPlan {
  readonly warehouseId: Id<"warehouses">;
  readonly shipmentId: Id<"stockShipments">;
  readonly rev: number;
}

/** The truck does not go. What is on it has to come off first. */
export async function cancelPlan(
  ctx: TenantFunctionContext,
  args: OnPlan,
): Answer {
  const plan = await planOf(ctx, args);
  if ("written" in plan) return plan;
  const { _id, number } = plan;
  if ((await bookingsOf(ctx, _id)).length)
    return refused("TRUCK_HAS_PALLETS", { number });
  await ctx.tenantDb.patch("stockShipments", _id, {
    status: "CANCELLED",
    ...nextRev(ctx, plan),
  });
  return {
    documentId: _id,
    event: planEvent("flows.truckPlanCancelled", plan),
  };
}

/** Somebody read which jobs left the plan. It is no change of the plan. */
export async function readPlan(
  ctx: TenantFunctionContext,
  args: Omit<OnPlan, "rev">,
): Answer {
  const load = await loadOf(ctx, args);
  if (!load?.stops) return refused("LOAD_NOT_FOUND");
  if (load.stops.some(({ jobs }) => jobs.some(({ off }) => off && !off.seen)))
    await ctx.tenantDb.patch("stockShipments", load._id, {
      stops: load.stops.map((stop) => ({
        ...stop,
        jobs: stop.jobs.map((job) =>
          job.off ? { ...job, off: { ...job.off, seen: true as const } } : job,
        ),
      })),
    });
  return { documentId: load._id };
}
