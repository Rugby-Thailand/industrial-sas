import { trackDocumentReads } from "../fixtures/document-reads";
import { makeFunctionReference, type GenericMutationCtx } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import * as batches from "../../convex/finishedGoods/batches";
import * as management from "../../convex/finishedGoods/batchManagement";
import * as scanning from "../../convex/finishedGoods/scanning";
import * as workflow from "../../convex/finishedGoods/workflow";
import { IDEMPOTENCY_RETENTION_MS } from "../../convex/lib/idempotency";
import {
  MEASUREMENT_RECEIPT_RETENTION_MS,
  MEASUREMENT_REVIEW_SKEW_MS,
  MEASUREMENT_REVIEW_WINDOW_MS,
} from "../../convex/model/finishedGoods/measurementReview";
import type { Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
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
async function setup(roleA: "ORG_ADMIN" | "SUPERVISOR" = "ORG_ADMIN") {
  // Registered functions let tests also call through the public validators.
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/batchManagement.ts": async () => management,
  });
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
async function active(world: ConvexTenantWorld) {
  return (await pallets(world)).filter((p) => !p.retiredAt);
}
async function partialWorld() {
  const { world, args } = await setup();
  await call(world, batches.commitBatch, {
    ...args,
    totalQuantity: 110,
    packages: [
      { ...row, quantity: 50 },
      { ...row, quantity: 50 },
      { ...row, quantity: 10 },
    ],
  });
  const original = await active(world);
  await world.t.run((ctx) =>
    ctx.db.patch(original[0]!._id, { status: "STORED" }),
  );
  const protectedUnit = await world.t.run((ctx) =>
    ctx.db.get(original[0]!._id),
  );
  const request = {
    warehouseId: args.warehouseId,
    batchId: original[0]!.preparationBatchId!,
    expectedRevision: 1,
    requestId: "partial",
    unitIds: original.slice(1).map((u) => u._id),
    packages: [
      { ...row, quantity: 30 },
      { ...row, quantity: 30 },
    ],
  };
  return { world, args, original, protectedUnit, request };
}
describe("partial batch management", () => {
  it.each(["placement", "support", "move"])(
    "a real %s hold prevents repacking even if the unit status is stale",
    async (kind) => {
      const { world, request, original } = await partialWorld();
      const location = await storageFixture(world);
      const hold = await world.t.run(async (ctx) => {
        const placementId = await ctx.db.insert("finishedGoodsPlacements", {
          orgId: world.orgA,
          warehouseId: request.warehouseId,
          ...location,
          palletId: kind === "support" ? original[2]!._id : original[1]!._id,
          ...(kind === "support" ? { supportPalletId: original[1]!._id } : {}),
          positionCode: "HOLD",
          qrValue: "HOLD",
          xMm: 0,
          yMm: 0,
          zMm: 0,
          widthMm: 1000,
          depthMm: 1200,
          heightMm: 1400,
          rotation: 0,
          status: kind === "move" ? "RELEASED" : "RESERVED",
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        });
        if (kind === "move")
          await ctx.db.insert("finishedGoodsMoves", {
            orgId: world.orgA,
            warehouseId: request.warehouseId,
            palletId: original[1]!._id,
            sourcePlacementId: placementId,
            targetPlacementId: placementId,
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
        return placementId;
      });
      await world.t.run(async (ctx) => {
        const template = (await ctx.db.get("finishedGoodsPlacements", hold))!;
        const { _id, _creationTime, ...history } = template;
        void _id;
        void _creationTime;
        for (let index = 0; index < 100; index++)
          await ctx.db.insert("finishedGoodsPlacements", {
            ...history,
            status: "RELEASED",
          });
      });
      const measured = await world.t
        .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
        .run(async (ctx) => {
          const tracked = trackDocumentReads(ctx.db);
          const result = await (
            management.get as unknown as RuntimeFunction
          )._handler(
            { ...ctx, db: tracked.db },
            { warehouseId: request.warehouseId, batchId: request.batchId },
          );
          return { result, rows: tracked.queryRows };
        });
      expect(
        measured.rows
          .filter((row) => row.table === "finishedGoodsPlacements")
          .reduce((sum, row) => sum + row.count, 0),
      ).toBeLessThan(10);
      const before = await pallets(world);
      expect(
        await call(world, management.repackAvailable, request),
      ).toMatchObject({
        ok: true,
        value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
      });
      expect(await pallets(world)).toEqual(before);
      // A released support no longer locks its former base.
      if (kind === "support") {
        await world.t.run((ctx) => ctx.db.patch(hold, { status: "RELEASED" }));
        expect(
          await call(world, management.repackAvailable, {
            ...request,
            requestId: "released",
          }),
        ).toMatchObject({ ok: true, value: { written: true } });
      }
    },
  );
  it("replaces only the 60 available pieces and preserves the stored 50 exactly", async () => {
    const { world, original, protectedUnit, request } = await partialWorld();
    const receipt = await call(world, management.repackAvailable, request);
    expect(receipt).toMatchObject({ ok: true, value: { written: true } });
    expect(await world.t.run((ctx) => ctx.db.get(original[0]!._id))).toEqual(
      protectedUnit,
    );
    const current = await active(world);
    expect(current.map((u) => u.quantity)).toEqual([50, 30, 30]);
    expect(current.reduce((s, u) => s + u.quantity, 0)).toBe(110);
    expect((await pallets(world)).filter((u) => u.retiredAt)).toHaveLength(2);
    expect(
      current
        .slice(1)
        .every(
          (u) => u.stackable === undefined && u.maxStackLevels === undefined,
        ),
    ).toBe(true);
    const batch = await world.t.run((ctx) => ctx.db.get(request.batchId));
    expect(batch).toMatchObject({
      totalQuantity: 110,
      revision: 2,
      splitMode: "MANUAL",
    });
    expect(batch!.packages.map((p) => p.quantity)).toEqual([50, 30, 30]);
    expect(
      await call(world, management.repackAvailable, request),
    ).toMatchObject({ ok: true, value: { written: true, replayed: true } });
    expect(await active(world)).toHaveLength(3);
  });
  it("keeps 4 to 2 repacking at exactly two active units and resets stacking settings", async () => {
    const { world, args } = await setup();
    await call(world, batches.commitBatch, {
      ...args,
      packages: Array.from({ length: 4 }, () => ({ ...row, quantity: 25 })),
    });
    const before = await active(world);
    await world.t.run((ctx) =>
      ctx.db.patch(before[0]!._id, { stackable: true, maxStackLevels: 4 }),
    );
    expect(
      await call(world, management.repackAvailable, {
        warehouseId: args.warehouseId,
        batchId: before[0]!.preparationBatchId,
        expectedRevision: 1,
        requestId: "4-2",
        unitIds: before.map((u) => u._id),
        packages: [
          { ...row, quantity: 50 },
          { ...row, quantity: 50 },
        ],
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    const after = await active(world);
    expect(after.map((u) => u.quantity)).toEqual([50, 50]);
    expect(
      after.every(
        (u) => u.stackable === undefined && u.maxStackLevels === undefined,
      ),
    ).toBe(true);
  });
  it.each(["STORED", "RESERVED"] as const)(
    "refuses a selected unit that became %s without changing any unit",
    async (status) => {
      const { world, original, request } = await partialWorld();
      await world.t.run((ctx) => ctx.db.patch(original[1]!._id, { status }));
      const before = await pallets(world);
      expect(
        await call(world, management.repackAvailable, request),
      ).toMatchObject({
        ok: true,
        value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
      });
      expect(await pallets(world)).toEqual(before);
    },
  );
  it.each([
    { packages: [{ ...row, quantity: 59 }] },
    { packages: [{ ...row, quantity: 60, lengthMm: 0 }] },
    { packages: [{ ...row, quantity: 60, dimensionsChecked: false }] },
    { packages: [] },
    { unitIds: [] },
    { expectedRevision: 0 },
  ])(
    "rejects invalid or stale partial edits atomically: %j",
    async (change) => {
      const { world, request } = await partialWorld();
      const before = await pallets(world);
      expect(
        await call(world, management.repackAvailable, {
          ...request,
          ...change,
        }),
      ).toMatchObject({ ok: true, value: { written: false } });
      expect(await pallets(world)).toEqual(before);
    },
  );
  it("refuses retired, duplicate, protected and foreign-batch unit IDs", async () => {
    const { world, original, request, args } = await partialWorld();
    await call(world, batches.commitBatch, {
      ...args,
      requestId: "foreign-batch",
    });
    const foreign = (await active(world)).find(
      (u) => u.preparationBatchId !== request.batchId,
    )!;
    for (const ids of [
      [foreign._id],
      [original[0]!._id],
      [original[1]!._id, original[1]!._id],
    ])
      expect(
        await call(world, management.repackAvailable, {
          ...request,
          requestId: ids.join(":"),
          unitIds: ids,
        }),
      ).toMatchObject({ ok: true, value: { written: false } });
    await world.t.run((ctx) =>
      ctx.db.patch(original[1]!._id, { retiredAt: Date.now() }),
    );
    expect(
      await call(world, management.repackAvailable, request),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "STALE_REVISION" } },
    });
  });
  it("only one simultaneous edit at a revision succeeds", async () => {
    const { world, request } = await partialWorld();
    const results = await Promise.all([
      call(world, management.repackAvailable, request),
      call(world, management.repackAvailable, {
        ...request,
        requestId: "competing",
      }),
    ]);
    expect(
      results.filter(
        (r) => (r as { value: { written: boolean } }).value.written,
      ),
    ).toHaveLength(1);
    expect(await active(world)).toHaveLength(3);
  });
  it("preserves history receipts when later repacks change active replacements", async () => {
    const { world, request } = await partialWorld();
    await call(world, management.repackAvailable, request);
    const second = (await active(world)).filter((u) => u.status !== "STORED");
    await call(world, management.repackAvailable, {
      ...request,
      requestId: "later",
      expectedRevision: 2,
      unitIds: second.map((u) => u._id),
      packages: [{ ...row, quantity: 60 }],
    });
    const replay = (await call(world, management.repackAvailable, request)) as {
      value: { documentId: Id<"finishedGoodsBatchRevisions"> };
    };
    const receipt = await world.t.run((ctx) =>
      ctx.db.get(replay.value.documentId),
    );
    expect(receipt).toMatchObject({ revision: 2, totalQuantity: 110 });
    expect(receipt!.palletIds).toHaveLength(3);
    expect((await active(world)).map((u) => u.quantity)).toEqual([50, 60]);
  });
  it("enforces authentication and warehouse scope", async () => {
    const { world, request } = await partialWorld();
    await expect(
      call(world, management.repackAvailable, request, false),
    ).rejects.toThrow("ANONYMOUS");
    await expect(
      call(world, management.get, {
        warehouseId: world.warehouses.bravoA,
        batchId: request.batchId,
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");
  });
  it("queries available versus protected units while excluding retired rows", async () => {
    const { world, original, request } = await partialWorld();
    await world.t.run((ctx) =>
      ctx.db.patch(original[2]!._id, { retiredAt: Date.now() }),
    );
    const result = (await call(world, management.get, request)) as {
      value: { units: Array<{ editable: boolean; lockReason: string | null }> };
    };
    expect(result.value.units.map((u) => u.editable)).toEqual([false, true]);
    expect(result.value.units[0]!.lockReason).toBe("STORED");
  });
});

async function storageFixture(world: ConvexTenantWorld) {
  const warehouseId = world.warehouses.alphaA;
  const location = await world.t.run(async (ctx) => {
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
  return location;
}

it("returns an immutable retired-to-replacement label group and excludes retained stored labels", async () => {
  const { world, original, request } = await partialWorld();
  const outcome = (await call(world, management.repackAvailable, request)) as {
    ok: true;
    value: { documentId: string };
  };
  const receipt = (await call(world, management.replacementLabels, {
    warehouseId: request.warehouseId,
    receiptId: outcome.value.documentId,
  })) as {
    ok: true;
    value: { retired: { code: string }[]; replacements: { code: string }[] };
  };
  expect(receipt.value.retired.map((unit) => unit.code)).toEqual(
    original.slice(1).map((unit) => unit.code),
  );
  expect(receipt.value.replacements).toHaveLength(2);
  expect(receipt.value.replacements.map((unit) => unit.code)).not.toContain(
    original[0]!.code,
  );
  const later = await call(world, management.replacementLabels, {
    warehouseId: request.warehouseId,
    receiptId: outcome.value.documentId,
  });
  expect(later).toMatchObject({ ok: true, value: receipt.value });
});

describe("batch same-size measurement default (UX-148)", () => {
  const dims = { lengthMm: 1200, widthMm: 1000, heightMm: 900 };
  async function eightUnits() {
    const { world, args } = await setup();
    await call(world, batches.commitBatch, {
      ...args,
      requestId: "eight",
      totalQuantity: 80,
      simplePacking: true,
      sameSize: true,
      packages: Array.from({ length: 8 }, (_, index) => ({
        quantity: 10,
        fillPercent: 100,
        dimensionsChecked: false,
        ...(index === 0 ? { weightKg: 42 } : {}),
      })),
    });
    const units = await active(world);
    const request = {
      warehouseId: args.warehouseId,
      batchId: units[0]!.preparationBatchId!,
      requestId: "default-1",
      expectedRevision: 1,
      unitIds: units.map((u) => u._id),
      ...dims,
      dimensionsChecked: true,
    };
    return { world, units, request };
  }
  type Applied = {
    ok: true;
    value: {
      written: true;
      replayed: boolean;
      documentId: Id<"finishedGoodsBatchRevisions">;
      revision: number;
      applied: string[];
      skipped: { unitId: string; reason: string }[];
    };
  };

  it("moves 8 equal units to AWAITING_PLACEMENT in one write and replays exactly", async () => {
    const { world, units, request } = await eightUnits();
    expect(units.every((u) => u.status === "AWAITING_PLACEMENT")).toBe(true);
    const result = (await call(
      world,
      management.applyMeasurementDefault,
      request,
    )) as Applied;
    expect(result.value).toMatchObject({
      written: true,
      replayed: false,
      revision: 2,
      skipped: [],
    });
    expect(result.value.applied).toEqual(units.map((u) => u._id));
    const after = await active(world);
    expect(
      after.map((u) => [u._id, u.code, u.quantity, u.fillPercent]),
    ).toEqual(units.map((u) => [u._id, u.code, u.quantity, u.fillPercent]));
    for (const unit of after)
      expect(unit).toMatchObject({
        ...dims,
        status: "AWAITING_PLACEMENT",
        measurementBatchRevision: 2,
      });
    // Weight was not opted into: the existing weight stays, none is invented.
    expect(after.map((u) => u.weightKg)).toEqual([
      42,
      ...Array(7).fill(undefined),
    ]);
    const batch = await world.t.run((ctx) => ctx.db.get(request.batchId));
    expect(batch).toMatchObject({ revision: 2, totalQuantity: 80 });
    expect(batch!.packages.every((p) => p.dimensionsChecked)).toBe(true);
    const receipt = await world.t.run((ctx) =>
      ctx.db.get(result.value.documentId),
    );
    expect(receipt).toMatchObject({
      revision: 2,
      requestId: "default-1",
      palletIds: units.map((u) => u._id),
      measurementDefault: { ...dims, skipped: [] },
    });
    const snapshot = await pallets(world);
    const replay = (await call(
      world,
      management.applyMeasurementDefault,
      request,
    )) as Applied;
    expect(replay.value).toMatchObject({
      replayed: true,
      documentId: result.value.documentId,
      revision: 2,
      applied: result.value.applied,
      skipped: [],
    });
    expect(await pallets(world)).toEqual(snapshot);
    // The receipt is not a repack: no labels were retired or replaced.
    const labels = (await call(world, management.replacementLabels, {
      warehouseId: request.warehouseId,
      receiptId: result.value.documentId,
    })) as { value: { retired: unknown[]; replacements: unknown[] } };
    expect(labels.value).toMatchObject({ retired: [], replacements: [] });
  });

  it("skips and reports held, moving and already measured units while applying the rest atomically", async () => {
    const { world, units, request } = await eightUnits();
    const location = await storageFixture(world);
    const stamps = {
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    };
    await world.t.run(async (ctx) => {
      const placement = (palletId: Id<"finishedGoodsPallets">) =>
        ctx.db.insert("finishedGoodsPlacements", {
          orgId: world.orgA,
          warehouseId: request.warehouseId,
          ...location,
          palletId,
          positionCode: "HOLD",
          qrValue: "HOLD",
          xMm: 0,
          yMm: 0,
          zMm: 0,
          widthMm: 1000,
          depthMm: 1200,
          heightMm: 900,
          rotation: 0,
          status: "RESERVED",
          ...stamps,
        });
      // Stale convenience status: the real hold still decides.
      await placement(units[0]!._id);
      const source = await placement(units[1]!._id);
      await ctx.db.patch(source, { status: "RELEASED" });
      await ctx.db.insert("finishedGoodsMoves", {
        orgId: world.orgA,
        warehouseId: request.warehouseId,
        palletId: units[1]!._id,
        sourcePlacementId: source,
        targetPlacementId: source,
        sourceUpdatedAt: 1,
        targetUpdatedAt: 1,
        palletUpdatedAt: 1,
        ownerUserId: world.userA,
        status: "IN_TRANSIT",
        ...stamps,
      });
      await ctx.db.patch(units[2]!._id, {
        lengthMm: 800,
        widthMm: 600,
        heightMm: 500,
      });
      await ctx.db.patch(units[3]!._id, { status: "STORED" });
    });
    const protectedBefore = await world.t.run(async (ctx) =>
      Promise.all(units.slice(0, 4).map((u) => ctx.db.get(u._id))),
    );
    const result = (await call(world, management.applyMeasurementDefault, {
      ...request,
      weightKg: 55,
    })) as Applied;
    expect(result.value.skipped).toEqual([
      { unitId: units[0]!._id, reason: "RESERVED" },
      { unitId: units[1]!._id, reason: "MOVING" },
      { unitId: units[2]!._id, reason: "ALREADY_MEASURED" },
      { unitId: units[3]!._id, reason: "STORED" },
    ]);
    expect(result.value.applied).toEqual(units.slice(4).map((u) => u._id));
    expect(
      await world.t.run(async (ctx) =>
        Promise.all(units.slice(0, 4).map((u) => ctx.db.get(u._id))),
      ),
    ).toEqual(protectedBefore);
    const after = await active(world);
    for (const unit of after.slice(4))
      expect(unit).toMatchObject({ ...dims, weightKg: 55 });
  });

  it("moves 8 older AWAITING_MEASUREMENT units to AWAITING_PLACEMENT in one confirmed write", async () => {
    const { world, units, request } = await eightUnits();
    await world.t.run(async (ctx) => {
      for (const unit of units)
        await ctx.db.patch(unit._id, { status: "AWAITING_MEASUREMENT" });
    });
    const before = await active(world);
    expect(before.every((u) => u.status === "AWAITING_MEASUREMENT")).toBe(true);
    const result = (await call(
      world,
      management.applyMeasurementDefault,
      request,
    )) as Applied;
    expect(result.value).toMatchObject({ revision: 2, skipped: [] });
    expect(result.value.applied).toHaveLength(8);
    const after = await active(world);
    expect(after.map((u) => [u._id, u.code, u.quantity])).toEqual(
      before.map((u) => [u._id, u.code, u.quantity]),
    );
    expect(
      after.every(
        (u) =>
          u.status === "AWAITING_PLACEMENT" &&
          u.measurementBatchRevision === 2 &&
          u.lengthMm === dims.lengthMm &&
          u.widthMm === dims.widthMm &&
          u.heightMm === dims.heightMm,
      ),
    ).toBe(true);
    const revisions = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsBatchRevisions").collect(),
    );
    expect(revisions.map((r) => r.revision)).toEqual([1, 2]);
  });

  it("treats an older AWAITING_MEASUREMENT unit and a partial AWAITING_PLACEMENT unit as still unmeasured", async () => {
    const { world, units, request } = await eightUnits();
    await world.t.run(async (ctx) => {
      await ctx.db.patch(units[0]!._id, { status: "AWAITING_MEASUREMENT" });
      await ctx.db.patch(units[1]!._id, { lengthMm: 1100 });
    });
    const result = (await call(world, management.applyMeasurementDefault, {
      ...request,
      unitIds: [units[0]!._id, units[1]!._id],
    })) as Applied;
    expect(result.value.applied).toHaveLength(2);
    const after = await active(world);
    expect(after[0]).toMatchObject({ ...dims, status: "AWAITING_PLACEMENT" });
    expect(after[1]).toMatchObject(dims);
    expect(after[2]!.lengthMm).toBeUndefined();
  });

  it.each([
    { lengthMm: 0 },
    { widthMm: 1.5 },
    { heightMm: 100_001 },
    { weightKg: 0 },
    { dimensionsChecked: false },
    { unitIds: [] },
    { expectedRevision: 0 },
  ])(
    "refuses invalid or stale defaults without any write: %j",
    async (change) => {
      const { world, request } = await eightUnits();
      const before = await pallets(world);
      expect(
        await call(world, management.applyMeasurementDefault, {
          ...request,
          ...change,
        }),
      ).toMatchObject({ ok: true, value: { written: false } });
      expect(await pallets(world)).toEqual(before);
    },
  );

  it("refuses duplicate IDs and a selection with no eligible unit", async () => {
    const { world, units, request } = await eightUnits();
    expect(
      await call(world, management.applyMeasurementDefault, {
        ...request,
        unitIds: [units[0]!._id, units[0]!._id],
      }),
    ).toMatchObject({
      value: { written: false, error: { code: "FIELD_INVALID" } },
    });
    await world.t.run((ctx) =>
      ctx.db.patch(units[0]!._id, { status: "STORED" }),
    );
    const before = await pallets(world);
    expect(
      await call(world, management.applyMeasurementDefault, {
        ...request,
        requestId: "none",
        unitIds: [units[0]!._id],
      }),
    ).toMatchObject({
      value: {
        written: false,
        error: {
          code: "NO_ELIGIBLE_UNITS",
          field: "unitIds",
          reason: JSON.stringify([{ unitId: units[0]!._id, reason: "STORED" }]),
        },
      },
    });
    expect(await pallets(world)).toEqual(before);
  });

  it("lets only one concurrent default at a revision succeed and stales a later repack draft", async () => {
    const { world, request } = await eightUnits();
    const results = await Promise.all([
      call(world, management.applyMeasurementDefault, request),
      call(world, management.applyMeasurementDefault, {
        ...request,
        requestId: "competing",
        heightMm: 950,
      }),
    ]);
    expect(
      results.filter(
        (r) => (r as { value: { written: boolean } }).value.written,
      ),
    ).toHaveLength(1);
    expect(new Set((await active(world)).map((u) => u.heightMm)).size).toBe(1);
    expect(
      await call(world, management.repackAvailable, {
        warehouseId: request.warehouseId,
        batchId: request.batchId,
        requestId: "old-draft",
        expectedRevision: 1,
        unitIds: request.unitIds,
        packages: [{ ...row, quantity: 80 }],
      }),
    ).toMatchObject({
      value: { written: false, error: { code: "STALE_REVISION" } },
    });
  });

  it("reports units from another batch as not current and denies other warehouses and tenants", async () => {
    const { world, request } = await eightUnits();
    const other = await world.t.run(async (ctx) => {
      const batch = (await ctx.db.get(request.batchId))!;
      const { _id, _creationTime, ...fields } = batch;
      void _id;
      void _creationTime;
      const batchId = await ctx.db.insert("finishedGoodsBatches", fields);
      const unit = (await ctx.db.get(request.unitIds[0]!))!;
      const { _id: _u, _creationTime: _c, ...unitFields } = unit;
      void _u;
      void _c;
      return ctx.db.insert("finishedGoodsPallets", {
        ...unitFields,
        code: "P-FOREIGN",
        preparationBatchId: batchId,
      });
    });
    const result = (await call(world, management.applyMeasurementDefault, {
      ...request,
      unitIds: [request.unitIds[1]!, other],
    })) as Applied;
    expect(result.value.skipped).toEqual([
      { unitId: other, reason: "NOT_CURRENT" },
    ]);
    await expect(
      call(world, management.applyMeasurementDefault, request, false),
    ).rejects.toThrow("ANONYMOUS");
    await expect(
      call(world, management.applyMeasurementDefault, {
        ...request,
        requestId: "other-warehouse",
        warehouseId: world.warehouses.bravoA,
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");
    const before = await pallets(world);
    const foreignTenant = world.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_b" })
      .run((ctx) =>
        (
          management.applyMeasurementDefault as unknown as RuntimeFunction
        )._handler(ctx as GenericMutationCtx<DataModel>, {
          ...request,
          requestId: "other-tenant",
          expectedRevision: 2,
          warehouseId: world.warehouses.alphaB,
        }),
      );
    await expect(foreignTenant).resolves.toMatchObject({
      ok: true,
      value: { written: false, error: { code: "NOT_FOUND" } },
    });
    expect(await pallets(world)).toEqual(before);
  });

  it("replays the exact landed request after later live revisions and keeps physical labels usable", async () => {
    const { world, units, request } = await eightUnits();
    const first = (await call(world, management.applyMeasurementDefault, {
      ...request,
      unitIds: request.unitIds.slice(0, 4),
    })) as Applied;
    // The response is lost; the live batch then moves on twice.
    expect(
      await call(world, management.applyMeasurementDefault, {
        ...request,
        requestId: "later-default",
        expectedRevision: 2,
        unitIds: request.unitIds.slice(4),
        heightMm: 950,
      }),
    ).toMatchObject({ value: { written: true } });
    const replay = (await call(world, management.applyMeasurementDefault, {
      ...request,
      unitIds: request.unitIds.slice(0, 4),
    })) as Applied;
    expect(replay.value).toMatchObject({
      replayed: true,
      documentId: first.value.documentId,
      revision: 2,
      applied: first.value.applied,
      skipped: [],
    });
    const batch = await world.t.run((ctx) => ctx.db.get(request.batchId));
    expect(batch!.revision).toBe(3);
    // The same printed labels and QR identities still resolve to current units.
    const after = await active(world);
    expect(after.map((u) => u.code)).toEqual(units.map((u) => u.code));
    for (const [index, unit] of after.entries()) {
      for (const code of [unit.code, `ISAS:PALLET:1:${unit._id}`])
        expect(
          await call(world, scanning.resolvePackageCode, {
            warehouseId: request.warehouseId,
            code,
          }),
        ).toMatchObject({
          ok: true,
          value: {
            ok: true,
            unit: {
              id: unit._id,
              code: units[index]!.code,
              batchId: request.batchId,
              status: "AWAITING_PLACEMENT",
              version: unit.updatedAt,
            },
          },
        });
    }
    const managed = (await call(world, management.get, {
      warehouseId: request.warehouseId,
      batchId: request.batchId,
    })) as { value: { units: { _id: string; editable: boolean }[] } };
    expect(managed.value.units.map((u) => [u._id, u.editable])).toEqual(
      units.map((u) => [u._id, true]),
    );
  });

  it("overrides one measured unit in place with recorded provenance and exact replay", async () => {
    const { world, units, request } = await eightUnits();
    await call(world, management.applyMeasurementDefault, request);
    const before = (await active(world))[0]!;
    const override = {
      warehouseId: request.warehouseId,
      batchId: request.batchId,
      requestId: "override-1",
      expectedRevision: 2,
      unitId: units[0]!._id,
      expectedUnitVersion: before.updatedAt,
      lengthMm: 1210,
      widthMm: 1000,
      heightMm: 880,
      dimensionsChecked: true,
      contractVersion: 1 as const,
    };
    const result = (await call(
      world,
      management.overrideUnitMeasurement,
      override,
    )) as Applied;
    expect(result.value).toMatchObject({
      written: true,
      revision: 3,
      applied: [units[0]!._id],
      skipped: [],
    });
    const after = await active(world);
    expect(after[0]).toMatchObject({
      _id: before._id,
      code: before.code,
      quantity: before.quantity,
      weightKg: 42,
      lengthMm: 1210,
      heightMm: 880,
      measurementBatchRevision: 3,
      status: "AWAITING_PLACEMENT",
    });
    // Every other unit, including its inherited marker, is untouched.
    expect(after.slice(1)).toEqual((await active(world)).slice(1));
    expect(after.slice(1).every((u) => u.measurementBatchRevision === 2)).toBe(
      true,
    );
    const receipt = await world.t.run((ctx) =>
      ctx.db.get(result.value.documentId),
    );
    expect(receipt!.measurementOverride).toEqual({
      version: 1,
      unitId: units[0]!._id,
      lengthMm: 1210,
      widthMm: 1000,
      heightMm: 880,
      previous: {
        ...dims,
        weightKg: 42,
        measurementBatchRevision: 2,
      },
    });
    const snapshot = await pallets(world);
    expect(
      await call(world, management.overrideUnitMeasurement, override),
    ).toMatchObject({
      value: {
        replayed: true,
        documentId: result.value.documentId,
        revision: 3,
      },
    });
    expect(await pallets(world)).toEqual(snapshot);
  });

  it.each(["RESERVED", "MOVING", "STORED"] as const)(
    "refuses to override a %s unit without any write",
    async (lock) => {
      const { world, units, request } = await eightUnits();
      const target = units[0]!._id;
      if (lock === "STORED")
        await world.t.run((ctx) => ctx.db.patch(target, { status: "STORED" }));
      else {
        const location = await storageFixture(world);
        await world.t.run(async (ctx) => {
          const placementId = await ctx.db.insert("finishedGoodsPlacements", {
            orgId: world.orgA,
            warehouseId: request.warehouseId,
            ...location,
            palletId: target,
            positionCode: "HOLD",
            qrValue: "HOLD",
            xMm: 0,
            yMm: 0,
            zMm: 0,
            widthMm: 1000,
            depthMm: 1200,
            heightMm: 900,
            rotation: 0,
            status: lock === "MOVING" ? "RELEASED" : "RESERVED",
            createdAt: 1,
            updatedAt: 1,
            createdByUserId: world.userA,
            updatedByUserId: world.userA,
          });
          if (lock === "MOVING")
            await ctx.db.insert("finishedGoodsMoves", {
              orgId: world.orgA,
              warehouseId: request.warehouseId,
              palletId: target,
              sourcePlacementId: placementId,
              targetPlacementId: placementId,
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
      }
      const before = await pallets(world);
      expect(
        await call(world, management.overrideUnitMeasurement, {
          warehouseId: request.warehouseId,
          batchId: request.batchId,
          requestId: `override-${lock}`,
          expectedRevision: 1,
          unitId: target,
          expectedUnitVersion: (await world.t.run((ctx) => ctx.db.get(target)))!
            .updatedAt,
          ...dims,
          dimensionsChecked: true,
          contractVersion: 1,
        }),
      ).toMatchObject({
        value: {
          written: false,
          error: { code: "BATCH_NOT_EDITABLE", field: "unitId", reason: lock },
        },
      });
      expect(await pallets(world)).toEqual(before);
    },
  );

  it("refuses stale, foreign, invalid and other-tenant overrides", async () => {
    const { world, units, request } = await eightUnits();
    const base = {
      warehouseId: request.warehouseId,
      batchId: request.batchId,
      unitId: units[0]!._id,
      expectedUnitVersion: units[0]!.updatedAt,
      expectedRevision: 1,
      ...dims,
      dimensionsChecked: true,
      contractVersion: 1 as const,
    };
    const before = await pallets(world);
    for (const [index, change] of [
      { expectedRevision: 0 },
      { lengthMm: 0 },
      { dimensionsChecked: false },
      { weightKg: -1 },
      { expectedUnitVersion: units[0]!.updatedAt - 1 },
    ].entries())
      expect(
        await call(world, management.overrideUnitMeasurement, {
          ...base,
          ...change,
          requestId: `bad-${index}`,
        }),
      ).toMatchObject({ value: { written: false } });
    await expect(
      world.t
        .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_b" })
        .run((ctx) =>
          (
            management.overrideUnitMeasurement as unknown as RuntimeFunction
          )._handler(ctx as GenericMutationCtx<DataModel>, {
            ...base,
            requestId: "tenant",
            warehouseId: world.warehouses.alphaB,
          }),
        ),
    ).resolves.toMatchObject({
      value: { written: false, error: { code: "NOT_FOUND" } },
    });
    expect(await pallets(world)).toEqual(before);
  });

  it("keeps a lost all-skipped answer from turning into an assignment after a hold is released", async () => {
    const { world, units, request } = await eightUnits();
    const versioned = {
      ...request,
      requestId: "versioned",
      unitIds: [units[0]!._id],
      expectedUnitVersions: [
        { unitId: units[0]!._id, updatedAt: units[0]!.updatedAt },
      ],
    };
    // A reservation and its release both stamp the unit, as the workflow does.
    await world.t.run((ctx) =>
      ctx.db.patch(units[0]!._id, {
        status: "RESERVED",
        updatedAt: units[0]!.updatedAt + 1,
      }),
    );
    const denied = await call(
      world,
      management.applyMeasurementDefault,
      versioned,
    );
    expect(denied).toMatchObject({
      value: { written: false, error: { code: "NO_ELIGIBLE_UNITS" } },
    });
    await world.t.run((ctx) =>
      ctx.db.patch(units[0]!._id, {
        status: "AWAITING_PLACEMENT",
        updatedAt: units[0]!.updatedAt + 2,
      }),
    );
    const before = await pallets(world);
    expect(
      await call(world, management.applyMeasurementDefault, versioned),
    ).toMatchObject({
      value: {
        written: false,
        error: {
          code: "NO_ELIGIBLE_UNITS",
          reason: JSON.stringify([
            { unitId: units[0]!._id, reason: "CHANGED" },
          ]),
        },
      },
    });
    expect(await pallets(world)).toEqual(before);
    const batch = await world.t.run((ctx) => ctx.db.get(request.batchId));
    expect(batch!.revision).toBe(1);
    expect(
      await call(world, management.applyMeasurementDefault, {
        ...versioned,
        requestId: "mismatched",
        expectedUnitVersions: [],
      }),
    ).toMatchObject({
      value: { written: false, error: { field: "expectedUnitVersions" } },
    });
  });
});

it("replays a recorded override refusal after a real reserve and cancel in the same millisecond", async () => {
  const { world, request, original } = await partialWorld();
  const unit = original[1]!;
  const { zoneId } = await storageFixture(world);
  const now = vi.spyOn(Date, "now").mockReturnValue(unit.updatedAt);
  try {
    const scoped = { warehouseId: request.warehouseId, palletId: unit._id };
    const reservation = await call(world, workflow.reserve, {
      ...scoped,
      requestId: "audit-reserve",
      zoneId,
      xMm: 0,
      yMm: 0,
      rotation: 0,
      expectedMeasurementUpdatedAt: unit.updatedAt,
    });
    expect(reservation).toMatchObject({ ok: true, value: { written: true } });
    const override = {
      warehouseId: scoped.warehouseId,
      batchId: request.batchId,
      unitId: unit._id,
      requestId: "audit-old-override",
      expectedRevision: 1,
      expectedUnitVersion: unit.updatedAt,
      lengthMm: 1300,
      widthMm: 1000,
      heightMm: 900,
      dimensionsChecked: true,
      contractVersion: 1,
    };
    expect(
      await call(world, management.overrideUnitMeasurement, override),
    ).toMatchObject({
      value: { written: false, error: { code: "BATCH_NOT_EDITABLE" } },
    });
    expect(
      await call(world, workflow.cancelReservation, {
        ...scoped,
        requestId: "audit-cancel",
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    const before = await pallets(world);
    expect(
      await call(world, management.overrideUnitMeasurement, override),
    ).toMatchObject({
      value: {
        written: false,
        error: {
          code: "BATCH_NOT_EDITABLE",
          field: "unitId",
          reason: "RESERVED",
        },
      },
    });
    expect(await pallets(world)).toEqual(before);
    // A new request for the same reviewed state is evaluated afresh.
    expect(
      await call(world, management.overrideUnitMeasurement, {
        ...override,
        requestId: "audit-new-override",
      }),
    ).toMatchObject({ value: { written: true } });
  } finally {
    now.mockRestore();
  }
});

it("replays a recorded all-skipped refusal after a real cancel releases a legacy unmeasured unit in the same millisecond", async () => {
  const { world, request, original } = await partialWorld();
  const unit = original[1]!;
  const { zoneId } = await storageFixture(world);
  const now = vi.spyOn(Date, "now").mockReturnValue(unit.updatedAt);
  try {
    const scoped = { warehouseId: request.warehouseId, palletId: unit._id };
    expect(
      await call(world, workflow.reserve, {
        ...scoped,
        requestId: "audit-reserve-legacy",
        zoneId,
        xMm: 0,
        yMm: 0,
        rotation: 0,
        expectedMeasurementUpdatedAt: unit.updatedAt,
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    // Simulate a legacy held unit with incomplete saved dimensions.
    await world.t.run((ctx) => ctx.db.patch(unit._id, { heightMm: undefined }));
    const command = {
      warehouseId: scoped.warehouseId,
      batchId: request.batchId,
      unitIds: [unit._id],
      expectedUnitVersions: [{ unitId: unit._id, updatedAt: unit.updatedAt }],
      requestId: "audit-old-default",
      expectedRevision: 1,
      lengthMm: 1300,
      widthMm: 1000,
      heightMm: 900,
      dimensionsChecked: true,
    };
    expect(
      await call(world, management.applyMeasurementDefault, command),
    ).toMatchObject({
      value: {
        written: false,
        error: {
          code: "NO_ELIGIBLE_UNITS",
          reason: JSON.stringify([{ unitId: unit._id, reason: "RESERVED" }]),
        },
      },
    });
    expect(
      await call(world, workflow.cancelReservation, {
        ...scoped,
        requestId: "audit-cancel-legacy",
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    const before = await pallets(world);
    expect(
      await call(world, management.applyMeasurementDefault, command),
    ).toMatchObject({
      value: {
        written: false,
        error: {
          code: "NO_ELIGIBLE_UNITS",
          reason: JSON.stringify([{ unitId: unit._id, reason: "RESERVED" }]),
        },
      },
    });
    expect(await pallets(world)).toEqual(before);
    const batch = await world.t.run((ctx) => ctx.db.get(request.batchId));
    expect(batch!.revision).toBe(1);
  } finally {
    now.mockRestore();
  }
});

it("keeps the unversioned registered default compatible for older clients and rejects unknown arguments", async () => {
  const { world, request, original } = await partialWorld();
  const unit = original[1]!;
  await world.t.run((ctx) => ctx.db.patch(unit._id, { heightMm: undefined }));
  const ref = makeFunctionReference<"mutation">(
    "finishedGoods/batchManagement:applyMeasurementDefault",
  );
  const auth = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const args = {
    warehouseId: request.warehouseId,
    batchId: request.batchId,
    unitIds: [unit._id],
    requestId: "audit-unversioned",
    expectedRevision: 1,
    lengthMm: 1300,
    widthMm: 1000,
    heightMm: 900,
    dimensionsChecked: true,
  };
  await expect(
    auth.mutation(ref, { ...args, removedArgumentFromUnknownVersion: false }),
  ).rejects.toThrow(/Unexpected field/);
  await expect(auth.mutation(ref, args)).resolves.toMatchObject({
    value: { written: true, applied: [unit._id] },
  });
  await expect(auth.mutation(ref, args)).resolves.toMatchObject({
    value: { written: true, replayed: true, applied: [unit._id] },
  });
});

it("keeps a recorded refusal bound to its exact arguments and caller scope", async () => {
  const { world, request, original } = await partialWorld();
  const unit = original[1]!;
  const refused = {
    warehouseId: request.warehouseId,
    batchId: request.batchId,
    unitId: unit._id,
    requestId: "scoped-refusal",
    expectedRevision: 0,
    expectedUnitVersion: unit.updatedAt,
    lengthMm: 1300,
    widthMm: 1000,
    heightMm: 900,
    dimensionsChecked: true,
    contractVersion: 1 as const,
  };
  expect(
    await call(world, management.overrideUnitMeasurement, refused),
  ).toMatchObject({
    value: { written: false, error: { code: "STALE_REVISION" } },
  });
  // Changed arguments under the same request ID are a conflict, not a replay.
  expect(
    await call(world, management.overrideUnitMeasurement, {
      ...refused,
      expectedRevision: 1,
    }),
  ).toMatchObject({ ok: true, value: { written: false } });
  expect(
    (
      (await call(world, management.overrideUnitMeasurement, {
        ...refused,
        expectedRevision: 1,
      })) as { value: { error: { code: string } } }
    ).value.error.code,
  ).not.toBe("STALE_REVISION");
  // Another tenant never sees this tenant's recorded answer.
  await expect(
    world.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_b" })
      .run((ctx) =>
        (
          management.overrideUnitMeasurement as unknown as RuntimeFunction
        )._handler(ctx as GenericMutationCtx<DataModel>, {
          ...refused,
          warehouseId: world.warehouses.alphaB,
        }),
      ),
  ).resolves.toMatchObject({
    value: { written: false, error: { code: "NOT_FOUND" } },
  });
  await expect(
    call(world, management.overrideUnitMeasurement, refused, false),
  ).rejects.toThrow("ANONYMOUS");
});

describe("measurement replay window and actor binding", () => {
  const DAY = 24 * 60 * 60 * 1000;
  it("keeps the shared review window inside the server receipt retention", () => {
    expect(MEASUREMENT_RECEIPT_RETENTION_MS).toBe(IDEMPOTENCY_RETENTION_MS);
    expect(MEASUREMENT_REVIEW_WINDOW_MS + MEASUREMENT_REVIEW_SKEW_MS).toBe(
      IDEMPOTENCY_RETENTION_MS,
    );
  });
  it.each([
    ["override", 0, 31],
    ["default", 0, 31],
    ["override", 1, 30],
    ["default", 1, 30],
  ] as const)(
    "never runs an expired %s refusal with %s day of clock skew when replayed on day %s",
    async (kind, clockSkew, daysElapsed) => {
      const { world, request, original } = await partialWorld();
      const unit = original[1]!;
      const { zoneId } = await storageFixture(world);
      const firstAttemptAt = unit.updatedAt;
      const reviewedAt = firstAttemptAt + clockSkew * DAY;
      const clock = vi.spyOn(Date, "now").mockReturnValue(firstAttemptAt);
      try {
        const scoped = { warehouseId: request.warehouseId, palletId: unit._id };
        expect(
          await call(world, workflow.reserve, {
            ...scoped,
            requestId: `window-reserve-${kind}`,
            zoneId,
            xMm: 0,
            yMm: 0,
            rotation: 0,
            expectedMeasurementUpdatedAt: unit.updatedAt,
          }),
        ).toMatchObject({ value: { written: true } });
        if (kind === "default")
          await world.t.run((ctx) =>
            ctx.db.patch(unit._id, { heightMm: undefined }),
          );
        const base = {
          warehouseId: request.warehouseId,
          batchId: request.batchId,
          requestId: `window-${kind}`,
          expectedRevision: 1,
          lengthMm: 1300,
          widthMm: 1000,
          heightMm: 900,
          dimensionsChecked: true,
          reviewedAt,
        };
        const fn =
          kind === "override"
            ? management.overrideUnitMeasurement
            : management.applyMeasurementDefault;
        const args =
          kind === "override"
            ? {
                ...base,
                unitId: unit._id,
                expectedUnitVersion: unit.updatedAt,
                contractVersion: 1,
              }
            : {
                ...base,
                unitIds: [unit._id],
                expectedUnitVersions: [
                  { unitId: unit._id, updatedAt: unit.updatedAt },
                ],
              };
        const refused = (await call(world, fn, args)) as {
          value: { written: boolean; error: { code: string } };
        };
        expect(refused.value.written).toBe(false);
        expect(
          await call(world, workflow.cancelReservation, {
            ...scoped,
            requestId: `window-cancel-${kind}`,
          }),
        ).toMatchObject({ value: { written: true } });
        // Inside the window the recorded refusal replays exactly.
        clock.mockReturnValue(firstAttemptAt + 28 * DAY);
        expect(await call(world, fn, args)).toMatchObject({
          value: { written: false, error: { code: refused.value.error.code } },
        });
        // After the receipt expired, the server fence refuses instead of writing.
        clock.mockReturnValue(firstAttemptAt + daysElapsed * DAY);
        const before = await pallets(world);
        expect(await call(world, fn, args)).toMatchObject({
          value: {
            written: false,
            error: { code: "REVIEW_EXPIRED", field: "reviewedAt" },
          },
        });
        expect(await pallets(world)).toEqual(before);
        const batch = await world.t.run((ctx) => ctx.db.get(request.batchId));
        expect(batch!.revision).toBe(1);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it("accepts a current review, refuses a far-future review, and keeps unfenced older calls working", async () => {
    const { world, request, original } = await partialWorld();
    const unit = original[1]!;
    await world.t.run((ctx) => ctx.db.patch(unit._id, { heightMm: undefined }));
    const base = {
      warehouseId: request.warehouseId,
      batchId: request.batchId,
      expectedRevision: 1,
      unitIds: [unit._id],
      lengthMm: 1300,
      widthMm: 1000,
      heightMm: 900,
      dimensionsChecked: true,
    };
    expect(
      await call(world, management.applyMeasurementDefault, {
        ...base,
        requestId: "future",
        reviewedAt: Date.now() + 2 * DAY,
      }),
    ).toMatchObject({
      value: { written: false, error: { code: "REVIEW_EXPIRED" } },
    });
    expect(
      await call(world, management.applyMeasurementDefault, {
        ...base,
        requestId: "current",
        reviewedAt: Date.now(),
      }),
    ).toMatchObject({ value: { written: true, applied: [unit._id] } });
  });

  it("binds a measurement replay to the operator who sent it", async () => {
    const { world, request, original } = await partialWorld();
    const unit = original[1]!;
    await world.t.run((ctx) => ctx.db.patch(unit._id, { heightMm: undefined }));
    const second = await seedSecondActorForOrgA(world, "ORG_ADMIN");
    const args = {
      warehouseId: request.warehouseId,
      batchId: request.batchId,
      requestId: "bound",
      expectedRevision: 1,
      unitIds: [unit._id],
      lengthMm: 1300,
      widthMm: 1000,
      heightMm: 900,
      dimensionsChecked: true,
      reviewedAt: Date.now(),
    };
    const asSecond = (value: unknown) =>
      world.t
        .withIdentity({ subject: second.clerkUserId, org_id: "org_fixture_a" })
        .run((ctx) =>
          (
            management.applyMeasurementDefault as unknown as RuntimeFunction
          )._handler(ctx as GenericMutationCtx<DataModel>, value),
        );
    expect(
      await call(world, management.applyMeasurementDefault, args),
    ).toMatchObject({ value: { written: true } });
    const before = await pallets(world);
    expect(await asSecond(args)).toMatchObject({
      ok: true,
      value: {
        written: false,
        error: { code: "REQUEST_ARGUMENT_CONFLICT" },
      },
    });
    expect(await pallets(world)).toEqual(before);
    // The original operator still gets its exact receipt.
    expect(
      await call(world, management.applyMeasurementDefault, args),
    ).toMatchObject({ value: { written: true, replayed: true } });
  });
});
