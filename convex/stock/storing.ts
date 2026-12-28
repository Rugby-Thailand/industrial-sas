/**
 * The storekeeper's phone: what comes next for one pallet, and a spot for it.
 *
 * Two questions, so that a building with many spots stays cheap. `suggest`
 * ranks the spots of a building with the same rules and the same order as the
 * map (`suggestPlaces`), and the phone asks it once. `spotFor` stays live and
 * reads one spot, the numbers of its row and what waits, never the building.
 * The pallet is stored with `handling.putAway`, which checks the spot again.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { zoneOccupancyReady } from "../lib/zoneOccupancy";
import { CODE } from "../model/authorization/featureRegistry";
import type { Flow } from "../model/stock/flow";
import type { PlaceState } from "../model/stock/board";
import { fitOf, isStaging, roomFor, roomIn } from "../model/stock/fit";
import { suggestPlaces } from "../model/stock/suggest";
import { placeOfRows } from "../model/storageMap/rows";
import { WAITING_STATUSES, waitingRange } from "./board";
import { needsSpot, notGoing } from "./fetchArea";
import { noRoom } from "./handlingPallets";
import { palletState } from "./handlingPages";
import { pageAbout } from "./historyEntries";
import { signedCustomerReader } from "./jobsReading";
import { loadOf } from "./loadsShared";
import { sheetOf } from "./oldSheets";
import { ownerReader, sharesToCount } from "./palletJobs";
import {
  activeCountLines,
  activeLinesIn,
  keptStill,
  openPlaces,
  palletRowOf,
  placeIdOf,
  placeSettingsRow,
  settingsOf,
  type Places,
} from "./places";
import { labelReader } from "./productsShared";
import { productReader, stockRules } from "./rules";
import {
  ofWarehouse,
  rowOf,
  warehouseArgs,
  MAX_AREAS,
  type RefusalValues,
} from "./shared";
import { isUncounted } from "./storingRules";

type Pallet = Doc<"finishedGoodsPallets">;
type Zone = Doc<"storageZones">;
type Building = Doc<"storageBuildings">;

/** As many as the screen counts; more reads "99+". */
const MAX_WAITING = 100;
/** Rows of pallets that are read to count them. */
const MAX_WAITING_ROWS = 300;
const MAX_BUILDINGS = 50;
const MAX_PROBLEMS = 500;
/** Pallets of the same product that are looked up to store beside them. */
const MAX_SAME = 300;
/** So many of them in this building are enough to know where they stand. */
const ENOUGH_SAME = 20;
const SAME_AT_ONCE = 50;
/** Spots opened at once of each kind: with the product, part full, empty. */
const EACH_KIND = 8;
/** Spots opened before the phone is asked to scan one. */
const MAX_OPENED = 200;
/** More pallets than any one spot of a layout holds. */
const MAX_HELD = 500;
/** A report with this reason says that something stands on a spot. */
const TAKEN = "WRONG_SPOT";

export interface StoreSpot {
  readonly id: Id<"locations">;
  readonly code: string;
}
/** Why a spot cannot take the pallet: the code of a refusal and its values. */
export interface SpotRefusal {
  readonly code: string;
  readonly values?: RefusalValues | undefined;
}
interface BuildingName {
  readonly id: Id<"storageBuildings">;
  readonly code: string;
  readonly name: string;
}
export interface StorePage {
  readonly rules: Pick<Flow, "store" | "label" | "count">;
  readonly building: BuildingName | null;
  readonly buildings: readonly BuildingName[];
  readonly waiting: Awaited<ReturnType<typeof waitingFor>>;
  /** Null without a pallet in the call, or when there is no such pallet. */
  readonly pallet: Awaited<ReturnType<typeof palletView>> | null;
  /**
   * The spot that was asked about, or where the pallet has its place.
   * `refused` says why it cannot take the pallet now.
   */
  readonly spot?: (StoreSpot & { readonly refused: SpotRefusal | null }) | null;
  /** A spot was asked for that is not in this building. */
  readonly elsewhere?: boolean;
  /** The row of the spot, with what each of its spots holds. */
  readonly row?: Awaited<ReturnType<typeof rowView>>;
}

export interface StoreSuggestion {
  /** The best spot, and the one after it. */
  readonly spot: StoreSpot | null;
  readonly next: StoreSpot | null;
  /**
   * Why there is no spot: `NOT_FOUND` when not every one could be looked at.
   */
  readonly none: "NOT_MEASURED" | "FULL" | "NOT_FOUND" | null;
  /** Where the rows of the floor of the spot are. */
  readonly plan: Awaited<ReturnType<typeof floorPlan>> | null;
}

const target = { table: "finishedGoodsPallets" } as const;

export const spotFor = queryWithOrg({
  args: {
    ...warehouseArgs,
    /** Left out: only what waits. From the address, so it may be anything. */
    palletId: v.optional(v.string()),
    /** The spot on the screen, as the `locations` id or its code. */
    spot: v.optional(v.string()),
    /** The building this phone works in. */
    buildingId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target,
  warehouseId: ofWarehouse,
  handler: async (ctx, args): Promise<StorePage> => {
    const { warehouseId } = args;
    const [{ flow }, at] = await Promise.all([
      stockRules(ctx, warehouseId),
      whereabouts(ctx, args),
    ]);
    const { pallet, placement, building, buildings } = at;
    const rules = { store: flow.store, label: flow.label, count: flow.count };
    const shared = {
      rules,
      building: building && nameOf(building),
      buildings: buildings.map(nameOf),
      waiting: await waitingFor(
        ctx,
        warehouseId,
        building,
        buildings,
        pallet?._id,
      ),
    };
    if (!pallet) {
      // A spot scanned or linked before the pallet is named by its code.
      const named = args.spot
        ? await rowOf<Doc<"locations">>(
            ctx,
            "locations",
            warehouseId,
            args.spot,
          )
        : null;
      return {
        ...shared,
        pallet: null,
        spot: named && { id: named._id, code: named.code, refused: null },
      };
    }

    const view = await palletView(ctx, pallet, placement);
    if (
      !building ||
      rules.store === "off" ||
      (view.state !== "waits" && view.state !== "kept" && !placement)
    )
      return { ...shared, pallet: view };
    if (view.state !== "waits") {
      // It has its spot, so only where that is has to be shown.
      const zone =
        placement &&
        (await ctx.tenantDb.get<Zone>("storageZones", placement.zoneId));
      return {
        ...shared,
        pallet: view,
        ...(zone ? { row: await rowView(ctx, warehouseId, zone) } : {}),
      };
    }
    if (args.spot === undefined) return { ...shared, pallet: view };

    const zone = await zoneNamed(ctx, building, args.spot);
    if (!zone) return { ...shared, pallet: view, elsewhere: true };
    return {
      ...shared,
      pallet: view,
      spot: {
        ...spotOf(zone),
        refused: await refusalOf(ctx, warehouseId, pallet, zone),
      },
      row: await rowView(ctx, warehouseId, zone),
    };
  },
});

export const suggest = queryWithOrg({
  args: {
    ...warehouseArgs,
    palletId: v.string(),
    buildingId: v.optional(v.string()),
    /** Spots somebody passed over: they come back when nothing else is left. */
    skip: v.optional(v.array(v.string())),
    /** The spot on the screen, which is not offered again. */
    not: v.optional(v.string()),
    /** Only where the rows of this spot's floor are: nothing is ranked. */
    planOf: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target,
  warehouseId: ofWarehouse,
  handler: async (ctx, args): Promise<StoreSuggestion> => {
    const { warehouseId } = args;
    const nothing = { spot: null, next: null, none: null, plan: null };
    const { pallet, building } = await whereabouts(ctx, args);
    if (!pallet || !building) return nothing;
    if (args.planOf !== undefined) {
      const zone = await zoneNamed(ctx, building, args.planOf);
      return {
        ...nothing,
        plan: zone && (await floorPlan(ctx, building, zone.floorId)),
      };
    }
    const [{ flow, suggest: rule }, spots] = await Promise.all([
      stockRules(ctx, warehouseId),
      spotsOf(ctx, building),
    ]);
    if (
      flow.store === "off" ||
      (palletState(pallet) !== "waiting" && !(await needsSpot(ctx, pallet)))
    )
      return nothing;
    const row = palletRowOf(pallet);
    if (row.h === null) return { ...nothing, none: "NOT_MEASURED" };

    const passed = new Set(args.skip ?? []);
    const old = await oldSpotOf(ctx, pallet, args.skip);
    const before = spots.zones.find(
      (zone) => zone.locationId === old && zone.locationId !== args.not,
    );
    const products = productReader(ctx, warehouseId);
    const product = await products(pallet.productId);
    const ranked = await rank({
      ctx,
      spots,
      places: openPlaces(ctx, warehouseId),
      held: await heldIn(ctx, warehouseId, building._id),
      pallet,
      passed,
      not: new Set([args.not, before?.locationId]),
      conditionOf: () => product?.condition ?? "",
      rule,
    });
    const [spot, next] = before ? [before, ...ranked.best] : ranked.best;
    return {
      spot: spot ? spotOf(spot) : null,
      next: next ? spotOf(next) : null,
      none: spot ? null : ranked.all ? "FULL" : "NOT_FOUND",
      plan: spot
        ? await floorPlan(
            ctx,
            building,
            spot.floorId,
            spots.zones.filter(({ floorId }) => floorId === spot.floorId),
          )
        : null,
    };
  },
});

const spotOf = (zone: Zone) => ({ id: zone.locationId, code: zone.code });
const nameOf = ({ _id, code, name }: Building) => ({ id: _id, code, name });

/** The pallet, its placement, and the building this is about. */
async function whereabouts(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly palletId?: string | undefined;
    readonly buildingId?: string | undefined;
  },
) {
  const { warehouseId } = args;
  const [buildings, pallet] = await Promise.all([
    activeBuildings(ctx, warehouseId),
    args.palletId
      ? rowOf<Pallet>(ctx, "finishedGoodsPallets", warehouseId, args.palletId)
      : null,
  ]);
  const placement =
    pallet?.placementId && pallet.retiredAt === undefined
      ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
          "finishedGoodsPlacements",
          pallet.placementId,
        )
      : null;
  // Where the pallet says it is, else where this phone works.
  const wanted =
    placement?.buildingId ?? pallet?.waitingBuildingId ?? args.buildingId;
  const building =
    buildings.find(({ _id }) => _id === wanted) ?? buildings[0] ?? null;
  return { pallet, placement, building, buildings };
}

async function activeBuildings(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
) {
  const { rows } = await ctx.tenantDb
    .byIndex<Building>("storageBuildings", "by_orgId_warehouseId_status_code", [
      { field: "warehouseId", value: warehouseId },
      { field: "status", value: "ACTIVE" },
    ])
    .upTo(MAX_BUILDINGS);
  return rows;
}

/**
 * Where a pallet with an old paper sheet was last seen. It mostly stands
 * there, so that spot is offered first until somebody passes it over.
 */
async function oldSpotOf(
  ctx: TenantFunctionContext,
  { _id, storedAt, arrivedAt }: Pallet,
  passed: readonly string[] = [],
) {
  // One from the bay came when it was packed, and has no old sheet.
  if (storedAt !== undefined || arrivedAt === undefined) return undefined;
  const spot = (await sheetOf(ctx, _id))?.locationId;
  return spot && !passed.includes(spot) ? spot : undefined;
}

/**
 * What waits in this building: how many, and the one that waits longest.
 * Pallets that do not say where they wait count here. Only when nothing waits
 * here, one other building where something does is named.
 */
async function waitingFor(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  building: Building | null,
  buildings: readonly Building[],
  except: Id<"finishedGoodsPallets"> | undefined,
) {
  let rowsLeft = MAX_WAITING_ROWS;
  const count = async (wheres: readonly (Id<"storageBuildings"> | null)[]) => {
    const found: Pallet[] = [];
    let more = false;
    for (const where of wheres)
      for (const status of WAITING_STATUSES) {
        if (rowsLeft <= 0 || found.length >= MAX_WAITING) {
          more = true;
          break;
        }
        const { rows, truncated } = await waitingRange(
          ctx,
          warehouseId,
          status,
          where ?? undefined,
        ).upTo(rowsLeft);
        rowsLeft -= rows.length;
        more ||= truncated;
        // On a truck or on hold: nothing for the storekeeper to fetch now.
        for (const pallet of rows)
          if (
            pallet._id !== except &&
            !pallet.shipmentId &&
            pallet.holdReason === undefined
          )
            found.push(pallet);
      }
    // Fetched to the door and not wanted there any more.
    for (const where of wheres)
      if (where)
        found.push(
          ...(await notGoing(ctx, warehouseId, where)).filter(
            (pallet) =>
              pallet._id !== except && pallet.holdReason === undefined,
          ),
        );
    return {
      found,
      count: Math.min(found.length, MAX_WAITING - 1),
      more: more || found.length >= MAX_WAITING,
    };
  };
  const here = await count(building ? [building._id, null] : [null]);
  const since = (pallet: Pallet) => pallet.statusChangedAt ?? pallet.updatedAt;
  const [next] = here.found.sort((a, b) => since(a) - since(b));
  let elsewhere: {
    readonly building: BuildingName;
    readonly count: number;
    readonly more: boolean;
  } | null = null;
  if (!next)
    for (const other of buildings) {
      if (other._id === building?._id || rowsLeft <= 0) continue;
      const there = await count([other._id]);
      if (there.count) {
        elsewhere = {
          building: nameOf(other),
          count: there.count,
          more: there.more,
        };
        break;
      }
    }
  return {
    count: here.count,
    more: here.more,
    next: next ? { id: next._id, code: next.code } : null,
    elsewhere,
  };
}

async function palletView(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  placement: Doc<"finishedGoodsPlacements"> | null,
) {
  const { warehouseId } = pallet;
  const owner = await ownerReader(ctx)(pallet);
  const load = pallet.shipmentId
    ? await loadOf(ctx, { warehouseId, shipmentId: pallet.shipmentId })
    : null;
  const state = (await needsSpot(ctx, pallet))
    ? "waiting"
    : palletState(pallet);
  const locationId = placement ? await placeIdOf(ctx, placement) : null;
  const location = locationId
    ? await ctx.tenantDb.get<Doc<"locations">>("locations", locationId)
    : null;
  return {
    id: pallet._id,
    code: pallet.code,
    rev: pallet.updatedAt,
    pieces: pallet.quantity,
    product: await labelReader(ctx, warehouseId)(pallet.productId),
    /** The jobs that share it: whoever counts it says how many of each. */
    shares: sharesToCount(owner),
    job: owner && {
      number: owner.job.number,
      /** So many other jobs share it. */
      more: owner.all.length - 1,
      deliveryOn: owner.day,
      customer: await signedCustomerReader(ctx)(owner.job.customerId),
    },
    /** `kept`: a place is held for it. `loading`: on a truck without a plan. */
    state:
      load?.status === "LOADING"
        ? ("loading" as const)
        : state === "reserved"
          ? ("kept" as const)
          : state === "waiting"
            ? ("waits" as const)
            : state,
    hold: pallet.holdReason ?? null,
    /** Packed here and never stored: somebody may check its pieces. */
    uncounted: isUncounted(pallet),
    place: location ? { id: locationId!, code: location.code } : null,
    /** For "Undo" of the storing, also after a reload. */
    stored:
      state === "stored" ? await storingOf(ctx, warehouseId, pallet) : null,
  };
}

/** The last thing that happened to it, when that was storing it by oneself. */
async function storingOf(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallet: Pallet,
) {
  const {
    items: [last],
  } = await pageAbout(ctx, warehouseId, pallet._id, { limit: 1 });
  return last &&
    last.undoneAt === undefined &&
    last.byUserId === ctx.tenant.actor._id &&
    last.text.key === "pallets.placed"
    ? { historyId: last._id }
    : null;
}

/** A spot that somebody can be sent to: one of the layout, in use. */
const isSpot = ({ status, mode }: Zone) =>
  // Areas with exact positions are from before the layouts: scan those.
  status === "ACTIVE" && (mode ?? "SIMPLE") === "SIMPLE";

/** A spot of this building, by its `locations` id or its code. */
async function zoneNamed(
  ctx: TenantFunctionContext,
  building: Building,
  asked: string,
) {
  const byId = await ctx.tenantDb
    .byIndex<Zone>("storageZones", "by_orgId_locationId", [
      { field: "locationId", value: asked },
    ])
    .first();
  const zone =
    byId ??
    (await ctx.tenantDb
      .byIndex<Zone>("storageZones", "by_orgId_buildingId_code", [
        { field: "buildingId", value: building._id },
        { field: "code", value: asked.trim().toUpperCase() },
      ])
      .first());
  return zone && zone.buildingId === building._id && isSpot(zone) ? zone : null;
}

async function openProblems(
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
  /** Somebody said that something stands there, and nobody looked yet. */
  return new Set<string>(
    rows.flatMap(({ reason, locationId, palletId }) =>
      reason === TAKEN && locationId && !palletId ? [locationId] : [],
    ),
  );
}

/** The spots of a building, in the order of its plan. */
async function spotsOf(ctx: TenantFunctionContext, building: Building) {
  const at = [{ field: "buildingId", value: building._id }];
  const [zones, floors, settings, reported, lines] = await Promise.all([
    ctx.tenantDb
      .byIndex<Zone>("storageZones", "by_orgId_buildingId_code", at)
      .all(MAX_AREAS),
    floorsOf(ctx, building._id),
    ctx.tenantDb
      .byIndex<Doc<"stockPlaceSettings">>(
        "stockPlaceSettings",
        "by_orgId_buildingId",
        at,
      )
      .all(MAX_AREAS),
    openProblems(ctx, building._id),
    activeLinesIn(ctx, building._id),
  ]);
  const number = new Map(floors.map((floor) => [floor._id, floor.floorNumber]));
  return {
    floorOf: (zone: Zone) => number.get(zone.floorId) ?? 1,
    settingsBy: new Map(
      settings.map((one) => [one.locationId, settingsOf(one)]),
    ),
    reported,
    /** Somebody counts it and asked that nothing moves. */
    counted: new Set<string>(
      lines.filter(keptStill).map(({ locationId }) => locationId),
    ),
    zones: zones
      .filter(isSpot)
      .sort((a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0)),
  };
}
type Spots = Awaited<ReturnType<typeof spotsOf>>;

const floorsOf = (
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
) =>
  ctx.tenantDb
    .byIndex<Doc<"storageFloors">>(
      "storageFloors",
      "by_orgId_buildingId_floorNumber",
      [{ field: "buildingId", value: buildingId }],
    )
    .all(100);

/**
 * The derived occupancy of an area, trusted as the dashboard does: only once
 * the warehouse is prepared and the row is complete. A prepared warehouse has
 * no row for an empty area. Null: only the placements say.
 */
const trusted = (
  ready: boolean,
  row: Doc<"storageZoneOccupancy"> | null | undefined,
) => (ready && (row?.complete ?? true) ? (row?.held ?? 0) : null);

/** For each area of a building, how many pallets it holds or keeps. */
async function heldIn(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId: Id<"storageBuildings">,
) {
  const [ready, rows] = await Promise.all([
    zoneOccupancyReady(ctx.tenantDb, warehouseId),
    ctx.tenantDb
      .byIndex<Doc<"storageZoneOccupancy">>(
        "storageZoneOccupancy",
        "by_orgId_buildingId",
        [{ field: "buildingId", value: buildingId }],
      )
      .all(MAX_AREAS),
  ]);
  const byZone = new Map(rows.map((row) => [row.zoneId, row]));
  return (zone: Zone) => trusted(ready, byZone.get(zone._id));
}

/** The same for one area, reading its placements when the row cannot say. */
async function heldBy(
  ctx: TenantFunctionContext,
  ready: boolean,
  zoneId: Id<"storageZones">,
) {
  const at = [{ field: "zoneId", value: zoneId }];
  const row = ready
    ? await ctx.tenantDb
        .byIndex<Doc<"storageZoneOccupancy">>(
          "storageZoneOccupancy",
          "by_orgId_zoneId",
          at,
        )
        .first()
    : null;
  const known = trusted(ready, row);
  if (known !== null) return known;
  const held = await Promise.all(
    (["STORED", "RESERVED"] as const).map((status) =>
      ctx.tenantDb
        .byIndex<Doc<"finishedGoodsPlacements">>(
          "finishedGoodsPlacements",
          "by_orgId_zoneId_status",
          [...at, { field: "status", value: status }],
        )
        .upTo(MAX_HELD),
    ),
  );
  return held.reduce((sum, { rows }) => sum + rows.length, 0);
}

const roomOf = (
  zone: Zone,
  floor: number,
  settings: ReturnType<typeof settingsOf> | undefined,
) => roomFor(fitOf(placeOfRows(zone, null, floor), settings));

/**
 * The two best spots, best first. Only spots that could take the pallet are
 * opened: a few beside the same product, a few part full and a few empty,
 * until one fits. `all`: there was no more to look at.
 */
async function rank({
  ctx,
  spots,
  places,
  held,
  pallet,
  passed,
  not,
  conditionOf,
  rule,
}: {
  readonly ctx: TenantFunctionContext;
  readonly spots: Spots;
  readonly places: Places;
  readonly held: (zone: Zone) => number | null;
  readonly pallet: Pallet;
  readonly passed: ReadonlySet<string>;
  readonly not: ReadonlySet<string | undefined>;
  readonly conditionOf: (productId: string) => string;
  readonly rule: Parameters<typeof suggestPlaces>[4];
}): Promise<{ readonly best: readonly Zone[]; readonly all: boolean }> {
  const row = palletRowOf(pallet);
  const could = spots.zones.filter((zone) => {
    const { locationId } = zone;
    if (not.has(locationId)) return false;
    if (spots.reported.has(locationId) || spots.counted.has(locationId))
      return false;
    const floor = spots.floorOf(zone);
    const place = placeOfRows(zone, null, floor);
    if (isStaging(place) && !pallet.shipmentId) return false;
    const settings = spots.settingsBy.get(locationId) ?? {};
    // Size and condition, as if nothing stood there.
    const empty: PlaceState = { place, settings, seats: [] };
    return (
      roomIn(empty, [row], conditionOf).free > 0 &&
      (held(zone) ?? 0) < roomOf(zone, floor, settings)
    );
  });
  const beside = could.length
    ? await zonesWith(ctx, pallet.productId, could[0]!.buildingId)
    : new Set<string>();
  let opened = 0;
  // What somebody passed over comes back when nothing else is left.
  for (const open of [
    could.filter((zone) => !passed.has(zone.locationId)),
    could.filter((zone) => passed.has(zone.locationId)),
  ]) {
    const kinds = [
      open.filter((zone) => beside.has(zone._id)),
      open.filter((zone) => !beside.has(zone._id) && held(zone) !== 0),
      open.filter((zone) => !beside.has(zone._id) && held(zone) === 0),
    ];
    for (let batch = 0; ; batch++) {
      const some = kinds.flatMap((kind) =>
        kind.slice(batch * EACH_KIND, (batch + 1) * EACH_KIND),
      );
      if (!some.length) break;
      if (opened >= MAX_OPENED) return { best: [], all: false };
      const taken = new Set(some.slice(0, MAX_OPENED - opened));
      opened += taken.size;
      // In the order of the plan, which the same score keeps.
      const zones = open.filter((zone) => taken.has(zone));
      const states = (
        await Promise.all(zones.map((zone) => places.open(zone.locationId)))
      ).flatMap((state) => (state?.active ? [state] : []));
      const rooms = states.map((state) => roomIn(state, [row], conditionOf));
      const best = suggestPlaces(states, rooms, [row], conditionOf, rule);
      if (best.length)
        return {
          best: best
            .slice(0, 2)
            .map(({ state }) => states.find((one) => one === state)!.zone),
          all: false,
        };
    }
  }
  return { best: [], all: true };
}

/**
 * Areas of this building where the newest pallets of the product stand. It
 * goes on past pallets of other buildings until it knows enough of this one.
 */
async function zonesWith(
  ctx: TenantFunctionContext,
  productId: string,
  buildingId: Id<"storageBuildings">,
) {
  const zones = new Set<string>();
  let here = 0;
  let before: number | undefined;
  for (
    let looked = 0;
    looked < MAX_SAME && here < ENOUGH_SAME;
    looked += SAME_AT_ONCE
  ) {
    const pallets: readonly Pallet[] = await ctx.tenantDb
      .byIndex<Pallet>(
        "finishedGoodsPallets",
        "by_orgId_productId_status",
        [
          { field: "productId", value: productId },
          { field: "status", value: "STORED" },
        ],
        before === undefined
          ? undefined
          : {
              field: "_creationTime",
              upper: { value: before, inclusive: false },
            },
      )
      .take(SAME_AT_ONCE, "desc");
    const placements = await Promise.all(
      pallets.map(({ placementId }) =>
        placementId
          ? ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
              "finishedGoodsPlacements",
              placementId,
            )
          : null,
      ),
    );
    for (const placement of placements)
      if (placement?.buildingId === buildingId) {
        here++;
        zones.add(placement.zoneId);
      }
    if (pallets.length < SAME_AT_ONCE) break;
    before = pallets.at(-1)!._creationTime;
  }
  return zones;
}

/** Why the spot cannot take the pallet now, as `putAway` would say it. */
async function refusalOf(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallet: Pallet,
  zone: Zone,
): Promise<SpotRefusal | null> {
  const open = await openPlaces(ctx, warehouseId).open(zone.locationId);
  if (!open?.active)
    return { code: "PLACE_NOT_IN_USE", values: { place: zone.code } };
  const product = await productReader(ctx, warehouseId)(pallet.productId);
  const refusal = noRoom(
    open,
    [palletRowOf(pallet)],
    () => product?.condition ?? "",
  );
  return refusal
    ? { code: refusal.error.code, values: refusal.error.values }
    : null;
}

const rowNameOf = (zone: Zone) => zone.rowName ?? zone.label;

/** The spots of the row of one spot, and what each of them holds. */
async function rowView(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  spot: Zone,
) {
  const { buildingId, floorId, rowName } = spot;
  const [ready, floor, inRow, reported] = await Promise.all([
    zoneOccupancyReady(ctx.tenantDb, warehouseId),
    ctx.tenantDb.get<Doc<"storageFloors">>("storageFloors", floorId),
    // A spot drawn before layouts were code has no row of its own.
    rowName === undefined
      ? [spot]
      : ctx.tenantDb
          .byIndex<Zone>("storageZones", "by_orgId_buildingId_rowName", [
            { field: "buildingId", value: buildingId },
            { field: "rowName", value: rowName },
          ])
          .all(MAX_AREAS),
    openProblems(ctx, buildingId),
  ]);
  const zones = inRow
    .filter((zone) => isSpot(zone) && zone.floorId === floorId)
    .sort((a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0));
  return {
    name: rowNameOf(spot),
    floorId,
    spots: await Promise.all(
      zones.map(async (zone) => {
        const [held, setting, lines] = await Promise.all([
          heldBy(ctx, ready, zone._id),
          placeSettingsRow(ctx, zone.locationId),
          activeCountLines(ctx, zone.locationId),
        ]);
        const settings = settingsOf(setting);
        const shut =
          reported.has(zone.locationId) ||
          lines.some(keptStill) ||
          settings.closed !== undefined;
        const room = roomOf(zone, floor?.floorNumber ?? 1, settings);
        return {
          id: zone.locationId,
          code: zone.code,
          held,
          free: shut ? 0 : Math.max(0, room - held),
        };
      }),
    ),
  };
}

/** Where the rows of one floor are. */
async function floorPlan(
  ctx: TenantFunctionContext,
  building: Building,
  floorId: Id<"storageFloors">,
  /** The floor's spots, when they were read already. */
  known?: readonly Zone[],
) {
  const [floor, zones] = await Promise.all([
    ctx.tenantDb.get<Doc<"storageFloors">>("storageFloors", floorId),
    known ??
      ctx.tenantDb
        .byIndex<Zone>("storageZones", "by_orgId_floorId_status_code", [
          { field: "floorId", value: floorId },
          { field: "status", value: "ACTIVE" },
        ])
        .all(MAX_AREAS),
  ]);
  const rows = new Map<
    string,
    { x: number; y: number; right: number; bottom: number }
  >();
  for (const zone of zones.filter(
    (zone) => isSpot(zone) && zone.buildingId === building._id,
  )) {
    const name = rowNameOf(zone);
    const box = rows.get(name);
    rows.set(name, {
      x: Math.min(box?.x ?? Infinity, zone.xMm),
      y: Math.min(box?.y ?? Infinity, zone.yMm),
      right: Math.max(box?.right ?? 0, zone.xMm + zone.widthMm),
      bottom: Math.max(box?.bottom ?? 0, zone.yMm + zone.depthMm),
    });
  }
  const boxes = [...rows].map(([name, { x, y, right, bottom }]) => ({
    name,
    x,
    y,
    w: right - x,
    d: bottom - y,
  }));
  return {
    floorId,
    w: floor?.widthMm ?? Math.max(1, ...boxes.map((b) => b.x + b.w)),
    d: floor?.depthMm ?? Math.max(1, ...boxes.map((b) => b.y + b.d)),
    rows: boxes,
  };
}
