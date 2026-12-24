import type { GenericMutationCtx } from "convex/server";
import { expect, it } from "vitest";

import { recommend } from "../../convex/finishedGoods/workflow";
import {
  storageCatalogueGeneration,
  summaryReadiness,
  trackFinishedGoodsWrites,
} from "../../convex/lib/finishedGoodsSummary";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import type { DataModel } from "../../convex/schema";
import { detail as locationDetail } from "../../convex/storageLayouts/locationCatalogue";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import {
  createStorageBuilding,
  createStoragePosition,
  createStorageZone,
} from "../fixtures/layout-writer";

interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  org: "a" | "b" = "a",
) {
  return (await world.t
    .withIdentity({ subject: "user_fixture_a", org_id: `org_fixture_${org}` })
    .run(async (ctx) =>
      (fn as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        args,
      ),
    )) as Record<string, unknown>;
}
function value(outcome: Record<string, unknown>) {
  expect(outcome["ok"], JSON.stringify(outcome)).toBe(true);
  return outcome["value"] as Record<string, unknown>;
}

async function occupiedWorld(status: "RESERVED" | "STORED" = "RESERVED") {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    roleB: "ORG_ADMIN",
  });
  const warehouseId = world.warehouses.alphaA;
  value(
    await call(world, createStorageBuilding, {
      warehouseId,
      requestId: "building",
      code: "SAFETY",
      name: "Safety",
      widthMm: 10_000,
      depthMm: 10_000,
      defaultFloorHeightMm: 4_000,
      floorCount: 1,
    }),
  );
  const building = await world.t.run(async (ctx) => {
    const row = (await ctx.db.query("storageBuildings").collect())[0]!;
    await ctx.db.patch(row._id, { status: "ACTIVE" });
    return (await ctx.db.get(row._id))!;
  });
  value(
    await call(world, createStorageZone, {
      warehouseId,
      buildingId: building._id,
      floorNumber: 1,
      requestId: "zone",
      label: "FG-1",
      storageCondition: " DRY ",
      mode: "FLOOR_POSITIONS",
      xMm: 500,
      yMm: 500,
      widthMm: 6_000,
      depthMm: 6_000,
      maxStackHeightMm: 4_000,
    }),
  );
  const zone = await world.t.run(
    async (ctx) => (await ctx.db.query("storageZones").collect())[0]!,
  );
  for (let index = 0; index < 2; index += 1)
    value(
      await call(world, createStoragePosition, {
        warehouseId,
        zoneId: zone._id,
        requestId: `position-${index}`,
        code: `P${index}`,
        label: `Position ${index}`,
        xMm: 500 + index * 2_000,
        yMm: 500,
        widthMm: 2_000,
        depthMm: 2_000,
      }),
    );
  const position = await world.t.run(async (ctx) =>
    (await ctx.db.query("storagePositions").collect()).find(
      (item) => !item.isDefault,
    )!,
  );
  const placementId = await world.t.run(async (ctx) => {
    const audit = {
      orgId: world.orgA,
      warehouseId,
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    };
    const productId = await ctx.db.insert("finishedGoodsProducts", {
      ...audit,
      sku: "SKU",
      name: "Boxes",
      unit: "pieces",
      storageFormat: "PALLET",
      storageCondition: "DRY",
      status: "ACTIVE",
    });
    const palletId = await ctx.db.insert("finishedGoodsPallets", {
      ...audit,
      productId,
      code: "PAL-001",
      quantity: 500,
      lengthMm: 1_200,
      widthMm: 1_000,
      heightMm: 1_400,
      status,
    });
    return await ctx.db.insert("finishedGoodsPlacements", {
      ...audit,
      palletId,
      buildingId: building._id,
      floorId: zone.floorId,
      zoneId: zone._id,
      locationId: position.locationId,
      supportPositionId: position._id,
      positionCode: "EXACT-001",
      qrValue: "EXACT-QR",
      xMm: 100,
      yMm: 200,
      zMm: 0,
      widthMm: 1_000,
      depthMm: 1_200,
      heightMm: 1_400,
      rotation: 0,
      status,
    });
  });
  return { world, warehouseId, building, zone, placementId };
}

/** The answer of a read, and the table of every row or range it asked for. */
async function measuredRead(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
) {
  const tables: string[] = [];
  const result = await world.t
    .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
    .run(async (ctx) => {
      const db = new Proxy(ctx.db, {
        get(target, key, receiver) {
          const member = Reflect.get(target, key, receiver);
          if (key === "query" || key === "get")
            return (...args: unknown[]) => {
              // The tenant adapter asks by table and id.
              tables.push(String(args[0]));
              return Reflect.apply(member, target, args);
            };
          return typeof member === "function" ? member.bind(target) : member;
        },
      });
      return await (fn as RuntimeFunction)._handler({ ...ctx, db }, args);
    });
  return { result: value(result as Record<string, unknown>), tables };
}

it("projects both move holds, one physical pallet and union area, marking in-transit sources honestly", async () => {
  const { world, warehouseId, placementId } = await occupiedWorld("STORED");
  const moveId = await world.t.run(async (ctx) => {
    const source = (await ctx.db.get(placementId))!;
    if (source.mode === "LOCATION_ONLY")
      throw new Error("Expected geometric fixture");
    const { _id, _creationTime, ...document } = source;
    void _id;
    void _creationTime;
    const targetPlacementId = await ctx.db.insert("finishedGoodsPlacements", {
      ...document,
      xMm: source.xMm + 500,
      status: "RESERVED",
      positionCode: "EXACT-002",
    });
    return await ctx.db.insert("finishedGoodsMoves", {
      orgId: world.orgA,
      warehouseId,
      palletId: source.palletId,
      sourcePlacementId: placementId,
      targetPlacementId,
      sourceUpdatedAt: 1,
      targetUpdatedAt: 1,
      palletUpdatedAt: 1,
      ownerUserId: world.userA,
      status: "IN_TRANSIT",
      pickedUpAt: 2,
      createdAt: 1,
      updatedAt: 2,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    });
  });
  const zoneId = await world.t.run(
    async (ctx) => (await ctx.db.get(placementId))!.zoneId,
  );
  const catalogue = (
    await call(world, locationDetail, { warehouseId, zoneId })
  )["value"] as Record<string, unknown>;
  expect(catalogue).toMatchObject({
    palletCount: 1,
    occupiedFootprintAreaSqMm: 1_800_000,
  });
  expect(catalogue["placements"]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        moveRole: "SOURCE",
        moveState: "IN_TRANSIT",
      }),
      expect.objectContaining({
        moveRole: "TARGET",
        moveState: "IN_TRANSIT",
      }),
    ]),
  );
  await world.t.run(async (ctx) => {
    const move = (await ctx.db.get(moveId))!;
    await ctx.db.patch(move.targetPlacementId, { status: "RELEASED" });
    await ctx.db.patch(moveId, { status: "RETURNED" });
  });
  const returned = value(
    await call(world, locationDetail, { warehouseId, zoneId }),
  );
  expect(returned).toMatchObject({
    palletCount: 1,
    occupiedFootprintAreaSqMm: 1_200_000,
  });
  const placements = returned["placements"] as unknown[];
  expect(placements).toHaveLength(1);
  expect(placements[0]).not.toHaveProperty("moveRole");
});

it("shows a unit at its exact place while it is held, and to its own company only", async () => {
  const { world, warehouseId, zone, placementId } = await occupiedWorld();
  const args = { warehouseId, zoneId: zone._id };
  expect(value(await call(world, locationDetail, args))).toMatchObject({
    placements: [
      {
        id: placementId,
        xMm: 100,
        yMm: 200,
        zMm: 0,
        status: "RESERVED",
        code: "EXACT-001",
      },
    ],
  });
  const foreign = await call(
    world,
    locationDetail,
    { warehouseId: world.warehouses.alphaB, zoneId: zone._id },
    "b",
  ).catch((error: unknown) => ({ error: String(error) }));
  expect(JSON.stringify(foreign)).not.toContain("EXACT-001");

  await world.t.run((ctx) => ctx.db.patch(placementId, { status: "RELEASED" }));
  expect(value(await call(world, locationDetail, args))).toMatchObject({
    palletCount: 0,
    placements: [],
  });
});

it("moves the layout generation for layout writes and not for inventory writes", async () => {
  const { world, warehouseId, building, placementId } =
    await occupiedWorld("STORED");
  await world.t.run(async (ctx) => {
    const db = createTenantDocumentAccess(
      { orgId: world.orgA, requestId: "signals-test" },
      createMutationTenantStorage(ctx, "signals-test"),
    );
    const pallet = (await ctx.db.get("finishedGoodsPlacements", placementId))!;
    const initialStorageGeneration = await storageCatalogueGeneration(
      db,
      warehouseId,
    );
    const tracked = trackFinishedGoodsWrites(db);
    await tracked.db.patch("finishedGoodsPallets", pallet.palletId, {
      quantity: 2,
    });
    await tracked.flush();
    const inventoryGeneration = (await summaryReadiness(db, warehouseId))!
      .generation;
    expect(await storageCatalogueGeneration(db, warehouseId)).toBe(
      initialStorageGeneration,
    );
    const layout = trackFinishedGoodsWrites(db);
    await layout.db.patch("storageBuildings", building._id, {
      name: "Renamed",
    });
    await layout.flush();
    expect(await storageCatalogueGeneration(db, warehouseId)).toBe(
      initialStorageGeneration + 1,
    );
    expect((await summaryReadiness(db, warehouseId))!.generation).toBe(
      inventoryGeneration,
    );
    const deleted = trackFinishedGoodsWrites(db);
    await deleted.db.delete("storageBuildings", building._id);
    await deleted.flush();
    expect(await storageCatalogueGeneration(db, warehouseId)).toBe(
      initialStorageGeneration + 2,
    );
  });
});

it("shares recommendation parents and floor blocks across concurrently loaded zones", async () => {
  const { world, warehouseId, building, placementId } =
    await occupiedWorld("STORED");
  const palletId = await world.t.run(async (ctx) => {
    const template = (await ctx.db.query("storageZones").collect())[0]!;
    const { _id, _creationTime, ...zone } = template;
    void _id;
    void _creationTime;
    for (let index = 0; index < 30; index++)
      await ctx.db.insert("storageZones", {
        ...zone,
        code: `RECOMMEND-${index}`,
      });
    return (await ctx.db.get("finishedGoodsPlacements", placementId))!.palletId;
  });
  const read = await measuredRead(world, recommend, { warehouseId, palletId });
  expect(read.result).toHaveProperty("candidates");
  expect(
    read.tables.filter((table) => table === "storageFloorReservedBlocks"),
  ).toHaveLength(1);
  expect(read.tables.filter((table) => table === "storageFloors")).toHaveLength(
    1,
  );
  // All zones share this parent; each query snapshot reads it once.
  expect(
    read.tables.filter((table) => table === "storageBuildings"),
  ).toHaveLength(1);
  expect(building._id).toBeTruthy();
});

it("does not offer a retired pallet with a stored placement as a recommendation support", async () => {
  const { world, warehouseId, placementId } = await occupiedWorld("STORED");
  const { lowerId, upperId } = await world.t.run(async (ctx) => {
    const placement = (await ctx.db.get(
      "finishedGoodsPlacements",
      placementId,
    ))!;
    const lower = (await ctx.db.get(
      "finishedGoodsPallets",
      placement.palletId,
    ))!;
    await ctx.db.patch("finishedGoodsPallets", lower._id, {
      placementId,
      stackable: true,
      maxStackLevels: 3,
    });
    const { _id, _creationTime, ...template } = lower;
    void _id;
    void _creationTime;
    const upperId = await ctx.db.insert("finishedGoodsPallets", {
      ...template,
      code: "UPPER-REGRESSION",
      quantity: 1,
      status: "AWAITING_PLACEMENT",
    });
    return { lowerId: lower._id, upperId };
  });
  const candidates = async () => {
    const read = await measuredRead(world, recommend, {
      warehouseId,
      palletId: upperId,
    });
    return [
      ...(read.result.candidates as Array<{ supportPalletId?: string }>),
      ...(read.result.previewCandidates as Array<{ supportPalletId?: string }>),
    ];
  };
  expect(
    (await candidates()).some(
      (candidate) => candidate.supportPalletId === lowerId,
    ),
  ).toBe(true);
  await world.t.run((ctx) =>
    ctx.db.patch("finishedGoodsPallets", lowerId, { retiredAt: 2 }),
  );
  expect(
    (await candidates()).some(
      (candidate) => candidate.supportPalletId === lowerId,
    ),
  ).toBe(false);
});
