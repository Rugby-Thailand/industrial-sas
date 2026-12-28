/**
 * What the storage map reads: the buildings, their layout, the pallets on
 * every place, what waits for a place, products and settings.
 *
 * The map asks for the layout once and for the stock in parts of a few areas,
 * so a pallet that moves sends one part again and not the building.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { HoldRow, PalletRow } from "../model/stock/assemble";
import type { BoardPlace, BoardProduct } from "../model/stock/board";
import type { CompiledLayout } from "../model/storageMap/language";
import {
  drawingOfRow,
  floorsOfRows,
  placeOfRows,
} from "../model/storageMap/rows";
import {
  keptStill,
  palletRowOf,
  placeIdOf,
  settingsOf,
  zoneStockReader,
} from "./places";
import { bookOf } from "./productsShared";
import { boardProduct, stockProductRow, stockRules } from "./rules";
import {
  buildingArgs,
  buildingOf,
  MAX_AREAS,
  ofWarehouse,
  rowOf,
  warehouseArgs,
} from "./shared";

const MAX_BUILDINGS = 50;
/** Its number reads "99+" from here. */
const MAX_COMING = 100;
const MAX_POSITIONS = 5_000;
/** Areas in one part of the stock. */
const MAX_PART = 100;
const MAX_PROBLEMS = 500;
/**
 * Of each status. Pages take this list for all there is, so it has room for
 * the opening stock of a full building.
 */
const MAX_WAITING = 2_000;
/** For sums, which are wrong when some of it is left out. */
const MAX_WAITING_IN_TOTALS = 3_000;
/** Each part waits for the one before it, so most warehouses need one. */
const PRODUCT_PART = 500;

export const buildings = queryWithOrg({
  args: warehouseArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { rows } = await ctx.tenantDb
      .byIndex<Doc<"storageBuildings">>(
        "storageBuildings",
        "by_orgId_warehouseId_status_code",
        [
          { field: "warehouseId", value: args.warehouseId },
          { field: "status", value: "ACTIVE" },
        ],
      )
      .upTo(MAX_BUILDINGS);
    return Promise.all(
      rows.map(async (row) => {
        const { rows: sent } = await ctx.tenantDb
          .byIndex<Doc<"stockTransfers">>(
            "stockTransfers",
            "by_orgId_toBuildingId_status_sentAt",
            [
              { field: "toBuildingId", value: row._id },
              { field: "status", value: "ON_THE_WAY" },
            ],
          )
          .upTo(MAX_COMING);
        return {
          id: row._id,
          code: row.code,
          name: row.name,
          /** Drawn from a layout in code. */
          planned: row.layoutPlan !== undefined,
          /** Transfers on their way to it. */
          coming: sent.length,
        };
      }),
    );
  },
});

/** A building as the map draws it. Changes only when a layout is applied. */
export interface BoardLayout extends Pick<
  CompiledLayout,
  "name" | "w" | "d" | "h" | "floors" | "areas" | "racks" | "signs"
> {
  readonly id: Id<"storageBuildings">;
  readonly code: string;
  readonly version: number;
  /** In the order of the plan. */
  readonly places: readonly BoardPlace[];
}

export const layout = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args): Promise<BoardLayout | null> => {
    const building = await buildingOf(ctx, args);
    if (!building) return null;
    const db = ctx.tenantDb;
    const at = [{ field: "buildingId", value: building._id }];
    const readFloors = async () => {
      const floors = await db
        .byIndex<Doc<"storageFloors">>(
          "storageFloors",
          "by_orgId_buildingId_floorNumber",
          at,
        )
        .all(100);
      // Areas that got another code stay archived, so only the active count.
      const zones = await Promise.all(
        floors.map((floor) =>
          db
            .byIndex<Doc<"storageZones">>(
              "storageZones",
              "by_orgId_floorId_status_code",
              [
                { field: "floorId", value: floor._id },
                { field: "status", value: "ACTIVE" },
              ],
            )
            .all(MAX_AREAS),
        ),
      );
      return { floors, zones: zones.flat() };
    };
    const [{ floors, zones }, drawing] = await Promise.all([
      readFloors(),
      db
        .byIndex<Doc<"storageLayoutDrawings">>(
          "storageLayoutDrawings",
          "by_orgId_buildingId",
          at,
        )
        .unique(),
    ]);
    const number = new Map(floors.map((f) => [f._id, f.floorNumber]));
    const active = zones.sort(
      (a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0),
    );
    const places = await Promise.all(
      active.map(async (zone) => {
        const floor = number.get(zone.floorId)!;
        // Only areas drawn before layouts were code have exact positions.
        const exact =
          (zone.mode ?? "SIMPLE") === "SIMPLE"
            ? []
            : (
                await db
                  .byIndex<Doc<"storagePositions">>(
                    "storagePositions",
                    "by_orgId_zoneId_status_code",
                    [
                      { field: "zoneId", value: zone._id },
                      { field: "status", value: "ACTIVE" },
                    ],
                  )
                  .all(MAX_POSITIONS)
              ).filter((position) => !position.isDefault);
        return exact.length
          ? exact.map((position) => placeOfRows(zone, position, floor))
          : [placeOfRows(zone, null, floor)];
      }),
    );
    return {
      id: building._id,
      code: building.code,
      version: building.version,
      name: building.name,
      w: building.widthMm,
      d: building.depthMm,
      h: building.defaultFloorHeightMm,
      floors: floorsOfRows(building, floors),
      places: places.flat(),
      ...drawingOfRow(drawing),
    };
  },
});

/** One part of a building's stock: what stands in these areas. */
export const stock = queryWithOrg({
  args: { ...warehouseArgs, zoneIds: v.array(v.id("storageZones")) },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageZones" },
  warehouseId: ofWarehouse,
  handler: async (
    ctx,
    args,
  ): Promise<{ holds: HoldRow[]; pallets: PalletRow[] } | null> => {
    if (args.zoneIds.length > MAX_PART) return null;
    const { warehouseId } = args;
    const read = zoneStockReader(ctx, warehouseId);
    // The ids come from the caller, so they may be of another warehouse.
    const zones = await Promise.all(
      args.zoneIds.map((id) =>
        rowOf<Doc<"storageZones">>(ctx, "storageZones", warehouseId, id),
      ),
    );
    const parts = await Promise.all(
      zones.flatMap((zone) => (zone ? [read(zone._id)] : [])),
    );
    // A pallet that moves holds two places, maybe in two areas.
    const pallets = new Map(parts.flatMap((part) => [...part.pallets]));
    return {
      holds: parts.flatMap((part) => part.holds),
      pallets: [...pallets.values()],
    };
  },
});

/** What was set or is going on per place: limits, closed, counts, problems. */
export const marks = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPlaceSettings" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const db = ctx.tenantDb;
    const building = { field: "buildingId", value: args.buildingId };
    if (!(await buildingOf(ctx, args))) return null;
    const [settings, counting, problems] = await Promise.all([
      db
        .byIndex<Doc<"stockPlaceSettings">>(
          "stockPlaceSettings",
          "by_orgId_buildingId",
          [building],
        )
        .all(MAX_AREAS),
      db
        .byIndex<Doc<"stockCountLines">>(
          "stockCountLines",
          "by_orgId_buildingId_active",
          [building, { field: "active", value: true }],
        )
        .all(MAX_AREAS),
      db
        .byIndex<Doc<"stockProblems">>(
          "stockProblems",
          "by_orgId_buildingId_status",
          [building, { field: "status", value: "OPEN" }],
        )
        .upTo(MAX_PROBLEMS),
    ]);
    const counts = new Map(
      await Promise.all(
        [...new Set(counting.map(({ countId }) => countId))].map(
          async (id) =>
            [id, await db.get<Doc<"stockCounts">>("stockCounts", id)] as const,
        ),
      ),
    );
    return {
      settings: settings.map((row) => ({
        placeId: row.locationId,
        ...settingsOf(row),
      })),
      counting: counting.map((line) => ({
        placeId: line.locationId,
        countId: line.countId,
        status: line.status,
        still: keptStill(line),
        /** Whoever counts must not read the number of the system. */
        blind: counts.get(line.countId)?.blind === true,
      })),
      problems: problems.rows.map(({ _id, palletId, locationId }) => ({
        id: _id,
        ...(palletId ? { palletId } : {}),
        ...(locationId ? { placeId: locationId } : {}),
      })),
    };
  },
});

export const rules = queryWithOrg({
  args: warehouseArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  handler: (ctx, args) => stockRules(ctx, args.warehouseId),
});

/** Pallets without a place: they wait for one, or a count did not find them. */
export const unplaced = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const building = await buildingOf(ctx, args);
    if (!building) return null;
    const [{ waiting, truncated }, first, missing] = await Promise.all([
      waitingPallets(ctx, args.warehouseId, building._id),
      bookOf(ctx, args.warehouseId),
      ctx.tenantDb
        .byIndex<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          "by_orgId_warehouseId_retirementKind_waitingBuildingId",
          [
            { field: "warehouseId", value: args.warehouseId },
            { field: "retirementKind", value: "MISSING" },
            { field: "waitingBuildingId", value: building._id },
          ],
        )
        .upTo(MAX_WAITING),
    ]);
    return {
      waiting: waiting.map((pallet) => palletRowOf(pallet)),
      /** Of those, what the sums of the first building have (`countsHere`). */
      countedElsewhere: waiting
        .filter((pallet) => !countsHere(pallet, building._id, first))
        .map(({ _id }) => _id),
      missing: missing.rows.map((pallet) => ({
        ...palletRowOf(pallet),
        missingSince: pallet.retiredAt,
        ...(pallet.missingFromLocationId
          ? { lastPlaceId: pallet.missingFromLocationId }
          : {}),
      })),
      truncated: truncated || missing.truncated,
    };
  },
});

export const WAITING_STATUSES = [
  "AWAITING_PLACEMENT",
  "AWAITING_MEASUREMENT",
] as const;

/**
 * The pallets that wait in one status: in this building, or, without one,
 * those that do not say where. Oldest rows first.
 */
export const waitingRange = (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  status: (typeof WAITING_STATUSES)[number],
  buildingId: Id<"storageBuildings"> | undefined,
) =>
  ctx.tenantDb.byIndex<Doc<"finishedGoodsPallets">>(
    "finishedGoodsPallets",
    "by_orgId_warehouseId_waiting",
    [
      { field: "warehouseId", value: warehouseId },
      { field: "retiredAt", value: undefined, missing: true },
      { field: "status", value: status },
      // Not the ones that are on their way to another building.
      { field: "transferId", value: undefined, missing: true },
      {
        field: "waitingBuildingId",
        ...(buildingId
          ? { value: buildingId }
          : { value: undefined, missing: true as const }),
      },
    ],
  );

/**
 * What waits for a place in one building, longest first. Older pallets do not
 * say where they wait, so every building shows them.
 */
export async function waitingPallets(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId: Id<"storageBuildings">,
  most = MAX_WAITING,
) {
  const groups = await Promise.all(
    WAITING_STATUSES.flatMap((status) =>
      [buildingId, undefined].map((where) =>
        waitingRange(ctx, warehouseId, status, where).upTo(most),
      ),
    ),
  );
  const since = (pallet: Doc<"finishedGoodsPallets">) =>
    pallet.statusChangedAt ?? pallet.updatedAt;
  return {
    waiting: groups
      .flatMap((group) => group.rows)
      .sort((a, b) => since(a) - since(b)),
    truncated: groups.some((group) => group.truncated),
  };
}

/**
 * Pallets that do not say where they wait count in the first building, or
 * every building would have them once more.
 */
const countsHere = (
  pallet: Pick<Doc<"finishedGoodsPallets">, "waitingBuildingId">,
  buildingId: string,
  first: string | null,
) => first === buildingId || pallet.waitingBuildingId !== undefined;

/** The same for totals. */
export async function waitingInTotals(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingId: Id<"storageBuildings">,
) {
  const [{ waiting, truncated }, first] = await Promise.all([
    waitingPallets(ctx, warehouseId, buildingId, MAX_WAITING_IN_TOTALS),
    bookOf(ctx, warehouseId),
  ]);
  return {
    waiting: waiting.filter((pallet) => countsHere(pallet, buildingId, first)),
    truncated,
  };
}

/** The warehouse's products, in large parts. The map keeps them all. */
export const products = queryWithOrg({
  args: { ...warehouseArgs, from: v.optional(v.number()) },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsProducts" },
  warehouseId: ofWarehouse,
  handler: async (
    ctx,
    args,
  ): Promise<{ products: BoardProduct[]; next: number | null }> => {
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        "by_orgId_warehouseId",
        [{ field: "warehouseId", value: args.warehouseId }],
        args.from === undefined
          ? undefined
          : {
              field: "_creationTime",
              // The last one again: another may be of the same moment.
              lower: { value: args.from, inclusive: true },
            },
      )
      .upTo(PRODUCT_PART);
    return {
      products: await Promise.all(
        rows.map(async (product) =>
          boardProduct(product, await stockProductRow(ctx, product._id)),
        ),
      ),
      next: truncated ? rows.at(-1)!._creationTime : null,
    };
  },
});

export type Found =
  | {
      readonly kind: "place";
      readonly id: Id<"locations">;
      readonly code: string;
      readonly buildingId: Id<"storageBuildings">;
      readonly active: boolean;
    }
  | {
      readonly kind: "pallet";
      readonly id: Id<"finishedGoodsPallets">;
      readonly code: string;
      /** Where it stands or waits. */
      readonly placeId?: Id<"locations">;
      readonly buildingId?: Id<"storageBuildings">;
      readonly transferId?: Id<"stockTransfers">;
      readonly left?: NonNullable<
        Doc<"finishedGoodsPallets">["retirementKind"]
      >;
    };

/** What a scanned label or a typed code means, in any building. */
export const find = queryWithOrg({
  args: { ...warehouseArgs, code: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "locations" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args): Promise<Found | null> => {
    const code = args.code.trim();
    if (!code || code.length > 500) return null;
    const pallet = await palletByCode(ctx, args.warehouseId, code);
    if (pallet) return foundPallet(ctx, pallet);
    return placeByCode(ctx, args.warehouseId, code);
  },
});

const PALLET_LABEL = "ISAS:PALLET:1:";
const PLACE_LABEL = "ISAS:LOCATION:1:";

export async function palletByCode(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  code: string,
) {
  if (code.startsWith(PALLET_LABEL))
    return rowOf<Doc<"finishedGoodsPallets">>(
      ctx,
      "finishedGoodsPallets",
      warehouseId,
      code.slice(PALLET_LABEL.length),
    );
  if (code.startsWith("ISAS:")) return null;
  const plain = code.toUpperCase();
  // People leave out the "P-" and the zeros of the printed code.
  const digits = /^(?:P-?)?0*(\d{1,6})$/.exec(plain)?.[1];
  for (const value of new Set([
    plain,
    ...(digits ? [`P-${digits.padStart(6, "0")}`] : []),
  ])) {
    const row = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsPallets">>(
        "finishedGoodsPallets",
        "by_orgId_warehouseId_code",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "code", value },
        ],
      )
      .first();
    if (row) return row;
  }
  return null;
}

async function foundPallet(
  ctx: TenantFunctionContext,
  pallet: Doc<"finishedGoodsPallets">,
): Promise<Found> {
  const placement =
    pallet.retiredAt === undefined && pallet.placementId
      ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
          "finishedGoodsPlacements",
          pallet.placementId,
        )
      : null;
  const buildingId = placement?.buildingId ?? pallet.waitingBuildingId;
  return {
    kind: "pallet",
    id: pallet._id,
    code: pallet.code,
    ...(placement ? { placeId: await placeIdOf(ctx, placement) } : {}),
    ...(buildingId ? { buildingId } : {}),
    ...(pallet.transferId ? { transferId: pallet.transferId } : {}),
    ...(pallet.retiredAt === undefined
      ? {}
      : { left: pallet.retirementKind ?? "OTHER" }),
  };
}

export async function placeByCode(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  code: string,
): Promise<Found | null> {
  const db = ctx.tenantDb;
  const label = code.startsWith(PLACE_LABEL);
  if (!label && code.startsWith("ISAS:")) return null;
  const by = label
    ? { index: "by_orgId_locationId", value: code.slice(PLACE_LABEL.length) }
    : { index: "by_orgId_warehouseId_code", value: code.toUpperCase() };
  const equality = label
    ? [{ field: "locationId", value: by.value }]
    : [
        { field: "warehouseId", value: warehouseId },
        { field: "code", value: by.value },
      ];
  const [zones, positions] = await Promise.all([
    db.byIndex<Doc<"storageZones">>("storageZones", by.index, equality).take(5),
    db
      .byIndex<Doc<"storagePositions">>("storagePositions", by.index, equality)
      .take(5),
  ]);
  const rows = [...zones, ...positions.filter((row) => !row.isDefault)].filter(
    (row) => row.warehouseId === warehouseId,
  );
  const row = rows.find((item) => item.status === "ACTIVE") ?? rows[0];
  return row
    ? {
        kind: "place",
        id: row.locationId,
        code: row.code,
        buildingId: row.buildingId,
        active: row.status === "ACTIVE",
      }
    : null;
}
