/**
 * The plan at the truck: which pallets go on it, in which order, and what the
 * loading page shows of it. Without the step "plan" a truck with stops is
 * filled like any other. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import type { Flow } from "../model/stock/flow";
import { palletsOf } from "../model/stock/packJobs";
import {
  goingStops,
  inTheWay,
  loadingOrder,
  overPlanned,
  palletsIn,
} from "../model/stock/truckPlan";
import type { FloorReader } from "./customerFloor";
import { signedCustomerReader } from "./jobsReading";
import type { Load } from "./loadsShared";
import { heldParts, ownerReader, type JobId, type Owner } from "./palletJobs";
import {
  countIn,
  lookAtPlan,
  openPlans,
  sizeOf,
  takesOf,
  weighed,
  type LookedPlan,
  type Stop,
} from "./plansReading";
import { trucksOf } from "./dayChecksRules";
import { stockRules } from "./rules";
import { refused, type StockRefusal } from "./shared";
import type { Booked } from "./shipmentsBooking";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
/** A truck that is loaded by its plan. */
type Planned = Load & { readonly stops: NonNullable<Load["stops"]> };

const isPlanned = (load: Load | null | undefined): load is Planned =>
  load?.stops !== undefined;

/** Which stop is a pallet for? -1: none of this truck. */
const stopOf = (stops: readonly Stop[], parts: readonly { jobId: JobId }[]) =>
  stops.findIndex(({ jobs }) =>
    jobs.some(({ jobId }) => parts.some((part) => part.jobId === jobId)),
  );

/**
 * Puts pallets on this plan one after the other, in thought. It answers with
 * the job that has all its pallets on the truck, or null: there is room.
 */
function counting(now: LookedPlan["now"]) {
  const goes = new Map<string, number>();
  const comes = (jobId: JobId) => goes.get(jobId) ?? 0;
  return (stop: number, parts: readonly { jobId: JobId }[]) => {
    const jobs = now[stop]!.jobs.filter(({ jobId }) =>
      parts.some((part) => part.jobId === jobId),
    );
    if (jobs.every((job) => job.on.length + comes(job.jobId) >= job.pallets))
      return jobs[0]!;
    for (const { jobId } of jobs) goes.set(jobId, comes(jobId) + 1);
    return null;
  };
}

const notThisTruck = async (
  ctx: TenantFunctionContext,
  { no = 0, number }: Load,
  pallet: Pallet,
): Promise<StockRefusal> => {
  const own = await ownerReader(ctx)(pallet);
  const customer = own && (await signedCustomerReader(ctx)(own.job.customerId));
  return refused("NOT_THIS_TRUCK", {
    pallet: pallet.code,
    ...{ number, no },
    customer: customer?.name ?? "",
    customerId: customer?.id ?? "",
  });
};

/** What the plans say about pallets that somebody puts on this truck. */
export interface PlanRules {
  /** Why this pallet does not go on. Those that may are counted. */
  readonly stays: (pallet: Pallet) => Promise<StockRefusal | null>;
  /** What somebody is asked about all that go on now. */
  readonly asks: (
    added: readonly Pallet[],
    anyway: readonly string[],
  ) => Promise<StockRefusal | null>;
  /** The office decided whose goods go together, and on which day. */
  readonly decided: boolean;
}
const NOTHING: PlanRules = {
  stays: async () => null,
  asks: async () => null,
  decided: false,
};

/**
 * The rules for `putOn`. A pallet that is on the truck already is not asked
 * about again.
 */
export async function planRules(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  /** The truck somebody chose, if any. */
  load: Load | undefined,
  booked: readonly Booked[],
): Promise<PlanRules | StockRefusal> {
  if (load?.stops && load.status === "CANCELLED")
    return refused("SHIPMENT_CANCELLED", { number: load.number });
  const { flow } = await stockRules(ctx, warehouseId);
  if (flow.plan === "off") return NOTHING;
  const on = new Set<string>(booked.map(({ pallet }) => pallet._id));
  if (isPlanned(load)) return onPlan(ctx, load, on, flow);
  return {
    ...NOTHING,
    stays: async ({ _id }) =>
      flow.plan === "must" && !on.has(_id) ? refused("PLAN_FIRST") : null,
    asks: (added, anyway) =>
      anyway.includes("ON_A_PLAN")
        ? Promise.resolve(null)
        : onAPlan(ctx, warehouseId, added, booked),
  };
}

function onPlan(
  ctx: TenantFunctionContext,
  load: Planned,
  on: ReadonlySet<string>,
  flow: Flow,
): PlanRules {
  const stops = goingStops(load.stops);
  // Only read when a pallet goes on that was not yet.
  let counts: ReturnType<typeof counting> | undefined;
  let read: Promise<Awaited<ReturnType<typeof lookAtPlan>>> | undefined;
  const look = () =>
    (read ??= openPlans(ctx, load.warehouseId).then((plans) =>
      lookAtPlan(ctx, load, plans),
    ));
  return {
    decided: true,
    stays: async (pallet) => {
      if (on.has(pallet._id)) return null;
      const parts = await heldParts(ctx, pallet);
      const at = stopOf(stops, parts);
      if (at < 0) return notThisTruck(ctx, load, pallet);
      const { now } = await look();
      const full = (counts ??= counting(now))(at, parts);
      if (!full) return null;
      const { number } = await ctx.tenantDb.getX<Job>(
        "stockPackJobs",
        full.jobId,
      );
      return refused("JOB_IS_ON", {
        pallet: pallet.code,
        job: number,
        pallets: full.pallets,
      });
    },
    asks: async (added, anyway) => {
      const must = flow.order === "must";
      if (
        !added.length ||
        flow.order === "off" ||
        (!must && anyway.includes("TOO_EARLY"))
      )
        return null;
      const { now } = await look();
      const at = await Promise.all(
        added.map(async (pallet) =>
          stopOf(stops, await heldParts(ctx, pallet)),
        ),
      );
      // Those that go on with the same tap are not missing any more.
      const left = now.map(({ waiting }, i) => ({
        waiting: Math.max(0, waiting - at.filter((stop) => stop === i).length),
      }));
      const first = at.findIndex((stop) => inTheWay(left, stop) > 0);
      if (first < 0) return null;
      const stop = at[first]!;
      const customer = signedCustomerReader(ctx);
      const [last] = loadingOrder(stops.filter((_, i) => left[i]!.waiting > 0));
      const [mine, before] = await Promise.all([
        customer(stops[stop]!.customerId),
        customer(last!.customerId),
      ]);
      return refused("TOO_EARLY", {
        pallet: added[first]!.code,
        customer: mine.name,
        customerId: mine.id,
        stop: stop + 1,
        /** The one whose pallets go in now. */
        other: before.name,
        otherId: before.id,
        pallets: inTheWay(left, stop),
        must: Number(must),
      });
    },
  };
}

/** Is another truck waiting for one of these? Then somebody is asked once. */
async function onAPlan(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  added: readonly Pallet[],
  booked: readonly Booked[],
): Promise<StockRefusal | null> {
  const plans = added.length ? await openPlans(ctx, warehouseId) : [];
  if (!plans.length) return null;
  const goes = new Map<string, number>();
  const count = (parts: readonly { jobId: JobId }[]) => {
    for (const { jobId } of parts) goes.set(jobId, (goes.get(jobId) ?? 0) + 1);
  };
  for (const { pallet } of booked) count(await heldParts(ctx, pallet));
  for (const pallet of added) {
    const parts = await heldParts(ctx, pallet);
    count(parts);
    for (const { jobId } of parts) {
      const takes = takesOf(plans, jobId);
      if (!takes.length) continue;
      const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
      const { due } = palletsOf(job);
      if (
        !takes.includes(undefined) &&
        !overPlanned([...takes, goes.get(jobId)], due)
      )
        continue;
      const plan = plans.find((one) => takesOf([one], jobId).length)!;
      return refused("ON_A_PLAN", {
        pallet: pallet.code,
        job: job.number,
        no: plan.no ?? 0,
        day: plan.leavesOn,
      });
    }
  }
  return null;
}

/**
 * A pallet is on a truck whose plan has nothing of it any more: its job moved
 * to another day, or the office took it off. The truck waits until it is off.
 */
export async function offThePlan(
  ctx: TenantFunctionContext,
  load: Load,
  flow: Flow,
  leaving: readonly Booked[],
): Promise<StockRefusal | null> {
  if (!isPlanned(load) || flow.plan === "off") return null;
  const stops = goingStops(load.stops);
  for (const { pallet } of leaving)
    if (stopOf(stops, await heldParts(ctx, pallet)) < 0)
      return notThisTruck(ctx, load, pallet);
  return null;
}

/** The sendings of a truck, in the order in which it visits its customers. */
export function byStop<T extends { readonly to?: Load["to"] }>(
  { stops }: Pick<Load, "stops">,
  sendings: readonly T[],
): readonly T[] {
  if (!stops) return sendings;
  const order = goingStops(stops).map(({ customerId }) => customerId);
  const at = ({ to }: T) => {
    const stop = order.findIndex(
      (id) => to?.kind === "CUSTOMER" && to.customerId === id,
    );
    return stop < 0 ? order.length : stop;
  };
  return [...sendings].sort((a, b) => at(a) - at(b));
}

/**
 * What the loading page shows of a planned truck: its pallets instead of all
 * that are here. Null: it is filled without a plan.
 */
export async function planShown(
  ctx: TenantFunctionContext,
  load: Load | null,
  flow: Flow,
  today: IsoDate,
) {
  if (!isPlanned(load) || flow.plan === "off" || load.status === "CANCELLED")
    return null;
  const plans =
    load.status === "SENT" ? [] : await openPlans(ctx, load.warehouseId);
  const [looked, { sizes }] = await Promise.all([
    lookAtPlan(ctx, load, plans, today),
    trucksOf(ctx, load.warehouseId),
  ]);
  const { stops, jobs, now } = looked;
  const palletsById = new Map(
    [...jobs.values()].flatMap(({ pallets }) =>
      pallets.map((pallet) => [pallet._id as string, pallet] as const),
    ),
  );
  /** Each once, those of the last stop first. */
  const wanted = [
    ...new Set(
      loadingOrder(now).flatMap((stop) =>
        stop.jobs.flatMap(({ on, next, held }) => [...on, ...next, ...held]),
      ),
    ),
  ];
  const customer = signedCustomerReader(ctx);
  const partsOf = (owner: Owner | null) =>
    (owner?.all ?? []).map(({ job }) => ({ jobId: job._id }));
  const ofPlan = (owner: Owner | null) => stopOf(stops, partsOf(owner));
  return {
    pallets: wanted.map((id) => palletsById.get(id)!),
    /** All of its jobs that are here, also those that the plan leaves. */
    ofJobs: [...palletsById.values()],
    /** There are more of them than anybody looked at. */
    more: [...jobs.values()].some((job) => job.now.more),
    /** Whether pallets that go on one after the other still have room. */
    counting: () => {
      const full = counting(now);
      return (owner: Owner | null) => {
        const stop = ofPlan(owner);
        return stop >= 0 && !full(stop, partsOf(owner));
      };
    },
    isOff: (owner: Owner | null) => ofPlan(owner) < 0,
    /** The rows of the page, the stop that goes in first on top. */
    rows: async <View>(
      items: readonly { readonly owner: Owner | null; readonly view: View }[],
      floor: FloorReader,
    ) =>
      Promise.all(
        loadingOrder(now.map((stop, i) => ({ ...stop, i }))).map(
          async ({ customerId, pallets, i }) => {
            const own = items.filter(({ owner }) => ofPlan(owner) === i);
            const days = stops[i]!.jobs.flatMap(
              ({ jobId }) => jobs.get(jobId)!.job.deliveryOn ?? [],
            ).sort();
            const [day = null] = days;
            return {
              key: `stop:${customerId}`,
              customer: await customer(customerId),
              day,
              late: day !== null && day < today,
              scans: await floor.scans(customerId),
              pallets: own.map(({ view }) => view),
              /** Where the truck stops for it: 1 is the first. */
              stop: i + 1,
              /** Not here yet, or not packed. */
              coming: Math.max(0, pallets - own.length),
            };
          },
        ),
      ),
    view: {
      no: load.no ?? null,
      day: load.leavesOn,
      late: load.leavesOn < today,
      size: sizeOf(load, sizes),
      order: flow.order,
      pallets: palletsIn(now),
      on: countIn(now, "on"),
      weight: weighed(looked, now),
      stops: await Promise.all(
        now.map(async ({ customerId, pallets, on, waiting }) => ({
          customer: await customer(customerId),
          ...{ pallets, on, waiting },
        })),
      ),
    },
  };
}
export type PlanShown = NonNullable<Awaited<ReturnType<typeof planShown>>>;
