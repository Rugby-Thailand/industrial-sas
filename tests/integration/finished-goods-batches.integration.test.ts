import { batchIntakeProgress } from "../../convex/finishedGoods/intake";
import * as management from "../../convex/finishedGoods/batchManagement";
import { measured } from "../fixtures/query-read-stats";
import type { Id } from "../../convex/_generated/dataModel";
import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import * as batches from "../../convex/finishedGoods/batches";
import {
  packingSnapshot,
  provenUnitIds,
  reapplyPlan,
  repackPayload,
  rowFromPackage,
  savedSnapshot,
} from "../../src/features/finishedGoods/packingRows";
import * as workflow from "../../convex/finishedGoods/workflow";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
interface RuntimeFunction {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  auth = true,
) {
  return (
    auth
      ? world.t.withIdentity({
          subject: "user_fixture_a",
          org_id: "org_fixture_a",
        })
      : world.t
  ).run((ctx) =>
    (fn as RuntimeFunction)._handler(
      ctx as GenericMutationCtx<DataModel>,
      args,
    ),
  );
}
const productFields = {
  sku: "PACK-1",
  name: "Packing product",
  unit: "PCS",
  storageFormat: "PALLET",
  defaultQuantity: 500,
  storageCondition: "ANY",
  draft: false,
};
const row = {
  quantity: 500,
  lengthMm: 1200,
  widthMm: 1000,
  heightMm: 1400,
  dimensionsChecked: true,
};
async function setup(
  roleA: "ORG_ADMIN" | "SUPERVISOR" = "ORG_ADMIN",
  transactionLimits = false,
) {
  const world = await createConvexTenantWorld({}, { transactionLimits });
  await seedConvexAuthorization(world, { roleA });
  const warehouseId = world.warehouses.alphaA;
  // Set up the product directly so authorization tests also exercise readers.
  const productId = await world.t.run((ctx) =>
    ctx.db.insert("finishedGoodsProducts", {
      orgId: world.orgA,
      warehouseId,
      sku: productFields.sku,
      name: productFields.name,
      unit: "PCS",
      storageFormat: "PALLET",
      defaultQuantity: 500,
      storageCondition: "ANY",
      status: "ACTIVE",
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    }),
  );
  const args = {
    warehouseId,
    productId,
    requestId: "pack-1",
    totalQuantity: 100,
    storageFormat: "PALLET",
    packages: [
      { ...row, quantity: 50 },
      { ...row, quantity: 50 },
    ],
  };
  return { world, args };
}
async function pallets(world: ConvexTenantWorld) {
  return world.t.run((ctx) => ctx.db.query("finishedGoodsPallets").collect());
}
async function batchRows(world: ConvexTenantWorld) {
  return world.t.run((ctx) => ctx.db.query("finishedGoodsBatches").collect());
}
async function active(world: ConvexTenantWorld) {
  return (await pallets(world)).filter((p) => !p.retiredAt);
}
describe("preparation batches", () => {
  it("creates exactly two measured units for 100/50 and three for 110/50 without conflating batches", async () => {
    const { world, args } = await setup();
    expect(await call(world, batches.commitBatch, args)).toMatchObject({
      ok: true,
      value: { written: true, revision: 1, palletIds: expect.any(Array) },
    });
    expect((await active(world)).map((p) => p.quantity)).toEqual([50, 50]);
    await call(world, batches.commitBatch, {
      ...args,
      requestId: "second",
      totalQuantity: 110,
      packages: [
        { ...row, quantity: 50 },
        { ...row, quantity: 50 },
        { ...row, quantity: 10 },
      ],
    });
    expect((await active(world)).map((p) => p.quantity)).toEqual([
      50, 50, 50, 50, 10,
    ]);
    expect(await batchRows(world)).toHaveLength(2);
    expect(
      await call(world, batches.getBatch, {
        warehouseId: args.warehouseId,
        batchId: (await batchRows(world))[0]!._id,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        units: expect.arrayContaining([
          expect.objectContaining({ editable: true }),
        ]),
      },
    });
  });
  it("bounds lazy revision reads and omits all history from current batch detail", async () => {
    const { world, args } = await setup();
    await call(world, batches.commitBatch, args);
    const [batch] = await batchRows(world);
    await world.t.run(async (ctx) => {
      const oldUnit = (
        await ctx.db.query("finishedGoodsPallets").collect()
      )[0]!;
      const { _id: oldId, _creationTime: oldTime, ...oldFields } = oldUnit;
      void oldId;
      void oldTime;
      for (let i = 0; i < 10001; i++)
        await ctx.db.insert("finishedGoodsPallets", {
          ...oldFields,
          code: `RETIRED-${i}`,
          retiredAt: 1,
        });
      const template = (
        await ctx.db.query("finishedGoodsBatchRevisions").collect()
      )[0]!;
      const { _id, _creationTime, ...fields } = template;
      void _id;
      void _creationTime;
      for (let revision = 2; revision <= 101; revision++)
        await ctx.db.insert("finishedGoodsBatchRevisions", {
          ...fields,
          revision,
          requestId: `revision-${revision}`,
        });
    });
    const input = { warehouseId: args.warehouseId, batchId: batch!._id };
    const detail = await measured<Record<string, unknown>>(
      world,
      batches.getBatch,
      input,
    );
    expect(detail.value).not.toHaveProperty("history");
    expect(detail.stats.ranges.finishedGoodsBatchRevisions ?? 0).toBe(0);
    expect(detail.stats.rangeDocs.finishedGoodsPallets).toBe(2);
    expect(detail.stats.ranges.finishedGoodsMoves).toBe(4);
    expect(detail.stats.ranges.finishedGoodsPlacements).toBe(8);
    const manager = await measured<{ units: unknown[] }>(
      world,
      management.get,
      input,
    );
    expect(manager.value.units).toHaveLength(2);
    expect(manager.stats.rangeDocs.finishedGoodsPallets).toBe(2);

    type Page = {
      page: Array<{ revision: number }>;
      isDone: boolean;
      continueCursor: string;
    };
    const first = await measured<Page>(world, batches.pageBatchRevisions, {
      ...input,
      pageSize: 20,
    });
    expect(first.value.page.map((r) => r.revision)).toEqual(
      Array.from({ length: 20 }, (_, i) => 101 - i),
    );
    expect(first.stats.rangeDocs.finishedGoodsBatchRevisions).toBe(20);
    const seen = [...first.value.page];
    let page = first.value;
    while (!page.isDone) {
      page = (
        await measured<Page>(world, batches.pageBatchRevisions, {
          ...input,
          pageSize: 20,
          cursor: page.continueCursor,
        })
      ).value;
      seen.push(...page.page);
    }
    expect(seen.map((r) => r.revision)).toEqual(
      Array.from({ length: 101 }, (_, i) => 101 - i),
    );
  });
  it("saves incomplete drafts without creating units and resumes with optimistic revision", async () => {
    const { world, args } = await setup();
    const draft = {
      ...args,
      totalQuantity: undefined,
      packages: [{ dimensionsChecked: false }],
    };
    expect(await call(world, batches.saveBatchDraft, draft)).toMatchObject({
      ok: true,
      value: { written: true, revision: 1, palletIds: [] },
    });
    expect(await pallets(world)).toHaveLength(0);
    const [batch] = await batchRows(world);
    expect(
      await call(world, batches.getBatch, {
        warehouseId: args.warehouseId,
        batchId: batch!._id,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        batch: { status: "DRAFT", packages: [{ dimensionsChecked: false }] },
        editable: true,
        units: [],
      },
    });
    expect(
      await call(world, batches.commitBatch, {
        ...args,
        requestId: "commit",
        batchId: batch!._id,
        expectedRevision: 1,
      }),
    ).toMatchObject({ ok: true, value: { written: true, revision: 2 } });
    expect(await active(world)).toHaveLength(2);
    expect(
      await call(world, batches.saveBatchDraft, {
        ...args,
        requestId: "late",
        batchId: batch!._id,
        expectedRevision: 1,
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "STALE_REVISION" } },
    });
  });
  it("replaces 4 with 2 in the same batch, preserves total/history and original retry receipt after later revision", async () => {
    const { world, args } = await setup();
    const first = {
      ...args,
      packages: Array.from({ length: 4 }, () => ({ ...row, quantity: 25 })),
    };
    await call(world, batches.commitBatch, first);
    const original = await active(world);
    await call(world, workflow.saveStackingLimits, {
      warehouseId: args.warehouseId,
      palletId: original[0]!._id,
      requestId: "configure-before-repack",
      expectedStackable: false,
      stackable: true,
      maxStackLevels: 3,
    });
    const [batch] = await batchRows(world);
    await call(world, batches.commitBatch, {
      ...args,
      requestId: "differentbatch",
    });
    const revisionArgs = {
      ...args,
      requestId: "repack",
      batchId: batch!._id,
      expectedRevision: 1,
    };
    expect(await call(world, batches.commitBatch, revisionArgs)).toMatchObject({
      ok: true,
      value: { written: true, revision: 2 },
    });
    const current = (await active(world)).filter(
      (p) => p.preparationBatchId === batch!._id,
    );
    expect(current.map((p) => p.quantity)).toEqual([50, 50]);
    expect(
      current.every(
        (p) => p.stackable === undefined && p.maxStackLevels === undefined,
      ),
    ).toBe(true);
    expect(current.reduce((sum, p) => sum + p.quantity, 0)).toBe(100);
    expect(await active(world)).toHaveLength(4);
    expect((await pallets(world)).filter((p) => p.retiredAt)).toHaveLength(4);
    expect(await call(world, batches.commitBatch, first)).toMatchObject({
      ok: true,
      value: {
        written: true,
        replayed: true,
        revision: 1,
        palletIds: original.map((p) => p._id),
      },
    });
    expect(await call(world, batches.commitBatch, revisionArgs)).toMatchObject({
      ok: true,
      value: {
        written: true,
        replayed: true,
        revision: 2,
        palletIds: current.map((p) => p._id),
      },
    });
    expect(
      await call(world, workflow.getPallet, {
        warehouseId: args.warehouseId,
        palletId: original[0]!._id,
      }),
    ).toMatchObject({ ok: true, value: null });
    expect(
      await call(world, batches.commitBatch, {
        ...revisionArgs,
        requestId: "totalchange",
        expectedRevision: 2,
        totalQuantity: 90,
        packages: [{ ...row, quantity: 90 }],
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "BATCH_TOTAL_LOCKED" } },
    });
    expect(
      await call(world, batches.commitBatch, {
        ...revisionArgs,
        requestId: "stale",
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "STALE_REVISION" } },
    });
  });
  it("rejects invalid, missing, unconfirmed dimensions and over/under allocation atomically", async () => {
    const { world, args } = await setup();
    for (const changed of [
      { totalQuantity: 0 },
      { totalQuantity: -1 },
      { totalQuantity: undefined },
      { totalQuantity: 0.5, packages: [{ ...row, quantity: 0.5 }] },
      { packages: [] },
      { packages: [{ ...row, quantity: 0 }] },
      { packages: [{ ...row, quantity: 100, lengthMm: undefined }] },
      { packages: [{ ...row, quantity: 100, dimensionsChecked: false }] },
      { packages: [{ ...row, quantity: 100, weightKg: -1 }] },
      { totalQuantity: 99 },
      { totalQuantity: 101 },
    ]) {
      expect(
        await call(world, batches.commitBatch, { ...args, ...changed }),
      ).toMatchObject({ ok: true, value: { written: false } });
      expect(await pallets(world)).toHaveLength(0);
      expect(await batchRows(world)).toHaveLength(0);
    }
    expect(await call(world, batches.commitBatch, args)).toMatchObject({
      ok: true,
      value: { written: true },
    });
  });
  it.each(["RESERVED", "STORED"] as const)(
    "refuses repack of %s unit and preserves existing units",
    async (status) => {
      const { world, args } = await setup();
      await call(world, batches.commitBatch, args);
      const [batch] = await batchRows(world);
      const [unit] = await active(world);
      await world.t.run((ctx) => ctx.db.patch(unit!._id, { status }));
      expect(
        await call(world, batches.commitBatch, {
          ...args,
          requestId: "repack",
          batchId: batch!._id,
          expectedRevision: 1,
        }),
      ).toMatchObject({
        ok: true,
        value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
      });
      expect(await active(world)).toHaveLength(2);
      expect((await batchRows(world))[0]!.revision).toBe(1);
    },
  );
  it("requires auth, permission, tenant/warehouse identity, and active product", async () => {
    const { world, args } = await setup();
    await expect(call(world, batches.commitBatch, args, false)).rejects.toThrow(
      "ANONYMOUS",
    );
    await expect(
      call(world, batches.commitBatch, {
        ...args,
        warehouseId: world.warehouses.alphaB,
      }),
    ).rejects.toThrow();
    const reader = await setup("SUPERVISOR");
    expect(
      await call(reader.world, batches.commitBatch, reader.args),
    ).toMatchObject({ ok: false });
    await world.t.run((ctx) =>
      ctx.db.patch(args.productId, { status: "DRAFT" }),
    );
    expect(await call(world, batches.commitBatch, args)).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "PRODUCT_DRAFT" } },
    });
  });
  it("keeps legacy units separate and cancels only explicit unplaced reviewed rows, retaining history", async () => {
    const { world, args } = await setup();
    await call(world, workflow.createPallet, args);
    const [legacy] = await active(world);
    expect(
      await call(world, batches.cancelLegacyUnit, {
        warehouseId: args.warehouseId,
        palletId: legacy!._id,
        expectedUpdatedAt: legacy!.updatedAt,
        reason: "",
        requestId: "cancel",
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "REASON_REQUIRED" } },
    });
    expect(
      await call(world, batches.cancelLegacyUnit, {
        warehouseId: args.warehouseId,
        palletId: legacy!._id,
        expectedUpdatedAt: 0,
        reason: "Duplicate reviewed",
        requestId: "cancel",
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "STALE_REVISION" } },
    });
    const cancellation = {
      warehouseId: args.warehouseId,
      palletId: legacy!._id,
      expectedUpdatedAt: legacy!.updatedAt,
      reason: "Duplicate reviewed",
      requestId: "cancel",
    };
    expect(
      await call(world, batches.cancelLegacyUnit, cancellation),
    ).toMatchObject({ ok: true, value: { written: true } });
    expect(await active(world)).toHaveLength(0);
    expect((await pallets(world))[0]).toMatchObject({
      retirementReason: "Duplicate reviewed",
      retiredAt: expect.any(Number),
    });
    expect(
      await call(world, batches.cancelLegacyUnit, cancellation),
    ).toMatchObject({ ok: true, value: { written: true, replayed: true } });
    expect(
      await call(world, workflow.saveMeasurement, {
        expectedMeasurementUpdatedAt: (await world.t.run((ctx) =>
          ctx.db.get(legacy!._id as Id<"finishedGoodsPallets">),
        ))!.updatedAt,
        warehouseId: args.warehouseId,
        palletId: legacy!._id,
        quantity: 100,
        requestId: "editretired",
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "NOT_FOUND" } },
    });
  });
  it("saves only FG fields without requiring packaging defaults", async () => {
    const { world, args } = await setup();
    expect(
      await call(world, workflow.saveProduct, {
        warehouseId: args.warehouseId,
        requestId: "newfg",
        sku: "NO-PACKING",
        name: "Only product",
        unit: "PCS",
        storageCondition: "ANY",
        draft: false,
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    expect(await pallets(world)).toHaveLength(0);
  });
});

async function seedLocation(world: ConvexTenantWorld) {
  const warehouseId = world.warehouses.alphaA;
  return await world.t.run(async (ctx) => {
    const now = Date.now(),
      orgId = world.orgA;
    const stamps = {
      createdAt: now,
      createdByUserId: world.userA,
      updatedAt: now,
      updatedByUserId: world.userA,
    };
    const buildingId = await ctx.db.insert("storageBuildings", {
      orgId,
      warehouseId,
      code: "BLDG-A",
      name: "Building A",
      widthMm: 10000,
      depthMm: 10000,
      defaultFloorHeightMm: 3000,
      floorCount: 1,
      totalHeightMm: 3000,
      grossAreaSqMm: 100000000,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 100000000,
      status: "ACTIVE",
      version: 1,
      ...stamps,
    });
    const floorId = await ctx.db.insert("storageFloors", {
      orgId,
      warehouseId,
      buildingId,
      floorNumber: 1,
      widthMm: 10000,
      depthMm: 10000,
      heightMm: 3000,
      grossAreaSqMm: 100000000,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 100000000,
      version: 1,
      updatedAt: now,
      updatedByUserId: world.userA,
    });
    const locationId = await ctx.db.insert("locations", {
      orgId,
      warehouseId,
      code: "BLDG-A-F01-Z01",
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    const zoneId = await ctx.db.insert("storageZones", {
      orgId,
      warehouseId,
      buildingId,
      floorId,
      locationId,
      code: "BLDG-A-F01-Z01",
      label: "FG-1",
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 1000,
      yMm: 2000,
      widthMm: 2000,
      depthMm: 2000,
      maxStackHeightMm: 3000,
      status: "ACTIVE",
      ...stamps,
    });
    return { buildingId, floorId, zoneId, locationId };
  });
}

describe("preparation integrity", () => {
  it("keeps a maximum batch detail bounded as move and placement history grows", async () => {
    const { world, args } = await setup("ORG_ADMIN", true);
    expect(
      await call(world, batches.commitBatch, {
        ...args,
        totalQuantity: 2500,
        packages: Array.from({ length: 50 }, () => ({ ...row, quantity: 50 })),
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    const [batch] = await batchRows(world);
    const units = await active(world);
    const input = { warehouseId: args.warehouseId, batchId: batch!._id };
    type Detail = {
      editable: boolean;
      units: Array<{
        _id: string;
        editable: boolean;
        activeMoveId?: string;
        moveStatus?: string;
      }>;
    };
    const before = await measured<Detail>(world, batches.getBatch, input);
    expect(before.value.units).toHaveLength(50);
    expect(before.value.editable).toBe(true);
    expect(before.stats.ranges.finishedGoodsMoves).toBe(100);
    const location = await seedLocation(world);
    const expectedMoves = new Map<string, string>();
    for (const [index, unit] of units.entries()) {
      await world.t.run(async (ctx) => {
        const placementFields = {
          orgId: world.orgA,
          warehouseId: args.warehouseId,
          palletId: unit._id,
          ...location,
          positionCode: `POS-${index}`,
          qrValue: `history-${index}`,
          xMm: 0,
          yMm: 0,
          zMm: 0,
          widthMm: 1000,
          depthMm: 1200,
          heightMm: 1400,
          rotation: 0 as const,
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        };
        // 1,000 historical placements and moves across the maximum 50 units.
        for (let history = 0; history < 20; history++) {
          const placementId = await ctx.db.insert("finishedGoodsPlacements", {
            ...placementFields,
            status: "RELEASED",
          });
          const moveFields = {
            orgId: world.orgA,
            warehouseId: args.warehouseId,
            palletId: unit._id,
            sourcePlacementId: placementId,
            targetPlacementId: placementId,
            sourceUpdatedAt: 1,
            targetUpdatedAt: 1,
            palletUpdatedAt: unit.updatedAt,
            ownerUserId: world.userA,
            createdAt: 1,
            updatedAt: 1,
            createdByUserId: world.userA,
            updatedByUserId: world.userA,
          };
          await ctx.db.insert("finishedGoodsMoves", {
            ...moveFields,
            status: "COMPLETED",
          });
          if (history === 0 && index >= 47 && index <= 48) {
            const reserved = await ctx.db.insert("finishedGoodsMoves", {
              ...moveFields,
              status: "RESERVED",
            });
            await ctx.db.insert("finishedGoodsMoves", {
              ...moveFields,
              status: "IN_TRANSIT",
            });
            expectedMoves.set(unit._id, reserved);
          }
        }
        if (index === 49)
          await ctx.db.insert("finishedGoodsPlacements", {
            ...placementFields,
            status: "RESERVED",
          });
      });
    }
    const after = await measured<Detail>(world, batches.getBatch, input);
    expect(after.value.units).toHaveLength(50);
    expect(after.value.editable).toBe(false);
    expect(after.stats.ranges.finishedGoodsMoves).toBe(100);
    expect(after.stats.rangeDocs.finishedGoodsMoves).toBe(4);
    expect(after.stats.rangeDocs.finishedGoodsPlacements).toBe(1);
    expect(after.stats.ranges.finishedGoodsPlacements).toBeLessThanOrEqual(200);
    for (const [index, unit] of units.entries()) {
      const actual = after.value.units.find((item) => item._id === unit._id);
      expect(actual?.editable).toBe(index < 47);
      if (expectedMoves.has(unit._id))
        expect(actual).toMatchObject({
          activeMoveId: expectedMoves.get(unit._id),
          moveStatus: "RESERVED",
        });
      else expect(actual).not.toHaveProperty("activeMoveId");
    }
  });
  it("blocks orphan physical holds and moving units independently of cached unit status", async () => {
    const { world, args } = await setup();
    await call(world, batches.commitBatch, args);
    const [batch] = await batchRows(world);
    const [unit] = await active(world);
    const location = await seedLocation(world);
    const placementId = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsPlacements", {
        orgId: world.orgA,
        warehouseId: args.warehouseId,
        palletId: unit!._id,
        ...location,
        positionCode: "POS-HOLD",
        qrValue: "hold",
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 1000,
        depthMm: 1200,
        heightMm: 1400,
        rotation: 0,
        status: "RESERVED",
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      }),
    );
    const change = {
      ...args,
      requestId: "held",
      batchId: batch!._id,
      expectedRevision: 1,
    };
    expect(
      await call(world, batches.getBatch, {
        warehouseId: args.warehouseId,
        batchId: (await batchRows(world))[0]!._id,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        units: expect.arrayContaining([
          expect.objectContaining({ _id: unit!._id, editable: false }),
          expect.objectContaining({ editable: true }),
        ]),
      },
    });
    expect(await call(world, batches.commitBatch, change)).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
    });
    await world.t.run(async (ctx) => {
      await ctx.db.patch(placementId, { status: "RELEASED" });
      await ctx.db.insert("finishedGoodsMoves", {
        orgId: world.orgA,
        warehouseId: args.warehouseId,
        palletId: unit!._id,
        sourcePlacementId: placementId,
        targetPlacementId: placementId,
        sourceUpdatedAt: 1,
        targetUpdatedAt: 1,
        palletUpdatedAt: unit!.updatedAt,
        ownerUserId: world.userA,
        status: "IN_TRANSIT",
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
    });
    expect(
      await call(world, batches.commitBatch, {
        ...change,
        requestId: "moving",
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
    });
    expect(
      await call(world, batches.getBatch, {
        warehouseId: args.warehouseId,
        batchId: batch!._id,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        editable: false,
        units: expect.arrayContaining([
          expect.objectContaining({
            moveStatus: "IN_TRANSIT",
            editable: false,
          }),
          expect.objectContaining({ editable: true }),
        ]),
      },
    });
    expect(await active(world)).toHaveLength(2);
  });
  it("requires batch editing for actual dimensions and rejects old retired operations", async () => {
    const { world, args } = await setup();
    await call(world, batches.commitBatch, args);
    const [batch] = await batchRows(world);
    const [unit] = await active(world);
    expect(
      await call(world, workflow.saveMeasurement, {
        expectedMeasurementUpdatedAt: (await world.t.run((ctx) =>
          ctx.db.get(unit!._id as Id<"finishedGoodsPallets">),
        ))!.updatedAt,
        warehouseId: args.warehouseId,
        palletId: unit!._id,
        requestId: "measure",
        quantity: 50,
        lengthMm: 500,
        widthMm: 500,
        heightMm: 500,
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "BATCH_MEASUREMENT_LOCKED" } },
    });
    await call(world, batches.commitBatch, {
      ...args,
      requestId: "replace",
      batchId: batch!._id,
      expectedRevision: 1,
    });
    expect(
      await call(world, workflow.recommend, {
        warehouseId: args.warehouseId,
        palletId: unit!._id,
      }),
    ).toMatchObject({ ok: true, value: { candidates: [] } });
    expect(
      await call(world, workflow.confirmStored, {
        warehouseId: args.warehouseId,
        palletId: unit!._id,
        requestId: "retired-confirm",
      }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "NOT_FOUND" } },
    });
  });
});

it("rechecks revision, locks and conservation for a draft merged onto a concurrent revision (UX-019)", async () => {
  const { world, args } = await setup();
  await call(world, batches.commitBatch, args);
  const [batch] = await batchRows(world);
  // Another session repacks first: the stale writer's revision is refused.
  const concurrent = {
    ...args,
    requestId: "other-session",
    batchId: batch!._id,
    expectedRevision: 1,
    packages: [
      { ...row, quantity: 60 },
      { ...row, quantity: 40 },
    ],
  };
  expect(await call(world, batches.commitBatch, concurrent)).toMatchObject({
    ok: true,
    value: { written: true, revision: 2 },
  });
  const merged = {
    ...concurrent,
    requestId: "merged",
    lot: "KEPT",
    packages: [
      { ...row, quantity: 60, lengthMm: 1100 },
      { ...row, quantity: 40 },
    ],
  };
  expect(await call(world, batches.commitBatch, merged)).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "STALE_REVISION" } },
  });
  // A merge that no longer conserves the locked batch total is refused.
  expect(
    await call(world, batches.commitBatch, {
      ...merged,
      requestId: "merged-unbalanced",
      expectedRevision: 2,
      packages: [
        { ...row, quantity: 40 },
        { ...row, quantity: 40 },
      ],
    }),
  ).toMatchObject({ ok: true, value: { written: false } });
  // Once a current unit is stored, the merged draft cannot touch any unit.
  const current = await active(world);
  const before = current.map(({ _id, quantity, status, retiredAt }) => ({
    _id,
    quantity,
    status,
    retiredAt,
  }));
  await world.t.run((ctx) =>
    ctx.db.patch(current[0]!._id, { status: "STORED" }),
  );
  expect(
    await call(world, batches.commitBatch, {
      ...merged,
      requestId: "merged-locked",
      expectedRevision: 2,
    }),
  ).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
  });
  expect(
    (await active(world)).map(({ _id, quantity, retiredAt }) => ({
      _id,
      quantity,
      retiredAt,
    })),
  ).toEqual(
    before.map(({ _id, quantity, retiredAt }) => ({
      _id,
      quantity,
      retiredAt,
    })),
  );
  // Released again, the same merged values commit on the authoritative revision.
  await world.t.run((ctx) =>
    ctx.db.patch(current[0]!._id, { status: "AWAITING_PLACEMENT" }),
  );
  expect(
    await call(world, batches.commitBatch, {
      ...merged,
      requestId: "merged-current",
      expectedRevision: 2,
    }),
  ).toMatchObject({ ok: true, value: { written: true, revision: 3 } });
  const repacked = (await active(world)).filter(
    (p) => p.preparationBatchId === batch!._id,
  );
  expect(repacked.reduce((sum, p) => sum + p.quantity, 0)).toBe(100);
  expect(repacked.map((p) => [p.quantity, p.lengthMm, p.lot])).toEqual([
    [60, 1100, "KEPT"],
    [40, 1200, "KEPT"],
  ]);
});

it("proves unit identity from live units and saved packages across full and partial repacks (UX-019)", async () => {
  const { world, args } = await setup();
  await call(world, batches.commitBatch, {
    ...args,
    packages: [
      { ...row, quantity: 50, lengthMm: 1100 },
      { ...row, quantity: 50 },
    ],
  });
  const [batch] = await batchRows(world);
  const read = async () => {
    const result = (await call(world, batches.getBatch, {
      warehouseId: args.warehouseId,
      batchId: batch!._id,
    })) as {
      value: {
        batch: {
          revision: number;
          packages: { quantity?: number; dimensionsChecked: boolean }[];
        };
        units: {
          _id: string;
          quantity: number;
          lengthMm?: number;
          editable: boolean;
        }[];
      };
    };
    return result.value;
  };
  const first = await read();
  const receipt = await world.t.run((ctx) =>
    ctx.db.query("finishedGoodsBatchRevisions").collect(),
  );
  // Live units, in index order, are exactly the receipt's package order.
  const firstIds = provenUnitIds(first.batch.packages, first.units);
  expect(firstIds).toEqual(receipt[0]!.palletIds);
  const [a, b] = first.units;
  // Lock B, then repack only eligible A: retained B is listed first.
  await world.t.run((ctx) =>
    ctx.db.patch(b!._id as Id<"finishedGoodsPallets">, { status: "STORED" }),
  );
  const partial = {
    warehouseId: args.warehouseId,
    batchId: batch!._id,
    requestId: "partial",
    expectedRevision: 1,
    unitIds: [a!._id],
    packages: [{ ...row, quantity: 50, lengthMm: 1100 }],
  };
  expect(await call(world, management.repackAvailable, partial)).toMatchObject({
    ok: true,
    value: { written: true },
  });
  // A concurrent writer on the old revision and a locked unit are refused.
  expect(
    await call(world, management.repackAvailable, {
      ...partial,
      requestId: "stale",
    }),
  ).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "STALE_REVISION" } },
  });
  const second = await read();
  expect(
    await call(world, management.repackAvailable, {
      ...partial,
      requestId: "locked",
      expectedRevision: second.batch.revision,
      unitIds: [b!._id],
      packages: [{ ...row, quantity: 50 }],
    }),
  ).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
  });
  const secondIds = provenUnitIds(second.batch.packages, second.units);
  // Same count, but retained B moved to position 0 and A's replacement is a
  // new unit at position 1: positions are not identity, proven IDs are.
  expect(second.units.map((u) => u.quantity)).toEqual([50, 50]);
  expect(secondIds?.[0]).toBe(b!._id);
  expect(secondIds?.[1]).not.toBe(a!._id);
  const receipts = await world.t.run((ctx) =>
    ctx.db.query("finishedGoodsBatchRevisions").collect(),
  );
  expect(secondIds).toEqual(receipts.find((r) => r.revision === 2)!.palletIds);
  // The locked unit was not touched.
  const locked = await world.t.run((ctx) =>
    ctx.db.get(b!._id as Id<"finishedGoodsPallets">),
  );
  expect(locked).toMatchObject({ status: "STORED", quantity: 50 });
  expect(locked!.retiredAt).toBeUndefined();
});

it("reapplies only eligible edited units with the exact client payload and leaves stored, reserved and moving units unchanged (UX-019)", async () => {
  const { world, args } = await setup();
  await call(world, batches.commitBatch, {
    ...args,
    packages: Array.from({ length: 4 }, () => ({ ...row, quantity: 25 })),
  });
  const [batch] = await batchRows(world);
  type Detail = {
    batch: Parameters<typeof savedSnapshot>[0] & { revision: number };
    units: {
      _id: string;
      quantity: number;
      lengthMm?: number;
      editable: boolean;
    }[];
  };
  const read = async () =>
    (
      (await call(world, batches.getBatch, {
        warehouseId: args.warehouseId,
        batchId: batch!._id,
      })) as { value: Detail }
    ).value;
  const start = await read();
  const ids = provenUnitIds(start.batch.packages, start.units)!;
  const base = savedSnapshot(start.batch, start.batch.revision, ids);
  const [a, b, c, d] = ids as Id<"finishedGoodsPallets">[];
  // B stored, C held by a reserved placement, D in transit.
  const location = await seedLocation(world);
  await world.t.run(async (ctx) => {
    await ctx.db.patch(b!, { status: "STORED" });
    const placement = {
      orgId: world.orgA,
      warehouseId: args.warehouseId,
      ...location,
      qrValue: "hold",
      xMm: 0,
      yMm: 0,
      zMm: 0,
      widthMm: 1000,
      depthMm: 1200,
      heightMm: 1400,
      rotation: 0 as const,
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    };
    await ctx.db.insert("finishedGoodsPlacements", {
      ...placement,
      palletId: c!,
      positionCode: "POS-C",
      status: "RESERVED",
    });
    const source = await ctx.db.insert("finishedGoodsPlacements", {
      ...placement,
      palletId: d!,
      positionCode: "POS-D",
      status: "RELEASED",
    });
    await ctx.db.insert("finishedGoodsMoves", {
      orgId: world.orgA,
      warehouseId: args.warehouseId,
      palletId: d!,
      sourcePlacementId: source,
      targetPlacementId: source,
      sourceUpdatedAt: 1,
      targetUpdatedAt: 1,
      palletUpdatedAt: 1,
      ownerUserId: world.userA,
      status: "IN_TRANSIT",
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    });
  });
  const locked = await read();
  expect(locked.units.map((u) => u.editable)).toEqual([
    true,
    false,
    false,
    false,
  ]);
  // The draft edited A and stored B, exactly as the screen builds it.
  const rows = start.batch.packages.map((p, i) => ({
    ...rowFromPackage(p, ids[i]),
    ...(i === 0 ? { length: "1.1" } : i === 1 ? { length: "1.3" } : {}),
  }));
  const local = packingSnapshot({
    total: "100",
    capacity: "",
    count: "2",
    storageFormat: "PALLET",
    lot: "",
    mode: "MANUAL",
    simplePacking: false,
    sameSize: true,
    groupFill: "100",
    rows,
  });
  const latest = savedSnapshot(locked.batch, locked.batch.revision, ids);
  const plan = reapplyPlan(
    base,
    local,
    latest,
    (id) => locked.units.find((u) => u._id === id)?.editable === true,
    "PCS",
  );
  expect(plan).toMatchObject({
    ready: true,
    blocks: [],
    eligible: [{ unitId: a }],
    locked: [{ unitId: b }],
  });
  const lockedBefore = await world.t.run((ctx) =>
    Promise.all([b!, c!, d!].map((id) => ctx.db.get(id))),
  );
  const request = {
    warehouseId: args.warehouseId,
    ...repackPayload(plan, batch!._id, 1, "reapply-1"),
  };
  expect(Object.keys(request).sort()).toEqual([
    "batchId",
    "expectedRevision",
    "packages",
    "requestId",
    "unitIds",
    "warehouseId",
  ]);
  const first = (await call(world, management.repackAvailable, request)) as {
    value: { written: boolean; documentId: string; replayed: boolean };
  };
  expect(first.value).toMatchObject({ written: true, replayed: false });
  // Exact retry after a lost response replays the same immutable receipt.
  expect(await call(world, management.repackAvailable, request)).toMatchObject({
    ok: true,
    value: {
      written: true,
      replayed: true,
      documentId: first.value.documentId,
    },
  });
  // A writer still on revision 1 is refused.
  expect(
    await call(world, management.repackAvailable, {
      ...request,
      requestId: "reapply-stale",
    }),
  ).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "STALE_REVISION" } },
  });
  // Stored, reserved and moving units are byte-for-byte unchanged.
  expect(
    await world.t.run((ctx) =>
      Promise.all([b!, c!, d!].map((id) => ctx.db.get(id))),
    ),
  ).toEqual(lockedBefore);
  const after = await read();
  expect(after.batch).toMatchObject({ revision: 2, splitMode: "MANUAL" });
  expect(after.batch.capacity).toBeUndefined();
  expect(after.units.map((u) => [u._id, u.lengthMm])).toEqual([
    [b, 1200],
    [c, 1200],
    [d, 1200],
    [expect.not.stringMatching(a!), 1100],
  ]);
  expect(after.units.reduce((sum, u) => sum + u.quantity, 0)).toBe(100);
  expect((await world.t.run((ctx) => ctx.db.get(a!)))!.retiredAt).toBeDefined();
  // The saved result still proves identity for the next merge.
  expect(provenUnitIds(after.batch.packages, after.units)).toEqual(
    after.units.map((u) => u._id),
  );
});

it("saves an eligible edit at a newer revision after another session replaced only an unedited unit (UX-019)", async () => {
  const { world, args } = await setup();
  await call(world, batches.commitBatch, {
    ...args,
    totalQuantity: 75,
    packages: Array.from({ length: 3 }, () => ({ ...row, quantity: 25 })),
  });
  const [batch] = await batchRows(world);
  type Detail = {
    batch: Parameters<typeof savedSnapshot>[0] & { revision: number };
    units: { _id: string; quantity: number; editable: boolean }[];
  };
  const read = async () =>
    (
      (await call(world, batches.getBatch, {
        warehouseId: args.warehouseId,
        batchId: batch!._id,
      })) as { value: Detail }
    ).value;
  const start = await read();
  const ids = provenUnitIds(start.batch.packages, start.units)!;
  const base = savedSnapshot(start.batch, 1, ids);
  const [a, b, c] = ids as Id<"finishedGoodsPallets">[];
  // Another session repacks only C (unchanged values) into D.
  expect(
    await call(world, management.repackAvailable, {
      warehouseId: args.warehouseId,
      batchId: batch!._id,
      requestId: "other-c",
      expectedRevision: 1,
      unitIds: [c],
      packages: [{ ...row, quantity: 25 }],
    }),
  ).toMatchObject({ ok: true, value: { written: true } });
  await world.t.run((ctx) => ctx.db.patch(a!, { status: "STORED" }));
  const live = await read();
  const liveIds = provenUnitIds(live.batch.packages, live.units)!;
  expect(liveIds.slice(0, 2)).toEqual([a, b]);
  expect(liveIds[2]).not.toBe(c);
  // This draft (still at revision 1) edited only B and carries A and C.
  const local = packingSnapshot({
    total: "75",
    capacity: "",
    count: "2",
    storageFormat: "PALLET",
    lot: "",
    mode: "MANUAL",
    simplePacking: false,
    sameSize: true,
    groupFill: "100",
    rows: start.batch.packages.map((p, i) => ({
      ...rowFromPackage(p, ids[i]),
      ...(i === 1 ? { length: "1.3" } : {}),
    })),
  });
  const plan = reapplyPlan(
    base,
    local,
    savedSnapshot(live.batch, live.batch.revision, liveIds),
    (id) => live.units.find((u) => u._id === id)?.editable === true,
    "PCS",
  );
  expect(plan).toMatchObject({ ready: true, eligible: [{ unitId: b }] });
  const before = await world.t.run((ctx) =>
    Promise.all(
      [a!, liveIds[2] as Id<"finishedGoodsPallets">].map((id) =>
        ctx.db.get(id),
      ),
    ),
  );
  expect(
    await call(world, management.repackAvailable, {
      warehouseId: args.warehouseId,
      ...repackPayload(plan, batch!._id, live.batch.revision, "mine-b"),
    }),
  ).toMatchObject({ ok: true, value: { written: true } });
  // The stored unit and the other session's replacement are untouched.
  expect(
    await world.t.run((ctx) =>
      Promise.all(
        [a!, liveIds[2] as Id<"finishedGoodsPallets">].map((id) =>
          ctx.db.get(id),
        ),
      ),
    ),
  ).toEqual(before);
  const after = await read();
  expect(after.batch.revision).toBe(3);
  expect(after.units.reduce((sum, u) => sum + u.quantity, 0)).toBe(75);
});

it("commits unmeasured mixed-size packages with fullness while preserving stock totals", async () => {
  const { world, args } = await setup();
  const simple = {
    ...args,
    simplePacking: true,
    sameSize: false,
    packages: [
      { quantity: 50, dimensionsChecked: false, fillPercent: 100 },
      { quantity: 50, dimensionsChecked: false, fillPercent: 25 },
    ],
  };
  expect(await call(world, batches.commitBatch, simple)).toMatchObject({
    ok: true,
    value: { written: true },
  });
  const units = await active(world);
  expect(units.map((p) => p.quantity)).toEqual([50, 50]);
  expect(units.map((p) => p.fillPercent)).toEqual([100, 25]);
  expect(
    units.every(
      (p) =>
        p.sameSize === false &&
        p.lengthMm === undefined &&
        p.status === "AWAITING_PLACEMENT",
    ),
  ).toBe(true);
  const [batch] = await batchRows(world);
  expect(batch).toMatchObject({ simplePacking: true, sameSize: false });
});
it("rejects incomplete measured packing and invalid simple fullness or quantity without creating stock", async () => {
  const { world, args } = await setup();
  const packages = [
    { quantity: 50, dimensionsChecked: false, fillPercent: 100 },
    { quantity: 50, dimensionsChecked: false, fillPercent: 25 },
  ];
  for (const variant of [
    { ...args, packages },
    {
      ...args,
      simplePacking: true,
      packages: [{ ...packages[0], fillPercent: 101 }, packages[1]],
    },
    {
      ...args,
      simplePacking: true,
      packages: [{ ...packages[0], quantity: 45 }, packages[1]],
    },
  ]) {
    expect(await call(world, batches.commitBatch, variant)).toMatchObject({
      ok: true,
      value: { written: false },
    });
  }
  expect(await active(world)).toHaveLength(0);
});

describe("batch-intake progress", () => {
  it("counts a six-unit batch, hands off after storage, and refuses out-of-scope or retired units", async () => {
    const { world, args } = await setup();
    const committed = (await call(world, batches.commitBatch, {
      ...args,
      totalQuantity: 300,
      sameSize: true,
      packages: Array.from({ length: 6 }, () => ({ ...row, quantity: 50 })),
    })) as { value: { palletIds: Id<"finishedGoodsPallets">[] } };
    const [first, second, third] = committed.value.palletIds;
    if (!first || !second || !third) throw new Error("Missing fixture units");

    const progress = (id: Id<"finishedGoodsPallets">) =>
      call(world, batchIntakeProgress, {
        warehouseId: args.warehouseId,
        palletId: id,
      });
    expect(await progress(second)).toMatchObject({
      ok: true,
      value: {
        total: 6,
        row: 2,
        measured: 6,
        currentStored: false,
        stored: 0,
        simplePacking: false,
        next: null,
      },
    });
    await world.t.run(async (ctx) => {
      await ctx.db.patch(first, { status: "STORED" });
      await ctx.db.patch(second, { status: "STORED" });
    });
    expect(await progress(second)).toMatchObject({
      ok: true,
      value: {
        total: 6,
        row: 2,
        currentStored: true,
        stored: 2,
        next: {
          palletId: third,
          row: 3,
          status: "AWAITING_PLACEMENT",
          needsDimensions: false,
        },
      },
    });
    await expect(
      call(world, batchIntakeProgress, {
        warehouseId: world.warehouses.bravoA,
        palletId: second,
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");
    await expect(
      call(
        world,
        batchIntakeProgress,
        { warehouseId: args.warehouseId, palletId: second },
        false,
      ),
    ).rejects.toThrow("ANONYMOUS");
    await world.t.run((ctx) => ctx.db.patch(second, { retiredAt: Date.now() }));
    expect(await progress(second)).toMatchObject({ ok: true, value: null });
  });
});
