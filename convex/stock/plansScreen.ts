/** What the page "Plan the trucks" shows. Registers no functions. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { palletsOf } from "../model/stock/packJobs";
import {
  biggerTruck,
  goingStops,
  palletsIn,
  withoutSome,
} from "../model/stock/truckPlan";
import type { TruckSize } from "../model/stock/trucks";
import { trucksOf } from "./dayChecksRules";
import { signedCustomerReader } from "./jobsReading";
import { loadOf } from "./loadsShared";
import {
  buildingsOf,
  countIn,
  lookAtPlan,
  openPlans,
  sizeOf,
  takesOf,
  weighed,
  type OpenPlan,
} from "./plansReading";
import { labelReader } from "./productsShared";
import { stockRules } from "./rules";

type Job = Doc<"stockPackJobs">;
type Warehouse = Id<"warehouses">;

const MAX_BUILDINGS = 50;
/** As many as the office sees on the Jobs page. */
const MAX_JOBS = 500;

export interface PlanScreenArgs {
  readonly warehouseId: Warehouse;
  /** From an address: it may be gone. */
  readonly shipmentId?: string | undefined;
}

/** Every truck that is planned, and one of them with its stops. */
export async function planScreen(
  ctx: TenantFunctionContext,
  { warehouseId, shipmentId }: PlanScreenArgs,
  today: IsoDate,
) {
  const [{ flow }, { sizes }, plans, buildings] = await Promise.all([
    stockRules(ctx, warehouseId),
    trucksOf(ctx, warehouseId),
    openPlans(ctx, warehouseId),
    ctx.tenantDb
      .byIndex<Doc<"storageBuildings">>(
        "storageBuildings",
        "by_orgId_warehouseId_status_code",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "status", value: "ACTIVE" },
        ],
      )
      .take(MAX_BUILDINGS),
  ]);
  const customer = signedCustomerReader(ctx);
  const plan = plans.find(({ _id }) => _id === shipmentId);
  // It left or was cancelled meanwhile: then the page says which.
  const over =
    shipmentId !== undefined && !plan
      ? await loadOf(ctx, { warehouseId, shipmentId })
      : null;
  return {
    plan: flow.plan,
    order: flow.order,
    /** Whether pallets are fetched to the door first. */
    fetch: flow.fetch !== "off",
    sizes,
    buildings: buildings.map(({ _id, name }) => ({ id: _id, name })),
    trucks: await Promise.all(
      plans.map(async (one) => {
        const stops = goingStops(one.stops);
        return {
          ...headOf(one, today),
          size: sizeOf(one, sizes),
          jobs: stops.reduce((sum, { jobs }) => sum + jobs.length, 0),
          customers: await Promise.all(
            stops.map(({ customerId }) => customer(customerId)),
          ),
          /** Jobs that left it, and nobody read that yet. */
          moved: unread(one).length,
        };
      }),
    ),
    truck: plan ? await planned(ctx, plan, plans, sizes, today) : null,
    over: over && { status: over.status, no: over.no ?? null },
    gone: shipmentId !== undefined && !plan,
  };
}

const headOf = (plan: OpenPlan, today: IsoDate) => ({
  id: plan._id,
  number: plan.number,
  no: plan.no ?? null,
  day: plan.leavesOn,
  late: plan.leavesOn < today,
  status: plan.status,
  buildingId: plan.buildingId,
});

const unread = ({ stops }: Pick<OpenPlan, "stops">) =>
  stops.flatMap(({ customerId, jobs }) =>
    jobs.flatMap(({ jobId, off }) =>
      off && !off.seen ? [{ customerId, jobId, why: off.why }] : [],
    ),
  );

async function planned(
  ctx: TenantFunctionContext,
  plan: OpenPlan,
  plans: readonly OpenPlan[],
  sizes: readonly TruckSize[],
  today: IsoDate,
) {
  const looked = await lookAtPlan(ctx, plan, plans, today);
  const buildings = await buildingsOf(ctx, looked);
  const { stops, jobs, now, count } = looked;
  const size = sizeOf(plan, sizes);
  const pallets = palletsIn(now);
  const weight = weighed(looked, now);
  const over = Math.max(0, pallets - size.pallets);
  const heavy =
    weight && size.kg !== undefined ? Math.max(0, weight.kg - size.kg) : 0;
  const customer = signedCustomerReader(ctx);
  const label = labelReader(ctx, plan.warehouseId);
  const fewer = over ? withoutSome(stops, size.pallets, count) : null;
  const left = fewer ? pallets - palletsIn(count(fewer)) : 0;
  return {
    ...headOf(plan, today),
    rev: plan.updatedAt,
    size,
    pallets,
    on: countIn(now, "on"),
    /** So many pallets, and so many kilos, do not fit. */
    over,
    heavy,
    weight,
    /** What stays when the last ones are left out. */
    fewer: fewer && left ? { pallets: left, stops: fewer.map(asSaved) } : null,
    bigger: over || heavy ? biggerTruck(sizes, size, pallets, weight) : null,
    stops: await Promise.all(
      now.map(async (stop, i) => ({
        customer: await customer(stop.customerId),
        pallets: stop.pallets,
        on: stop.on,
        jobs: await Promise.all(
          stop.jobs.map(async (tally, at) => {
            const { job } = jobs.get(tally.jobId)!;
            return {
              id: job._id,
              number: job.number,
              product: job.productId
                ? await label(job.productId)
                : { sku: "", name: job.productText ?? "—" },
              day: job.deliveryOn,
              late: job.deliveryOn < today,
              pallets: tally.pallets,
              most: tally.most,
              on: tally.on.length,
              /** Still to be packed. */
              coming: tally.coming,
              held: tally.held.length,
              /** Somebody has to bring them to the truck, or it goes there. */
              elsewhere: [...tally.on, ...tally.next, ...tally.held].filter(
                (id) => {
                  const building = buildings.get(id);
                  return building && building !== plan.buildingId;
                },
              ).length,
              /** Only so many of it. Null: all that is left. */
              fixed: stops[i]!.jobs[at]!.pallets ?? null,
            };
          }),
        ),
      })),
    ),
    moved: await Promise.all(
      unread(plan).map(async ({ customerId, jobId, why }) => {
        const job = await ctx.tenantDb.getX<Job>("stockPackJobs", jobId);
        return {
          id: jobId,
          number: job.number,
          customer: (await customer(customerId)).name,
          why,
          day: job.deliveryOn,
        };
      }),
    ),
  };
}

/** A stop as `plans.save` takes it. */
const asSaved = ({ customerId, jobs }: OpenPlan["stops"][number]) => ({
  customerId,
  jobs: jobs.map(({ jobId, pallets }) => ({
    jobId,
    ...(pallets === undefined ? {} : { pallets }),
  })),
});

/**
 * Open jobs that can go on this truck, the first to leave first. One that is
 * all on another truck says so.
 */
export async function jobsToPlan(
  ctx: TenantFunctionContext,
  { warehouseId, shipmentId }: PlanScreenArgs,
  today: IsoDate,
) {
  const [{ rows, truncated }, plans] = await Promise.all([
    ctx.tenantDb
      .byIndex<Job>("stockPackJobs", "by_orgId_warehouseId_status_deliveryOn", [
        { field: "warehouseId", value: warehouseId },
        { field: "status", value: "OPEN" },
      ])
      .upTo(MAX_JOBS),
    openPlans(ctx, warehouseId),
  ]);
  const own = plans.filter(({ _id }) => _id === shipmentId);
  const others = plans.filter(({ _id }) => _id !== shipmentId);
  const customer = signedCustomerReader(ctx);
  const label = labelReader(ctx, warehouseId);
  const jobs = await Promise.all(
    rows.map(async (job) => {
      const { due } = palletsOf(job);
      if (due <= 0 || takesOf(own, job._id).length) return [];
      const takes = takesOf(others, job._id);
      const free = takes.includes(undefined)
        ? 0
        : due - takes.reduce<number>((sum, n) => sum + (n ?? 0), 0);
      const other = others.find((plan) => takesOf([plan], job._id).length);
      return [
        {
          id: job._id,
          number: job.number,
          customer: await customer(job.customerId),
          product: job.productId
            ? await label(job.productId)
            : { sku: "", name: job.productText ?? "—" },
          day: job.deliveryOn,
          late: job.deliveryOn < today,
          pallets: Math.max(0, free),
          /** Packed and here, of all of them. */
          here: job.palletsHere,
          truck: other ? { no: other.no ?? null, day: other.leavesOn } : null,
        },
      ];
    }),
  );
  return { jobs: jobs.flat(), more: truncated };
}
