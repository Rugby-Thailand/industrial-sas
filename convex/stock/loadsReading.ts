/**
 * What the pages about trucks read: what can go on one, which are being filled
 * now, and what became of one that left. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { palletJobsByDay } from "../lib/palletJobs";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import type { IsoDate } from "../model/hr/calendar";
import { nextSignOf, type NextSign } from "../model/stock/nextSigns";
import { byLeaving, dueBy, toMakeOf } from "../model/stock/packJobs";
import { roundPieces } from "../model/stock/shipping";
import { goingStops, isTruck } from "../model/stock/truckPlan";
import { arrivalView } from "./arrivalsReading";
import { floorReader, type FloorReader } from "./customerFloor";
import { palletState } from "./handlingPages";
import { buildingWith } from "./handlingPallets";
import { signedCustomerReader } from "./jobsReading";
import { fillingSince, goesOn, loadOf, type Load } from "./loadsShared";
import {
  jobLinesOf,
  ownerReader,
  sharesOf,
  type JobId,
  type Owner,
} from "./palletJobs";
import { peopleReader } from "./people";
import { placeIdOf } from "./places";
import { planShown, type PlanShown } from "./plansLoading";
import { plansWith } from "./plansReading";
import { buildingReader, labelReader } from "./productsShared";
import { placeCodeReader } from "./reportsStock";
import { stockRules } from "./rules";
import { trucksOf } from "./dayChecksRules";
import { buildingOf, dayOf } from "./shared";
import { bookingsOf, mustComeOff, type Booked } from "./shipmentsBooking";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
type Dispatch = Doc<"stockDispatches">;
type Placement = Doc<"finishedGoodsPlacements">;
type Warehouse = Id<"warehouses">;
type Building = Id<"storageBuildings">;

const MAX_JOBS = 500;
/** Each costs a few reads more. A pallet after these can still be scanned. */
const MAX_LISTED = 400;
/** Of so many it is read in which building they are. */
const MAX_LOOKED = 1_000;
const AT_ONCE = 100;
const MAX_BUILDINGS = 50;
const MAX_TRUCKS = 30;
/** One read takes at most a hundred, and one more is read than is listed. */
const MAX_LEFT = 99;

/**
 * Open jobs that have pallets here, the first to leave first. Those without a
 * day are kept here, so they are not among what can go.
 */
export async function jobsHere(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
) {
  const { rows, truncated } = await palletJobsByDay(
    ctx.tenantDb,
    warehouseId,
  ).upTo(MAX_JOBS);
  return { jobs: rows.filter(({ palletsHere }) => palletsHere > 0), truncated };
}

/** A pallet, whose it is and where it is. */
interface Listed {
  readonly pallet: Pallet;
  readonly owner: Owner | null;
  readonly placement: Placement | null;
  /** Where it stands or waits, or has a spot kept for it. */
  readonly buildingId: Building | undefined;
}

async function whereIs(
  ctx: TenantFunctionContext,
  { pallet, owner }: Pick<Listed, "pallet" | "owner">,
): Promise<Listed> {
  const placement = pallet.placementId
    ? await ctx.tenantDb.get<Placement>(
        "finishedGoodsPlacements",
        pallet.placementId,
      )
    : null;
  return {
    ...{ pallet, owner, placement },
    buildingId: buildingWith({ pallet, placement }),
  };
}

/** The pallets of one job that are in stock, with where they are. */
async function palletsOf(
  ctx: TenantFunctionContext,
  job: Job,
  owner: ReturnType<typeof ownerReader>,
) {
  const { rows, truncated } = await linesHere(ctx, job);
  const pallets = await Promise.all(
    rows.map(async ({ palletId, no, pieces }) => {
      const pallet = await ctx.tenantDb.getX<Pallet>(
        "finishedGoodsPallets",
        palletId,
      );
      const share = { job, no, pieces };
      return whereIs(ctx, {
        pallet,
        // Only one that jobs share has to be asked whose it is.
        owner: pallet.jobs
          ? await owner(pallet)
          : { ...share, all: [share], day: job.deliveryOn ?? null },
      });
    }),
  );
  return { pallets, truncated };
}
const linesHere = (ctx: TenantFunctionContext, { _id }: Job) =>
  ctx.tenantDb
    .byIndex<Doc<"stockPalletLines">>(
      "stockPalletLines",
      "by_orgId_jobId_here_no",
      [
        { field: "jobId", value: _id },
        { field: "here", value: true },
      ],
    )
    .upTo(MAX_LISTED);

/**
 * The pallets of these jobs in each of these buildings, job by job. It reads
 * on until every building has a full list: what is due first in one of them
 * takes no room from another.
 */
export async function palletsOfJobs(
  ctx: TenantFunctionContext,
  jobs: readonly Job[],
  buildingIds: readonly Building[],
) {
  const here = new Map(buildingIds.map((id) => [id, [] as Listed[]]));
  const owner = ownerReader(ctx);
  /** One that jobs share is listed once, with the job that is due first. */
  const seen = new Set<string>();
  let next = 0;
  let looked = 0;
  let cut = false;
  while (
    next < jobs.length &&
    looked < MAX_LOOKED &&
    [...here.values()].some(({ length }) => length < MAX_LISTED)
  ) {
    const from = next;
    let size = 0;
    do size += jobs[next++]!.palletsHere;
    while (next < jobs.length && size + jobs[next]!.palletsHere <= AT_ONCE);
    looked += size;
    const read = await Promise.all(
      jobs.slice(from, next).map((job) => palletsOf(ctx, job, owner)),
    );
    cut ||= read.some(({ truncated }) => truncated);
    for (const item of read.flatMap(({ pallets }) => pallets)) {
      if (item.buildingId && !seen.has(item.pallet._id))
        here.get(item.buildingId)?.push(item);
      seen.add(item.pallet._id);
    }
  }
  return new Map(
    [...here].map(([id, pallets]) => [
      id,
      {
        pallets: pallets.slice(0, MAX_LISTED),
        /** Not all of them are in the list, or were looked at. */
        more: cut || next < jobs.length || pallets.length > MAX_LISTED,
      },
    ]),
  );
}

interface ScreenArgs {
  readonly warehouseId: Warehouse;
  readonly buildingId: Building;
  /** From the memory of a phone or an address: it may be gone. */
  readonly shipmentId?: string | undefined;
}

/**
 * Everything a loader can put on a truck in this building, customer by
 * customer: what is due or late in one row, every later day in its own. With
 * a truck, also what is on it.
 */
export async function loadScreen(
  ctx: TenantFunctionContext,
  args: ScreenArgs,
  today: IsoDate,
) {
  const { warehouseId } = args;
  const load = args.shipmentId
    ? await loadOf(ctx, { warehouseId, shipmentId: args.shipmentId })
    : null;
  // One with stops waits for its first pallet.
  const filling =
    load?.status === "LOADING" || load?.status === "PLANNED" ? load : null;
  const over = load?.status === "CANCELLED" && !goesOn(ctx, load, args);
  const buildingId = filling?.buildingId ?? args.buildingId;
  const building = await buildingOf(ctx, { warehouseId, buildingId });
  if (!building) return null;

  const [{ flow, nextSigns }, here, all] = await Promise.all([
    stockRules(ctx, warehouseId),
    jobsHere(ctx, warehouseId),
    filling ? bookingsOf(ctx, filling._id) : [],
  ]);
  // On hold, or not finished: the machine sign came back, or the rule was
  // switched on, while it was on the truck.
  const held = mustComeOff(all, nextSigns);
  const owner = ownerReader(ctx);
  const plan = await planShown(ctx, filling, flow, today);
  const floor = floorReader(ctx, warehouseId);
  /** On a planned truck: of a job that is not on its plan any more. */
  const off = new Set(
    plan
      ? (
          await Promise.all(
            all.map(async ({ pallet }) =>
              plan.isOff(await owner(pallet)) ? [pallet._id] : [],
            ),
          )
        ).flat()
      : [],
  );
  const stopped = all.filter(
    (item) => held.includes(item) || off.has(item.pallet._id),
  );
  const booked = all.filter((item) => !stopped.includes(item));
  const listed = plan
    ? { pallets: await inBuilding(ctx, plan.pallets, buildingId), more: false }
    : (await palletsOfJobs(ctx, here.jobs, [buildingId])).get(buildingId)!;
  const customer = signedCustomerReader(ctx);
  const label = labelReader(ctx, warehouseId);
  const known = new Set<string>(listed.pallets.map(({ pallet }) => pallet._id));
  // What is on the truck is always shown, also without a job.
  const others = await Promise.all(
    booked
      .filter(({ pallet }) => !known.has(pallet._id))
      .map(async ({ pallet }) =>
        whereIs(ctx, { pallet, owner: await owner(pallet) }),
      ),
  );
  const read = palletReader(ctx, {
    ...{ filling, booked, label, nextSigns },
    mustStand: flow.store === "must",
    atDoor: flow.fetch !== "off",
  });
  const items = (
    await Promise.all([...listed.pallets, ...others].map(read))
  ).flatMap((item) => (item ? [item] : []));

  return {
    building: { id: building._id, name: building.name },
    load: load && {
      id: load._id,
      number: load.number,
      status: load.status,
      since: fillingSince(load, all),
    },
    /** Another page asked for a truck that nobody can fill or look at here. */
    gone: args.shipmentId !== undefined && (!load || over),
    rows: plan
      ? await plan.rows(items, floor)
      : (await rowsOf(items, today, customer, floor)).map(
          (row): typeof row & Partial<OfStop> => row,
        ),
    /** How the truck is planned. Null: it is not. */
    plan: plan?.view ?? null,
    /** Whether trucks are planned here at all. */
    planning: flow.plan,
    /** Whether pallets are fetched to the door first. */
    fetch: flow.fetch !== "off",
    /** Put on hold while they were on this truck: they have to come off. */
    stopped: await Promise.all(
      stopped.map(async ({ pallet }) => {
        const own = await owner(pallet);
        return {
          id: pallet._id,
          code: pallet.code,
          reason: pallet.holdReason ?? "",
          /** Its job is not on this truck any more. */
          off: off.has(pallet._id),
          /** Not on hold: the machine it still goes to. */
          next:
            pallet.holdReason === undefined
              ? nextSignOf(nextSigns, pallet)
              : null,
          no: own?.no ?? null,
          /** So many other jobs share it. */
          more: own ? own.all.length - 1 : 0,
          product: await label(pallet.productId),
          customer: own && (await customer(own.job.customerId)),
        };
      }),
    ),
    /** Whether stickers are read at the truck. */
    scan: flow.scan,
    more: (!plan && here.truncated) || listed.more,
  };
}

/** What only a row of a planned truck has. */
type OfStop = Pick<
  Awaited<ReturnType<PlanShown["rows"]>>[number],
  "stop" | "coming"
>;

/** The pallets of a plan that somebody can load in this building. */
async function inBuilding(
  ctx: TenantFunctionContext,
  pallets: readonly Pallet[],
  buildingId: Building,
) {
  const owner = ownerReader(ctx);
  const listed = await Promise.all(
    pallets.map(async (pallet) =>
      whereIs(ctx, { pallet, owner: await owner(pallet) }),
    ),
  );
  return listed.filter((one) => one.buildingId === buildingId);
}

/** One pallet as the row of its customer shows it. Null: it is on its way. */
function palletReader(
  ctx: TenantFunctionContext,
  {
    filling,
    booked,
    label,
    nextSigns,
    mustStand,
    atDoor,
  }: {
    /** Storing is a must: one without a spot does not go on. */
    readonly mustStand: boolean;
    /** Whether pallets are fetched to the door first. */
    readonly atDoor: boolean;
    readonly filling: Load | null;
    readonly booked: readonly Booked[];
    readonly label: ReturnType<typeof labelReader>;
    readonly nextSigns: readonly NextSign[];
  },
) {
  const code = placeCodeReader(ctx);
  const on = new Map(booked.map((item) => [item.pallet._id, item]));
  const shipments = new Map<string, Promise<Load | null>>();
  const shipmentOf = (id: Id<"stockShipments">) => {
    const row =
      shipments.get(id) ?? ctx.tenantDb.get<Load>("stockShipments", id);
    shipments.set(id, row);
    return row;
  };
  return async ({ pallet, owner, placement }: Listed) => {
    const where = palletState(pallet);
    if (!["stored", "waiting", "reserved"].includes(where)) return null;
    const mine = on.get(pallet._id);
    const held = pallet.holdReason !== undefined;
    const other =
      !held && pallet.shipmentId && pallet.shipmentId !== filling?._id
        ? await shipmentOf(pallet.shipmentId)
        : null;
    const state = mine
      ? ("on" as const)
      : held
        ? ("hold" as const)
        : other?.status === "LOADING"
          ? ("other" as const)
          : other
            ? ("planned" as const)
            : nextSignOf(nextSigns, pallet)
              ? ("machine" as const)
              : mustStand && where !== "stored"
                ? ("unstored" as const)
                : ("free" as const);
    /** Fetched: it stands in the waiting area. */
    const waits = atDoor && where === "stored" && pallet.fetched !== undefined;
    return {
      owner,
      view: {
        id: pallet._id,
        code: pallet.code,
        no: owner?.no ?? null,
        job: owner?.job.number ?? null,
        /** The jobs that share it. Of a part somebody says whose it is. */
        shares: sharesOf(owner),
        /** The part that goes is of this one. */
        jobId: mine?.part ? (mine.row.jobId ?? null) : null,
        product: await label(pallet.productId),
        state,
        next: nextSignOf(nextSigns, pallet),
        /** What leaves with this truck, and what is on the pallet. */
        pieces: mine?.pieces ?? pallet.quantity,
        onPallet: pallet.quantity,
        scanned: mine?.row.scannedAt !== undefined,
        place:
          where === "stored" && placement && !waits
            ? await code(await placeIdOf(ctx, placement))
            : "",
        ...(waits ? { waits } : {}),
      },
    };
  };
}
type ReadPallet = NonNullable<
  Awaited<ReturnType<ReturnType<typeof palletReader>>>
>;

async function rowsOf(
  items: readonly ReadPallet[],
  today: IsoDate,
  customer: ReturnType<typeof signedCustomerReader>,
  floor: FloorReader,
) {
  const groups = new Map<string, ReadPallet[]>();
  for (const item of items) {
    const { owner } = item;
    // Due up to today is one row. A job can lose its day on the truck.
    const due = !owner || dueBy(owner.day, today);
    const day = due ? "" : (owner.day ?? "none");
    const key = owner ? `${owner.job.customerId}|${day}` : "";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const rows = await Promise.all(
    [...groups].map(async ([key, group]) => {
      const days = group.flatMap(({ owner }) => owner?.day ?? []);
      const [first] = group;
      const day = days.sort()[0] ?? null;
      return {
        key,
        customer: first?.owner
          ? await customer(first.owner.job.customerId)
          : null,
        /** The day of the oldest of them. */
        day,
        late: day !== null && day < today,
        /** The sticker of every pallet is read, also when others need it not. */
        scans: await floor.scans(first?.owner?.job.customerId),
        pallets: group.map(({ view }) => view),
      };
    }),
  );
  // Those without a day come after all days, and pallets without a job last.
  // A tap never moves a row.
  return rows.sort(
    (a, b) =>
      Number(!a.customer) - Number(!b.customer) ||
      byLeaving(a.day, b.day) ||
      (a.customer?.name ?? "").localeCompare(b.customer?.name ?? "") ||
      a.key.localeCompare(b.key),
  );
}

/** Trucks that are being filled now, and those that left today. */
export async function openLoads(
  ctx: TenantFunctionContext,
  { warehouseId }: { readonly warehouseId: Warehouse },
  today: IsoDate,
) {
  const db = ctx.tenantDb;
  const buildings = await db
    .byIndex<Doc<"storageBuildings">>(
      "storageBuildings",
      "by_orgId_warehouseId_status_code",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "status", value: "ACTIVE" },
      ],
    )
    .take(MAX_BUILDINGS);
  const since = businessDayStart(
    ctx.tenant.organization.settings.timezone,
    today,
  );
  const [loads, sendings] = await Promise.all([
    Promise.all(
      buildings.map(({ _id }) =>
        db
          .byIndex<Load>(
            "stockShipments",
            "by_orgId_buildingId_status_leavesOn",
            [
              { field: "buildingId", value: _id },
              { field: "status", value: "LOADING" },
            ],
          )
          .take(MAX_TRUCKS + 1, "desc"),
      ),
    ),
    Promise.all(
      buildings.map(({ _id }) =>
        db
          .byIndex<Dispatch>(
            "stockDispatches",
            "by_orgId_buildingId_sentAt",
            [{ field: "buildingId", value: _id }],
            { field: "sentAt", lower: { value: since, inclusive: true } },
          )
          .take(MAX_LEFT + 1, "desc"),
      ),
    ),
  ]);
  const { flow } = await stockRules(ctx, warehouseId);
  const waiting =
    flow.plan === "off" ? [] : await plansWith(ctx, warehouseId, "PLANNED");
  const person = peopleReader(ctx);
  const building = buildingReader(ctx);
  const customer = signedCustomerReader(ctx);
  const owner = ownerReader(ctx);
  const { nextSigns } = await stockRules(ctx, warehouseId);
  const signsOf = (ids: readonly (Id<"customers"> | undefined)[]) =>
    Promise.all([...new Set(ids)].flatMap((id) => (id ? [customer(id)] : [])));

  const filling = await Promise.all(
    loads.flatMap(latest(MAX_TRUCKS)).map(async (load) => {
      const booked = await bookingsOf(ctx, load._id);
      const stopped = mustComeOff(booked, nextSigns).length;
      const owners = await Promise.all(
        booked.map(({ pallet }) => owner(pallet)),
      );
      return {
        id: load._id,
        number: load.number,
        building: await building(load.buildingId),
        since: fillingSince(load, booked),
        by: await person(load.createdByUserId),
        pallets: booked.length - stopped,
        /** On hold or not finished, and still to be taken off. */
        stopped,
        customers: await signsOf(owners.map((one) => one?.job.customerId)),
        /** "Truck 2" of its day, when it was planned. */
        no: (flow.plan !== "off" && load.no) || null,
      };
    }),
  );
  const planned = await Promise.all(
    waiting.map(async (load) => ({
      id: load._id,
      number: load.number,
      no: load.no ?? null,
      day: load.leavesOn,
      late: load.leavesOn < today,
      building: await building(load.buildingId),
      customers: await signsOf(
        goingStops(load.stops).map(({ customerId }) => customerId),
      ),
    })),
  );
  const trucks = new Map<Id<"stockShipments">, Dispatch[]>();
  for (const row of sendings.flatMap(latest(MAX_LEFT)))
    if (row.undoneAt === undefined)
      trucks.set(row.shipmentId, [...(trucks.get(row.shipmentId) ?? []), row]);
  const left = await Promise.all(
    [...trucks].map(async ([id, rows]) => {
      const load = await db.get<Load>("stockShipments", id);
      if (!load || !isTruck(load)) return [];
      const [last] = rows;
      return [
        {
          id,
          number: load.number,
          building: await building(load.buildingId),
          leftAt: last!.sentAt,
          by: await person(last!.sentByUserId),
          pallets: rows.reduce((sum, { pallets }) => sum + pallets.length, 0),
          customers: await signsOf([...rows].reverse().map(customerOf)),
        },
      ];
    }),
  );
  return {
    filling: filling
      .filter(({ pallets, stopped }) => pallets + stopped > 0)
      .sort((a, b) => a.since - b.since),
    left: left.flat().sort((a, b) => b.leftAt - a.leftAt),
    /** Trucks with a plan that nothing is on yet, the first to leave first. */
    planned: planned.filter(({ customers }) => customers.length > 0),
    planning: flow.plan,
    /** A building has more of them than are listed. */
    moreFilling: loads.some((rows) => rows.length > MAX_TRUCKS),
    moreLeft: sendings.some((rows) => rows.length > MAX_LEFT),
  };
}

const latest =
  (most: number) =>
  <T>(rows: readonly T[]) =>
    rows.slice(0, most);
const customerOf = ({ to }: Dispatch) =>
  to?.kind === "CUSTOMER" ? to.customerId : undefined;

/** What left with a truck, and what is still here for its customers. */
export async function loadLeft(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Warehouse; readonly shipmentId: string },
  today: IsoDate,
) {
  const load = await loadOf(ctx, args);
  if (!load) return null;
  const sendings = (
    await ctx.tenantDb
      .byIndex<Dispatch>("stockDispatches", "by_orgId_shipmentId", [
        { field: "shipmentId", value: load._id },
      ])
      .take(MAX_LEFT, "desc")
  )
    .filter(({ undoneAt }) => undoneAt === undefined)
    .reverse();
  const customer = signedCustomerReader(ctx);
  const floor = floorReader(ctx, args.warehouseId);
  const { jobs } = await jobsHere(ctx, args.warehouseId);
  const [last] = sendings;
  return {
    id: load._id,
    number: load.number,
    status: load.status,
    buildingId: load.buildingId,
    leftAt: last?.sentAt ?? null,
    by: last ? await peopleReader(ctx)(last.sentByUserId) : null,
    /** It can only be taken back on the day it left. */
    earlier: last !== undefined && dayOf(ctx, last.sentAt) !== today,
    /** Taking a truck back is switched off in Settings. */
    fixed: !(await trucksOf(ctx, args.warehouseId)).undo,
    sendings: await Promise.all(
      sendings.map(async (row) => {
        const own = await jobsSent(ctx, row);
        const id = customerOf(row);
        const until = own.reduce(
          (day, { deliveryOn }) =>
            deliveryOn && deliveryOn > day ? deliveryOn : day,
          today,
        );
        return {
          id: row._id,
          number: row.number,
          customer: id ? await customer(id) : null,
          pallets: row.pallets.length,
          palletId: row.pallets[0]?.palletId ?? null,
          /** Pallets of this customer that were due as well. */
          here: await palletsOn(
            ctx,
            jobs.filter(
              (job) => job.customerId === id && dueBy(job.deliveryOn, until),
            ),
          ),
          /** Pieces of these jobs that nobody packed yet. */
          toMake: roundPieces(own.reduce((sum, job) => sum + toMakeOf(job), 0)),
          closed:
            own.length > 0 && own.every(({ status }) => status === "CLOSED"),
          /** What arrived, or whether somebody is asked to say it. */
          arrival: await arrivalView(ctx, floor, row),
        };
      }),
    ),
  };
}

/** The jobs that something of left with this sending. */
async function jobsSent(ctx: TenantFunctionContext, { pallets }: Dispatch) {
  const ids = await Promise.all(
    pallets.map(async ({ palletId, jobs }): Promise<readonly JobId[]> => {
      if (jobs) return jobs.map(({ jobId }) => jobId);
      // It was of one job then, even when others share what stayed of it now.
      const [first] = await jobLinesOf(ctx, palletId);
      return first ? [first.jobId] : [];
    }),
  );
  return Promise.all(
    [...new Set(ids.flat())].map((id) =>
      ctx.tenantDb.getX<Job>("stockPackJobs", id),
    ),
  );
}

/** How many pallets of these jobs are here. One can be of several of them. */
async function palletsOn(ctx: TenantFunctionContext, jobs: readonly Job[]) {
  const all = jobs.reduce((sum, { palletsHere }) => sum + palletsHere, 0);
  // It is only said that some are left. Of so many nobody counts them.
  if (jobs.length < 2 || all > MAX_LOOKED) return all;
  const lines = await Promise.all(jobs.map((job) => linesHere(ctx, job)));
  return new Set(lines.flatMap(({ rows }) => rows).map((row) => row.palletId))
    .size;
}
