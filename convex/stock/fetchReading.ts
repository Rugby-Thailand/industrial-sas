/**
 * What has to be fetched for the next truck: the pallets of its plan, or
 * without a plan of all jobs that are due that day, which of them are done,
 * and what stands in the way of each. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import type { PlaceState } from "../model/stock/board";
import { allAbove } from "../model/stock/fit";
import { spotsInFront } from "../model/stock/fetch";
import { nextSignOf } from "../model/stock/nextSigns";
import { dueBy, palletsToMake } from "../model/stock/packJobs";
import {
  tally,
  type JobNow,
  type PalletNow,
  type StopTally,
} from "../model/stock/truckPlan";
import { goingReader, inWaitingArea } from "./fetchArea";
import { signedCustomerReader } from "./jobsReading";
import { loadOf, type Load } from "./loadsShared";
import { jobsHere, palletsOfJobs } from "./loadsReading";
import { ownerReader, type JobId, type Owner } from "./palletJobs";
import { openPlaces, type OpenPlace, type Places } from "./places";
import { lookAtPlan, openPlans } from "./plansReading";
import { stockRules } from "./rules";
import { dayOf } from "./shared";
import { bookingsOf } from "./shipmentsBooking";
import { mustStandSomewhere } from "./storingRules";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Zone = Doc<"storageZones">;
type Building = Doc<"storageBuildings">;
type Warehouse = Id<"warehouses">;

const MAX_BUILDINGS = 50;
const MAX_PROBLEMS = 500;
const MAX_ROW = 100;
const MAX_TRUCKS = 30;
/** Listed to fetch at once. The rest follows as these are done. */
const MAX_LISTED = 60;
/**
 * So many of the list are looked at spot by spot, for what stands on them and
 * in front of them. To open every row for all of them is more than one page
 * may read, and nobody needs it for the fortieth.
 */
const LOOKED_AT = 10;
/** A report with this reason says that the pallet is not on its spot. */
export const NOT_THERE = "WRONG_SPOT";

export interface FetchTarget {
  /** The planned truck. Null: all that is due by `day`, without a plan. */
  readonly load: Load | null;
  readonly day: IsoDate;
  readonly buildingId: Id<"storageBuildings">;
}

export type Aim =
  | FetchTarget
  /** Trucks are planned here, and none is. */
  | "noTruck"
  /** The truck in the address left or was cancelled. */
  | "gone";

export interface FetchArgs {
  readonly warehouseId: Warehouse;
  readonly truckId?: string | undefined;
  readonly buildingId?: string | undefined;
}

export async function activeBuildings(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
) {
  const { rows } = await ctx.tenantDb
    .byIndex<Building>("storageBuildings", "by_orgId_warehouseId_status_code", [
      { field: "warehouseId", value: warehouseId },
      { field: "status", value: "ACTIVE" },
    ])
    .upTo(MAX_BUILDINGS);
  return rows;
}

/** Which truck is fetched for, and where. */
export async function fetchAim(
  ctx: TenantFunctionContext,
  { warehouseId, truckId, buildingId }: FetchArgs,
  buildings: readonly Building[],
  today: IsoDate,
): Promise<Aim | null> {
  const { flow } = await stockRules(ctx, warehouseId);
  const planOn = flow.plan !== "off";
  const chosen = buildings.find(({ _id }) => _id === buildingId);
  const byDay = (at: Id<"storageBuildings"> | undefined) => {
    const building = at ?? buildings[0]?._id;
    return building ? { load: null, day: today, buildingId: building } : null;
  };
  if (truckId !== undefined) {
    const load = await loadOf(ctx, { warehouseId, shipmentId: truckId });
    if (!load || load.status === "SENT") return "gone";
    if (load.stops && planOn)
      return load.status === "CANCELLED"
        ? "gone"
        : { load, day: load.leavesOn, buildingId: load.buildingId };
    // One without a plan takes what is due, where it stands.
    return byDay(load.buildingId);
  }
  if (planOn) {
    const plans = (await openPlans(ctx, warehouseId)).filter(
      ({ stops }) => stops.length > 0,
    );
    const next =
      plans.find((one) => one.buildingId === chosen?._id) ?? plans[0];
    if (next)
      return {
        load: next as unknown as Load,
        day: next.leavesOn,
        buildingId: next.buildingId,
      };
    if (flow.plan === "must") return "noTruck";
  }
  return byDay(chosen?._id);
}

export type EntryState =
  /** In the waiting area, for this truck. */
  "waits" | "on" | "fetch" | "cannot";
/** Why a pallet of this truck cannot be fetched now. */
export type Cannot =
  | "PALLET_ON_HOLD"
  | "PALLET_EXPIRED"
  | "PALLET_NOT_FINISHED"
  | "PALLET_NOT_THERE"
  | "PALLET_NOT_IN_A_SPOT"
  | "PALLET_ELSEWHERE";

export interface Entry {
  readonly pallet: Pallet;
  readonly owner: Owner | null;
  readonly placement: Placement | null;
  readonly state: EntryState;
  /** 1 is the first stop. Null without a plan. */
  readonly stop: number | null;
  readonly why?: Cannot;
}

/** The open reports that a pallet of this building is not on its spot. */
export async function notThereReports(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
) {
  const { rows } = await ctx.tenantDb
    .byIndex<Doc<"stockProblems">>(
      "stockProblems",
      "by_orgId_buildingId_status",
      [
        { field: "buildingId", value: buildingId },
        { field: "status", value: "OPEN" },
      ],
    )
    .upTo(MAX_PROBLEMS);
  return rows.filter(
    ({ reason, palletId }) => reason === NOT_THERE && palletId,
  );
}

/** The pallets that somebody said are not where they should be. */
export async function reportedMissing(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
) {
  return new Set<string>(
    (await notThereReports(ctx, buildingId)).map(({ palletId }) => palletId!),
  );
}

const placementReader = (ctx: TenantFunctionContext) => (pallet: Pallet) =>
  pallet.placementId
    ? ctx.tenantDb.get<Placement>("finishedGoodsPlacements", pallet.placementId)
    : Promise.resolve(null);

interface Reading {
  readonly ctx: TenantFunctionContext;
  readonly warehouseId: Warehouse;
  readonly target: FetchTarget;
  readonly places: Places;
  /** Reported as not there, but somebody has it in front of them now. */
  readonly found: string | undefined;
}

/** Why it is not fetched, apart from where it stands. */
async function cannot(
  { ctx, target, found }: Reading,
  pallet: Pallet,
  placement: Placement | null,
  missing: ReadonlySet<string>,
): Promise<Cannot | null> {
  const { nextSigns } = await stockRules(ctx, pallet.warehouseId);
  const building = placement?.buildingId ?? pallet.waitingBuildingId;
  if (pallet.holdReason !== undefined) return "PALLET_ON_HOLD";
  if (pallet.expiresOn !== undefined && pallet.expiresOn < dayOf(ctx))
    return "PALLET_EXPIRED";
  if (nextSignOf(nextSigns, pallet)) return "PALLET_NOT_FINISHED";
  if (building && building !== target.buildingId) return "PALLET_ELSEWHERE";
  // As at the truck: fetched to the door it would count as stored.
  if (await mustStandSomewhere(ctx, pallet.warehouseId, pallet))
    return "PALLET_NOT_IN_A_SPOT";
  return missing.has(pallet._id) && pallet._id !== found
    ? "PALLET_NOT_THERE"
    : null;
}

/** Does it stand in a waiting area of this building? */
export async function standsThere(
  places: Places,
  pallet: Pallet,
  placement: Placement | null,
) {
  const open = placement ? await places.openFor(placement) : null;
  return inWaitingArea({ pallet, open });
}

interface Listed {
  readonly entries: Entry[];
  /** Pallets of this truck that nobody packed yet. */
  readonly coming: number;
  /** What another pallet could take the place of. */
  readonly instead: (palletId: string) => Pallet | null;
  /** The stops as the truck itself counts them. Without a plan: none. */
  readonly stops: readonly StopTally<JobId>[];
  /** How many of a job go with this truck, and how many are done. */
  readonly counts: ReadonlyMap<JobId, { takes: number; done: number }>;
}

async function ofPlan(reading: Reading, load: Load): Promise<Listed> {
  const { ctx, warehouseId, places } = reading;
  const { flow } = await stockRules(ctx, warehouseId);
  const plans = await openPlans(ctx, warehouseId);
  const looked = await lookAtPlan(
    ctx,
    { _id: load._id, stops: load.stops! },
    plans,
  );
  const [missing, going] = [
    await reportedMissing(ctx, reading.target.buildingId),
    goingReader(ctx, flow.plan !== "off"),
  ];
  const placementOf = placementReader(ctx);
  const known = new Map<
    string,
    {
      pallet: Pallet;
      placement: Placement | null;
      why: Cannot | null;
      waits: boolean;
    }
  >();
  const adjusted = new Map<string, JobNow>();
  for (const [jobId, { pallets, now }] of looked.jobs) {
    const states: { one: PalletNow; first: boolean }[] = [];
    for (const [i, pallet] of pallets.entries()) {
      let { state } = now.pallets[i]!;
      let first = false;
      if (state === "free" || state === "held") {
        const placement = await placementOf(pallet);
        const mine = pallet.fetched?.truckId === load._id;
        const waits = mine && (await standsThere(places, pallet, placement));
        const why = await cannot(reading, pallet, placement, missing);
        state = why ? "held" : "free";
        // Fetched for another truck that still wants it.
        if (
          !why &&
          !mine &&
          pallet.fetched?.truckId &&
          (await standsThere(places, pallet, placement)) &&
          (await going(pallet))
        )
          state = "away";
        first = waits && !why;
        known.set(pallet._id, { pallet, placement, why, waits: first });
      } else if (state === "on")
        known.set(pallet._id, {
          pallet,
          placement: null,
          why: null,
          waits: false,
        });
      states.push({ one: { id: pallet._id, state }, first });
    }
    // Those that wait already are the ones that are taken.
    states.sort((a, b) => Number(b.first) - Number(a.first));
    adjusted.set(jobId, { ...now, pallets: states.map(({ one }) => one) });
  }
  const count = (some: ReadonlyMap<string, JobNow>) =>
    tally(looked.stops, (jobId) => some.get(jobId)!);
  const now = count(adjusted);
  const owner = ownerReader(ctx);
  const seen = new Set<string>();
  const entries: Entry[] = [];
  const counts = new Map<JobId, { takes: number; done: number }>();
  let coming = 0;
  for (const [i, stop] of now.entries())
    for (const job of stop.jobs) {
      coming += job.coming;
      const done =
        job.on.length + job.next.filter((id) => known.get(id)!.waits).length;
      counts.set(job.jobId, { takes: job.pallets, done });
      for (const [ids, on] of [
        [job.on, true],
        [job.next, false],
        [job.held, false],
      ] as const)
        for (const id of ids) {
          if (seen.has(id)) continue;
          seen.add(id);
          const { pallet, placement, why, waits } = known.get(id)!;
          entries.push({
            pallet,
            placement,
            owner: await owner(pallet),
            stop: i + 1,
            state: on ? "on" : why ? "cannot" : waits ? "waits" : "fetch",
            ...(why ? { why } : {}),
          });
        }
    }
  const nextOf = (some: readonly StopTally<JobId>[]) =>
    new Set(some.flatMap((stop) => stop.jobs.flatMap((job) => job.next)));
  const listed = nextOf(now);
  return {
    entries,
    coming,
    counts,
    stops: looked.now,
    instead: (palletId) => {
      const without = new Map(
        [...adjusted].map(([jobId, job]) => [
          jobId,
          {
            ...job,
            pallets: job.pallets.map((one) =>
              one.id === palletId ? { ...one, state: "held" as const } : one,
            ),
          },
        ]),
      );
      const other = [...nextOf(count(without))].find((id) => !listed.has(id));
      return other ? (known.get(other)?.pallet ?? null) : null;
    },
  };
}

/** Open jobs that have to go by this day, the first to leave first. */
export async function dueJobs(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  day: IsoDate,
) {
  const { jobs } = await jobsHere(ctx, warehouseId);
  return jobs.filter(({ deliveryOn }) => dueBy(deliveryOn, day));
}

async function ofDay(reading: Reading): Promise<Listed> {
  const { ctx, warehouseId, target, places } = reading;
  const { buildingId, day } = target;
  const jobs = await dueJobs(ctx, warehouseId, day);
  const listed = (await palletsOfJobs(ctx, jobs, [buildingId])).get(
    buildingId,
  )!;
  const missing = await reportedMissing(ctx, buildingId);
  const trucks = new Map(
    (
      await ctx.tenantDb
        .byIndex<Load>(
          "stockShipments",
          "by_orgId_buildingId_status_leavesOn",
          [
            { field: "buildingId", value: buildingId },
            { field: "status", value: "LOADING" },
          ],
        )
        .take(MAX_TRUCKS)
    ).map((load) => [load._id as string, load]),
  );
  const entries: Entry[] = [];
  for (const { pallet, owner, placement } of listed.pallets) {
    const base = { pallet, owner, placement, stop: null };
    if (pallet.shipmentId) {
      // On a truck of the loading page. A planned shipment has its own way.
      if (trucks.get(pallet.shipmentId)?.unplanned)
        entries.push({ ...base, state: "on" });
      continue;
    }
    const why = await cannot(reading, pallet, placement, missing);
    if (why) entries.push({ ...base, state: "cannot", why });
    else
      entries.push({
        ...base,
        state:
          pallet.fetched && (await standsThere(places, pallet, placement))
            ? "waits"
            : "fetch",
      });
  }
  const coming = jobs.reduce((sum, job) => sum + palletsToMake(job), 0);
  return {
    entries,
    coming,
    counts: new Map(),
    stops: [],
    // Every pallet of a due job is listed, so the next one of it goes instead.
    instead: (palletId) => {
      const own = entries.find((one) => one.pallet._id === palletId);
      return (
        entries.find(
          (one) =>
            one.state === "fetch" &&
            one.pallet._id !== palletId &&
            one.owner?.job._id === own?.owner?.job._id,
        )?.pallet ?? null
      );
    },
  };
}

export interface Blocker {
  readonly id: Id<"finishedGoodsPallets">;
  readonly code: string;
  readonly place: string;
}

/** The spots that a forklift passes to reach one, each row read once. */
function frontReader(ctx: TenantFunctionContext) {
  const rows = new Map<string, Promise<readonly Zone[]>>();
  const rowOf = async ({ buildingId, floorId, rowName }: Zone) => {
    if (rowName === undefined) return [];
    const key = `${floorId}|${rowName}`;
    let row = rows.get(key);
    if (!row) {
      row = ctx.tenantDb
        .byIndex<Zone>("storageZones", "by_orgId_buildingId_rowName", [
          { field: "buildingId", value: buildingId },
          { field: "rowName", value: rowName },
        ])
        .all(MAX_ROW)
        .then((zones) =>
          zones.filter(
            (one) => one.floorId === floorId && one.status === "ACTIVE",
          ),
        );
      rows.set(key, row);
    }
    return row;
  };
  return async (of: Zone) =>
    spotsInFront(
      (await rowOf(of)).map((zone) => ({
        zone,
        id: zone._id as string,
        planOrder: zone.planOrder ?? 0,
        xMm: zone.xMm,
        yMm: zone.yMm,
        widthMm: zone.widthMm,
        depthMm: zone.depthMm,
      })),
      of._id,
    );
}

/** What stands on a pallet or in front of it, in the order it is moved. */
export function blockerReader(
  places: Places,
  inFront: ReturnType<typeof frontReader>,
) {
  const listed = (open: OpenPlace, seats: PlaceState["seats"]) =>
    [...seats]
      // One on a truck does not stand in the way any more.
      .filter(({ state, pallet }) => state === "stored" && !pallet.shipmentId)
      .sort((a, b) => b.l - a.l)
      .map(({ pallet }) => ({
        id: pallet.id as Id<"finishedGoodsPallets">,
        code: pallet.code,
        place: open.place.code,
      }));
  return async (
    pallet: Pallet,
    placement: Placement | null,
  ): Promise<{
    readonly place: string | null;
    readonly above: readonly Blocker[];
    readonly front: readonly Blocker[];
  }> => {
    const open =
      pallet.status === "STORED" && placement
        ? await places.openFor(placement)
        : null;
    const seat = open?.seats.find(({ pallet: { id } }) => id === pallet._id);
    if (!open || !seat) return { place: null, above: [], front: [] };
    const front: Blocker[] = [];
    for (const spot of await inFront(open.zone)) {
      const other = await places.open(spot.zone.locationId);
      if (other) front.push(...listed(other, other.seats));
    }
    return {
      place: open.place.code,
      above: listed(open, allAbove(open, seat)),
      front,
    };
  };
}

const groupOf = ({ stop, owner }: Entry, name: string) =>
  stop === null ? `${owner?.day ?? ""}|${name}` : String(stop).padStart(3, "0");

export async function readFetch(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  target: FetchTarget,
  found?: string,
) {
  const places = openPlaces(ctx, warehouseId);
  const reading = { ctx, warehouseId, target, places, found };
  const list = target.load
    ? await ofPlan(reading, target.load)
    : await ofDay(reading);
  return { ...list, places };
}

/**
 * The order to fetch in. What waits at the door is fetched stop by stop, and in
 * a stop the front of a row first. What the door does not take goes straight on
 * the truck, so it comes in loading order: the last stop first. The door keeps
 * the first stops, and the truck never refuses the first of the list for the
 * sake of one that the list has further down.
 */
export async function inOrder(
  ctx: TenantFunctionContext,
  places: Places,
  entries: readonly Entry[],
  /** Takes one more to the door. False: it goes straight on the truck. */
  take: (pallet: Pallet) => Promise<boolean>,
) {
  const customer = signedCustomerReader(ctx);
  const grouped = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      group: groupOf(
        entry,
        entry.owner ? (await customer(entry.owner.job.customerId)).name : "",
      ),
    })),
  );
  const inFront = frontReader(ctx);
  /** Where in its row it stands, without opening the spots before it. */
  const stands = await Promise.all(
    grouped.map(async (one) => {
      const { pallet, placement } = one.entry;
      const zone =
        pallet.status === "STORED" && placement?.zoneId
          ? await ctx.tenantDb.get<Zone>("storageZones", placement.zoneId)
          : null;
      return {
        ...one,
        place: zone?.code ?? null,
        before: zone ? (await inFront(zone)).length : 0,
        level: placement && "slot" in placement ? (placement.slot?.l ?? 0) : 0,
      };
    }),
  );
  const byPlace = (a: string | null, b: string | null) =>
    (a ?? "").localeCompare(b ?? "", "en", { numeric: true });
  stands.sort(
    (a, b) =>
      a.group.localeCompare(b.group) ||
      a.before - b.before ||
      b.level - a.level ||
      byPlace(a.place, b.place) ||
      a.entry.pallet.code.localeCompare(b.entry.pallet.code),
  );
  const door: typeof stands = [];
  const straight: typeof stands = [];
  for (const one of stands)
    ((await take(one.entry.pallet)) ? door : straight).push(one);
  // Without a plan there are no stops, and the order stays.
  straight.sort((a, b) => (b.entry.stop ?? 0) - (a.entry.stop ?? 0));
  const goesOn = new Set(straight.map(({ entry }) => entry.pallet._id));
  const ordered = [...door, ...straight].slice(0, MAX_LISTED);

  const blockers = blockerReader(places, inFront);
  const looked = new Map<string, Awaited<ReturnType<typeof blockers>>>();
  const lookAt = (some: typeof ordered) =>
    Promise.all(
      some.map(async ({ entry: { pallet, placement } }) =>
        looked.set(pallet._id, await blockers(pallet, placement)),
      ),
    );
  const first = ordered.slice(0, LOOKED_AT);
  await lookAt(first);
  // Those in the way of the first ones: their spots are open already.
  const inTheWay = new Set(
    first.flatMap(({ entry }) => {
      const { above, front } = looked.get(entry.pallet._id)!;
      return [...above, ...front].map(({ id }) => id as string);
    }),
  );
  await lookAt(
    ordered.filter(
      ({ entry: { pallet } }) =>
        inTheWay.has(pallet._id) && !looked.has(pallet._id),
    ),
  );
  /** Of one stop, the one with the least in the way comes first. */
  const run = ({ entry, group }: (typeof ordered)[number]) =>
    `${goesOn.has(entry.pallet._id)}|${group}`;
  const runs = [...new Set(first.map(run))];
  const reach = ({ entry }: (typeof ordered)[number]) => {
    const { above, front } = looked.get(entry.pallet._id)!;
    return above.length + front.length;
  };
  first.sort(
    (a, b) =>
      runs.indexOf(run(a)) - runs.indexOf(run(b)) || reach(a) - reach(b),
  );
  return [...first, ...ordered.slice(LOOKED_AT)].map(
    ({ entry, group, place }) => {
      const seen = looked.get(entry.pallet._id);
      return {
        entry,
        group,
        place: seen ? seen.place : place,
        above: seen?.above ?? [],
        front: seen?.front ?? [],
        straight: goesOn.has(entry.pallet._id),
        looked: seen !== undefined,
      };
    },
  );
}

/** Who put it on this truck. */
export async function onTruck(
  ctx: TenantFunctionContext,
  load: Load,
  palletId: string,
) {
  const booked = await bookingsOf(ctx, load._id);
  return booked.find(({ pallet }) => pallet._id === palletId)?.row ?? null;
}
