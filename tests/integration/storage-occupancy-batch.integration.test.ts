import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import {
  BUILDING_OCCUPANCY_BATCH_LIMIT,
  BUILDING_OCCUPANCY_BATCH_ZONE_BUDGET,
  buildingOccupancy,
  buildingOccupancyBatch,
  suggestBuildingCode,
} from "../../convex/storageLayouts/catalogue";
import { run as backfillZoneOccupancy } from "../../convex/storageLayouts/zoneOccupancyBackfill";
import {
  activateStorageBuilding,
  createStorageBuilding,
} from "../../convex/storageLayouts/writes";
import { createStorageZone } from "../../convex/storageLayouts/zones";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { measured, type ReadStats } from "../fixtures/query-read-stats";

type Handler = {
  _handler(
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ): Promise<{ ok: boolean; value: unknown }>;
};

async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  org: "a" | "b" = "a",
) {
  const outcome = await world.t
    .withIdentity({
      subject: "user_fixture_a",
      org_id: `org_fixture_${org}`,
    })
    .run((ctx) => (fn as Handler)._handler(ctx, args));
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  return outcome.value as Record<string, unknown>;
}

const docs = (stats: ReadStats) =>
  [stats.rangeDocs, stats.gets]
    .flatMap((counts) => Object.values(counts))
    .reduce((sum, count) => sum + count, 0);
const bytes = (stats: ReadStats) =>
  Object.values(stats.bytes).reduce((sum, count) => sum + count, 0);
const payload = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

/** `count` buildings with one spot each; the first is Active with a held pallet. */
async function catalogueWorld(count: number) {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    roleB: "ORG_ADMIN",
  });
  const warehouseId = world.warehouses.alphaA;
  for (let index = 0; index < count; index += 1) {
    await call(world, createStorageBuilding, {
      warehouseId,
      requestId: `building-${index}`,
      code: `B-${String(index).padStart(2, "0")}`,
      name: `Building ${index}`,
      widthMm: 10_000,
      depthMm: 10_000,
      defaultFloorHeightMm: 4_000,
      floorCount: 1,
    });
  }
  const buildings = await world.t.run(async (ctx) =>
    (await ctx.db.query("storageBuildings").collect()).sort((a, b) =>
      a.code.localeCompare(b.code),
    ),
  );
  for (const [index, building] of buildings.entries())
    await call(world, createStorageZone, {
      warehouseId,
      buildingId: building._id,
      floorNumber: 1,
      requestId: `zone-${index}`,
      label: `FG-${index}`,
      storageCondition: "DRY",
      mode: "SIMPLE",
      xMm: 500,
      yMm: 500,
      widthMm: 6_000,
      depthMm: 6_000,
      maxStackHeightMm: 4_000,
    });
  const first = buildings[0]!;
  await call(world, activateStorageBuilding, {
    warehouseId,
    buildingId: first._id,
    requestId: "activate",
    expectedVersion: 1,
  });
  // A stored and an unmeasured (location-only) pallet in the first building.
  await world.t.run(async (ctx) => {
    const zone = (await ctx.db.query("storageZones").collect()).find(
      (item) => item.buildingId === first._id,
    )!;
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
    const location = (await ctx.db.get(zone.locationId))!;
    const base = {
      ...audit,
      buildingId: first._id,
      floorId: zone.floorId,
      zoneId: zone._id,
      locationId: zone.locationId,
      positionCode: zone.code,
      qrValue: zone.qrValue,
      status: "STORED" as const,
    };
    const pallet = (code: string) =>
      ctx.db.insert("finishedGoodsPallets", {
        ...audit,
        productId,
        code,
        quantity: 10,
        lengthMm: 1_200,
        widthMm: 1_000,
        heightMm: 1_400,
        status: "STORED",
      });
    await ctx.db.insert("finishedGoodsPlacements", {
      ...base,
      palletId: await pallet("PAL-MEASURED"),
      xMm: 600,
      yMm: 600,
      zMm: 0,
      widthMm: 1_000,
      depthMm: 1_200,
      heightMm: 1_400,
      rotation: 0,
    });
    // A scanned pallet with no measured footprint: the incomplete flag.
    const unmeasured = await pallet("PAL-UNMEASURED");
    const assignmentId = await ctx.db.insert("finishedGoodsScanAssignments", {
      orgId: world.orgA,
      warehouseId,
      requestId: "scan",
      orderedUnitIds: [unmeasured],
      placementIds: [],
      sameSize: true,
      fillPercents: [100],
      zoneId: zone._id,
      locationId: zone.locationId,
      buildingId: first._id,
      floorId: zone.floorId,
      locationCode: zone.code,
      locationName: zone.label,
      locationVersion: String(location._creationTime),
      verificationMethod: "MANUAL",
      verifiedCode: zone.code,
      createdAt: 1,
      createdByUserId: world.userA,
    });
    await ctx.db.insert("finishedGoodsPlacements", {
      ...base,
      palletId: unmeasured,
      mode: "LOCATION_ONLY",
      assignmentId,
      sequence: 1,
    });
  });
  return { world, warehouseId, buildings };
}

async function backfill(world: ConvexTenantWorld, warehouseId: string) {
  const step = (args: Record<string, unknown>) =>
    world.t.run((ctx) =>
      (
        backfillZoneOccupancy as unknown as {
          _handler(
            ctx: GenericMutationCtx<DataModel>,
            args: unknown,
          ): Promise<{
            isDone: boolean;
            continueCursor: string;
            runId: string;
          }>;
        }
      )._handler(ctx, { warehouseId, ...args }),
    );
  let result = await step({ restart: true });
  for (let page = 0; page < 100 && !result.isDone; page += 1)
    result = await step({ cursor: result.continueCursor, runId: result.runId });
  expect(result.isDone).toBe(true);
}

async function setReady(world: ConvexTenantWorld, ready: boolean) {
  await world.t.run(async (ctx) => {
    for (const row of await ctx.db
      .query("storageZoneOccupancyReadiness")
      .collect())
      await ctx.db.patch(row._id, { ready });
  });
}

describe("catalogue occupancy batch (UX-092)", () => {
  it("returns preparing instead of fanning out over placements before summaries are trusted", async () => {
    const { world, warehouseId, buildings } = await catalogueWorld(3);
    const batch = await measured<{ status: string }>(
      world,
      buildingOccupancyBatch,
      { warehouseId, buildingIds: buildings.map((b) => b._id) },
    );
    expect(batch.value).toEqual({ status: "preparing" });
    expect(batch.stats.rangeDocs["finishedGoodsPlacements"] ?? 0).toBe(0);
  });

  it("matches the exact per-building reads, including unmeasured and blocked flags", async () => {
    const { world, warehouseId, buildings } = await catalogueWorld(3);
    await backfill(world, warehouseId);
    const ids = buildings.map((b) => b._id);
    const batch = (await call(world, buildingOccupancyBatch, {
      warehouseId,
      buildingIds: ids,
    })) as { status: string; buildings: Record<string, unknown> };
    expect(batch.status).toBe("ready");
    // Authoritative placement reads on the same snapshot.
    await setReady(world, false);
    for (const id of ids)
      expect(batch.buildings[id]).toEqual(
        await call(world, buildingOccupancy, { warehouseId, buildingId: id }),
      );
    const first = batch.buildings[ids[0]!] as Record<string, unknown>;
    expect(first).toMatchObject({
      status: "ACTIVE",
      blocked: true,
      unmeasuredPalletCount: 1,
      measuredAreaPartial: true,
    });
    expect(first["storedFootprintAreaSqMm"]).toBeGreaterThan(0);
  });

  it("keeps tenant and warehouse scope: foreign, other-warehouse and duplicate ids", async () => {
    const { world, warehouseId, buildings } = await catalogueWorld(2);
    await backfill(world, warehouseId);
    // Copies of a real building in another tenant and in another warehouse.
    const extra = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...source } = (await ctx.db.get(
        buildings[0]!._id,
      ))!;
      void _id;
      void _creationTime;
      return await Promise.all([
        ctx.db.insert("storageBuildings", {
          ...source,
          orgId: world.orgB,
          warehouseId: world.warehouses.alphaB,
          code: "FOREIGN",
        }),
        ctx.db.insert("storageBuildings", {
          ...source,
          warehouseId: world.warehouses.bravoA,
          code: "OTHER",
        }),
      ]);
    });
    const first = buildings[0]!._id;
    const batch = (await call(world, buildingOccupancyBatch, {
      warehouseId,
      buildingIds: [first, first, ...extra],
    })) as { status: string; buildings: Record<string, unknown> };
    expect(Object.keys(batch.buildings)).toHaveLength(3);
    expect(batch.buildings[first]).toMatchObject({ buildingId: first });
    for (const id of extra) expect(batch.buildings[id]).toBeNull();
  });

  it("refuses more ids than one catalogue page", async () => {
    const { world, warehouseId, buildings } = await catalogueWorld(1);
    const ids = Array.from(
      { length: BUILDING_OCCUPANCY_BATCH_LIMIT + 1 },
      (_, index) =>
        index === 0
          ? buildings[0]!._id
          : (`${buildings[0]!._id.slice(0, -2)}${String(index).padStart(2, "0")}` as Id<"storageBuildings">),
    );
    const batch = await world.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
      .run((ctx) =>
        (buildingOccupancyBatch as unknown as Handler)._handler(ctx, {
          warehouseId,
          buildingIds: ids,
        }),
      );
    expect(batch).toMatchObject({ ok: true, value: { status: "tooMany" } });
  });

  it.each([20, 50])(
    "reads one page of %i rows in one subscription within the per-row read total",
    async (count) => {
      const { world, warehouseId, buildings } = await catalogueWorld(count);
      await backfill(world, warehouseId);
      const ids = buildings.map((b) => b._id);
      const batch = await measured(world, buildingOccupancyBatch, {
        warehouseId,
        buildingIds: ids,
      });
      let rowDocs = 0;
      let rowBytes = 0;
      for (const id of ids) {
        const row = await measured(world, buildingOccupancy, {
          warehouseId,
          buildingId: id,
        });
        rowDocs += docs(row.stats);
        rowBytes += bytes(row.stats);
      }
      console.info(
        `occupancy ${count} rows: batch 1 subscription, ${docs(batch.stats)} docs, ${(bytes(batch.stats) / 1024).toFixed(1)} KB read, ${(payload(batch.value) / 1024).toFixed(1)} KB returned; per-row ${count} subscriptions, ${rowDocs} docs, ${(rowBytes / 1024).toFixed(1)} KB read`,
      );
      // Readiness is checked once, not once per row; never raw placements.
      expect(docs(batch.stats)).toBeLessThan(rowDocs);
      expect(batch.stats.rangeDocs["finishedGoodsPlacements"] ?? 0).toBe(0);
      expect(docs(batch.stats)).toBeLessThanOrEqual(count * 2 + 10);
    },
  );
});

describe("new building code suggestion (UX-126)", () => {
  it("offers the first free B-NN code across every status, scoped to the warehouse and tenant", async () => {
    const world = await createConvexTenantWorld();
    await seedConvexAuthorization(world, {
      roleA: "ORG_ADMIN",
      roleB: "ORG_ADMIN",
    });
    const warehouseId = world.warehouses.alphaA;
    expect(await call(world, suggestBuildingCode, { warehouseId })).toEqual({
      code: "B-01",
    });
    for (const code of ["B-01", "b-02"])
      await call(world, createStorageBuilding, {
        warehouseId,
        requestId: code,
        code,
        name: code,
        widthMm: 10_000,
        depthMm: 10_000,
        defaultFloorHeightMm: 4_000,
        floorCount: 1,
      });
    // An archived building keeps its code; other scopes do not reserve one.
    await world.t.run(async (ctx) => {
      const source = (await ctx.db.query("storageBuildings").collect())[0]!;
      const { _id, _creationTime, ...fields } = source;
      void _id;
      void _creationTime;
      await ctx.db.insert("storageBuildings", {
        ...fields,
        code: "B-03",
        status: "ARCHIVED",
      });
      await ctx.db.insert("storageBuildings", {
        ...fields,
        warehouseId: world.warehouses.bravoA,
        code: "B-04",
      });
      await ctx.db.insert("storageBuildings", {
        ...fields,
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
        code: "B-05",
      });
    });
    expect(await call(world, suggestBuildingCode, { warehouseId })).toEqual({
      code: "B-04",
    });
  });
});

describe("catalogue occupancy batch read budget (UX-092)", () => {
  /**
   * Root's reproducer: 100 visible buildings with 321 zone summaries each
   * (32,100, above Convex's 32,000 scanned-document limit), each building
   * individually readable. Synthetic rows only.
   */
  async function denseWorld(buildingCount: number, zonesPerBuilding: number) {
    const world = await createConvexTenantWorld(
      {},
      { transactionLimits: true },
    );
    await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    const warehouseId = world.warehouses.alphaA;
    await call(world, createStorageBuilding, {
      warehouseId,
      requestId: "seed",
      code: "SEED",
      name: "Seed",
      widthMm: 10_000,
      depthMm: 10_000,
      defaultFloorHeightMm: 4_000,
      floorCount: 1,
    });
    await call(world, createStorageZone, {
      warehouseId,
      buildingId: (await world.t.run(({ db }) =>
        db.query("storageBuildings").first(),
      ))!._id,
      floorNumber: 1,
      requestId: "zone-seed",
      label: "Zone seed",
      storageCondition: "DRY",
      mode: "SIMPLE",
      xMm: 0,
      yMm: 0,
      widthMm: 1_000,
      depthMm: 1_000,
      maxStackHeightMm: 2_000,
    });
    const ids: Id<"storageBuildings">[] = [];
    for (let n = 0; n < buildingCount; n += 1) {
      ids.push(
        await world.t.run(async ({ db }) => {
          const { _id, _creationTime, ...building } = (await db
            .query("storageBuildings")
            .first())!;
          void _creationTime;
          const {
            _id: zoneSeed,
            _creationTime: zoneCreated,
            ...zone
          } = (await db.query("storageZones").first())!;
          void zoneCreated;
          const buildingId =
            n === 0
              ? _id
              : await db.insert("storageBuildings", {
                  ...building,
                  code: `B-${n}`,
                });
          for (let i = 0; i < zonesPerBuilding; i += 1) {
            const zoneId =
              n === 0 && i === 0
                ? zoneSeed
                : await db.insert("storageZones", {
                    ...zone,
                    buildingId,
                    code: `SYNTH-${n}-${i}`,
                    xMm: (i % 20) * 500,
                    yMm: Math.floor(i / 20) * 500,
                    widthMm: 500,
                    depthMm: 500,
                  });
            await db.insert("storageZoneOccupancy", {
              orgId: world.orgA,
              warehouseId,
              buildingId,
              zoneId,
              version: 2,
              complete: true,
              held: n % 2,
              unmeasured: 0,
              buildingMismatch: false,
              storedFootprintAreaSqMm: 1_000,
              heldFootprintAreaSqMm: 0,
            });
          }
          return buildingId;
        }),
      );
    }
    await world.t.run(async ({ db }) => {
      for (const row of await db
        .query("storageZoneOccupancyReadiness")
        .collect())
        await db.delete(row._id);
      await db.insert("storageZoneOccupancyReadiness", {
        orgId: world.orgA,
        warehouseId,
        ready: true,
        version: 2,
      });
    });
    return { world, warehouseId, ids };
  }

  it("serves a 100-row page of 321-zone buildings within the limit, deferring the rest to exact rows", async () => {
    const { world, warehouseId, ids } = await denseWorld(100, 321);
    const batch = await measured<{
      status: string;
      buildings: Record<string, Record<string, unknown> | null>;
      deferred: string[];
    }>(world, buildingOccupancyBatch, { warehouseId, buildingIds: ids });
    expect(batch.value.status).toBe("ready");
    const served = Math.floor(BUILDING_OCCUPANCY_BATCH_ZONE_BUDGET / 321);
    expect(Object.keys(batch.value.buildings)).toEqual(ids.slice(0, served));
    // Deferred rows are exactly the request-order suffix past the budget.
    expect(batch.value.deferred).toEqual(ids.slice(served));
    const summaries = batch.stats.rangeDocs["storageZoneOccupancy"] ?? 0;
    expect(summaries).toBeLessThanOrEqual(
      BUILDING_OCCUPANCY_BATCH_ZONE_BUDGET + 1,
    );
    expect(docs(batch.stats)).toBeLessThan(
      BUILDING_OCCUPANCY_BATCH_ZONE_BUDGET + 200,
    );
    // Served rows equal the per-building query; deferred rows stay readable.
    for (const id of [ids[0]!, ids[served - 1]!])
      expect(batch.value.buildings[id]).toEqual(
        await call(world, buildingOccupancy, { warehouseId, buildingId: id }),
      );
    for (const id of [ids[served]!, ids.at(-1)!])
      expect(
        await call(world, buildingOccupancy, { warehouseId, buildingId: id }),
      ).toMatchObject({ buildingId: id, storedFootprintAreaSqMm: 321_000 });
  }, 180_000);

  it("defers a single building whose zones alone exceed the budget", async () => {
    const { world, warehouseId, ids } = await denseWorld(
      2,
      BUILDING_OCCUPANCY_BATCH_ZONE_BUDGET / 2 + 1,
    );
    const batch = (await call(world, buildingOccupancyBatch, {
      warehouseId,
      buildingIds: [ids[1]!, ids[0]!],
    })) as { buildings: Record<string, unknown>; deferred: string[] };
    // The first fits; the second would cross the budget: it and later ids defer.
    expect(Object.keys(batch.buildings)).toEqual([ids[1]]);
    expect(batch.deferred).toEqual([ids[0]]);
  }, 180_000);

  it("returns preparing for stale or outdated readiness and agrees for archived and deleted rows", async () => {
    const { world, warehouseId, buildings } = await catalogueWorld(3);
    await backfill(world, warehouseId);
    const archived = buildings[1]!._id;
    const gone = buildings[2]!._id;
    const args = { warehouseId, buildingIds: [archived, gone] };
    const patchReadiness = (fields: Record<string, unknown>) =>
      world.t.run(async ({ db }) => {
        const readiness = (
          await db.query("storageZoneOccupancyReadiness").collect()
        )[0]!;
        await db.patch(readiness._id, fields);
      });
    await world.t.run(async ({ db }) => {
      await db.patch(archived, { status: "ARCHIVED" });
      await db.delete(gone);
    });
    await patchReadiness({ stale: true });
    expect(await call(world, buildingOccupancyBatch, args)).toEqual({
      status: "preparing",
    });
    await patchReadiness({ stale: false, version: 1 });
    expect(await call(world, buildingOccupancyBatch, args)).toEqual({
      status: "preparing",
    });
    await patchReadiness({ version: 2 });
    expect(await call(world, buildingOccupancyBatch, args)).toEqual({
      status: "ready",
      buildings: {
        [archived]: await call(world, buildingOccupancy, {
          warehouseId,
          buildingId: archived,
        }),
        [gone]: null,
      },
      deferred: [],
    });
  });

  it("requires storage-layout read rather than any warehouse role", async () => {
    for (const allowed of [false, true]) {
      const world = await createConvexTenantWorld();
      await seedConvexAuthorization(world, {
        roleA: "TEST_OCCUPANCY",
        extraRoles: [
          {
            key: "TEST_OCCUPANCY",
            permissionCodes: allowed
              ? ["masterData.storageLayout.read"]
              : ["masterData.warehouse.read"],
          },
        ],
      });
      const run = (warehouseId: string) =>
        world.t
          .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
          .run((ctx) =>
            (buildingOccupancyBatch as unknown as Handler)._handler(ctx, {
              warehouseId,
              buildingIds: [],
            }),
          );
      expect((await run(world.warehouses.alphaA)).ok).toBe(allowed);
      await expect(run(world.warehouses.alphaB)).rejects.toMatchObject({
        data: { code: "WAREHOUSE_UNKNOWN" },
      });
    }
  });
});
