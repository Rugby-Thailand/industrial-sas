/**
 * Two small buildings for the storage map's stock commands.
 *
 * Building A, floor 1:
 *   A01  2 positions, 3 high     A02  1 position, 2 high
 *   SH1  shelf, 2 positions with 2 boards
 *   OUT  waiting to ship, 3 positions, 1 high
 *   DRY  dry goods only, 1 position, 2 high
 * Building B, floor 1: B01  2 positions, 3 high
 */
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { TableNames } from "../../convex/_generated/dataModel";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "./convex-tenant-world";
import { call, expectAllowed, expectWritten } from "./domain-results";

export { call, expectAllowed, expectWritten };

export const DAY = 24 * 60 * 60 * 1000;
export type PlaceCode = "A01" | "A02" | "SH1" | "OUT" | "DRY" | "B01";

interface PlaceShape {
  readonly building: "A" | "B";
  readonly columns: number;
  readonly high: number;
  readonly use?: "SHELF" | "STAGING";
  readonly condition?: string;
}
const PLACES: Readonly<Record<PlaceCode, PlaceShape>> = {
  A01: { building: "A", columns: 2, high: 3 },
  A02: { building: "A", columns: 1, high: 2 },
  SH1: { building: "A", columns: 2, high: 2, use: "SHELF" },
  OUT: { building: "A", columns: 3, high: 1, use: "STAGING" },
  DRY: { building: "A", columns: 1, high: 2, condition: "DRY" },
  B01: { building: "B", columns: 2, high: 3 },
};

export interface PalletOptions {
  readonly product?: "film" | "label";
  readonly pieces?: number;
  readonly lot?: string;
  /** Stands here; without one it waits in building A. */
  readonly at?: readonly [place: PlaceCode, c: number, l: number];
  /** Null: nobody measured it. */
  readonly size?: readonly [w: number, d: number, h: number] | null;
  readonly expiresOn?: string;
  readonly holdReason?: string;
  /** Days in stock. */
  readonly days?: number;
}

export interface StockWorldOptions {
  readonly role?: string;
  /** Rights the role does not have by itself. */
  readonly grants?: readonly string[];
  /** For screens that ask the functions by name. */
  readonly modules?: Parameters<typeof createConvexTenantWorld>[0];
}

export async function createStockWorld(options: StockWorldOptions = {}) {
  const world = await createConvexTenantWorld(options.modules);
  const roleA = options.role ?? "ORG_ADMIN";
  await seedConvexAuthorization(world, {
    roleA,
    extraGrants: { [roleA]: options.grants ?? [] },
  });
  const warehouseId = world.warehouses.alphaA;
  const orgId = world.orgA;
  const stamps = () => ({
    createdAt: Date.now(),
    createdByUserId: world.userA,
    updatedAt: Date.now(),
    updatedByUserId: world.userA,
  });

  const seeded = await world.t.run(async (ctx) => {
    // The daily history has been running for a month.
    await ctx.db.insert("finishedGoodsHistoryStarts", {
      orgId,
      startedAt: Date.now() - 30 * DAY,
    });
    const building = async (code: "A" | "B") => {
      const area = { grossAreaSqMm: 1e9, reservedAreaSqMm: 0 };
      const buildingId = await ctx.db.insert("storageBuildings", {
        orgId,
        warehouseId,
        code,
        name: `Building ${code}`,
        widthMm: 40_000,
        depthMm: 25_000,
        defaultFloorHeightMm: 6_000,
        floorCount: 1,
        totalHeightMm: 6_000,
        ...area,
        usableAreaSqMm: 1e9,
        status: "ACTIVE",
        version: 1,
        ...stamps(),
      });
      const floorId = await ctx.db.insert("storageFloors", {
        orgId,
        warehouseId,
        buildingId,
        floorNumber: 1,
        widthMm: 40_000,
        depthMm: 25_000,
        heightMm: 6_000,
        ...area,
        usableAreaSqMm: 1e9,
        version: 1,
        updatedAt: Date.now(),
        updatedByUserId: world.userA,
      });
      return { buildingId, floorId };
    };
    const buildings = { A: await building("A"), B: await building("B") };
    const places = {} as Record<
      PlaceCode,
      { id: Id<"locations">; zoneId: Id<"storageZones"> }
    >;
    for (const [i, code] of (Object.keys(PLACES) as PlaceCode[]).entries()) {
      const shape = PLACES[code];
      const { buildingId, floorId } = buildings[shape.building];
      const id = await ctx.db.insert("locations", {
        orgId,
        warehouseId,
        code,
        locationType: "FLOOR_BLOCK",
        status: "ACTIVE",
        // Places drawn before layouts were code do not know their building.
      });
      const widthMm = shape.columns * 1_300;
      const at = { xMm: i * 5_000, yMm: 1_000, widthMm, depthMm: 1_200 };
      const zoneId = await ctx.db.insert("storageZones", {
        orgId,
        warehouseId,
        buildingId,
        floorId,
        locationId: id,
        code,
        label: code,
        qrValue: `ISAS:LOCATION:1:${id}`,
        mode: "SIMPLE",
        ...at,
        maxStackHeightMm: 5_000,
        planOrder: i,
        load: {
          widthMm: 1_100,
          depthMm: 1_000,
          heightMm: 1_500,
          high: shape.high,
          columns: shape.columns,
          rows: 1,
        },
        ...(shape.use ? { use: shape.use } : {}),
        ...(shape.condition ? { storageCondition: shape.condition } : {}),
        status: "ACTIVE",
        ...stamps(),
      });
      await ctx.db.insert("storagePositions", {
        orgId,
        warehouseId,
        buildingId,
        floorId,
        zoneId,
        locationId: id,
        code,
        label: code,
        qrValue: `ISAS:LOCATION:1:${id}`,
        kind: "DEFAULT",
        isDefault: true,
        ...at,
        status: "ACTIVE",
        ...stamps(),
      });
      places[code] = { id, zoneId };
    }
    const product = async (sku: string, name: string, condition: string) =>
      ctx.db.insert("finishedGoodsProducts", {
        orgId,
        warehouseId,
        sku,
        name,
        unit: "pcs",
        storageFormat: "PALLET",
        defaultQuantity: 100,
        storageCondition: condition,
        status: "ACTIVE",
        ...stamps(),
      });
    const products = {
      film: await product("FILM", "Film roll", "ANY"),
      label: await product("LABEL", "Label roll", "DRY"),
    };
    return { buildings, places, products };
  });

  let sequence = 0;
  /** A pallet as the packing screens or the map leave it. */
  const pallet = async (options: PalletOptions = {}) => {
    const { at, size = [1_100, 1_000, 1_000], days = 0 } = options;
    const code = `P-${String(++sequence).padStart(6, "0")}`;
    const since = Date.now() - days * DAY;
    const shared = { orgId, warehouseId };
    return world.t.run(async (ctx) => {
      const id = await ctx.db.insert("finishedGoodsPallets", {
        ...shared,
        productId: seeded.products[options.product ?? "film"],
        code,
        quantity: options.pieces ?? 100,
        ...(options.lot ? { lot: options.lot } : {}),
        ...(size
          ? { widthMm: size[0], lengthMm: size[1], heightMm: size[2] }
          : {}),
        ...(options.expiresOn ? { expiresOn: options.expiresOn } : {}),
        ...(options.holdReason ? { holdReason: options.holdReason } : {}),
        arrivedAt: since,
        status: at
          ? "STORED"
          : size
            ? "AWAITING_PLACEMENT"
            : "AWAITING_MEASUREMENT",
        ...(at
          ? { storedAt: since }
          : { waitingBuildingId: seeded.buildings.A.buildingId }),
        ...stamps(),
      });
      if (at) {
        const [place, c, l] = at;
        const { id: locationId, zoneId } = seeded.places[place];
        const { buildingId, floorId } =
          seeded.buildings[PLACES[place].building];
        const placementId = await ctx.db.insert("finishedGoodsPlacements", {
          ...shared,
          palletId: id,
          buildingId,
          floorId,
          zoneId,
          locationId,
          positionCode: `${place}-${c + 1}-${l + 1}`,
          qrValue: `ISAS:FG-POSITION:1:${warehouseId}:${place}-${c + 1}-${l + 1}`,
          mode: "GEOMETRIC",
          slot: { c, l },
          xMm: 100 + c * 1_300,
          yMm: 100,
          zMm: l * 1_000,
          widthMm: 1_100,
          depthMm: 1_000,
          heightMm: 1_000,
          rotation: 0,
          status: "STORED",
          ...stamps(),
        });
        await ctx.db.patch(id, { placementId });
      }
      return id;
    });
  };

  /** Building A gets a door across from its places, as a layout draws it. */
  const drawDoor = () =>
    world.t.run((ctx) =>
      ctx.db.insert("storageLayoutDrawings", {
        orgId,
        warehouseId,
        buildingId: seeded.buildings.A.buildingId,
        revision: "door",
        areas: [
          {
            ...{ kind: "door", floor: 1, h: 3_000 },
            ...{ x: 18_000, y: 24_800, w: 3_000, d: 200 },
          },
        ],
        ...{ racks: [], signs: [], measures: [], updatedAt: 1 },
      }),
    );

  return {
    ...world,
    warehouseId,
    buildingId: seeded.buildings.A.buildingId,
    otherBuildingId: seeded.buildings.B.buildingId,
    places: seeded.places,
    products: seeded.products,
    pallet,
    drawDoor,
    /** Every row of a table, for checking what a command left behind. */
    rows: <T extends TableNames>(table: T) =>
      world.t.run((ctx) => ctx.db.query(table).collect()) as Promise<Doc<T>[]>,
    get: <T extends TableNames>(id: Id<T>) =>
      world.t.run((ctx) => ctx.db.get(id)) as Promise<Doc<T> | null>,
  };
}
export type StockWorld = Awaited<ReturnType<typeof createStockWorld>> &
  ConvexTenantWorld;
