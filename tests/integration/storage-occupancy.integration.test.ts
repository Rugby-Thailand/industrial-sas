import { api } from "../../convex/_generated/api";
import {
  legacyWriterGeneration,
  rebuildZoneOccupancy,
  ZONE_OCCUPANCY_VERSION,
} from "../../convex/lib/zoneOccupancy";
import { currentStorageRevision } from "../fixtures/storage-record-revision";
import { recommend } from "../../convex/finishedGoods/workflow";
import {
  trackFinishedGoodsWrites,
  storageCatalogueGeneration,
  summaryReadiness,
} from "../../convex/lib/finishedGoodsSummary";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";

import type { DataModel } from "../../convex/schema";
import {
  listStorageBuildings,
  getStorageBuilding,
  getStorageBuildingLayout,
  getStorageBuildingInventory,
  buildingOccupancy,
  buildingOccupancyBatch,
  listStorageBuildingsPage,
} from "../../convex/storageLayouts/catalogue";
import { detail as locationDetail } from "../../convex/storageLayouts/locationCatalogue";
import {
  activateStorageBuilding,
  archiveStorageBuilding,
  changeStorageFloorCount,
  createStorageBuilding,
  saveStorageFloor,
  updateStorageBuilding,
} from "../../convex/storageLayouts/writes";
import {
  archiveStoragePosition,
  archiveStorageZone,
  createStoragePosition,
  createStorageZone,
  resolveStorageAddress,
  updateStoragePosition,
  updateStorageZone,
} from "../../convex/storageLayouts/zones";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
  type ConvexTenantOptions,
} from "../fixtures/convex-tenant-world";

import { mergeBuildingInventory } from "../../src/features/storageLayouts/buildingInventory";
import type { StorageBuildingDetail } from "../../src/lib/convex/storageLayoutApi";
import type { RefValue } from "../../src/lib/convex/clientRef";
import type { storageLayoutRefs } from "../../src/lib/convex/storageLayoutApi";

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

async function occupiedWorld(
  status: "RESERVED" | "STORED" = "RESERVED",
  options?: ConvexTenantOptions,
) {
  const world = await createConvexTenantWorld(
    {
      "../convex/storageLayouts/catalogue.ts": () =>
        import("../../convex/storageLayouts/catalogue"),
    },
    options,
  );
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
  const building = await world.t.run(
    async (ctx) => (await ctx.db.query("storageBuildings").collect())[0]!,
  );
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
  value(
    await call(world, activateStorageBuilding, {
      warehouseId,
      buildingId: building._id,
      requestId: "activate",
      expectedVersion: 1,
    }),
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
  const floor = await world.t.run(
    async (ctx) => (await ctx.db.query("storageFloors").collect())[0]!,
  );
  return { world, warehouseId, building, zone, position, placementId, floor };
}

it("bounds catalogue occupancy reads across 20 buildings and recovers dense and legacy rows", async () => {
  const { world, warehouseId, building, zone } = await occupiedWorld("STORED", {
    transactionLimits: true,
  });
  const { buildings, readinessId, foreign, otherWarehouse, missing } =
    await world.t.run(async (ctx) => {
      const db = createTenantDocumentAccess(
        { orgId: world.orgA, requestId: "occupancy-batch-test" },
        createMutationTenantStorage(ctx, "occupancy-batch-test"),
      );
      await rebuildZoneOccupancy(db, zone);
      const readinessId = await ctx.db.insert("storageZoneOccupancyReadiness", {
        orgId: world.orgA,
        warehouseId,
        ready: true,
        version: ZONE_OCCUPANCY_VERSION,
        summaryGeneration: await legacyWriterGeneration(db, warehouseId),
      });
      const { _id, _creationTime, ...fields } = building;
      const buildings = [{ buildingId: _id, code: building.code }];
      for (let i = 1; i < 20; i += 1) {
        const code = `BUILDING-${i}`;
        const buildingId = await ctx.db.insert("storageBuildings", {
          ...fields,
          code,
        });
        buildings.push({ buildingId, code });
      }
      const insertOutside = async (
        code: string,
        orgId = world.orgA,
        scope = warehouseId,
      ) => ({
        code,
        buildingId: await ctx.db.insert("storageBuildings", {
          ...fields,
          code,
          orgId,
          warehouseId: scope,
        }),
      });
      const foreign = await insertOutside(
        "FOREIGN",
        world.orgB,
        world.warehouses.alphaB,
      );
      const otherWarehouse = await insertOutside(
        "OTHER",
        world.orgA,
        world.warehouses.bravoA,
      );
      const missing = await insertOutside("DELETED");
      await ctx.db.delete(missing.buildingId);
      return { buildings, readinessId, foreign, otherWarehouse, missing };
    });
  const args = { warehouseId, buildings };
  const list = await measuredRead(
    world,
    listStorageBuildingsPage,
    {
      warehouseId,
      pageSize: 20,
    },
    true,
  );
  const before = await Promise.all(
    buildings.map(({ buildingId }) =>
      measuredRead(world, buildingOccupancy, { warehouseId, buildingId }, true),
    ),
  );
  const after = await measuredRead(world, buildingOccupancyBatch, args, true);
  const summaries = before.map(({ result }) => ({
    buildingId: result["buildingId"],
    status: result["status"],
    version: result["version"],
    grossAreaSqMm: result["grossAreaSqMm"],
    usableAreaSqMm: result["usableAreaSqMm"],
    blocked: result["blocked"],
    unmeasuredPalletCount: result["unmeasuredPalletCount"],
    measuredAreaPartial: result["measuredAreaPartial"],
    storedFootprintAreaSqMm: result["storedFootprintAreaSqMm"],
    heldFootprintAreaSqMm: result["heldFootprintAreaSqMm"],
  }));
  expect(after.result).toEqual(summaries);
  expect(after.result).toContainEqual(
    expect.objectContaining({
      blocked: true,
      storedFootprintAreaSqMm: 1_200_000,
    }),
  );
  expect(
    after.tables.filter((table) => table === "storageZoneOccupancyReadiness"),
  ).toHaveLength(1);
  expect(after.tables).not.toContain("finishedGoodsPlacements");
  const counts = (reads: readonly (typeof after)[]) => ({
    documents: reads.reduce(
      (total, read) => total + read.metrics!.documentsRead.used,
      0,
    ),
    bytes: reads.reduce(
      (total, read) => total + read.metrics!.bytesRead.used,
      0,
    ),
    ranges: reads.reduce(
      (total, read) => total + read.metrics!.databaseQueries.used,
      0,
    ),
  });
  const oldCounts = counts([list, ...before]);
  const newCounts = counts([list, after]);
  expect(newCounts.documents).toBeLessThan(oldCounts.documents);
  expect(newCounts.bytes).toBeLessThan(oldCounts.bytes);
  expect(newCounts.ranges).toBeLessThan(oldCounts.ranges);
  console.info("20-building catalogue Convex transaction metrics", {
    before: oldCounts,
    after: newCounts,
  });

  const authorized = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const read = (input: typeof args) =>
    authorized.query(
      api.storageLayouts.catalogue.buildingOccupancyBatch,
      input,
    );
  expect(
    value(
      await read({
        warehouseId,
        buildings: [
          foreign,
          otherWarehouse,
          missing,
          { ...foreign, code: building.code },
          buildings[0]!,
        ],
      }),
    ),
  ).toEqual([summaries[0]]);
  for (const inaccessible of [
    world.warehouses.alphaB,
    world.warehouses.bravoA,
  ]) {
    await expect(
      read({ ...args, warehouseId: inaccessible }),
    ).rejects.toThrow();
  }
  expect(
    value(await read({ ...args, buildings: [...buildings, buildings[0]!] })),
  ).toEqual([]);

  const denseZoneIds = await world.t.run(async (ctx) => {
    const summaries = [];
    // Add 99 empty zone summaries to the first building's existing held zone.
    const { _id, _creationTime, ...zoneFields } = zone;
    for (let i = 0; i < 99; i += 1) {
      const zoneId = await ctx.db.insert("storageZones", {
        ...zoneFields,
        code: `DENSE-${i}`,
      });
      const id = await ctx.db.insert("storageZoneOccupancy", {
        orgId: world.orgA,
        warehouseId,
        buildingId: building._id,
        zoneId,
        version: ZONE_OCCUPANCY_VERSION,
        complete: true,
        held: 0,
        unmeasured: 0,
        buildingMismatch: false,
        storedFootprintAreaSqMm: 0,
        heldFootprintAreaSqMm: 0,
      });
      summaries.push(id);
    }
    return summaries;
  });
  const dense = await measuredRead(world, buildingOccupancyBatch, args);
  expect(dense.result).toEqual(summaries.slice(1));
  expect(dense.documents - after.documents).toBe(99);
  expect(
    value(
      await call(world, buildingOccupancy, {
        warehouseId,
        buildingId: building._id,
      }),
    ),
  ).toEqual(before[0]!.result);

  await world.t.run(async (ctx) => {
    const row = await ctx.db
      .query("storageZoneOccupancy")
      .withIndex("by_orgId_zoneId", (q) =>
        q.eq("orgId", world.orgA).eq("zoneId", zone._id),
      )
      .unique();
    if (!row) throw new Error("Missing held zone summary");
    await ctx.db.patch(row._id, { unmeasured: 2 });
    await ctx.db.delete("storageZoneOccupancy", denseZoneIds[0]!);
  });
  const atLimit = value(await read(args));
  expect(atLimit).toHaveLength(20);
  expect(atLimit).toContainEqual(
    expect.objectContaining({
      blocked: true,
      unmeasuredPalletCount: 2,
      measuredAreaPartial: true,
    }),
  );

  await world.t.run(async (ctx) => ctx.db.patch(readinessId, { stale: true }));
  const legacy = await measuredRead(world, buildingOccupancyBatch, args);
  expect(legacy.result).toEqual([]);
  expect(legacy.tables).not.toContain("finishedGoodsPlacements");
  expect(
    value(
      await call(world, buildingOccupancy, {
        warehouseId,
        buildingId: building._id,
      }),
    ),
  ).toEqual(before[0]!.result);
  await world.t.run(async (ctx) => ctx.db.patch(readinessId, { stale: false }));
  expect(value(await read(args))).toEqual(atLimit);

  // Documents may contain large legacy notes. The batch stops scheduling
  // additional groups before they can add up to Convex's 16 MiB read limit.
  for (const input of buildings.slice(0, 19)) {
    await world.t.run(async (ctx) =>
      ctx.db.patch(input.buildingId, { layoutNote: "a".repeat(900_000) }),
    );
  }
  const large = await measuredRead(world, buildingOccupancyBatch, args, true);
  expect(large.result).toHaveLength(8);
  expect(Buffer.byteLength(JSON.stringify(large.result))).toBeLessThan(4096);
  expect(large.metrics!.bytesRead.used).toBeLessThan(8 * 1024 * 1024);
  expect(
    value(
      await call(world, buildingOccupancy, {
        warehouseId,
        buildingId: buildings[19]!.buildingId,
      }),
    ),
  ).toEqual(before[19]!.result);
});

async function measuredRead(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  measureTransaction = false,
) {
  const tables: string[] = [];
  let bytes = 0;
  let documents = 0;
  const measure = (rows: unknown[]) => {
    documents += rows.length;
    bytes += new TextEncoder().encode(JSON.stringify(rows)).length;
  };
  const wrap = (query: object): object =>
    new Proxy(query, {
      get(target, key, receiver) {
        const member = Reflect.get(target, key, receiver);
        if (typeof member !== "function") return member;
        return (...args: unknown[]) => {
          const result: unknown = Reflect.apply(member, target, args);
          if (result instanceof Promise)
            return result.then((rows) => {
              if (Array.isArray(rows)) measure(rows);
              else if (rows && typeof rows === "object" && "page" in rows)
                measure(rows.page);
              return rows;
            });
          return result && typeof result === "object" ? wrap(result) : result;
        };
      },
    });
  const { result, metrics } = await world.t
    .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
    .run(async (ctx) => {
      const db = new Proxy(ctx.db, {
        get(target, key, receiver) {
          const member = Reflect.get(target, key, receiver);
          if (key === "query")
            return (table: string) => {
              tables.push(table);
              return wrap(Reflect.apply(member, target, [table]));
            };
          if (key === "get")
            return async (...args: unknown[]) => {
              // The tenant adapter uses table + id; convex-test also supports id only.
              tables.push(String(args.length === 2 ? args[0] : "get"));
              const row = await Reflect.apply(member, target, args);
              if (row) measure([row]);
              return row;
            };
          return typeof member === "function" ? member.bind(target) : member;
        },
      });
      const result = await (fn as RuntimeFunction)._handler(
        { ...ctx, db },
        args,
      );
      return {
        result,
        metrics: measureTransaction
          ? await ctx.meta.getTransactionMetrics()
          : null,
      };
    });
  return {
    result: value(result as Record<string, unknown>),
    metrics,
    tables,
    documents,
    bytes,
  };
}

describe("planner protects finished goods occupancy", () => {
  it("keeps geometry out of inventory reads and inventory out of geometry reads", async () => {
    const { world, warehouseId, building, placementId } =
      await occupiedWorld("STORED");
    const args = { warehouseId, buildingId: building._id };
    // Many zones amplify the original repeated layout I/O, like the PD floor.
    await world.t.run(async (ctx) => {
      const template = (await ctx.db.query("storageZones").collect())[0]!;
      const { _id, _creationTime, ...zone } = template;
      void _id;
      void _creationTime;
      for (let i = 0; i < 100; i++)
        await ctx.db.insert("storageZones", { ...zone, code: `EMPTY-${i}` });
    });
    const full = await measuredRead(world, getStorageBuilding, args);
    const layout = await measuredRead(world, getStorageBuildingLayout, args);
    const inventory = await measuredRead(
      world,
      getStorageBuildingInventory,
      args,
    );
    expect(layout.tables).not.toContain("finishedGoodsPlacements");
    expect(layout.tables).not.toContain("finishedGoodsMoves");
    expect(layout.tables).not.toContain("finishedGoodsPallets");
    expect(inventory.tables).not.toContain("storageZones");
    expect(inventory.tables).not.toContain("storagePositions");
    expect(inventory.tables).not.toContain("storageFloorReservedBlocks");
    expect(inventory.documents).toBeLessThan(full.documents / 4);
    expect(inventory.bytes).toBeLessThan(full.bytes / 4);
    expect(
      mergeBuildingInventory(
        layout.result as unknown as StorageBuildingDetail,
        inventory.result as unknown as RefValue<
          typeof storageLayoutRefs.inventory
        >,
      ),
    ).toEqual(full.result);
    await world.t.run((ctx) =>
      ctx.db.patch(placementId, { status: "RELEASED" }),
    );
    const nextLayout = await measuredRead(
      world,
      getStorageBuildingLayout,
      args,
    );
    const nextInventory = await measuredRead(
      world,
      getStorageBuildingInventory,
      args,
    );
    expect(nextLayout.result).toEqual(layout.result);
    expect(nextInventory.result).toEqual({ found: true, zones: [] });
  });

  it("authorizes both split queries by organization and warehouse", async () => {
    const { world, warehouseId, building } = await occupiedWorld();
    await world.t.run(async (ctx) => {
      const membership = (await ctx.db.query("memberships").collect()).find(
        (m) => m.orgId === world.orgA,
      )!;
      await ctx.db.patch(membership._id, { scopeMode: "ORG_WIDE" });
    });
    for (const fn of [getStorageBuildingLayout, getStorageBuildingInventory]) {
      expect(
        value(
          await call(world, fn, {
            warehouseId: world.warehouses.bravoA,
            buildingId: building._id,
          }),
        ),
      ).toEqual({ found: false });
      await expect(
        call(world, fn, { warehouseId, buildingId: building._id }, "b"),
      ).rejects.toThrow();
    }
  });

  it("projects both move holds, one physical pallet and union area, marking in-transit sources honestly", async () => {
    const { world, warehouseId, building, placementId } =
      await occupiedWorld("STORED");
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
    const detail = value(
      await call(world, getStorageBuilding, {
        warehouseId,
        buildingId: building._id,
      }),
    );
    const layout = value(
      await call(world, getStorageBuildingLayout, {
        warehouseId,
        buildingId: building._id,
      }),
    );
    const measuredInventory = await measuredRead(
      world,
      getStorageBuildingInventory,
      { warehouseId, buildingId: building._id },
    );
    const inventory = measuredInventory.result;
    expect(
      measuredInventory.tables.filter(
        (table) => table === "finishedGoodsPallets",
      ),
    ).toHaveLength(1);
    expect(
      measuredInventory.tables.filter(
        (table) => table === "finishedGoodsProducts",
      ),
    ).toHaveLength(1);
    expect(
      mergeBuildingInventory(
        layout as unknown as StorageBuildingDetail,
        inventory as unknown as RefValue<typeof storageLayoutRefs.inventory>,
      ),
    ).toEqual(detail);
    const floors = detail["floors"] as {
      storageZones: {
        placements: unknown[];
        palletCount: number;
        occupiedFootprintAreaSqMm: number;
      }[];
    }[];
    const zone = floors[0]!.storageZones[0]!;
    expect(zone).toMatchObject({
      palletCount: 1,
      occupiedFootprintAreaSqMm: 1_800_000,
    });
    expect(zone.placements).toHaveLength(2);
    expect(zone.placements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          placementId,
          moveId,
          moveRole: "SOURCE",
          moveState: "IN_TRANSIT",
          status: "STORED",
        }),
        expect.objectContaining({
          moveRole: "TARGET",
          moveState: "IN_TRANSIT",
          status: "RESERVED",
        }),
      ]),
    );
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
    expect(
      value(
        await call(world, archiveStorageBuilding, {
          warehouseId,
          buildingId: building._id,
          expectedVersion: 2,
          requestId: "move-holds-block",
        }),
      ),
    ).toMatchObject({ written: false, error: { code: "LOCATION_OCCUPIED" } });
    await world.t.run(async (ctx) => {
      const move = (await ctx.db.get(moveId))!;
      await ctx.db.patch(move.targetPlacementId, { status: "RELEASED" });
      await ctx.db.patch(moveId, { status: "RETURNED" });
    });
    const returned = value(
      await call(world, getStorageBuilding, {
        warehouseId,
        buildingId: building._id,
      }),
    );
    const returnedZone = (returned["floors"] as typeof floors)[0]!
      .storageZones[0]!;
    expect(returnedZone).toMatchObject({
      palletCount: 1,
      occupiedFootprintAreaSqMm: 1_200_000,
    });
    expect(returnedZone.placements).toHaveLength(1);
    expect(returnedZone.placements[0]).not.toHaveProperty("moveRole");
  });
  it.each(["RESERVED", "STORED"] as const)(
    "refuses structural edits and archives with %s pallets, including override attempts",
    async (status) => {
      const {
        world,
        warehouseId,
        building,
        zone,
        position,
        placementId,
        floor,
      } = await occupiedWorld(status);
      const actions: readonly [unknown, Record<string, unknown>][] = [
        [
          archiveStorageBuilding,
          { buildingId: building._id, expectedVersion: 2 },
        ],
        [
          updateStorageBuilding,
          {
            buildingId: building._id,
            expectedVersion: 2,
            name: "Safety",
            widthMm: 10_000,
            depthMm: 10_000,
            defaultFloorHeightMm: 5_000,
          },
        ],
        [
          saveStorageFloor,
          {
            buildingId: building._id,
            expectedBuildingVersion: 2,
            expectedFloorVersion: floor.version,
            floor: {
              floorNumber: 1,
              widthMm: 9_000,
              depthMm: 9_000,
              heightMm: 4_000,
              reservedBlocks: [],
            },
          },
        ],
        [
          saveStorageFloor,
          {
            buildingId: building._id,
            expectedBuildingVersion: 2,
            expectedFloorVersion: floor.version,
            floor: {
              floorNumber: 1,
              reservedBlocks: [
                {
                  id: "new",
                  label: "Block",
                  xMm: 8_000,
                  yMm: 8_000,
                  widthMm: 1_000,
                  depthMm: 1_000,
                },
              ],
            },
          },
        ],
        [
          updateStorageZone,
          {
            zoneId: zone._id,
            label: "FG-1",
            xMm: 600,
            yMm: 500,
            widthMm: 6_000,
            depthMm: 6_000,
            maxStackHeightMm: 4_000,
            confirmOccupiedChange: true,
          },
        ],
        [
          updateStorageZone,
          {
            zoneId: zone._id,
            label: "FG-1",
            xMm: 500,
            yMm: 500,
            widthMm: 5_000,
            depthMm: 6_000,
            maxStackHeightMm: 3_000,
            confirmOccupiedChange: true,
          },
        ],
        [
          updateStorageZone,
          {
            zoneId: zone._id,
            label: "FG-1",
            mode: "PLATFORM",
            baseElevationMm: 500,
            xMm: 500,
            yMm: 500,
            widthMm: 6_000,
            depthMm: 6_000,
            maxStackHeightMm: 3_000,
            confirmOccupiedChange: true,
          },
        ],
        [archiveStorageZone, { zoneId: zone._id }],
        [
          updateStoragePosition,
          {
            positionId: position._id,
            label: position.label,
            xMm: 700,
            yMm: 500,
            widthMm: 1_800,
            depthMm: 2_000,
            confirmOccupiedChange: true,
          },
        ],
        [archiveStoragePosition, { positionId: position._id }],
      ];
      for (const [index, [fn, args]] of actions.entries())
        expect(
          value(
            await call(world, fn, {
              ...args,
              ...(fn === updateStorageZone
                ? {
                    expectedRevision: await currentStorageRevision(
                      world,
                      "storageZones",
                      zone._id,
                    ),
                  }
                : fn === updateStoragePosition
                  ? {
                      expectedRevision: await currentStorageRevision(
                        world,
                        "storagePositions",
                        position._id,
                      ),
                    }
                  : {}),
              warehouseId,
              requestId: `blocked-${index}`,
            }),
          ),
        ).toMatchObject({
          written: false,
          error: { code: "LOCATION_OCCUPIED" },
        });
      const unchanged = await world.t.run(async (ctx) => ({
        building: await ctx.db.get(building._id),
        zone: await ctx.db.get(zone._id),
        position: await ctx.db.get(position._id),
        placement: await ctx.db.get(placementId),
        blocks: await ctx.db.query("storageFloorReservedBlocks").collect(),
      }));
      expect(unchanged.building).toMatchObject({
        status: "ACTIVE",
        widthMm: 10_000,
        version: 2,
      });
      expect(unchanged.zone).toMatchObject({
        status: "ACTIVE",
        xMm: 500,
        widthMm: 6_000,
      });
      expect(unchanged.position).toMatchObject({
        status: "ACTIVE",
        xMm: 500,
        widthMm: 2_000,
      });
      expect(unchanged.placement).toMatchObject({ status, xMm: 100, yMm: 200 });
      expect(unchanged.blocks).toHaveLength(0);
    },
  );

  it("exposes exact local coordinates and only active occupancy in zone and position catalogues", async () => {
    const { world, warehouseId, building, placementId } = await occupiedWorld();
    const detail = value(
      await call(world, getStorageBuilding, {
        warehouseId,
        buildingId: building._id,
      }),
    );
    const floors = detail["floors"] as {
      storageZones: {
        placements: unknown[];
        positions: { placements: unknown[] }[];
      }[];
    }[];
    const zone = floors[0]!.storageZones[0]!;
    expect(zone.placements).toEqual([
      expect.objectContaining({
        lpn: "PAL-001",
        xMm: 100,
        yMm: 200,
        zMm: 0,
        status: "RESERVED",
        positionCode: "EXACT-001",
      }),
    ]);
    expect(
      zone.positions.flatMap((position) => position.placements),
    ).toHaveLength(1);
    await world.t.run(async (ctx) =>
      ctx.db.patch(placementId, { status: "RELEASED" }),
    );
    const after = value(
      await call(world, getStorageBuilding, {
        warehouseId,
        buildingId: building._id,
      }),
    );
    expect(
      (after["floors"] as typeof floors)[0]!.storageZones[0]!.placements,
    ).toEqual([]);
  });

  it("persists normalized conditions, retains omitted values, clears unknowns, and blocks occupied changes", async () => {
    const { world, warehouseId, zone, placementId } = await occupiedWorld();
    expect(zone.storageCondition).toBe("DRY");
    const args = {
      warehouseId,
      zoneId: zone._id,
      label: zone.label,
      xMm: zone.xMm,
      yMm: zone.yMm,
      widthMm: zone.widthMm,
      depthMm: zone.depthMm,
      maxStackHeightMm: zone.maxStackHeightMm,
    };
    await world.t.run(async (ctx) =>
      ctx.db.patch(zone._id, { storageCondition: "Dry" }),
    );
    expect(
      value(
        await call(world, updateStorageZone, {
          expectedRevision: await currentStorageRevision(
            world,
            "storageZones",
            args.zoneId as string,
          ),
          ...args,
          requestId: "same-condition-case",
          storageCondition: " DRY ",
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, updateStorageZone, {
          expectedRevision: await currentStorageRevision(
            world,
            "storageZones",
            args.zoneId as string,
          ),
          ...args,
          requestId: "occupied-condition",
          storageCondition: "COLD",
        }),
      ),
    ).toMatchObject({ written: false, error: { code: "LOCATION_OCCUPIED" } });
    await world.t.run(async (ctx) =>
      ctx.db.patch(placementId, { status: "RELEASED" }),
    );
    expect(
      value(
        await call(world, updateStorageZone, {
          expectedRevision: await currentStorageRevision(
            world,
            "storageZones",
            args.zoneId as string,
          ),
          ...args,
          requestId: "long-condition",
          storageCondition: "x".repeat(101),
        }),
      ),
    ).toMatchObject({
      written: false,
      error: { code: "TEXT_TOO_LONG", field: "storageCondition" },
    });
    expect(
      value(
        await call(world, updateStorageZone, {
          expectedRevision: await currentStorageRevision(
            world,
            "storageZones",
            args.zoneId as string,
          ),
          ...args,
          requestId: "set-condition",
          storageCondition: " COLD ",
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, updateStorageZone, {
          expectedRevision: await currentStorageRevision(
            world,
            "storageZones",
            args.zoneId as string,
          ),
          ...args,
          requestId: "retain-condition",
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      await world.t.run(async (ctx) => ctx.db.get(zone._id)),
    ).toMatchObject({ storageCondition: "COLD" });
    expect(
      value(
        await call(world, updateStorageZone, {
          expectedRevision: await currentStorageRevision(
            world,
            "storageZones",
            args.zoneId as string,
          ),
          ...args,
          requestId: "clear-condition",
          storageCondition: "  ",
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      (await world.t.run(async (ctx) => ctx.db.get(zone._id)))
        ?.storageCondition,
    ).toBeUndefined();
  });

  it("allows widening an occupied building while blocking floor-height changes", async () => {
    const { world, warehouseId, building, zone, position } =
      await occupiedWorld("STORED");
    expect(
      value(
        await call(world, updateStorageBuilding, {
          warehouseId,
          buildingId: building._id,
          requestId: "rename-building",
          expectedVersion: 2,
          name: "Renamed",
          widthMm: 11_000,
          depthMm: 10_000,
          defaultFloorHeightMm: 4_000,
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, updateStorageBuilding, {
          warehouseId,
          buildingId: building._id,
          requestId: "blocked-height",
          expectedVersion: 3,
          name: "Renamed",
          widthMm: 11_000,
          depthMm: 10_000,
          defaultFloorHeightMm: 5_000,
        }),
      ),
    ).toMatchObject({ written: false, error: { code: "LOCATION_OCCUPIED" } });
    expect(
      value(
        await call(world, updateStorageZone, {
          expectedRevision: await currentStorageRevision(
            world,
            "storageZones",
            zone._id as string,
          ),
          warehouseId,
          zoneId: zone._id,
          requestId: "rename-zone",
          label: "FG renamed",
          xMm: 500,
          yMm: 500,
          widthMm: 6_000,
          depthMm: 6_000,
          maxStackHeightMm: 4_000,
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, updateStoragePosition, {
          expectedRevision: await currentStorageRevision(
            world,
            "storagePositions",
            position._id as string,
          ),
          warehouseId,
          positionId: position._id,
          requestId: "rename-position",
          label: "Renamed",
          xMm: position.xMm,
          yMm: position.yMm,
          widthMm: position.widthMm,
          depthMm: position.depthMm,
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, changeStorageFloorCount, {
          warehouseId,
          buildingId: building._id,
          requestId: "add-floor",
          expectedVersion: 3,
          floorCount: 2,
        }),
      ),
    ).toMatchObject({ written: true });
  });

  it("allows archive after hold release, disables all child locations, and rejects archived QR addresses", async () => {
    const { world, warehouseId, building, zone, position, placementId } =
      await occupiedWorld();
    await world.t.run(async (ctx) =>
      ctx.db.patch(placementId, { status: "RELEASED" }),
    );
    expect(
      value(
        await call(world, resolveStorageAddress, {
          warehouseId,
          scan: position.qrValue,
        }),
      ),
    ).toMatchObject({ found: true });
    expect(
      value(
        await call(world, archiveStorageBuilding, {
          warehouseId,
          buildingId: building._id,
          requestId: "archive-released",
          expectedVersion: 2,
        }),
      ),
    ).toMatchObject({ written: true });
    for (const scan of [zone.qrValue, position.qrValue])
      expect(
        value(await call(world, resolveStorageAddress, { warehouseId, scan })),
      ).toMatchObject({ found: false });
    const locations = await world.t.run(async (ctx) =>
      Promise.all([
        ctx.db.get(zone.locationId),
        ctx.db.get(position.locationId),
      ]),
    );
    expect(locations).toEqual([
      expect.objectContaining({ status: "INACTIVE" }),
      expect.objectContaining({ status: "INACTIVE" }),
    ]);
    expect(
      value(
        await call(world, activateStorageBuilding, {
          warehouseId,
          buildingId: building._id,
          expectedVersion: 3,
          requestId: "reactivate",
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, resolveStorageAddress, {
          warehouseId,
          scan: position.qrValue,
        }),
      ),
    ).toMatchObject({ found: true });
    expect(
      await world.t.run(async (ctx) => ctx.db.get(position.locationId)),
    ).toMatchObject({ status: "ACTIVE" });
  });

  it("keeps stored pallets blocking after a different reservation is released", async () => {
    const { world, warehouseId, building, placementId } =
      await occupiedWorld("STORED");
    await world.t.run(async (ctx) => {
      const placement = (await ctx.db.get(placementId))!;
      const { _id, _creationTime, ...document } = placement;
      void _id;
      void _creationTime;
      await ctx.db.insert("finishedGoodsPlacements", {
        ...document,
        status: "RELEASED",
        positionCode: "OLD-HOLD",
      });
    });
    expect(
      value(
        await call(world, archiveStorageBuilding, {
          warehouseId,
          buildingId: building._id,
          expectedVersion: 2,
          requestId: "archive-mixed",
        }),
      ),
    ).toMatchObject({ written: false, error: { code: "LOCATION_OCCUPIED" } });
  });

  it("does not resolve draft location or position QR codes", async () => {
    const { world, warehouseId, building, zone, position } =
      await occupiedWorld();
    await world.t.run(async (ctx) =>
      ctx.db.patch(building._id, { status: "DRAFT" }),
    );
    for (const scan of [zone.qrValue, position.qrValue]) {
      expect(
        value(await call(world, resolveStorageAddress, { warehouseId, scan })),
      ).toMatchObject({ found: false });
    }
  });

  it("does not reveal or mutate tenant A occupancy under tenant B", async () => {
    const { world, building, zone, placementId } = await occupiedWorld();
    const read = await call(
      world,
      getStorageBuilding,
      { warehouseId: world.warehouses.alphaB, buildingId: building._id },
      "b",
    );
    expect(value(read)).toMatchObject({ found: false });
    expect(JSON.stringify(read)).not.toContain("PAL-001");
    const write = await call(
      world,
      archiveStorageZone,
      {
        warehouseId: world.warehouses.alphaB,
        zoneId: zone._id,
        requestId: "cross-tenant",
      },
      "b",
    );
    expect(value(write)).toMatchObject({
      written: false,
      error: { code: "NOT_FOUND" },
    });
    expect(
      await world.t.run(async (ctx) => ctx.db.get(placementId)),
    ).toMatchObject({ status: "RESERVED" });
  });
});

it("updates building free-space inputs after reserve, store and release without editing the building", async () => {
  const { world, warehouseId, placementId } = await occupiedWorld("RESERVED");
  const read = async () =>
    value(await call(world, listStorageBuildings, { warehouseId }))["0"];
  expect(await read()).toMatchObject({
    storedFootprintAreaSqMm: 0,
    heldFootprintAreaSqMm: 1_200_000,
  });
  await world.t.run(async (ctx) => {
    await ctx.db.patch(placementId, { status: "STORED" });
  });
  expect(await read()).toMatchObject({
    storedFootprintAreaSqMm: 1_200_000,
    heldFootprintAreaSqMm: 0,
  });
  await world.t.run(async (ctx) => {
    await ctx.db.patch(placementId, { status: "RELEASED" });
  });
  expect(await read()).toMatchObject({
    storedFootprintAreaSqMm: 0,
    heldFootprintAreaSqMm: 0,
  });
});

it("includes product and quantity details for building inventory drilldown", async () => {
  const { world, warehouseId, building } = await occupiedWorld("STORED");
  const detail = value(
    await call(world, getStorageBuilding, {
      warehouseId,
      buildingId: building._id,
    }),
  );
  expect(detail).toMatchObject({
    found: true,
    floors: [
      {
        storageZones: [
          {
            placements: [
              {
                lpn: "PAL-001",
                productName: "Boxes",
                productSku: "SKU",
                quantity: 500,
                unit: "pieces",
                positionCode: "EXACT-001",
              },
            ],
          },
        ],
      },
    ],
  });
});

it("isolates layout cursor signals from inventory writes and preserves row controls", async () => {
  const { world, warehouseId, building, placementId } =
    await occupiedWorld("STORED");
  const occupied = await measuredRead(world, buildingOccupancy, {
    warehouseId,
    buildingId: building._id,
  });
  expect(occupied.result.blocked).toBe(true);
  const page = await measuredRead(world, listStorageBuildingsPage, {
    warehouseId,
    pageSize: 20,
  });
  expect(page.tables).toContain("storageCatalogueSignals");
  expect(page.tables).not.toContain("finishedGoodsSummaryReadiness");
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

it("resets pre-split layout cursors while current native pages survive inventory writes", async () => {
  const { world, warehouseId, building, placementId } =
    await occupiedWorld("STORED");
  await world.t.run(async (ctx) => {
    const { _id, _creationTime, ...template } = building;
    void _id;
    void _creationTime;
    for (let index = 0; index < 25; index++)
      await ctx.db.insert("storageBuildings", {
        ...template,
        code: `CURSOR-${index.toString().padStart(2, "0")}`,
      });
  });
  const args = { warehouseId, pageSize: 20 };
  const first = await measuredRead(world, listStorageBuildingsPage, args);
  const cursor = first.result.continueCursor as string;
  expect(cursor).toContain("buildings-v2");
  const legacy = await measuredRead(world, listStorageBuildingsPage, {
    ...args,
    cursor: cursor.replace("buildings-v2", "buildings"),
  });
  expect(legacy.result.status).toBe("reset");
  await world.t.run(async (ctx) => {
    const palletId = (await ctx.db.get("finishedGoodsPlacements", placementId))!
      .palletId;
    const db = createTenantDocumentAccess(
      { orgId: world.orgA, requestId: "cursor-inventory" },
      createMutationTenantStorage(ctx, "cursor-inventory"),
    );
    const tracked = trackFinishedGoodsWrites(db);
    await tracked.db.patch("finishedGoodsPallets", palletId, { quantity: 3 });
    await tracked.flush();
  });
  const next = await measuredRead(world, listStorageBuildingsPage, {
    ...args,
    cursor,
  });
  expect(next.result.status).toBe("ready");
  expect(next.result.page).toHaveLength(6);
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
