import { page as auditDuplicates } from "../../convex/operations/duplicateAudit";
import { UNIQUENESS_CONTRACTS } from "../../convex/lib/uniquenessContracts";
import { describe, expect, it, vi } from "vitest";
import {
  getStorageBuilding,
  getStorageBuildingLayout,
  getStorageBuildingInventory,
} from "../../convex/storageLayouts/catalogue";
import { mergeBuildingInventory } from "../../src/features/storageLayouts/buildingInventory";
import type {
  StorageBuildingDetail,
  storageLayoutRefs,
} from "../../src/lib/convex/storageLayoutApi";
import type { RefValue } from "../../src/lib/convex/clientRef";
import type { GenericMutationCtx } from "convex/server";
import type { DataModel } from "../../convex/schema";
import type { Id } from "../../convex/_generated/dataModel";
import * as workflow from "../../convex/finishedGoods/workflow";
import * as scanning from "../../convex/finishedGoods/scanning";
import * as batches from "../../convex/finishedGoods/batches";
import { detail as locationDetail } from "../../convex/storageLayouts/locationCatalogue";
import { archiveStorageBuilding } from "../../convex/storageLayouts/writes";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexTenantWorld,
  type ConvexTenantOptions,
} from "../fixtures/convex-tenant-world";
interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  auth = true,
): Promise<Record<string, unknown>> {
  const harness = auth ? world.t.withIdentity(identity) : world.t;
  return (await harness.run((ctx) =>
    (fn as RuntimeFunction)._handler(
      ctx as GenericMutationCtx<DataModel>,
      args,
    ),
  )) as Record<string, unknown>;
}
function value(result: Record<string, unknown>): Record<string, unknown> {
  expect(result["ok"], JSON.stringify(result)).toBe(true);
  return result["value"] as Record<string, unknown>;
}
function id(result: Record<string, unknown>): string {
  const body = value(result);
  expect(body["written"], JSON.stringify(body)).toBe(true);
  return body["documentId"] as string;
}
function error(result: Record<string, unknown>, code: string) {
  expect(value(result)).toMatchObject({ written: false, error: { code } });
}
async function setup(
  roleA: "ORG_ADMIN" | "SUPERVISOR" = "ORG_ADMIN",
  options: ConvexTenantOptions = {},
) {
  const world = await createConvexTenantWorld({}, options);
  await seedConvexAuthorization(world, { roleA });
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
  return { ...world, warehouseId, ...location };
}

async function units(
  world: Awaited<ReturnType<typeof setup>>,
  count = 3,
  mixed = false,
) {
  const saveProduct = async (sku: string, storageCondition: string) =>
    id(
      await call(world, workflow.saveProduct, {
        warehouseId: world.warehouseId,
        requestId: `product-${sku}`,
        sku,
        name: "Scanned boxes",
        unit: "pieces",
        storageFormat: "BOX",
        storageCondition,
        draft: false,
      }),
    );
  const productId = await saveProduct("SCAN", "Dry");
  const otherProductId = mixed ? await saveProduct("OTHER", "Wet") : productId;
  const result = [];
  for (let n = 0; n < count; n++) {
    const unitId = id(
      await call(world, workflow.createPallet, {
        warehouseId: world.warehouseId,
        requestId: `unit-${n}`,
        productId: n % 2 ? otherProductId : productId,
      }),
    );
    const resolved = value(
      await call(world, scanning.resolvePackageCode, {
        warehouseId: world.warehouseId,
        code: `ISAS:PALLET:1:${unitId}`,
      }),
    );
    expect(resolved.ok).toBe(true);
    const unit = resolved.unit as { id: string; version: number };
    result.push({
      unitId: unit.id,
      version: unit.version,
      fillPercent: 100 - (n % 4) * 25,
    });
  }
  return result;
}
async function payload(
  world: Awaited<ReturnType<typeof setup>>,
  count = 3,
  mixed = false,
) {
  const ordered = await units(world, count, mixed);
  const resolved = value(
    await call(world, scanning.resolveLocationCode, {
      warehouseId: world.warehouseId,
      code: "BLDG-A-F01-Z01",
    }),
  );
  expect(resolved.ok).toBe(true);
  const location = resolved.location as { zoneId: string; version: string };
  return {
    warehouseId: world.warehouseId,
    requestId: "scan-assignment",
    units: ordered,
    location: { ...location, code: "BLDG-A-F01-Z01", method: "SCAN" },
    sameSize: false,
    physicalConfirmed: true,
  };
}
async function measureConfirmation(
  world: ConvexTenantWorld,
  input: Awaited<ReturnType<typeof payload>>,
  failingPalletId?: string,
) {
  const reads = {
    validationProducts: 0,
    totalProducts: 0,
    pallets: 0,
    peakPallets: 0,
  };
  const outcome = await world.t.withIdentity(identity).run(async (ctx) => {
    let writing = false;
    let outstanding = 0;
    const insert = ctx.db.insert.bind(ctx.db);
    const get = ctx.db.get.bind(ctx.db);
    vi.spyOn(ctx.db, "insert").mockImplementation((table, doc) => {
      if (table === "finishedGoodsScanAssignments") writing = true;
      return insert(table, doc);
    });
    vi.spyOn(ctx.db, "get").mockImplementation(async (...args: unknown[]) => {
      const table = args.length === 2 ? args[0] : undefined;
      if (table === "finishedGoodsProducts") {
        reads.totalProducts++;
        if (!writing) reads.validationProducts++;
      }
      if (table !== "finishedGoodsPallets" || writing)
        return Reflect.apply(get, ctx.db, args);
      reads.pallets++;
      outstanding++;
      reads.peakPallets = Math.max(reads.peakPallets, outstanding);
      try {
        if (args[1] === failingPalletId) throw new Error("fixture pallet read");
        return await Reflect.apply(get, ctx.db, args);
      } finally {
        outstanding--;
      }
    });
    return (
      scanning.confirmScanAssignment as unknown as RuntimeFunction
    )._handler(ctx as GenericMutationCtx<DataModel>, input) as Promise<
      Record<string, unknown>
    >;
  });
  return { outcome, reads };
}

describe("ordered package scanning", () => {
  it.each([
    { count: 1, mixed: false, stale: false },
    { count: 10, mixed: false, stale: false },
    { count: 50, mixed: false, stale: false },
    { count: 10, mixed: true, stale: false },
    { count: 10, mixed: true, stale: true },
  ])(
    "measures confirmation reads for $count units (mixed=$mixed, stale=$stale)",
    async ({ count, mixed, stale }) => {
      const world = await setup("ORG_ADMIN", { transactionLimits: true });
      const input = await payload(world, count, mixed);
      if (stale) {
        // First unit is stale. The next has an incompatible SKU and the third throws on read.
        input.units[0]!.version--;
        await world.t.run(({ db }) =>
          db.patch("storageZones", world.zoneId, { storageCondition: "Dry" }),
        );
        const refreshed = value(
          await call(world, scanning.resolveLocationCode, {
            warehouseId: world.warehouseId,
            code: input.location.code,
          }),
        );
        input.location.version = (
          refreshed.location as { version: string }
        ).version;
      }
      const { reads, outcome } = await measureConfirmation(
        world,
        input,
        stale ? input.units[2]!.unitId : undefined,
      );
      expect(reads).toEqual({
        validationProducts: mixed ? 2 : 1,
        totalProducts: mixed ? 2 : 1,
        pallets: stale ? 8 : count,
        peakPallets: stale ? 7 : Math.min(8, count),
      });
      if (stale) {
        error(outcome, "UNIT_CHANGED");
        await expect(
          measureConfirmation(world, input, input.units[0]!.unitId),
        ).rejects.toThrow("INTERNAL_ERROR");
        const competing = await measureConfirmation(world, {
          ...input,
          units: [input.units[1]!, input.units[0]!],
        });
        error(competing.outcome, "STORAGE_CONDITION_MISMATCH");
      } else {
        const assignmentId = id(outcome) as Id<"finishedGoodsScanAssignments">;
        const replay = await measureConfirmation(world, input);
        expect(value(replay.outcome)).toMatchObject({
          documentId: assignmentId,
          replayed: true,
        });
        expect(replay.reads).toEqual({
          validationProducts: 0,
          totalProducts: 0,
          pallets: 0,
          peakPallets: 0,
        });
      }
      await world.t.run(async (ctx) => {
        const assignments = await ctx.db
          .query("finishedGoodsScanAssignments")
          .collect();
        const placements = await ctx.db
          .query("finishedGoodsPlacements")
          .collect();
        expect(assignments).toHaveLength(stale ? 0 : 1);
        expect(placements).toHaveLength(stale ? 0 : count);
        if (stale) return;
        expect(assignments[0]).toMatchObject({
          orderedUnitIds: input.units.map((unit) => unit.unitId),
          fillPercents: input.units.map((unit) => unit.fillPercent),
        });
        for (const [
          index,
          placementId,
        ] of assignments[0]!.placementIds.entries()) {
          const placement = await ctx.db.get(
            "finishedGoodsPlacements",
            placementId,
          );
          expect(placement).toMatchObject({
            palletId: input.units[index]!.unitId,
            sequence: index + 1,
            status: "STORED",
          });
          expect(
            await ctx.db.get("finishedGoodsPallets", placement!.palletId),
          ).toMatchObject({
            placementId,
            fillPercent: input.units[index]!.fillPercent,
            status: "STORED",
          });
        }
      });
    },
  );

  it("stores dimensionless units from a default simple batch through their labels and a verified location", async () => {
    const world = await setup();
    const productId = id(
      await call(world, workflow.saveProduct, {
        warehouseId: world.warehouseId,
        requestId: "simple-product",
        sku: "SIMPLE",
        name: "Simple boxes",
        unit: "pieces",
        storageFormat: "BOX",
        storageCondition: "Dry",
        draft: false,
      }),
    );
    const committed = value(
      await call(world, batches.commitBatch, {
        warehouseId: world.warehouseId,
        productId,
        requestId: "simple-batch",
        totalQuantity: 100,
        storageFormat: "BOX",
        simplePacking: true,
        sameSize: false,
        packages: [
          { quantity: 60, dimensionsChecked: false, fillPercent: 100 },
          { quantity: 40, dimensionsChecked: false, fillPercent: 70 },
        ],
      }),
    );
    const unitIds = committed.palletIds as string[];
    expect(unitIds).toHaveLength(2);
    const issued = await world.t.run((ctx) =>
      Promise.all(
        unitIds.map((unitId) =>
          ctx.db.get(unitId as Id<"finishedGoodsPallets">),
        ),
      ),
    );
    for (const unit of issued) {
      expect(unit).toMatchObject({ status: "AWAITING_PLACEMENT" });
      expect(unit).toMatchObject({ sameSize: false });
      expect(unit).not.toHaveProperty("lengthMm");
    }
    // Resolve the printed labels exactly as the package-scan screen does.
    const ordered = [];
    for (const unitId of unitIds) {
      const resolved = value(
        await call(world, scanning.resolvePackageCode, {
          warehouseId: world.warehouseId,
          code: `ISAS:PALLET:1:${unitId}`,
        }),
      );
      expect(resolved).toMatchObject({ ok: true });
      const unit = resolved.unit as {
        id: string;
        version: number;
        fillPercent: number;
      };
      ordered.push({
        unitId: unit.id,
        version: unit.version,
        fillPercent: unit.fillPercent,
      });
    }
    const location = value(
      await call(world, scanning.resolveLocationCode, {
        warehouseId: world.warehouseId,
        code: "BLDG-A-F01-Z01",
      }),
    ).location as { zoneId: string; version: string };
    const assignmentId = id(
      await call(world, scanning.confirmScanAssignment, {
        warehouseId: world.warehouseId,
        requestId: "simple-assignment",
        units: ordered,
        location: { ...location, code: "BLDG-A-F01-Z01", method: "MANUAL" },
        sameSize: false,
        physicalConfirmed: true,
      }),
    );
    expect(
      value(
        await call(world, scanning.getScanAssignment, {
          warehouseId: world.warehouseId,
          assignmentId,
        }),
      ),
    ).toMatchObject({
      orderedUnitIds: unitIds,
      locationCode: "BLDG-A-F01-Z01",
    });
    await world.t.run(async (ctx) => {
      for (const [index, unitId] of unitIds.entries()) {
        expect(
          await ctx.db.get(unitId as Id<"finishedGoodsPallets">),
        ).toMatchObject({
          status: "STORED",
          quantity: [60, 40][index],
          fillPercent: [100, 70][index],
        });
      }
      const placements = await ctx.db
        .query("finishedGoodsPlacements")
        .collect();
      expect(new Set(placements.map((row) => row.positionCode)).size).toBe(1);
      expect(
        new Set(
          placements.map((row) =>
            row.mode === "LOCATION_ONLY" ? row.sequence : null,
          ),
        ).size,
      ).toBe(2);
      expect(placements.map((row) => [row.mode, row.status])).toEqual([
        ["LOCATION_ONLY", "STORED"],
        ["LOCATION_ONLY", "STORED"],
      ]);
    });
    for (const condition of ["activePlacement", "whenPresent"]) {
      const rule = UNIQUENESS_CONTRACTS.find(
        (c) =>
          c.table === "finishedGoodsPlacements" &&
          c.condition.kind === condition,
      )!;
      const contract = `${rule.table}.${rule.key.slice(1).join("+")}`;
      const result = await world.t.run((ctx) =>
        (
          auditDuplicates as unknown as {
            _handler: (
              ctx: GenericMutationCtx<DataModel>,
              args: unknown,
            ) => Promise<{ findings: unknown[] }>;
          }
        )._handler(ctx, { orgId: world.orgA, contract, limit: 1 }),
      );
      expect(result.findings).toEqual([]);
    }
    const review = await world.t.run((ctx) =>
      ctx.db.get(unitIds[0] as Id<"finishedGoodsPallets">),
    );
    id(
      await call(world, scanning.releaseLocationOnly, {
        warehouseId: world.warehouseId,
        requestId: "simple-release",
        palletId: review!._id,
        expectedPlacementId: review!.placementId,
        expectedUpdatedAt: review!.updatedAt,
        reason: "Wrong dock",
        physicalConfirmed: true,
      }),
    );
    const unitBatch = (palletId: string) =>
      call(world, batches.resolveUnitBatch, {
        warehouseId: world.warehouseId,
        productId,
        palletId,
      }).then(value);
    expect(await unitBatch(unitIds[0]!)).toMatchObject({
      editable: true,
      unit: { quantity: 60, status: "AWAITING_PLACEMENT" },
    });
    expect(await unitBatch(unitIds[1]!)).toMatchObject({
      editable: false,
      unit: { quantity: 40, status: "STORED" },
    });
  });
  it("distinguishes an unregistered barcode from an unavailable package", async () => {
    const world = await setup();
    expect(
      value(
        await call(world, scanning.resolvePackageCode, {
          warehouseId: world.warehouseId,
          code: "8859748903645",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });
  it("saves unmeasured units in canonical order, preserves quantities, reads receipts and replays once", async () => {
    const world = await setup();
    const input = await payload(world);
    input.units.reverse();
    const assignmentId = id(
      await call(world, scanning.confirmScanAssignment, input),
    );
    const receipt = value(
      await call(world, scanning.getScanAssignment, {
        warehouseId: world.warehouseId,
        assignmentId,
      }),
    );
    expect(receipt.orderedUnitIds).toEqual(input.units.map((u) => u.unitId));
    expect(
      (receipt.orderedUnits as { fillPercent: number }[]).map(
        (u) => u.fillPercent,
      ),
    ).toEqual([50, 75, 100]);
    expect(
      value(await call(world, scanning.confirmScanAssignment, input)),
    ).toMatchObject({ documentId: assignmentId, replayed: true });
    error(
      await call(world, scanning.confirmScanAssignment, {
        ...input,
        sameSize: true,
      }),
      "REQUEST_ARGUMENT_CONFLICT",
    );
    await world.t.run(async (ctx) => {
      const placements = await ctx.db
        .query("finishedGoodsPlacements")
        .collect();
      expect(placements).toHaveLength(3);
      for (const row of placements) {
        expect(row).toMatchObject({ mode: "LOCATION_ONLY", status: "STORED" });
        expect(row).not.toHaveProperty("xMm");
      }
      for (const u of input.units) {
        const row = await ctx.db.get(u.unitId as Id<"finishedGoodsPallets">);
        expect(row).toMatchObject({ quantity: 1, status: "STORED" });
      }
    });
    const building = await world.t.run(
      async (ctx) => (await ctx.db.query("storageBuildings").collect())[0]!,
    );
    const args = { warehouseId: world.warehouseId, buildingId: building._id };
    const layout = value(await call(world, getStorageBuildingLayout, args));
    const inventory = value(
      await call(world, getStorageBuildingInventory, args),
    );
    const merged = mergeBuildingInventory(
      layout as unknown as StorageBuildingDetail,
      inventory as unknown as RefValue<typeof storageLayoutRefs.inventory>,
    );
    expect(merged).toEqual(value(await call(world, getStorageBuilding, args)));
    expect(merged.found && merged.floors[0]!.storageZones[0]).toMatchObject({
      palletCount: 3,
      unmeasuredPalletCount: 3,
      measuredAreaPartial: true,
      occupiedFootprintAreaSqMm: 0,
    });
    const catalogue = value(
      await call(world, locationDetail, {
        warehouseId: world.warehouseId,
        zoneId: world.zoneId,
      }),
    ) as unknown as {
      palletCount: number;
      measuredAreaPartial: boolean;
      occupiedFootprintAreaSqMm: number;
    };
    expect(catalogue).toMatchObject({
      palletCount: 3,
      measuredAreaPartial: true,
      occupiedFootprintAreaSqMm: 0,
    });
  });
  it("physically releases only the reviewed wrong holding and preserves the receipt, remaining units and quantities", async () => {
    const world = await setup();
    const input = await payload(world);
    const assignmentId = id(
      await call(world, scanning.confirmScanAssignment, input),
    );
    const before = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsPallets").collect(),
    );
    const [first, second] = before;
    const args = {
      warehouseId: world.warehouseId,
      palletId: first!._id,
      expectedPlacementId: first!.placementId,
      expectedUpdatedAt: first!.updatedAt,
      reason: "Wrong dock on original scan",
      physicalConfirmed: true,
      requestId: "release-wrong",
    };
    const receipt = value(
      await call(world, scanning.getScanAssignment, {
        warehouseId: world.warehouseId,
        assignmentId,
      }),
    );
    expect(receipt.canReleaseLocationOnly).toBe(true);
    const viewer = await seedSecondActorForOrgA(world, "SUPERVISOR");
    const viewerCall = (fn: unknown, args: unknown) =>
      world.t
        .withIdentity({ ...identity, subject: viewer.clerkUserId })
        .run((ctx) => (fn as RuntimeFunction)._handler(ctx, args));
    expect(
      await viewerCall(scanning.getScanAssignment, {
        warehouseId: world.warehouseId,
        assignmentId,
      }),
    ).toMatchObject({ ok: true, value: { canReleaseLocationOnly: false } });
    expect(await viewerCall(scanning.releaseLocationOnly, args)).toMatchObject({
      ok: false,
    });

    error(
      await call(world, scanning.releaseLocationOnly, {
        ...args,
        physicalConfirmed: false,
      }),
      "PHYSICAL_CONFIRMATION_REQUIRED",
    );
    error(
      await call(world, scanning.releaseLocationOnly, { ...args, reason: " " }),
      "REASON_REQUIRED",
    );
    error(
      await call(world, scanning.releaseLocationOnly, {
        ...args,
        expectedPlacementId: second!.placementId,
      }),
      "RESERVATION_CHANGED",
    );
    id(await call(world, scanning.releaseLocationOnly, args));
    expect(
      value(await call(world, scanning.releaseLocationOnly, args)),
    ).toMatchObject({ replayed: true });
    await world.t.run(async (ctx) => {
      const after = await ctx.db.get(first!._id);
      expect(after?.status).toBe("AWAITING_MEASUREMENT");
      expect(after?.quantity).toBe(first!.quantity);
      expect(after?.placementId).toBeUndefined();
      expect(await ctx.db.get(second!._id)).toEqual(second);
      expect(await ctx.db.get(first!.placementId!)).toMatchObject({
        status: "RELEASED",
        assignmentId,
      });
      const audit = (await ctx.db.query("auditEvents").collect()).filter(
        (row) =>
          row.action === "finishedGoods.scan.release" &&
          row.outcome === "ALLOWED",
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.changes).toContainEqual({
        field: "reason",
        to: args.reason,
      });
    });
    expect(
      value(
        await call(world, locationDetail, {
          warehouseId: world.warehouseId,
          zoneId: world.zoneId,
        }),
      ),
    ).toMatchObject({ palletCount: 2, unmeasuredPalletCount: 2 });
  });
  it.each(["hold", "support child", "move"] as const)(
    "refuses a package with an active %s before checking its stale version",
    async (obstruction) => {
      const world = await setup();
      const input = await payload(world);
      const blockedUnit = input.units[1]!;
      const palletId = blockedUnit.unitId as Id<"finishedGoodsPallets">;
      blockedUnit.version--;
      const heldId = await world.t.run(async ({ db }) => {
        const stamps = {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        };
        const placementId = await db.insert("finishedGoodsPlacements", {
          ...stamps,
          palletId:
            obstruction === "hold"
              ? palletId
              : (input.units[2]!.unitId as Id<"finishedGoodsPallets">),
          ...(obstruction === "support child"
            ? { supportPalletId: palletId }
            : {}),
          buildingId: world.buildingId,
          floorId: world.floorId,
          zoneId: world.zoneId,
          locationId: world.locationId,
          status: obstruction === "move" ? "RELEASED" : "STORED",
          positionCode: "HELD",
          qrValue: "HELD",
          xMm: 0,
          yMm: 0,
          zMm: 0,
          widthMm: 1000,
          depthMm: 1000,
          heightMm: 1000,
          rotation: 0,
        });
        if (obstruction === "move")
          await db.insert("finishedGoodsMoves", {
            ...stamps,
            palletId,
            sourcePlacementId: placementId,
            targetPlacementId: placementId,
            sourceUpdatedAt: 1,
            targetUpdatedAt: 1,
            palletUpdatedAt: blockedUnit.version + 1,
            ownerUserId: world.userA,
            status: "IN_TRANSIT",
          });
        return placementId;
      });
      error(
        await call(world, scanning.confirmScanAssignment, input),
        "UNIT_UNAVAILABLE",
      );
      await world.t.run(async ({ db }) => {
        expect(
          await db.query("finishedGoodsScanAssignments").collect(),
        ).toEqual([]);
        expect(
          (await db.query("finishedGoodsPlacements").collect()).map(
            (row) => row._id,
          ),
        ).toEqual([heldId]);
      });
    },
  );

  it.each([
    "warehouse",
    "tenant",
    "missing product",
    "inactive product",
  ] as const)(
    "refuses an unavailable unit after a valid member (%s)",
    async (obstruction) => {
      const world = await setup();
      const input = await payload(world, 3, true);
      await world.t.run(async ({ db }) => {
        const palletId = input.units[1]!.unitId as Id<"finishedGoodsPallets">;
        const pallet = (await db.get("finishedGoodsPallets", palletId))!;
        switch (obstruction) {
          case "warehouse":
            await db.patch("finishedGoodsProducts", pallet.productId, {
              warehouseId: world.warehouses.bravoA,
            });
            break;
          case "tenant":
            await db.patch("finishedGoodsPallets", palletId, {
              orgId: world.orgB,
              warehouseId: world.warehouses.alphaB,
            });
            break;
          case "missing product":
            await db.delete("finishedGoodsProducts", pallet.productId);
            break;
          case "inactive product":
            await db.patch("finishedGoodsProducts", pallet.productId, {
              status: "DRAFT",
            });
            break;
        }
      });
      error(
        await call(world, scanning.confirmScanAssignment, input),
        "UNIT_UNAVAILABLE",
      );
      await world.t.run(async ({ db }) => {
        expect(
          await db.query("finishedGoodsScanAssignments").collect(),
        ).toEqual([]);
        expect(await db.query("finishedGoodsPlacements").collect()).toEqual([]);
      });
    },
  );

  it("preflights the final member before writing any placement", async () => {
    const world = await setup();
    const input = await payload(world);
    input.units[2]!.version -= 1;
    error(
      await call(world, scanning.confirmScanAssignment, input),
      "UNIT_CHANGED",
    );
    await world.t.run(async (ctx) => {
      expect(
        await ctx.db.query("finishedGoodsPlacements").collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db.query("finishedGoodsScanAssignments").collect(),
      ).toHaveLength(0);
    });
  });
  it("rejects duplicates, invalid fullness, stale destinations and assignment without explicit confirmation", async () => {
    const world = await setup();
    const input = await payload(world);
    error(
      await call(world, scanning.confirmScanAssignment, {
        ...input,
        units: [input.units[0], input.units[0]],
      }),
      "DUPLICATE_UNIT",
    );
    for (const fillPercent of [0, 101, 1.5])
      error(
        await call(world, scanning.confirmScanAssignment, {
          ...input,
          units: [{ ...input.units[0], fillPercent }],
        }),
        "FILL_PERCENT_INVALID",
      );
    error(
      await call(world, scanning.confirmScanAssignment, {
        ...input,
        location: { ...input.location, version: "old" },
      }),
      "LOCATION_CHANGED",
    );
    error(
      await call(world, scanning.confirmScanAssignment, {
        ...input,
        physicalConfirmed: false,
      }),
      "PHYSICAL_CONFIRMATION_REQUIRED",
    );
  });
  it("rejects another assignment and protects occupied locations", async () => {
    const world = await setup();
    const input = await payload(world);
    id(await call(world, scanning.confirmScanAssignment, input));
    error(
      await call(world, scanning.confirmScanAssignment, {
        ...input,
        requestId: "other-worker",
      }),
      "UNIT_UNAVAILABLE",
    );
    const blocked = await call(world, archiveStorageBuilding, {
      warehouseId: world.warehouseId,
      buildingId: world.buildingId,
      requestId: "archive",
      expectedVersion: 1,
    });
    expect(JSON.stringify(blocked)).toContain("OCCUPIED");
  });
  it("rejects inactive hierarchy and foreign warehouse identities", async () => {
    const world = await setup();
    await units(world);
    await expect(
      call(world, scanning.resolvePackageCode, {
        warehouseId: world.warehouses.bravoA,
        code: "P-000001",
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");
    await world.t.run((ctx) =>
      ctx.db.patch(world.buildingId, { status: "DRAFT" }),
    );
    expect(
      value(
        await call(world, scanning.resolveLocationCode, {
          warehouseId: world.warehouseId,
          code: "BLDG-A-F01-Z01",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "LOCATION_UNAVAILABLE" } });
  });
  it("resolves real position QR and barcode aliases without creating support geometry", async () => {
    const world = await setup();
    const position = await world.t.run(async (ctx) => {
      const locationId = await ctx.db.insert("locations", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        code: "RACK-A",
        locationType: "RACK_BIN",
        status: "ACTIVE",
      });
      const positionId = await ctx.db.insert("storagePositions", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        floorId: world.floorId,
        zoneId: world.zoneId,
        locationId,
        code: "RACK-A",
        label: "Rack A",
        qrValue: `ISAS:LOCATION:1:${locationId}`,
        kind: "RACK_SLOT",
        isDefault: false,
        status: "ACTIVE",
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      return { positionId, qr: `ISAS:LOCATION:1:${locationId}` };
    });
    const barcode = value(
      await call(world, scanning.resolveLocationCode, {
        warehouseId: world.warehouseId,
        code: "RACK-A",
      }),
    );
    const qr = value(
      await call(world, scanning.resolveLocationCode, {
        warehouseId: world.warehouseId,
        code: position.qr,
      }),
    );
    expect(barcode).toEqual(qr);
    expect(barcode).toMatchObject({
      ok: true,
      location: { supportPositionId: position.positionId },
    });
    const input = await payload(world);
    const location = qr.location as Record<string, unknown>;
    const assignmentId = id(
      await call(world, scanning.confirmScanAssignment, {
        ...input,
        location: {
          zoneId: location.zoneId,
          supportPositionId: location.supportPositionId,
          version: location.version,
          code: position.qr,
          method: "SCAN",
        },
      }),
    );
    expect(
      value(
        await call(world, scanning.getScanAssignment, {
          warehouseId: world.warehouseId,
          assignmentId,
        }),
      ),
    ).toMatchObject({
      supportPositionId: position.positionId,
      verificationMethod: "SCAN",
    });
  });
  it("serializes competing confirmations to a single stored group", async () => {
    const world = await setup();
    const input = await payload(world);
    const results = await Promise.all([
      call(world, scanning.confirmScanAssignment, input),
      call(world, scanning.confirmScanAssignment, {
        ...input,
        requestId: "competing",
      }),
    ]);
    expect(results.map(value).filter((result) => result.written)).toHaveLength(
      1,
    );
    await world.t.run(async (ctx) => {
      expect(
        await ctx.db.query("finishedGoodsScanAssignments").collect(),
      ).toHaveLength(1);
    });
  });
  it("preserves existing measured reservations before allowing mixed stored occupancy", async () => {
    const world = await setup();
    const input = await payload(world);
    const reservedId = await world.t.run(async (ctx) => {
      const first = await ctx.db.get(
        input.units[0]!.unitId as Id<"finishedGoodsPallets">,
      );
      if (!first) throw new Error("Missing unit");
      const { _id, _creationTime, ...copy } = first;
      void _id;
      void _creationTime;
      const palletId = await ctx.db.insert("finishedGoodsPallets", {
        ...copy,
        code: "P-RESERVED",
        status: "RESERVED",
      });
      const placementId = await ctx.db.insert("finishedGoodsPlacements", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        palletId,
        buildingId: world.buildingId,
        floorId: world.floorId,
        zoneId: world.zoneId,
        locationId: world.locationId,
        status: "RESERVED",
        positionCode: "HELD",
        qrValue: "HELD",
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 1000,
        depthMm: 1000,
        heightMm: 1000,
        rotation: 0,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
      await ctx.db.patch(palletId, { placementId });
      return placementId;
    });
    error(
      await call(world, scanning.confirmScanAssignment, input),
      "LOCATION_HAS_ACTIVE_RESERVATIONS",
    );
    await world.t.run(async (ctx) => {
      expect(
        await ctx.db.query("finishedGoodsScanAssignments").collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db.query("finishedGoodsPlacements").collect(),
      ).toHaveLength(1);
      const held = await ctx.db.get(reservedId);
      expect(held?.status).toBe("RESERVED");
      if (!held) throw new Error("Missing hold");
      await ctx.db.patch(reservedId, { status: "STORED" });
      await ctx.db.patch(held.palletId, { status: "STORED" });
    });
    id(await call(world, scanning.confirmScanAssignment, input));
    const catalogue = value(
      await call(world, locationDetail, {
        warehouseId: world.warehouseId,
        zoneId: world.zoneId,
      }),
    ) as unknown as {
      palletCount: number;
      unmeasuredPalletCount: number;
      measuredAreaPartial: boolean;
      occupiedFootprintAreaSqMm: number;
    };
    expect(catalogue).toMatchObject({
      palletCount: 4,
      unmeasuredPalletCount: 3,
      measuredAreaPartial: true,
      occupiedFootprintAreaSqMm: 1000000,
    });
    for (const [index, unit] of input.units.entries()) {
      const pallet = await world.t.run(async ({ db }) => {
        const id = unit.unitId as Id<"finishedGoodsPallets">;
        if (index === 0)
          await db.patch(id, { lengthMm: 500, widthMm: 500, heightMm: 500 });
        return db.get(id);
      });
      id(
        await call(world, scanning.releaseLocationOnly, {
          warehouseId: world.warehouseId,
          requestId: `release-${index}`,
          palletId: pallet!._id,
          expectedPlacementId: pallet!.placementId,
          expectedUpdatedAt: pallet!.updatedAt,
          reason: "Verified wrong assignment",
          physicalConfirmed: true,
        }),
      );
      expect(
        (await world.t.run((ctx) => ctx.db.get(pallet!._id)))?.status,
      ).toBe(index === 0 ? "AWAITING_PLACEMENT" : "AWAITING_MEASUREMENT");
    }
    expect(
      value(
        await call(world, locationDetail, {
          warehouseId: world.warehouseId,
          zoneId: world.zoneId,
        }),
      ),
    ).toMatchObject({
      palletCount: 1,
      unmeasuredPalletCount: 0,
      occupiedFootprintAreaSqMm: 1000000,
    });
    const geometric = await world.t.run((ctx) => ctx.db.get(reservedId));
    const geometricPallet = await world.t.run((ctx) =>
      ctx.db.get(geometric!.palletId),
    );
    error(
      await call(world, scanning.releaseLocationOnly, {
        warehouseId: world.warehouseId,
        requestId: "geometric-release",
        palletId: geometric!.palletId,
        expectedPlacementId: reservedId,
        expectedUpdatedAt: geometricPallet!.updatedAt,
        reason: "Geometric control",
        physicalConfirmed: true,
      }),
      "RESERVATION_CHANGED",
    );
  });
});
