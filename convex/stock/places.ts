/**
 * The places a command or a page works with, as the shared rules see them:
 * what the layout says, what was set for the place, who counts it and which
 * pallets stand there.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { spotId } from "../lib/stockGuards";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  palletFacts,
  zoneOccupancyEntries,
  zoneOccupancyReady,
  type HeldPlacement,
  type OccupancyPallet,
} from "../lib/zoneOccupancy";
import {
  holdsOf,
  seatsOf,
  type HeldSeat,
  type HoldRow,
  type PalletRow,
} from "../model/stock/assemble";
import {
  conditionKey,
  type PlaceSettings,
  type PlaceState,
  type Seat,
} from "../model/stock/board";
import { roomIn } from "../model/stock/fit";
import { lotKey } from "../model/stock/receiving";
import { placeOfRows } from "../model/storageMap/rows";

type Placement = Doc<"finishedGoodsPlacements">;
type Move = Doc<"finishedGoodsMoves">;
const HELD = ["RESERVED", "STORED"] as const;
/** More pallets than any one place of a layout holds. */
const MAX_HELD = 500;
/** Far more than pallets are ever stacked; ends a stack that loops. */
const MAX_STACK = 20;

/** What a placement says about the pallet below it; `on` is null on the floor. */
export interface RestsOn {
  readonly on: string | null;
  readonly zMm: number;
}
export interface OpenSeat extends HeldSeat {
  /**
   * Not set for older placements: those may stand beside each other where the
   * plan has a single stack.
   */
  readonly rests?: RestsOn;
}

/** A place opened by a command. `seats` follows what the command writes. */
export interface OpenPlace extends PlaceState {
  seats: OpenSeat[];
  readonly zone: Doc<"storageZones">;
  /** The exact position, or the area's default one when it has one. */
  readonly position: Doc<"storagePositions"> | null;
  /** The place itself: it, its floor and its building are in use. */
  readonly active: boolean;
}

export const settingsOf = (
  row: Doc<"stockPlaceSettings"> | null,
): PlaceSettings =>
  row
    ? {
        ...(row.closedReason === undefined ? {} : { closed: row.closedReason }),
        ...(row.palletWidthMm === undefined ? {} : { pw: row.palletWidthMm }),
        ...(row.palletDepthMm === undefined ? {} : { pd: row.palletDepthMm }),
        ...(row.palletHeightMm === undefined ? {} : { ph: row.palletHeightMm }),
        ...(row.stackHigh === undefined ? {} : { high: row.stackHigh }),
        ...(row.condition === undefined
          ? {}
          : { condition: conditionKey(row.condition) }),
        ...(row.countedAt === undefined ? {} : { countedAt: row.countedAt }),
      }
    : {};

const holdRow = (p: HeldPlacement): HoldRow => ({
  id: p._id,
  palletId: p.palletId,
  zoneId: p.zoneId,
  stored: p.status === "STORED",
  ...(p.supportPositionId ? { positionId: p.supportPositionId } : {}),
  ...(p.mode === "LOCATION_ONLY"
    ? {}
    : p.slot
      ? { slot: p.slot }
      : {
          x: p.xMm,
          y: p.yMm,
          z: p.zMm,
          ...(p.supportPalletId ? { onPalletId: p.supportPalletId } : {}),
        }),
});

interface OnPosition {
  readonly supportPositionId?: Id<"storagePositions"> | undefined;
  readonly supportPalletId?: Id<"finishedGoodsPallets"> | null | undefined;
}

/**
 * The older pages only write down the exact position of the lowest pallet of
 * a stack: the ones on it stand on the same one.
 */
export function holdRows(placements: readonly HeldPlacement[]): HoldRow[] {
  const under = new Map<string, OnPosition>();
  for (const p of placements)
    if (p.status === "STORED") under.set(p.palletId, p);
  return placements.map((p) => {
    let base: OnPosition | undefined = p;
    for (let level = 0; base && !base.supportPositionId; level++)
      base =
        base.supportPalletId && level < MAX_STACK
          ? under.get(base.supportPalletId)
          : undefined;
    return holdRow(
      base?.supportPositionId
        ? { ...p, supportPositionId: base.supportPositionId }
        : p,
    );
  });
}

export const palletRow = (p: OccupancyPallet): PalletRow => ({
  id: p._id,
  code: p.code,
  productId: p.productId,
  // The older pages keep what somebody typed, in small letters as well.
  lot: lotKey(p.lot ?? ""),
  pieces: p.quantity,
  w: p.sizeMm?.w ?? null,
  d: p.sizeMm?.d ?? null,
  h: p.sizeMm?.h ?? null,
  since: p.since ?? 0,
  rev: p.rev ?? 0,
  ...(p.expiresOn === undefined ? {} : { expires: p.expiresOn }),
  ...(p.holdReason === undefined ? {} : { hold: p.holdReason }),
  ...(p.shipmentId === undefined ? {} : { shipmentId: p.shipmentId }),
  ...(p.fetched === undefined ? {} : { fetched: true as const }),
  ...(p.ofJob ? { ofJob: true } : {}),
  ...(p.next === undefined ? {} : { next: p.next }),
  ...(p.placementId === undefined ? {} : { holdId: p.placementId }),
  ...(p.moveState === undefined
    ? {}
    : { move: p.moveState === "MOVING" ? "moving" : "planned" }),
});
export const palletRowOf = (
  pallet: Doc<"finishedGoodsPallets">,
  move?: Move | null,
): PalletRow =>
  palletRow({
    ...palletFacts(pallet),
    ...(move
      ? { moveState: move.status === "IN_TRANSIT" ? "MOVING" : "PLANNED" }
      : {}),
  });

/** The move somebody planned or is carrying out for this pallet. */
export async function activeMove(
  ctx: TenantFunctionContext,
  palletId: string,
): Promise<Move | null> {
  for (const status of ["IN_TRANSIT", "RESERVED"] as const) {
    const move = await ctx.tenantDb
      .byIndex<Move>("finishedGoodsMoves", "by_orgId_palletId_status", [
        { field: "palletId", value: palletId },
        { field: "status", value: status },
      ])
      .first();
    if (move) return move;
  }
  return null;
}

export interface ZoneStock {
  readonly holds: readonly HoldRow[];
  readonly pallets: ReadonlyMap<string, PalletRow>;
  /** By placement, for those of the map. */
  readonly rests: ReadonlyMap<string, RestsOn>;
}

const restsOf = (placements: readonly HeldPlacement[]) =>
  new Map<string, RestsOn>(
    placements.flatMap((p) =>
      p.mode !== "LOCATION_ONLY" && p.slot
        ? [[p._id, { on: p.supportPalletId ?? null, zMm: p.zMm }]]
        : [],
    ),
  );

/** Straight from the placements, for places without a derived row. */
async function readZone(
  ctx: TenantFunctionContext,
  zoneId: string,
  moves: boolean,
): Promise<ZoneStock> {
  const placements = (
    await Promise.all(
      HELD.map((status) =>
        ctx.tenantDb
          .byIndex<Placement>(
            "finishedGoodsPlacements",
            "by_orgId_zoneId_status",
            [
              { field: "zoneId", value: zoneId },
              { field: "status", value: status },
            ],
          )
          .all(MAX_HELD),
      ),
    )
  ).flat();
  const ids = [...new Set(placements.map((p) => p.palletId))];
  const rows = await Promise.all(
    ids.map(async (id) => {
      const [pallet, move] = await Promise.all([
        ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          id,
        ),
        moves ? activeMove(ctx, id) : null,
      ]);
      return pallet && palletRowOf(pallet, move);
    }),
  );
  return {
    holds: holdRows(placements),
    rests: restsOf(placements),
    pallets: new Map(rows.flatMap((row) => (row ? [[row.id, row]] : []))),
  };
}

/**
 * Reads what stands in an area: from its derived row when those are in step,
 * else from the placements.
 */
export function zoneStockReader(
  ctx: TenantFunctionContext,
  warehouseId: string,
  {
    direct = false,
    moves = true,
  }: {
    /** For a command that wrote: derived rows follow only when it ends. */
    readonly direct?: boolean | undefined;
    /** Is it asked which pallets move? That can take reads of its own. */
    readonly moves?: boolean;
  } = {},
) {
  let ready: Promise<boolean> | undefined;
  return async (zoneId: string): Promise<ZoneStock> => {
    ready ??= direct
      ? Promise.resolve(false)
      : zoneOccupancyReady(ctx.tenantDb, warehouseId);
    if (!(await ready)) return readZone(ctx, zoneId, moves);
    const entries = await zoneOccupancyEntries(ctx.tenantDb, zoneId);
    if (!entries) return readZone(ctx, zoneId, moves);
    const pallets = new Map<string, PalletRow>();
    for (const [id, facts] of entries.pallets) {
      const row = palletRow(facts);
      if (!moves || facts.activeMove !== undefined || !facts.placementId)
        pallets.set(id, row);
      else {
        const move = await activeMove(ctx, id);
        pallets.set(id, {
          ...row,
          ...(move
            ? { move: move.status === "IN_TRANSIT" ? "moving" : "planned" }
            : {}),
        });
      }
    }
    return {
      holds: holdRows(entries.placements),
      rests: restsOf(entries.placements),
      pallets,
    };
  };
}

export async function placeSettingsRow(
  ctx: TenantFunctionContext,
  locationId: string,
) {
  return ctx.tenantDb
    .byIndex<Doc<"stockPlaceSettings">>(
      "stockPlaceSettings",
      "by_orgId_locationId",
      [{ field: "locationId", value: locationId }],
    )
    .unique();
}

/** Only the newest can still wait to be counted, so older ones may be left out. */
const MAX_LINES_OF_PLACE = 50;
/**
 * The open counts' lines for one place. Normally none or one; those that were
 * counted stay until somebody approves their count.
 */
export async function activeCountLines(
  ctx: TenantFunctionContext,
  locationId: string,
) {
  return ctx.tenantDb
    .byIndex<Doc<"stockCountLines">>(
      "stockCountLines",
      "by_orgId_locationId_active",
      [
        { field: "locationId", value: locationId },
        { field: "active", value: true },
      ],
    )
    .take(MAX_LINES_OF_PLACE, "desc");
}
/** Of all counts in a building that are not approved yet. */
const MAX_ACTIVE_LINES = 5_000;
/** The open counts' lines of a whole building. */
export const activeLinesIn = (ctx: TenantFunctionContext, buildingId: string) =>
  ctx.tenantDb
    .byIndex<Doc<"stockCountLines">>(
      "stockCountLines",
      "by_orgId_buildingId_active",
      [
        { field: "buildingId", value: buildingId },
        { field: "active", value: true },
      ],
    )
    .all(MAX_ACTIVE_LINES);

/** Must the place stay as it is until this line is counted? */
export const keptStill = (line: Doc<"stockCountLines">) =>
  line.active && line.still && line.status !== "COUNTED";

type Layout = Pick<OpenPlace, "zone" | "position">;

async function layoutOf(
  ctx: TenantFunctionContext,
  locationId: string,
): Promise<Layout | null> {
  const db = ctx.tenantDb;
  const at = [{ field: "locationId", value: locationId }];
  const [zone, position] = await Promise.all([
    db
      .byIndex<Doc<"storageZones">>("storageZones", "by_orgId_locationId", at)
      .first(),
    db
      .byIndex<Doc<"storagePositions">>(
        "storagePositions",
        "by_orgId_locationId",
        at,
      )
      .first(),
  ]);
  if (zone) return { zone, position };
  const parent =
    position &&
    (await db.get<Doc<"storageZones">>("storageZones", position.zoneId));
  return parent ? { zone: parent, position } : null;
}

/** The place is an area without exact positions: then only it is read. */
async function areaAt(
  ctx: TenantFunctionContext,
  zoneId: string,
  locationId: string,
): Promise<Layout | null> {
  const zone = await ctx.tenantDb.get<Doc<"storageZones">>(
    "storageZones",
    zoneId,
  );
  return zone?.locationId === locationId && (zone.mode ?? "SIMPLE") === "SIMPLE"
    ? { zone, position: null }
    : null;
}

/** Of a whole building. With more, each place is asked for its own. */
const MAX_MARKS = 1_000;
async function marksIn(ctx: TenantFunctionContext, buildingId: string) {
  const [settings, lines] = await Promise.all([
    ctx.tenantDb
      .byIndex<Doc<"stockPlaceSettings">>(
        "stockPlaceSettings",
        "by_orgId_buildingId",
        [{ field: "buildingId", value: buildingId }],
      )
      .upTo(MAX_MARKS),
    ctx.tenantDb
      .byIndex<Doc<"stockCountLines">>(
        "stockCountLines",
        "by_orgId_buildingId_active",
        [
          { field: "buildingId", value: buildingId },
          { field: "active", value: true },
        ],
      )
      .upTo(MAX_MARKS),
  ]);
  return { settings, lines };
}

/** Is the area divided into exact positions? Only those from before layouts. */
async function hasExactPositions(
  ctx: TenantFunctionContext,
  zone: Doc<"storageZones">,
) {
  if ((zone.mode ?? "SIMPLE") === "SIMPLE") return false;
  // At most one of them is the default one.
  const positions = await ctx.tenantDb
    .byIndex<Doc<"storagePositions">>(
      "storagePositions",
      "by_orgId_zoneId_status_code",
      [
        { field: "zoneId", value: zone._id },
        { field: "status", value: "ACTIVE" },
      ],
    )
    .take(2);
  return positions.some((position) => !position.isDefault);
}

/**
 * Where a place is and whether it is in use, without its pallets. Its area
 * says so: the `locations` rows of older layouts do not know their building.
 */
export async function siteOf(
  ctx: TenantFunctionContext,
  warehouseId: string,
  locationId: string,
) {
  const layout = await layoutOf(ctx, locationId);
  if (layout?.zone.warehouseId !== warehouseId) return null;
  const { zone, position } = layout;
  const exact = position && !position.isDefault ? position : null;
  return {
    code: exact?.code ?? zone.code,
    buildingId: zone.buildingId,
    active:
      zone.status === "ACTIVE" &&
      (exact
        ? exact.status === "ACTIVE"
        : !(await hasExactPositions(ctx, zone))),
  };
}

/**
 * Opens places for one command and keeps them, so every step of the command
 * sees what the steps before it did.
 */
export function openPlaces(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  {
    together = false,
    ...options
  }: Parameters<typeof zoneStockReader>[2] & {
    /**
     * For many places in one call: what is set and what is counted is read
     * once for each building, and a place costs half as many reads. It then
     * also looks again when something is set or counted elsewhere in there.
     */
    readonly together?: boolean;
  } = {},
) {
  const stock = zoneStockReader(ctx, warehouseId, options);
  const opened = new Map<string, Promise<OpenPlace | null>>();
  const floors = new Map<string, Promise<Doc<"storageFloors"> | null>>();
  const buildings = new Map<string, Promise<Doc<"storageBuildings"> | null>>();
  const once = <T>(
    cache: Map<string, Promise<T>>,
    id: string,
    read: () => Promise<T>,
  ) => {
    const found = cache.get(id) ?? read();
    cache.set(id, found);
    return found;
  };

  const marked = new Map<string, ReturnType<typeof marksIn>>();
  /** What was set for a place, and the open counts' lines for it. */
  const marksOf = async (buildingId: string, locationId: string) => {
    const all =
      together &&
      (await once(marked, buildingId, () => marksIn(ctx, buildingId)));
    const at = (row: { readonly locationId: string }) =>
      row.locationId === locationId;
    return Promise.all([
      all && !all.settings.truncated
        ? (all.settings.rows.find(at) ?? null)
        : placeSettingsRow(ctx, locationId),
      all && !all.lines.truncated
        ? all.lines.rows.filter(at)
        : activeCountLines(ctx, locationId),
    ]);
  };

  const load = async (
    locationId: string,
    zoneId: string | undefined,
  ): Promise<OpenPlace | null> => {
    const layout =
      (together && zoneId ? await areaAt(ctx, zoneId, locationId) : null) ??
      (await layoutOf(ctx, locationId));
    if (layout?.zone.warehouseId !== warehouseId) return null;
    const { zone, position } = layout;
    const db = ctx.tenantDb;
    const [building, floor, [settings, lines], held] = await Promise.all([
      once(buildings, zone.buildingId, () =>
        db.get<Doc<"storageBuildings">>("storageBuildings", zone.buildingId),
      ),
      once(floors, zone.floorId, () =>
        db.get<Doc<"storageFloors">>("storageFloors", zone.floorId),
      ),
      marksOf(zone.buildingId, locationId),
      stock(zone._id),
    ]);
    if (!building || !floor) return null;
    const place = placeOfRows(zone, position, floor.floorNumber);
    const own = settingsOf(settings);
    const exact = position !== null && !position.isDefault;
    // The map shows the exact positions of such an area, not the area itself.
    const divided = !exact && (await hasExactPositions(ctx, zone));
    return {
      place,
      settings: own,
      counting: lines.some(keptStill),
      seats: seatsOf(
        place,
        own,
        holdsOf(place, exact, held.holds),
        held.pallets,
      ).map((seat) => {
        const rests = held.rests.get(seat.holdId);
        return rests ? { ...seat, rests } : seat;
      }),
      zone,
      position,
      active:
        zone.status === "ACTIVE" &&
        building.status === "ACTIVE" &&
        !divided &&
        (!exact || position.status === "ACTIVE"),
    };
  };
  /** `zoneId`: the area a pallet of it stands in, when that is known. */
  const open = (locationId: string, zoneId?: string) =>
    once(opened, locationId, () => load(locationId, zoneId));

  return {
    open,
    /** The place a placement is on. */
    async openFor(placement: OnPlace) {
      return open(await placeIdOf(ctx, placement));
    },
  };
}
export type Places = ReturnType<typeof openPlaces>;

/** The place as if nothing stood there: only the size of a pallet counts. */
export const asEmpty = (open: OpenPlace): OpenPlace => ({
  ...open,
  seats: [],
  counting: false,
  settings: { ...open.settings, closed: undefined },
});
/** Is it larger than a level of the place takes, or not measured? */
export const isTooBig = (open: OpenPlace, pallet: PalletRow) =>
  roomIn(asEmpty(open), [{ ...pallet, shipmentId: open.place.id }], () => "")
    .refusal !== undefined;

/** What says where a placement is. Those of the map have a `slot`. */
interface OnPlace extends OnPosition {
  readonly locationId: Id<"locations">;
  readonly slot?: Seat | undefined;
}

/** The `locations` id of the place a placement is on. */
export async function placeIdOf(
  ctx: TenantFunctionContext,
  placement: OnPlace,
): Promise<Id<"locations">> {
  const { locationId, supportPalletId } = placement;
  if (!placement.supportPositionId)
    // As in `holdRows`: the lowest pallet of the stack knows the position.
    return supportPalletId && !placement.slot
      ? spotId(ctx, { locationId, supportPalletId })
      : locationId;
  const position = await ctx.tenantDb.get<Doc<"storagePositions">>(
    "storagePositions",
    placement.supportPositionId,
  );
  return position && !position.isDefault ? position.locationId : locationId;
}

/**
 * Whether a place has to stay as it is until it is counted. That alone costs
 * far less than to open the place.
 */
export function stillReader(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<boolean>>();
  return async (placement: OnPlace) => {
    const id = await placeIdOf(ctx, placement);
    const still =
      known.get(id) ??
      activeCountLines(ctx, id).then((lines) => lines.some(keptStill));
    known.set(id, still);
    return still;
  };
}

/** The product's storage conditions, for the shared fit rules. */
