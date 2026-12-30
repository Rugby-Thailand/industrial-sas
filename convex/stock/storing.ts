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
import { CODE } from "../model/authorization/featureRegistry";
import { poleHeightOf, turnOf, type PoleLimits } from "../model/stock/areas";
import type { Flow } from "../model/stock/flow";
import { WAITING_STATUSES, waitingRange } from "./board";
import { needsSpot, notGoing } from "./fetchArea";
import { palletState } from "./handlingPages";
import { pageAbout } from "./historyEntries";
import { signedCustomerReader } from "./jobsReading";
import { loadOf } from "./loadsShared";
import { sheetOf } from "./oldSheets";
import { ownerReader, sharesToCount } from "./palletJobs";
import { openPlaces, palletRowOf, placeIdOf } from "./places";
import { labelReader } from "./productsShared";
import {
  areasOf,
  poleOf,
  productReader,
  stockRules,
  stockSettingsRow,
} from "./rules";
import { ofWarehouse, rowOf, warehouseArgs } from "./shared";
import { isUncounted, needsPole } from "./storingRules";
import {
  type Pallet,
  type Zone,
  type Building,
  zoneNamed,
  spotsOf,
  heldIn,
  couldTake,
  inNobodysWay,
  rank,
} from "./storingSpots";
import { rowOrder } from "./rowOrder";
import { type SpotVerdict, verdictOf, rowView, floorView } from "./storingView";

/** As many as the screen counts; more reads "99+". */
const MAX_WAITING = 100;
/** Rows of pallets that are read to count them. */
const MAX_WAITING_ROWS = 300;
const MAX_BUILDINGS = 50;

export interface StoreSpot {
  readonly id: Id<"locations">;
  readonly code: string;
}
interface BuildingName {
  readonly id: Id<"storageBuildings">;
  readonly code: string;
  readonly name: string;
}
export interface StorePage {
  readonly rules: Pick<Flow, "store" | "deep" | "label" | "count" | "height">;
  /** The colours of the pole, while somebody reads heights on it. */
  readonly pole?: PoleLimits;
  readonly building: BuildingName | null;
  readonly buildings: readonly BuildingName[];
  readonly waiting: Awaited<ReturnType<typeof waitingFor>>;
  /** Null without a pallet in the call, or when there is no such pallet. */
  readonly pallet: Awaited<ReturnType<typeof palletView>> | null;
  /**
   * The spot that was asked about, or where the pallet has its place, and
   * whether it would do.
   */
  readonly spot?: (StoreSpot & SpotVerdict) | null;
  /** A spot was asked for that is not in this building. */
  readonly elsewhere?: boolean;
  /** The row of the spot, with what each of its spots holds. */
  readonly row?: Awaited<ReturnType<typeof rowView>>;
}

type FloorView = Awaited<ReturnType<typeof floorView>>;
export interface StoreSuggestion {
  /** The best spot, and the one after it. */
  readonly spot: StoreSpot | null;
  readonly next: StoreSpot | null;
  /**
   * Why there is no spot: `NOT_FOUND` when not every one could be looked at,
   * `BLOCKS` when each free one is in the way of a pallet that leaves sooner.
   */
  readonly none: "NOT_MEASURED" | "FULL" | "NOT_FOUND" | "BLOCKS" | null;
  /** The customer has rows here, and none of them has room for it. */
  readonly ownFull?: boolean;
  /** Where the rows of the floor of the spot are. */
  readonly plan: FloorView["plan"] | null;
  /** How a pallet gets to the row of the spot, and of the next one. */
  readonly ways?: FloorView["ways"];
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
    const [settings, at] = await Promise.all([
      stockSettingsRow(ctx, warehouseId),
      whereabouts(ctx, args),
    ]);
    const { flow } = await stockRules(ctx, warehouseId, settings);
    const { pallet, placement, building, buildings } = at;
    const { store, deep, label, count, height } = flow;
    const rules = { store, deep, label, count, height };
    const shared = {
      rules,
      // One that was fetched to the door stands there, so nobody measures it.
      ...(height === "off" || !pallet || palletState(pallet) === "stored"
        ? {}
        : { pole: poleOf(settings) }),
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
      // Its place is kept, and somebody stands at another one with it.
      const other =
        view.state === "kept" && deep !== "off" && args.spot !== undefined
          ? await zoneNamed(ctx, building, args.spot)
          : null;
      return {
        ...shared,
        pallet: view,
        ...(other && other._id !== zone?._id
          ? {
              spot: {
                ...spotOf(other),
                ...(await verdictOf(ctx, warehouseId, pallet, other, deep)),
              },
            }
          : {}),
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
        ...(await verdictOf(ctx, warehouseId, pallet, zone, deep)),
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
        ...(zone ? await floorView(ctx, building, zone) : {}),
      };
    }
    const [settings, spots] = await Promise.all([
      stockSettingsRow(ctx, warehouseId),
      spotsOf(ctx, building),
    ]);
    const { flow, suggest: rule } = await stockRules(
      ctx,
      warehouseId,
      settings,
    );
    if (
      flow.store === "off" ||
      (palletState(pallet) !== "waiting" && !(await needsSpot(ctx, pallet)))
    )
      return nothing;
    const row = palletRowOf(pallet);
    if (row.h === null) return { ...nothing, none: "NOT_MEASURED" };

    const passed = new Set(args.skip ?? []);
    const old = await oldSpotOf(ctx, pallet, args.skip);
    const seen = spots.zones.find(
      (zone) => zone.locationId === old && zone.locationId !== args.not,
    );
    const products = productReader(ctx, warehouseId);
    const product = await products(pallet.productId);
    const order = flow.deep === "off" ? undefined : rowOrder(ctx);
    const day = await order?.dayOf(pallet);
    const keepFree =
      order && day !== undefined
        ? { order, day, must: flow.deep === "must" }
        : undefined;
    const places = openPlaces(ctx, warehouseId);
    // Where it has to stand in nobody's way, it cannot be stored there.
    const before =
      seen && keepFree?.must
        ? await inNobodysWay(seen, places, keepFree)
        : seen;
    const held = await heldIn(ctx, warehouseId, building._id);
    const conditionOf = () => product?.condition ?? "";
    const could = couldTake(
      spots,
      held,
      pallet,
      new Set([args.not, seen?.locationId]),
      conditionOf,
    );
    const areas = areasOf(settings, building._id);
    const about = {
      customerId: areas.size
        ? (await ownerReader(ctx)(pallet))?.job.customerId
        : undefined,
      height: poleHeightOf(row.h, poleOf(settings)),
    };
    const isOwn = ({ rowName }: Zone) =>
      about.customerId !== undefined &&
      areas.get(rowName)?.customerId === about.customerId;
    const ranked = await rank({
      ...{ ctx, could, places, held, pallet, passed, conditionOf, rule },
      turn: (zone) =>
        !areas.size
          ? 0
          : // Only one that leaves may go to the door, and there it goes first.
            zone.use === "STAGING"
            ? -1
            : turnOf(areas.get(zone.rowName), about),
      ...(keepFree ? { keepFree } : {}),
    });
    const [spot, next] = before ? [before, ...ranked.best] : ranked.best;
    // Its own rows are looked at first, right after the door. So with a spot
    // that is not its own, none of them has room for it, other than one that
    // somebody passed over, or that is on the screen now.
    const ownFull =
      spot !== undefined &&
      spot.use !== "STAGING" &&
      spots.zones.some(isOwn) &&
      ![
        ...(before ? [before] : []),
        ...ranked.best,
        ...spots.zones.filter(
          ({ locationId }) => passed.has(locationId) || locationId === args.not,
        ),
      ].some(isOwn);
    return {
      ...(ownFull ? { ownFull } : {}),
      spot: spot ? spotOf(spot) : null,
      next: next ? spotOf(next) : null,
      none: spot
        ? null
        : !ranked.all
          ? "NOT_FOUND"
          : ranked.blocks || before !== seen
            ? "BLOCKS"
            : "FULL",
      ...(spot
        ? await floorView(ctx, building, spot, { known: spots.standing, next })
        : { plan: null }),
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
    /** Its height as far as anybody knows, in mm, and whether it was read. */
    heightMm: pallet.heightMm ?? null,
    needsPole: needsPole(pallet),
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
