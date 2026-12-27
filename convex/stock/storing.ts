/**
 * The storekeeper's phone: what comes next for one pallet, and a spot for it.
 *
 * It does not load the storage map. It reads the building's spots and how many
 * pallets each one holds, and then opens only the few spots that could be
 * offered, with the same rules and the same order as the map (`suggestPlaces`).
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
import { waitingPallets } from "./board";
import { palletState } from "./handlingPages";
import { pageAbout } from "./historyEntries";
import { signedCustomerReader } from "./jobsReading";
import { loadOf } from "./loadsShared";
import { sheetOf } from "./oldSheets";
import { ownerReader, sharesToCount } from "./palletJobs";
import {
  openPlaces,
  palletRowOf,
  placeIdOf,
  settingsOf,
  type Places,
} from "./places";
import { labelReader } from "./productsShared";
import { productReader, stockRules } from "./rules";
import { ofWarehouse, rowOf, warehouseArgs, MAX_AREAS } from "./shared";
import { isUncounted } from "./storingRules";

type Pallet = Doc<"finishedGoodsPallets">;
type Zone = Doc<"storageZones">;
type Building = Doc<"storageBuildings">;

/** As many as the screen counts; more reads "99+". */
const MAX_WAITING = 100;
const MAX_BUILDINGS = 50;
const MAX_PROBLEMS = 500;
/** Pallets of the same product that are looked up to store beside them. */
const MAX_SAME = 60;
/** Spots opened at once of each kind: with the product, part full, empty. */
const EACH_KIND = 8;
/** Later batches, for when those turn out to be full or counted. */
const BATCHES = 4;
/** A report with this reason says that something stands on a spot. */
const TAKEN = "WRONG_SPOT";

export interface StoreSpot {
  readonly id: Id<"locations">;
  readonly code: string;
}
export interface StorePage {
  readonly rules: Pick<Flow, "store" | "label" | "count">;
  readonly building: {
    readonly id: Id<"storageBuildings">;
    readonly code: string;
  } | null;
  readonly waiting: Awaited<ReturnType<typeof waitingFor>>;
  /** Null without a pallet in the call, or when there is no such pallet. */
  readonly pallet: Awaited<ReturnType<typeof palletView>> | null;
  /**
   * The spot on the screen, or the best one when none was chosen. `refused`
   * says why the chosen one cannot take the pallet now.
   */
  readonly spot?: (StoreSpot & { readonly refused: string | null }) | null;
  /** What to offer instead of it. */
  readonly next?: StoreSpot | null;
  /** A spot was asked for that is not in this building. */
  readonly elsewhere?: boolean;
  /** Why there is no spot at all. */
  readonly none?: "NOT_MEASURED" | "FULL" | null;
  /** The row of the spot, and where the rows of its floor are. */
  readonly row?: Awaited<ReturnType<typeof around>>["row"];
  readonly map?: Awaited<ReturnType<typeof around>>["map"];
}

export const spotFor = queryWithOrg({
  args: {
    ...warehouseArgs,
    /** Left out: only what waits. From the address, so it may be anything. */
    palletId: v.optional(v.string()),
    /** The spot on the screen, as the `locations` id or its code. */
    spot: v.optional(v.string()),
    /** Spots somebody passed over, as `locations` ids. */
    skip: v.optional(v.array(v.string())),
    /** For a start without a pallet, and for one that does not say. */
    buildingId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args): Promise<StorePage> => {
    const { warehouseId } = args;
    const [{ flow }, buildings] = await Promise.all([
      stockRules(ctx, warehouseId),
      activeBuildings(ctx, warehouseId),
    ]);
    const rules = { store: flow.store, label: flow.label, count: flow.count };
    const pallet = args.palletId
      ? await rowOf<Pallet>(
          ctx,
          "finishedGoodsPallets",
          warehouseId,
          args.palletId,
        )
      : null;
    const placement =
      pallet?.placementId && pallet.retiredAt === undefined
        ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
            "finishedGoodsPlacements",
            pallet.placementId,
          )
        : null;
    const wanted =
      placement?.buildingId ?? pallet?.waitingBuildingId ?? args.buildingId;
    const building =
      buildings.find(({ _id }) => _id === wanted) ?? buildings[0] ?? null;
    const waiting = await waitingFor(
      ctx,
      warehouseId,
      // What waits in the same building comes first.
      building
        ? [building, ...buildings.filter((one) => one !== building)]
        : [],
      pallet?._id,
    );
    const shared = {
      rules,
      building: building && { id: building._id, code: building.code },
      waiting,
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
    const plan = await planOf(ctx, building);
    const places = openPlaces(ctx, warehouseId);
    if (view.state !== "waits") {
      // It has its spot, so only where that is has to be shown.
      const zone = plan.zones.find(({ _id }) => _id === placement?.zoneId);
      return {
        ...shared,
        pallet: view,
        ...(zone ? await around(ctx, warehouseId, plan, zone) : {}),
      };
    }

    const row = palletRowOf(pallet);
    const products = productReader(ctx, warehouseId);
    const product = await products(pallet.productId);
    const conditionOf = () => product?.condition ?? "";
    const asked = args.spot ?? (await oldSpotOf(ctx, pallet, args.skip));
    const chosen = asked
      ? (plan.zones.find(
          (zone) =>
            zone.locationId === asked ||
            zone.code === asked.trim().toUpperCase(),
        ) ?? null)
      : null;
    const held = await heldByZone(ctx, warehouseId, building._id);
    const ranked = await rank({
      ctx,
      plan,
      places,
      held,
      pallet,
      skip: new Set([
        ...(args.skip ?? []),
        ...(chosen ? [chosen.locationId] : []),
      ]),
      conditionOf,
      rule: (await stockRules(ctx, warehouseId)).suggest,
    });
    const open = chosen ? await places.open(chosen.locationId) : null;
    const room = open?.active ? roomIn(open, [row], conditionOf) : null;
    const best = ranked[0] ?? null;
    const shown = chosen ?? best;
    return {
      ...shared,
      pallet: view,
      spot: shown && {
        ...spotOf(shown),
        refused: chosen
          ? room
            ? (room.refusal?.code ?? null)
            : "CLOSED"
          : null,
      },
      /** What to offer instead of it. */
      next: offeredInstead(chosen ? best : ranked[1]),
      /** A spot was asked for that is not in this building. */
      elsewhere: args.spot !== undefined && !chosen,
      /** Why there is no spot at all. */
      none: shown ? null : row.h === null ? "NOT_MEASURED" : "FULL",
      ...(shown ? await around(ctx, warehouseId, plan, shown, held) : {}),
    };
  },
});

const spotOf = (zone: Zone) => ({ id: zone.locationId, code: zone.code });
const offeredInstead = (zone: Zone | null | undefined) =>
  zone ? spotOf(zone) : null;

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

/** The pallet that waits longest, and how many wait. */
async function waitingFor(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildings: readonly Building[],
  except: Id<"finishedGoodsPallets"> | undefined,
) {
  const seen = new Map<string, Pallet>();
  let more = false;
  for (const building of buildings) {
    const { waiting, truncated } = await waitingPallets(
      ctx,
      warehouseId,
      building._id,
      MAX_WAITING,
    );
    more ||= truncated;
    for (const pallet of waiting)
      // On a truck or on hold: nothing for the storekeeper to fetch now.
      if (
        pallet._id !== except &&
        !pallet.shipmentId &&
        pallet.holdReason === undefined
      )
        seen.set(pallet._id, pallet);
    if (seen.size >= MAX_WAITING) break;
  }
  const [next] = seen.values();
  return {
    count: Math.min(seen.size, MAX_WAITING - 1),
    more: more || seen.size >= MAX_WAITING,
    next: next ? { id: next._id, code: next.code } : null,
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
  const state = palletState(pallet);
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

/** The spots of a building, in the order of its plan. */
async function planOf(ctx: TenantFunctionContext, building: Building) {
  const at = [{ field: "buildingId", value: building._id }];
  const [zones, floors, settings, problems] = await Promise.all([
    ctx.tenantDb
      .byIndex<Zone>("storageZones", "by_orgId_buildingId_code", at)
      .all(MAX_AREAS),
    ctx.tenantDb
      .byIndex<Doc<"storageFloors">>(
        "storageFloors",
        "by_orgId_buildingId_floorNumber",
        at,
      )
      .all(100),
    ctx.tenantDb
      .byIndex<Doc<"stockPlaceSettings">>(
        "stockPlaceSettings",
        "by_orgId_buildingId",
        at,
      )
      .all(MAX_AREAS),
    ctx.tenantDb
      .byIndex<Doc<"stockProblems">>(
        "stockProblems",
        "by_orgId_buildingId_status",
        [...at, { field: "status", value: "OPEN" }],
      )
      .upTo(MAX_PROBLEMS),
  ]);
  const number = new Map(floors.map((floor) => [floor._id, floor.floorNumber]));
  return {
    floors,
    floorOf: (zone: Zone) => number.get(zone.floorId) ?? 1,
    settingsBy: new Map(
      settings.map((one) => [one.locationId, settingsOf(one)]),
    ),
    /** Somebody said that something stands there, and nobody looked yet. */
    reported: new Set(
      problems.rows.flatMap(({ reason, locationId, palletId }) =>
        reason === TAKEN && locationId && !palletId ? [locationId] : [],
      ),
    ),
    zones: zones
      // Areas with exact positions are from before the layouts: scan those.
      .filter(
        ({ status, mode }) =>
          status === "ACTIVE" && (mode ?? "SIMPLE") === "SIMPLE",
      )
      .sort((a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0)),
  };
}
type Plan = Awaited<ReturnType<typeof planOf>>;

/** How many pallets each area holds, stored or kept for one. */
async function heldByZone(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId: Id<"storageBuildings">,
) {
  const held = new Map<string, number>();
  if (await zoneOccupancyReady(ctx.tenantDb, warehouseId)) {
    const rows = await ctx.tenantDb
      .byIndex<Doc<"storageZoneOccupancy">>(
        "storageZoneOccupancy",
        "by_orgId_buildingId",
        [{ field: "buildingId", value: buildingId }],
      )
      .all(MAX_AREAS);
    for (const row of rows) held.set(row.zoneId, row.held);
    return held;
  }
  // Not prepared yet: one read for each pallet that has a place here.
  for (const status of ["STORED", "RESERVED"] as const) {
    const { rows } = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsPlacements">>(
        "finishedGoodsPlacements",
        "by_orgId_buildingId_status",
        [
          { field: "buildingId", value: buildingId },
          { field: "status", value: status },
        ],
      )
      .upTo(MAX_PLACEMENTS);
    for (const { zoneId } of rows)
      held.set(zoneId, (held.get(zoneId) ?? 0) + 1);
  }
  return held;
}
const MAX_PLACEMENTS = 4_000;

const roomOf = (plan: Plan, zone: Zone) =>
  roomFor(
    fitOf(
      placeOfRows(zone, null, plan.floorOf(zone)),
      plan.settingsBy.get(zone.locationId),
    ),
  );

/**
 * The best spots, best first. Only spots that could take the pallet are
 * opened: a few beside the same product, a few part full and a few empty.
 */
async function rank({
  ctx,
  plan,
  places,
  held,
  pallet,
  skip,
  conditionOf,
  rule,
}: {
  readonly ctx: TenantFunctionContext;
  readonly plan: Plan;
  readonly places: Places;
  readonly held: ReadonlyMap<string, number>;
  readonly pallet: Pallet;
  readonly skip: ReadonlySet<string>;
  readonly conditionOf: (productId: string) => string;
  readonly rule: Parameters<typeof suggestPlaces>[4];
}): Promise<Zone[]> {
  const row = palletRowOf(pallet);
  const could = plan.zones.filter((zone) => {
    const place = placeOfRows(zone, null, plan.floorOf(zone));
    if (isStaging(place) && !pallet.shipmentId) return false;
    if (plan.reported.has(zone.locationId)) return false;
    const settings = plan.settingsBy.get(zone.locationId) ?? {};
    // Size and condition, as if nothing stood there.
    const empty: PlaceState = { place, settings, seats: [] };
    return (
      roomIn(empty, [row], conditionOf).free > 0 &&
      (held.get(zone._id) ?? 0) < roomOf(plan, zone)
    );
  });
  // What somebody passed over comes back when nothing else is left.
  const fresh = could.filter((zone) => !skip.has(zone.locationId));
  const open = fresh.length ? fresh : could;

  const beside = await zonesWith(ctx, pallet.productId);
  const kinds = [
    open.filter((zone) => beside.has(zone._id)),
    open.filter((zone) => !beside.has(zone._id) && held.get(zone._id)),
    open.filter((zone) => !beside.has(zone._id) && !held.get(zone._id)),
  ];
  for (let batch = 0; batch < BATCHES; batch++) {
    const some = new Set(
      kinds.flatMap((kind) =>
        kind.slice(batch * EACH_KIND, (batch + 1) * EACH_KIND),
      ),
    );
    if (!some.size) break;
    // In the order of the plan, which the same score keeps.
    const zones = open.filter((zone) => some.has(zone));
    const states = (
      await Promise.all(zones.map((zone) => places.open(zone.locationId)))
    ).flatMap((state) => (state?.active ? [state] : []));
    const rooms = states.map((state) => roomIn(state, [row], conditionOf));
    const best = suggestPlaces(states, rooms, [row], conditionOf, rule);
    if (best.length)
      return best
        .slice(0, 2)
        .map(({ state }) => states.find((one) => one === state)!.zone);
  }
  return [];
}

/** Areas where the newest pallets of this product stand. */
async function zonesWith(ctx: TenantFunctionContext, productId: string) {
  const pallets = await ctx.tenantDb
    .byIndex<Pallet>("finishedGoodsPallets", "by_orgId_productId_status", [
      { field: "productId", value: productId },
      { field: "status", value: "STORED" },
    ])
    .take(MAX_SAME, "desc");
  const placements = await Promise.all(
    pallets.flatMap(({ placementId }) =>
      placementId
        ? [
            ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
              "finishedGoodsPlacements",
              placementId,
            ),
          ]
        : [],
    ),
  );
  return new Set(placements.flatMap((one) => (one ? [one.zoneId] : [])));
}

/** The row of a spot, and where the rows of its floor are. */
async function around(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  plan: Plan,
  spot: Zone,
  known?: ReadonlyMap<string, number>,
) {
  const held = known ?? (await heldByZone(ctx, warehouseId, spot.buildingId));
  const rowName = (zone: Zone) => zone.rowName ?? zone.label;
  const onFloor = plan.zones.filter((zone) => zone.floorId === spot.floorId);
  const rows = new Map<
    string,
    { x: number; y: number; right: number; bottom: number }
  >();
  for (const zone of onFloor) {
    const name = rowName(zone);
    const box = rows.get(name);
    rows.set(name, {
      x: Math.min(box?.x ?? Infinity, zone.xMm),
      y: Math.min(box?.y ?? Infinity, zone.yMm),
      right: Math.max(box?.right ?? 0, zone.xMm + zone.widthMm),
      bottom: Math.max(box?.bottom ?? 0, zone.yMm + zone.depthMm),
    });
  }
  const floor = plan.floors.find(({ _id }) => _id === spot.floorId);
  const boxes = [...rows].map(([name, { x, y, right, bottom }]) => ({
    name,
    x,
    y,
    w: right - x,
    d: bottom - y,
  }));
  return {
    row: {
      name: rowName(spot),
      spots: onFloor
        .filter((zone) => rowName(zone) === rowName(spot))
        .map((zone) => {
          const room = roomOf(plan, zone);
          const taken = held.get(zone._id) ?? 0;
          return {
            id: zone.locationId,
            code: zone.code,
            held: taken,
            free: Math.max(
              0,
              plan.reported.has(zone.locationId) ||
                plan.settingsBy.get(zone.locationId)?.closed !== undefined
                ? 0
                : room - taken,
            ),
          };
        }),
    },
    map: {
      w: floor?.widthMm ?? Math.max(1, ...boxes.map((b) => b.x + b.w)),
      d: floor?.depthMm ?? Math.max(1, ...boxes.map((b) => b.y + b.d)),
      rows: boxes,
    },
  };
}
