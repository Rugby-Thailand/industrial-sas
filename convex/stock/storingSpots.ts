/**
 * Which spots of a building could take a pallet, and which are best. Registers
 * no functions: `storing.ts` asks.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { zoneOccupancyReady } from "../lib/zoneOccupancy";
import type { PlaceState } from "../model/stock/board";
import { fitOf, isStaging, roomFor, roomIn } from "../model/stock/fit";
import { suggestPlaces } from "../model/stock/suggest";
import { placeOfRows } from "../model/storageMap/rows";
import {
  activeLinesIn,
  keptStill,
  palletRowOf,
  settingsOf,
  type Places,
} from "./places";
import type { RowOrder } from "./rowOrder";
import { MAX_AREAS } from "./shared";

export type Pallet = Doc<"finishedGoodsPallets">;
export type Zone = Doc<"storageZones">;
export type Building = Doc<"storageBuildings">;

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
/** Pallets that may stand on those, where each has to leave in time. */
const MAX_STOOD = 400;
/** More pallets than any one spot of a layout holds. */
const MAX_HELD = 500;
/** A report with this reason says that something stands on a spot. */
const TAKEN = "WRONG_SPOT";

/** A spot that somebody can be sent to: one of the layout, in use. */
export const isSpot = ({ status, mode }: Zone) =>
  // Areas with exact positions are from before the layouts: scan those.
  status === "ACTIVE" && (mode ?? "SIMPLE") === "SIMPLE";

/** A spot of this building, by its `locations` id or its code. */
export async function zoneNamed(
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

export async function openProblems(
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
export async function spotsOf(ctx: TenantFunctionContext, building: Building) {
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
  const standing = zones
    .filter(({ status }) => status === "ACTIVE")
    .sort((a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0));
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
    zones: standing.filter(isSpot),
    /** With the areas from before the layouts, which stand in the way too. */
    standing,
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
export async function heldIn(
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
export async function heldBy(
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

export const roomOf = (
  zone: Zone,
  floor: number,
  settings: ReturnType<typeof settingsOf> | undefined,
) => roomFor(fitOf(placeOfRows(zone, null, floor), settings));

/** The rule "keep rows free", for a pallet that leaves on this day. */
interface KeepFree {
  readonly order: RowOrder;
  readonly day: string;
  readonly must: boolean;
}
/** The spot, unless a pallet there would be in the way of a sooner one. */
export async function inNobodysWay(
  zone: Zone,
  places: Places,
  { order, day }: KeepFree,
) {
  const open = await places.open(zone.locationId);
  return open && (await order.seatFor(open, day)).blocks ? undefined : zone;
}

interface Ranked {
  readonly best: readonly Zone[];
  /** There was no more to look at. */
  readonly all: boolean;
  /** There is room, but only in the way of pallets that leave sooner. */
  readonly blocks?: boolean;
}

/**
 * The spots of a building that could take the pallet by its size, by what it
 * needs and by how many already stand there.
 */
export function couldTake(
  spots: Spots,
  held: (zone: Zone) => number | null,
  pallet: Pallet,
  not: ReadonlySet<string | undefined>,
  conditionOf: (productId: string) => string,
): Zone[] {
  const row = palletRowOf(pallet);
  return spots.zones.filter((zone) => {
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
}

/**
 * The two best spots, best first. Only spots that could take the pallet are
 * opened: a few beside the same product, a few part full and a few empty,
 * until one fits. One in the way of a pallet that leaves sooner comes last.
 * Rows that are for this customer or height come before all others (`turn`).
 */
export async function rank({
  ctx,
  could,
  places,
  held,
  pallet,
  passed,
  turn,
  conditionOf,
  rule,
  keepFree,
}: {
  readonly ctx: TenantFunctionContext;
  /** See `couldTake`. */
  readonly could: readonly Zone[];
  readonly places: Places;
  readonly held: (zone: Zone) => number | null;
  readonly pallet: Pallet;
  readonly passed: ReadonlySet<string>;
  /** The lowest first; the same for all where no row is for anybody. */
  readonly turn: (zone: Zone) => number;
  readonly conditionOf: (productId: string) => string;
  readonly rule: Parameters<typeof suggestPlaces>[4];
  readonly keepFree?: KeepFree;
}): Promise<Ranked> {
  const row = palletRowOf(pallet);
  const beside = could.length
    ? await zonesWith(ctx, pallet.productId, could[0]!.buildingId)
    : new Set<string>();
  let opened = 0;
  let stood = 0;
  /** The one that is in the way of the fewest. */
  let last: { readonly zone: Zone; readonly blocks: number } | undefined;
  const inTheWay = (all: boolean): Ranked =>
    last && !keepFree?.must
      ? { best: [last.zone], all: false }
      : { best: [], all, blocks: last !== undefined };
  const fresh = could.filter((zone) => !passed.has(zone.locationId));
  const again = could.filter((zone) => passed.has(zone.locationId));
  const byTurn = (zones: readonly Zone[], old: boolean) =>
    [...new Set(zones.map(turn))]
      .sort((a, b) => a - b)
      .map((now) => ({ old, open: zones.filter((one) => turn(one) === now) }));
  for (const { old, open } of [
    ...byTurn(fresh, false),
    ...byTurn(again, true),
  ]) {
    // What somebody passed over comes back when nothing else is left.
    if (old && last && !keepFree?.must) break;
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
      const more = some.reduce((sum, zone) => sum + (held(zone) ?? 0), stood);
      if (opened >= MAX_OPENED || (keepFree && stood > 0 && more > MAX_STOOD))
        return inTheWay(false);
      const taken = new Set(some.slice(0, MAX_OPENED - opened));
      opened += taken.size;
      // In the order of the plan, which the same score keeps.
      const zones = open.filter((zone) => taken.has(zone));
      const states = (
        await Promise.all(zones.map((zone) => places.open(zone.locationId)))
      ).flatMap((state) => (state?.active ? [state] : []));
      stood += states.reduce((sum, { seats }) => sum + seats.length, 0);
      const rooms = states.map((state) => roomIn(state, [row], conditionOf));
      const good: Zone[] = [];
      for (const { state } of suggestPlaces(
        states,
        rooms,
        [row],
        conditionOf,
        rule,
      )) {
        const { zone } = states.find((one) => one === state)!;
        const { blocks, unsure } = keepFree
          ? await keepFree.order.seatFor(state, keepFree.day)
          : { blocks: 0, unsure: false };
        // It looked up as many pallets as it may.
        if (unsure)
          return good.length ? { best: good, all: false } : inTheWay(false);
        if (!blocks) good.push(zone);
        else if (!last || blocks < last.blocks) last = { zone, blocks };
        if (good.length === 2) break;
      }
      if (good.length) return { best: good, all: false };
    }
  }
  return inTheWay(true);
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
