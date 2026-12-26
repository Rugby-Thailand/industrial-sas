/**
 * The derived rows of every area (`convex/lib/zoneOccupancy.ts`): they say what
 * the placements say after every write, and what does not keep them is noticed.
 */
import { v } from "convex/values";
import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import { trackFinishedGoodsWrites } from "../../convex/lib/finishedGoodsSummary";
import {
  createTenantDocumentAccess,
  type TenantDocumentAccess,
} from "../../convex/lib/tenantDb";
import { queryWithOrg } from "../../convex/lib/tenantFunctions";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import { MAX_ZONE_OCCUPANCY_ENTRIES } from "../../convex/lib/zoneOccupancy";
import type { DataModel } from "../../convex/schema";
import * as handling from "../../convex/stock/handling";
import * as moves from "../../convex/stock/moves";
import { zoneStockReader } from "../../convex/stock/places";
import {
  health as zoneOccupancyHealth,
  invalidate as invalidateZoneOccupancyMutation,
  recheckOverflow,
  recheckZone,
  run as backfillZoneOccupancy,
  sweep as sweepZoneOccupancy,
} from "../../convex/storageLayouts/zoneOccupancyBackfill";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { call, expectAllowed, expectWritten } from "../fixtures/domain-results";
import {
  createStorageBuilding,
  createStorageZone,
} from "../fixtures/layout-writer";
import { measured, type ReadStats } from "../fixtures/query-read-stats";
import { createStockWorld } from "../fixtures/stock-world";

function fields<T extends { _id: unknown; _creationTime: number }>(
  doc: T,
): Omit<T, "_id" | "_creationTime"> {
  const { _id, _creationTime, ...rest } = doc;
  void _id;
  void _creationTime;
  return rest;
}
type ScaleSeed = Awaited<ReturnType<typeof scaleWorld>>;
type Seed = Pick<ScaleSeed, "world" | "warehouseId">;
async function write(world: ConvexTenantWorld, fn: unknown, args: unknown) {
  return expectAllowed(await call(world, fn, args));
}
async function scaleWorld(limits = true) {
  const world = await createConvexTenantWorld(
    {},
    { transactionLimits: limits },
  );
  await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    roleB: "ORG_ADMIN",
  });
  const warehouseId = world.warehouses.alphaA;
  await write(world, createStorageBuilding, {
    warehouseId,
    requestId: "building",
    code: "SCALE",
    name: "Scale",
    widthMm: 10000,
    depthMm: 10000,
    defaultFloorHeightMm: 4000,
    floorCount: 1,
  });
  const building = await world.t.run(async (ctx) => {
    const row = (await ctx.db.query("storageBuildings").collect())[0]!;
    await ctx.db.patch(row._id, { status: "ACTIVE" });
    return (await ctx.db.get(row._id))!;
  });
  await write(world, createStorageZone, {
    warehouseId,
    buildingId: building._id,
    floorNumber: 1,
    requestId: "zone",
    label: "ZONE",
    storageCondition: "DRY",
    mode: "SIMPLE",
    xMm: 0,
    yMm: 0,
    widthMm: 6000,
    depthMm: 6000,
    maxStackHeightMm: 4000,
  });
  const data = await world.t.run(async (ctx) => {
    const zone = (await ctx.db.query("storageZones").collect())[0]!;
    const location = (await ctx.db.get(zone.locationId))!;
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
      code: "PAL-0",
      quantity: 1,
      lengthMm: 1000,
      widthMm: 1000,
      heightMm: 1000,
      status: "STORED",
    });
    return { zone, location, audit, productId, palletId };
  });
  return { world, warehouseId, building, ...data };
}
/** Every second one only has its place reserved. */
async function addPallets(seed: ScaleSeed, count: number, zone = seed.zone) {
  const name = zone === seed.zone ? "PAL" : "DENSE";
  for (let start = 0; start < count; start += 250)
    await seed.world.t.run(async (ctx) => {
      for (let i = start; i < Math.min(start + 250, count); i++) {
        const status = i % 2 ? "RESERVED" : "STORED";
        const size = { lengthMm: 1000, widthMm: 1000, heightMm: 1000 };
        const palletId = await ctx.db.insert("finishedGoodsPallets", {
          ...seed.audit,
          productId: seed.productId,
          code: `${name}-${i}`,
          quantity: 1,
          ...size,
          status,
        });
        const placementId = await ctx.db.insert("finishedGoodsPlacements", {
          ...seed.audit,
          palletId,
          buildingId: seed.building._id,
          floorId: zone.floorId,
          zoneId: zone._id,
          locationId: zone.locationId,
          positionCode: `POS-${i}`,
          qrValue: `QR-${name}-${i}`,
          xMm: i,
          yMm: 0,
          zMm: 0,
          widthMm: 1000,
          depthMm: 1000,
          heightMm: 1000,
          rotation: 0,
          status,
        });
        await ctx.db.patch(palletId, { placementId });
      }
    });
}
async function addZones(
  seed: Awaited<ReturnType<typeof scaleWorld>>,
  count: number,
) {
  for (let start = 1; start < count; start += 250)
    await seed.world.t.run(async (ctx) => {
      for (let i = start; i < Math.min(start + 250, count); i++) {
        const locationId = await ctx.db.insert("locations", {
          ...fields(seed.location),
          code: `L-${i}`,
        });
        await ctx.db.insert("storageZones", {
          ...fields(seed.zone),
          locationId,
          code: `Z-${String(i).padStart(4, "0")}`,
          storageCondition: i < 1100 ? "COLD" : "DRY",
        });
      }
    });
}
async function addLocationOnly(
  seed: Awaited<ReturnType<typeof scaleWorld>>,
  zone: typeof seed.zone,
) {
  await seed.world.t.run(async (ctx) => {
    const assignmentId = await ctx.db.insert("finishedGoodsScanAssignments", {
      orgId: seed.world.orgA,
      warehouseId: seed.warehouseId,
      requestId: "unknown",
      orderedUnitIds: [seed.palletId],
      placementIds: [],
      sameSize: true,
      fillPercents: [100],
      zoneId: zone._id,
      locationId: zone.locationId,
      buildingId: zone.buildingId,
      floorId: zone.floorId,
      locationCode: zone.code,
      locationName: zone.label,
      locationVersion: "1",
      verificationMethod: "MANUAL",
      verifiedCode: zone.code,
      createdAt: 1,
      createdByUserId: seed.world.userA,
    });
    const placementId = await ctx.db.insert("finishedGoodsPlacements", {
      ...seed.audit,
      palletId: seed.palletId,
      zoneId: zone._id,
      locationId: zone.locationId,
      buildingId: zone.buildingId,
      floorId: zone.floorId,
      positionCode: "UNKNOWN",
      qrValue: "UNKNOWN",
      status: "STORED",
      mode: "LOCATION_ONLY",
      assignmentId,
      sequence: 0,
    });
    await ctx.db.patch(assignmentId, { placementIds: [placementId] });
  });
}
type BackfillResult = {
  runId: string;
  superseded: boolean;
  isDone: boolean;
  ready: boolean;
  buildingReady: boolean;
  continueCursor: string;
};
const backfillStep = (seed: Seed, args: Record<string, unknown>) =>
  seed.world.t.run((ctx) =>
    (
      backfillZoneOccupancy as unknown as {
        _handler(
          ctx: GenericMutationCtx<DataModel>,
          args: unknown,
        ): Promise<BackfillResult>;
      }
    )._handler(ctx, { warehouseId: seed.warehouseId, batchSize: 2, ...args }),
  );
async function backfillOccupancy(seed: Seed) {
  let result = await backfillStep(seed, { restart: true });
  for (let batch = 0; batch < 100 && !result.isDone; batch++)
    result = await backfillStep(seed, {
      cursor: result.continueCursor,
      runId: result.runId,
    });
  if (!result.isDone) throw new Error("backfill did not finish");
  return result;
}
/** Writes as a tracked mutation does: derived rows maintained in the same transaction. */
async function trackedWrite(
  seed: Seed,
  write: (db: TenantDocumentAccess) => Promise<unknown>,
) {
  await seed.world.t.run(async (ctx) => {
    const writes = trackFinishedGoodsWrites(
      createTenantDocumentAccess(
        { orgId: seed.world.orgA, requestId: "tracked" },
        createMutationTenantStorage(ctx, "tracked"),
      ),
    );
    await write(writes.db);
    await writes.flush();
  });
}
/** What stands in every area, as the storage map and its commands read it. */
const zoneStock = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.any(),
  permissionCode: "stock.pallets.move",
  target: { table: "storageZones" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const read = zoneStockReader(ctx, args.warehouseId);
    const zones = await ctx.tenantDb
      .byIndex<Doc<"storageZones">>(
        "storageZones",
        "by_orgId_warehouseId_code",
        [{ field: "warehouseId", value: args.warehouseId }],
      )
      .all(100);
    return Promise.all(
      zones.map(async ({ _id }) => {
        const { holds, pallets, rests } = await read(_id);
        return {
          zone: _id,
          holds,
          pallets: [...pallets.values()].sort((a, b) =>
            a.id.localeCompare(b.id),
          ),
          rests: [...rests].sort(([a], [b]) => a.localeCompare(b)),
        };
      }),
    );
  },
});
const documents = (stats: ReadStats) =>
  [stats.rangeDocs, stats.gets]
    .flatMap((counts) => Object.values(counts))
    .reduce((sum, count) => sum + count, 0);
async function readStock(seed: Seed) {
  const { value, stats } = await measured<unknown[]>(seed.world, zoneStock, {
    warehouseId: seed.warehouseId,
  });
  return { value, docs: documents(stats) };
}
async function setOccupancyReady(seed: Seed, ready: boolean) {
  await seed.world.t.run(async (ctx) => {
    const row = (
      await ctx.db.query("storageZoneOccupancyReadiness").collect()
    )[0]!;
    await ctx.db.patch(row._id, { ready });
  });
}
/** Same snapshot, from the placements and from the derived rows: the same stock. */
async function expectParity(seed: Seed) {
  await setOccupancyReady(seed, false);
  const raw = await readStock(seed);
  await setOccupancyReady(seed, true);
  const derived = await readStock(seed);
  expect(derived.value).toEqual(raw.value);
  return { raw, derived };
}

describe("derived zone occupancy", () => {
  it("matches the placements after a backfill and after every command of the map", async () => {
    const stock = await createStockWorld();
    const seed = { world: stock, warehouseId: stock.warehouseId };
    await stock.pallet({ at: ["A01", 0, 0], lot: "L1" });
    const upper = await stock.pallet({ at: ["A01", 0, 1], holdReason: "QC" });
    await stock.pallet({ at: ["B01", 0, 0] });
    const waiting = await stock.pallet({ size: null });
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    const first = await expectParity(seed);
    expect(first.derived.docs).toBeLessThan(first.raw.docs);

    const { A01, A02, SH1 } = stock.places;
    let step = 0;
    const run = async (fn: unknown, args: object) => {
      expectWritten(
        await call(stock, fn, {
          warehouseId: stock.warehouseId,
          buildingId: stock.buildingId,
          requestId: `step-${++step}`,
          ...args,
        }),
      );
      await expectParity(seed);
    };
    const palletIds = [waiting];
    const size = { widthMm: 1_000, depthMm: 1_000, heightMm: 900 };
    await run(handling.setSize, { palletIds, ...size });
    await run(handling.putAway, {
      palletIds,
      locationId: A01.id,
      how: "RESERVE",
    });
    await run(handling.release, { palletIds });
    await run(handling.putAway, {
      palletIds,
      locationId: A02.id,
      how: "RESERVE",
    });
    await run(handling.confirm, { palletIds });
    // A planned move holds two places, also while it is under way.
    await run(moves.plan, {
      moves: [{ palletId: waiting, locationId: SH1.id }],
    });
    await run(moves.pickUp, { palletIds });
    await run(moves.arrive, { palletIds });
    // Writes to the pallet only: the row keeps what the map shows of it.
    await run(handling.hold, { palletIds, reason: "DAMAGED", on: true });
    await run(handling.correct, {
      palletId: waiting,
      pieces: 40,
      reason: "COUNTED_WRONG",
    });
    await run(handling.takeOut, { palletIds: [upper], reason: "SAMPLE" });

    // What the commands kept is what a new backfill makes of the placements.
    const rows = async () => {
      const [summaries, entries] = await Promise.all([
        stock.rows("storageZoneOccupancy"),
        stock.rows("storageZoneOccupancyEntries"),
      ]);
      return [...summaries, ...entries].map(fields);
    };
    const kept = await rows();
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    expect(await rows()).toEqual(kept);
  });

  it("keeps older stock that only names its area", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 2);
    await addPallets(seed, 3);
    const [, zone] = await seed.world.t.run((ctx) =>
      ctx.db.query("storageZones").collect(),
    );
    await addLocationOnly(seed, zone!);
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    await expectParity(seed);
  });

  it("keeps a full entries row far below the 1 MiB document limit", async () => {
    const seed = await scaleWorld();
    await addPallets(seed, MAX_ZONE_OCCUPANCY_ENTRIES);
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    const bytes = await seed.world.t.run(async (ctx) => {
      const row = (
        await ctx.db.query("storageZoneOccupancyEntries").collect()
      )[0]!;
      expect(row).toMatchObject({ complete: true });
      expect(row.placements).toHaveLength(MAX_ZONE_OCCUPANCY_ENTRIES);
      return new TextEncoder().encode(JSON.stringify(row)).length;
    });
    // Measured ~0.8 KB per held placement including pallet facts.
    expect(bytes).toBeLessThan(600 * 1024);
    console.info(`entries row at cap: ${bytes} bytes`);
  }, 60000);

  it("reads overflowed zones directly and stays exact", async () => {
    const seed = await scaleWorld();
    await addPallets(seed, MAX_ZONE_OCCUPANCY_ENTRIES + 1);
    expect(await backfillOccupancy(seed)).toMatchObject({
      ready: true,
      buildingReady: false,
    });
    const summary = await seed.world.t.run(
      async (ctx) => (await ctx.db.query("storageZoneOccupancy").collect())[0]!,
    );
    expect(summary).toMatchObject({ complete: false });
    await expectParity(seed);
    const readiness = await seed.world.t.run(
      async (ctx) =>
        (await ctx.db.query("storageZoneOccupancyReadiness").collect())[0]!,
    );
    expect(readiness).toMatchObject({ ready: true, overflow: true });
  }, 60000);

  it("does not let a backfill that was invalidated mid-run re-enable stale rows", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 4);
    await addPallets(seed, 3);
    let result = await backfillStep(seed, { restart: true, batchSize: 1 });
    // A raw writer invalidates while the backfill is still paging.
    await seed.world.t.run((ctx) =>
      (
        invalidateZoneOccupancyMutation as unknown as {
          _handler(
            ctx: GenericMutationCtx<DataModel>,
            args: unknown,
          ): Promise<unknown>;
        }
      )._handler(ctx, { warehouseId: seed.warehouseId }),
    );
    while (!result.isDone)
      result = await backfillStep(seed, {
        cursor: result.continueCursor,
        runId: result.runId,
        batchSize: 1,
      });
    expect(result.ready).toBe(false);
    expect((await backfillOccupancy(seed)).ready).toBe(true);
  });

  it("rejects a backfill during which code wrote that does not keep the rows", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 4);
    await addPallets(seed, 3);
    // Exercise a replacement run as well as an initially empty readiness row.
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    let result = await backfillStep(seed, { restart: true, batchSize: 1 });
    expect(result.isDone).toBe(false);
    await seed.world.t.run(async (ctx) => {
      const row = (
        await ctx.db.query("finishedGoodsSummaryReadiness").collect()
      ).find((row) => row.warehouseId === seed.warehouseId)!;
      await ctx.db.patch(row._id, { generation: (row.generation ?? 0) + 1 });
    });
    while (!result.isDone)
      result = await backfillStep(seed, {
        cursor: result.continueCursor,
        runId: result.runId,
        batchSize: 1,
      });
    expect(result).toMatchObject({ ready: false, buildingReady: false });
    expect((await backfillOccupancy(seed)).ready).toBe(true);
  });

  it("follows maintained layout writes between backfill pages", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 4);
    let result = await backfillStep(seed, { restart: true, batchSize: 1 });
    expect(result.isDone).toBe(false);
    await trackedWrite(seed, (db) =>
      db.patch("storageZones", seed.zone._id, { storageCondition: "COLD" }),
    );
    while (!result.isDone)
      result = await backfillStep(seed, {
        cursor: result.continueCursor,
        runId: result.runId,
        batchSize: 1,
      });
    expect(result.ready).toBe(true);
    await expectParity(seed);
  });

  it.each([501, 16000, 0, 1.5])(
    "rejects unsafe backfill read budget %s",
    async (budget) => {
      const seed = await scaleWorld();
      await expect(
        backfillStep(seed, { restart: true, budget }),
      ).rejects.toThrow("budget must be an integer from 1 to 500");
    },
  );

  it("refuses an older run's continuation once a newer run has started", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 4);
    await addPallets(seed, 3);
    const a = await backfillStep(seed, { restart: true, batchSize: 1 });
    const b = await backfillStep(seed, { restart: true, batchSize: 1 });
    expect(b.runId).not.toBe(a.runId);
    // Run A's next page must neither rebuild nor declare readiness.
    expect(
      await backfillStep(seed, {
        cursor: a.continueCursor,
        runId: a.runId,
        batchSize: 50,
      }),
    ).toMatchObject({ superseded: true, ready: false, rebuilt: 0 });
    let result = b;
    while (!result.isDone)
      result = await backfillStep(seed, {
        cursor: result.continueCursor,
        runId: result.runId,
        batchSize: 1,
      });
    expect(result).toMatchObject({ superseded: false, ready: true });
  });

  it("stays exact while a placement names another building", async () => {
    const seed = await scaleWorld();
    await addPallets(seed, 3);
    await seed.world.t.run(async (ctx) => {
      const otherBuilding = await ctx.db.insert("storageBuildings", {
        ...fields(seed.building),
        code: "OTHER",
      });
      const placement = (
        await ctx.db.query("finishedGoodsPlacements").collect()
      )[0]!;
      await ctx.db.patch(placement._id, { buildingId: otherBuilding });
    });
    // Zone-scoped rows are still exact; the run reports the odd placement.
    expect(await backfillOccupancy(seed)).toMatchObject({
      ready: true,
      buildingReady: false,
    });
    const readiness = await seed.world.t.run(
      async (ctx) =>
        (await ctx.db.query("storageZoneOccupancyReadiness").collect())[0]!,
    );
    expect(readiness).toMatchObject({ ready: true, blocked: true });
    const { raw, derived } = await expectParity(seed);
    expect(derived.docs).toBeLessThan(raw.docs);
  });

  it("distrusts rows after writes by code that does not maintain them", async () => {
    const seed = await scaleWorld();
    await addPallets(seed, 3);
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    const ready = await readStock(seed);
    // Pre-change code bumps the legacy generation on every write (rollback).
    await seed.world.t.run(async (ctx) => {
      const row = (
        await ctx.db.query("finishedGoodsSummaryReadiness").collect()
      )[0]!;
      await ctx.db.patch(row._id, { generation: (row.generation ?? 0) + 1 });
    });
    const distrusted = await readStock(seed);
    expect(distrusted.value).toEqual(ready.value);
    expect(distrusted.docs).toBeGreaterThan(ready.docs);
    // The hourly sweep restarts it; a finished backfill trusts the rows again.
    const started = await seed.world.t.run((ctx) =>
      (
        sweepZoneOccupancy as unknown as {
          _handler(
            ctx: GenericMutationCtx<DataModel>,
            args: unknown,
          ): Promise<{ started: number }>;
        }
      )._handler(ctx, {}),
    );
    expect(started.started).toBeGreaterThan(0);
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    expect((await readStock(seed)).docs).toBe(ready.docs);
  });

  it("re-checks overflowed zones hourly and trusts them again once under the cap", async () => {
    const seed = await scaleWorld();
    await addPallets(seed, MAX_ZONE_OCCUPANCY_ENTRIES + 1);
    expect(await backfillOccupancy(seed)).toMatchObject({
      ready: true,
      buildingReady: false,
    });
    // Release one hold with a tracked write: overflowed zones get no per-write
    // work, so the zone stays a marker until it is re-checked.
    const [placement] = await seed.world.t.run((ctx) =>
      ctx.db.query("finishedGoodsPlacements").collect(),
    );
    await trackedWrite(seed, (db) =>
      db.patch("finishedGoodsPlacements", placement!._id, {
        status: "RELEASED",
      }),
    );
    const run = <T>(fn: unknown, args: unknown) =>
      seed.world.t.run(
        (ctx) =>
          (
            fn as {
              _handler(
                ctx: GenericMutationCtx<DataModel>,
                args: unknown,
              ): Promise<T>;
            }
          )._handler(ctx, args) as Promise<T>,
      );
    const before = await run<{ overflowedZoneIds: string[] }>(
      zoneOccupancyHealth,
      { warehouseId: seed.warehouseId },
    );
    expect(before.overflowedZoneIds).toHaveLength(1);
    await run(sweepZoneOccupancy, {});
    const jobs = async (name: string) =>
      (
        await seed.world.t.run((ctx) =>
          ctx.db.system.query("_scheduled_functions").collect(),
        )
      ).filter((job) => job.name.includes(name));
    expect(await jobs("recheckOverflow")).toHaveLength(1);
    await run(recheckOverflow, { warehouseId: seed.warehouseId });
    expect(await jobs("recheckZone")).toHaveLength(1);
    expect(
      await run(recheckZone, { zoneId: before.overflowedZoneIds[0] }),
    ).toEqual({ complete: true });
    expect(
      await run<{ overflowedZoneIds: string[] }>(zoneOccupancyHealth, {
        warehouseId: seed.warehouseId,
      }),
    ).toMatchObject({ ready: true, overflowedZoneIds: [] });
    const { raw, derived } = await expectParity(seed);
    expect(derived.docs).toBeLessThan(raw.docs);
  }, 60000);

  it("re-checks every overflowed zone each sweep, not only the first page", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 11);
    await addPallets(seed, 3);
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    // Eleven zones marked overflowed: more than one page of the walk.
    const zones = await seed.world.t.run(async (ctx) => {
      const zones = await ctx.db.query("storageZones").collect();
      for (const zone of zones) {
        const row = await ctx.db
          .query("storageZoneOccupancy")
          .withIndex("by_orgId_zoneId", (q) =>
            q.eq("orgId", zone.orgId).eq("zoneId", zone._id),
          )
          .unique();
        if (row) await ctx.db.patch(row._id, { complete: false });
        else
          await ctx.db.insert("storageZoneOccupancy", {
            orgId: zone.orgId,
            warehouseId: zone.warehouseId,
            buildingId: zone.buildingId,
            zoneId: zone._id,
            version: 1,
            complete: false,
            held: 0,
            unmeasured: 0,
            buildingMismatch: false,
            storedFootprintAreaSqMm: 0,
            heldFootprintAreaSqMm: 0,
          });
      }
      return zones.map((zone) => zone._id as string);
    });
    expect(zones.length).toBeGreaterThan(10);
    const walk = (args: Record<string, unknown>) =>
      seed.world.t.run((ctx) =>
        (
          recheckOverflow as unknown as {
            _handler(
              ctx: GenericMutationCtx<DataModel>,
              args: unknown,
            ): Promise<{ isDone: boolean; continueCursor: string }>;
          }
        )._handler(ctx, { warehouseId: seed.warehouseId, ...args }),
      );
    let page = await walk({});
    while (!page.isDone) page = await walk({ cursor: page.continueCursor });
    const rechecked = (
      await seed.world.t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      )
    )
      .filter((job) => job.name.includes("recheckZone"))
      .map((job) => (job.args[0] as { zoneId: string }).zoneId);
    expect(new Set(rechecked)).toEqual(new Set(zones));
  });

  it("backfills two dense zones in one page within the transaction read limit", async () => {
    // Under the deployed limits (4,096 reads): each dense zone costs ~1,800
    // reads (450 placements, and 450 pallets with their moves).
    const seed = await scaleWorld();
    await addZones(seed, 2);
    await addPallets(seed, 450);
    const other = await seed.world.t.run(async (ctx) =>
      (await ctx.db.query("storageZones").collect()).find(
        (zone) => zone._id !== seed.zone._id,
      )!,
    );
    await addPallets(seed, 450, other);
    let result = await backfillStep(seed, { restart: true, batchSize: 50 });
    let steps = 1;
    while (!result.isDone) {
      result = await backfillStep(seed, {
        cursor: result.continueCursor,
        runId: result.runId,
        batchSize: 50,
      });
      steps++;
    }
    expect(result).toMatchObject({ ready: true });
    // The dense zones were rebuilt in separate transactions.
    expect(steps).toBeGreaterThan(1);
  }, 300000);

  it("stops a backfill page at its read budget and resumes the same page", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 4);
    await addPallets(seed, 6);
    let result = await backfillStep(seed, { restart: true, budget: 1 });
    let steps = 1;
    let rebuilt = (result as unknown as { rebuilt: number }).rebuilt;
    while (!result.isDone) {
      expect((result as unknown as { rebuilt: number }).rebuilt).toBe(1);
      result = await backfillStep(seed, {
        cursor: result.continueCursor,
        runId: result.runId,
        budget: 1,
      });
      rebuilt += (result as unknown as { rebuilt: number }).rebuilt;
      steps++;
    }
    const zones = await seed.world.t.run((ctx) =>
      ctx.db.query("storageZones").collect(),
    );
    // One zone per transaction, each zone exactly once.
    expect(rebuilt).toBe(zones.length);
    expect(steps).toBeGreaterThanOrEqual(zones.length);
    expect(result).toMatchObject({ ready: true, buildingReady: true });
    await expectParity(seed);
    await expect(
      backfillStep(seed, {
        cursor: '{"resume":null,"done":[1]}',
        runId: result.runId,
      }),
    ).rejects.toThrow("Invalid backfill cursor");
  });

  it("does no full-range work when writing into an overflowed zone", async () => {
    const seed = await scaleWorld();
    await addPallets(seed, MAX_ZONE_OCCUPANCY_ENTRIES + 1);
    expect(await backfillOccupancy(seed)).toMatchObject({
      ready: true,
      buildingReady: false,
    });
    const before = await seed.world.t.run((ctx) =>
      ctx.db.query("storageZoneOccupancyEntries").collect(),
    );
    // A tracked write to a pallet held in that zone.
    const [pallet] = await seed.world.t.run((ctx) =>
      ctx.db.query("finishedGoodsPallets").take(1),
    );
    await trackedWrite(seed, (db) =>
      db.patch("finishedGoodsPallets", pallet!._id, { quantity: 2 }),
    );
    const after = await seed.world.t.run((ctx) =>
      ctx.db.query("storageZoneOccupancyEntries").collect(),
    );
    expect(after).toEqual(before);
    await expectParity(seed);
  }, 60000);

  it("ignores entries rows of an earlier version and rebuilds them on the next write", async () => {
    const seed = await scaleWorld();
    await addZones(seed, 2);
    await addPallets(seed, 6);
    expect((await backfillOccupancy(seed)).ready).toBe(true);
    const current = await expectParity(seed);
    const entries = await seed.world.t.run(async (ctx) =>
      (await ctx.db.query("storageZoneOccupancyEntries").collect()).find(
        (row) => row.zoneId === seed.zone._id,
      ),
    );
    // A row as code before the projection wrote it: whole placement copies.
    await seed.world.t.run(async (ctx) => {
      const placements = await ctx.db
        .query("finishedGoodsPlacements")
        .withIndex("by_orgId_zoneId_status", (q) =>
          q.eq("orgId", seed.world.orgA).eq("zoneId", seed.zone._id),
        )
        .collect();
      await ctx.db.replace(entries!._id, {
        orgId: entries!.orgId,
        warehouseId: entries!.warehouseId,
        zoneId: entries!.zoneId,
        version: 1,
        complete: true,
        placements,
        pallets: entries!.pallets,
      });
    });
    const old = await expectParity(seed);
    expect(old.derived.value).toEqual(current.derived.value);
    expect(old.derived.docs).toBeGreaterThan(current.derived.docs);
    await trackedWrite(seed, (db) =>
      db.patch("finishedGoodsPallets", entries!.pallets[0]!._id, {
        quantity: 2,
      }),
    );
    expect(
      await seed.world.t.run(async (ctx) => ctx.db.get(entries!._id)),
    ).toMatchObject({ version: 3, buildingId: seed.building._id });
    await expectParity(seed);
  }, 120000);
});
