import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as batchManagement from "../../convex/finishedGoods/batchManagement";
import * as batches from "../../convex/finishedGoods/batches";
import * as palletShipments from "../../convex/finishedGoods/palletShipments";
import * as scanning from "../../convex/finishedGoods/scanning";
import * as workflow from "../../convex/finishedGoods/workflow";
import type { DataModel } from "../../convex/schema";
import { detail as locationDetail } from "../../convex/storageLayouts/locationCatalogue";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const ZONE_CODE = "BLDG-A-F01-Z01";

async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  subject = identity.subject,
): Promise<Record<string, unknown>> {
  return (await world.t
    .withIdentity({ ...identity, subject })
    .run((ctx) =>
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

/** One active zone, and three unmeasured pallets scanned into it. */
async function storedWorld() {
  const world = await createConvexTenantWorld({});
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  const zoneId = await world.t.run(async (ctx) => {
    const orgId = world.orgA;
    const stamps = {
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    };
    const area = {
      grossAreaSqMm: 1e8,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 1e8,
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
      ...area,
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
      ...area,
      version: 1,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    const locationId = await ctx.db.insert("locations", {
      orgId,
      warehouseId,
      code: ZONE_CODE,
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    return ctx.db.insert("storageZones", {
      orgId,
      warehouseId,
      buildingId,
      floorId,
      locationId,
      code: ZONE_CODE,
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
  });
  const productId = id(
    await call(world, workflow.saveProduct, {
      warehouseId,
      requestId: "product",
      sku: "SHIP",
      name: "Shipped boxes",
      unit: "pieces",
      storageFormat: "BOX",
      storageCondition: "Dry",
      draft: false,
    }),
  );
  const created: { id: Id<"finishedGoodsPallets">; createdAt: number }[] = [];
  for (let n = 0; n < 3; n++) {
    const palletId = id(
      await call(world, workflow.createPallet, {
        warehouseId,
        requestId: `pallet-${n}`,
        productId,
      }),
    ) as Id<"finishedGoodsPallets">;
    const pallet = await world.t.run((ctx) => ctx.db.get(palletId));
    expect(pallet).toMatchObject({
      status: "AWAITING_MEASUREMENT",
      statusChangedAt: expect.any(Number),
    });
    expect(pallet?.storedAt).toBeUndefined();
    created.push({ id: palletId, createdAt: pallet!.statusChangedAt! });
  }
  const pallets = await world.t.run((ctx) =>
    Promise.all(created.map((p) => ctx.db.get(p.id))),
  );
  const location = value(
    await call(world, scanning.resolveLocationCode, {
      warehouseId,
      code: ZONE_CODE,
    }),
  ).location as { zoneId: string; version: string };
  id(
    await call(world, scanning.confirmScanAssignment, {
      warehouseId,
      requestId: "scan-assignment",
      units: pallets.map((pallet) => ({
        unitId: pallet!._id,
        version: pallet!.updatedAt,
        fillPercent: 100,
      })),
      location: { ...location, code: ZONE_CODE, method: "SCAN" },
      sameSize: false,
      physicalConfirmed: true,
    }),
  );
  return { world, warehouseId, zoneId, productId, created };
}

const occupancy = async (
  world: ConvexTenantWorld,
  warehouseId: Id<"warehouses">,
  zoneId: Id<"storageZones">,
) =>
  value(await call(world, locationDetail, { warehouseId, zoneId }))[
    "palletCount"
  ];

describe("pallet status timing", () => {
  it("stamps STORED and keeps the first storedAt", async () => {
    const { world, created } = await storedWorld();
    const stored = await world.t.run((ctx) => ctx.db.get(created[0]!.id));
    expect(stored).toMatchObject({ status: "STORED" });
    expect(stored!.statusChangedAt).toBeGreaterThanOrEqual(
      created[0]!.createdAt,
    );
    expect(stored!.storedAt).toBe(stored!.statusChangedAt);
  });
});

describe("shipping a pallet", () => {
  it("releases its space, retires it as SHIPPED and replays once", async () => {
    const { world, warehouseId, zoneId, created } = await storedWorld();
    const [first, second] = await world.t.run((ctx) =>
      Promise.all(created.map((p) => ctx.db.get(p.id))),
    );
    expect(await occupancy(world, warehouseId, zoneId)).toBe(3);
    const args = {
      warehouseId,
      requestId: "ship-first",
      palletId: first!._id,
      expectedUpdatedAt: first!.updatedAt,
    };

    error(
      await call(world, palletShipments.shipPallet, {
        ...args,
        expectedUpdatedAt: first!.updatedAt - 1,
        requestId: "ship-stale",
      }),
      "STALE_REVISION",
    );
    expect(id(await call(world, palletShipments.shipPallet, args))).toBe(
      first!._id,
    );
    expect(
      value(await call(world, palletShipments.shipPallet, args)),
    ).toMatchObject({ written: true, replayed: true });
    error(
      await call(world, palletShipments.shipPallet, {
        ...args,
        requestId: "ship-again",
      }),
      "NOT_FOUND",
    );

    await world.t.run(async (ctx) => {
      const shipped = await ctx.db.get(first!._id);
      expect(shipped).toMatchObject({
        status: "AWAITING_MEASUREMENT",
        retirementKind: "SHIPPED",
        retiredAt: expect.any(Number),
        statusChangedAt: shipped!.retiredAt,
      });
      expect(shipped!.placementId).toBeUndefined();
      expect(shipped!.storedAt).toBeUndefined();
      expect(shipped!.retirementReason).toBeUndefined();
      expect(await ctx.db.get(first!.placementId!)).toMatchObject({
        status: "RELEASED",
      });
      // The other pallets in the zone keep their space and timing.
      expect(await ctx.db.get(second!._id)).toEqual(second);
      const audit = (await ctx.db.query("auditEvents").collect()).filter(
        (row) =>
          row.action === "finishedGoods.pallet.ship" &&
          row.outcome === "ALLOWED",
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.changes).toEqual([
        { field: "status", from: "STORED", to: "AWAITING_MEASUREMENT" },
        { field: "retirementKind", to: "SHIPPED" },
        { field: "placementId", from: first!.placementId },
        { field: "locationId", from: expect.any(String) },
      ]);
      // The shipped pallet leaves the derived zone occupancy and totals.
      const zone = await ctx.db
        .query("storageZoneOccupancy")
        .withIndex("by_orgId_zoneId", (q) =>
          q.eq("orgId", world.orgA).eq("zoneId", zoneId),
        )
        .unique();
      expect(zone).toMatchObject({ held: 2, unmeasured: 2 });
      const contribution = await ctx.db
        .query("finishedGoodsUnitContributions")
        .collect();
      expect(contribution.map((row) => row.palletId).sort()).toEqual(
        [second!._id, created[2]!.id].sort(),
      );
    });
    expect(await occupancy(world, warehouseId, zoneId)).toBe(2);
  });

  it("ships a pallet that was never placed", async () => {
    const { world, warehouseId, productId } = await storedWorld();
    const palletId = id(
      await call(world, workflow.createPallet, {
        warehouseId,
        requestId: "unplaced",
        productId,
      }),
    ) as Id<"finishedGoodsPallets">;
    const pallet = await world.t.run((ctx) => ctx.db.get(palletId));
    id(
      await call(world, palletShipments.shipPallet, {
        warehouseId,
        requestId: "ship-unplaced",
        palletId,
        expectedUpdatedAt: pallet!.updatedAt,
      }),
    );
    const shipped = await world.t.run((ctx) => ctx.db.get(palletId));
    expect(shipped).toMatchObject({
      status: "AWAITING_MEASUREMENT",
      statusChangedAt: pallet!.statusChangedAt,
      retirementKind: "SHIPPED",
    });
  });

  it.each(["reserved hold", "support child", "move"] as const)(
    "refuses a pallet with a %s and leaves it in place",
    async (obstruction) => {
      const { world, warehouseId, zoneId, created } = await storedWorld();
      const [blocked, other] = await world.t.run((ctx) =>
        Promise.all(created.map((p) => ctx.db.get(p.id))),
      );
      await world.t.run(async ({ db }) => {
        const zone = await db.get(zoneId);
        const stamps = {
          orgId: world.orgA,
          warehouseId,
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        };
        const placementId = await db.insert("finishedGoodsPlacements", {
          ...stamps,
          palletId: obstruction === "reserved hold" ? blocked!._id : other!._id,
          ...(obstruction === "support child"
            ? { supportPalletId: blocked!._id }
            : {}),
          buildingId: zone!.buildingId,
          floorId: zone!.floorId,
          zoneId,
          locationId: zone!.locationId,
          status: obstruction === "move" ? "RELEASED" : "RESERVED",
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
            palletId: blocked!._id,
            sourcePlacementId: blocked!.placementId!,
            targetPlacementId: placementId,
            sourceUpdatedAt: 1,
            targetUpdatedAt: 1,
            palletUpdatedAt: blocked!.updatedAt,
            ownerUserId: world.userA,
            status: "RESERVED",
          });
      });
      error(
        await call(world, palletShipments.shipPallet, {
          warehouseId,
          requestId: `ship-${obstruction}`,
          palletId: blocked!._id,
          expectedUpdatedAt: blocked!.updatedAt,
        }),
        {
          "reserved hold": "RELEASE_RESERVATION_FIRST",
          "support child": "PALLET_SUPPORTING_STACK",
          move: "MOVE_ALREADY_ACTIVE",
        }[obstruction],
      );
      expect(await world.t.run((ctx) => ctx.db.get(blocked!._id))).toEqual(
        blocked,
      );
    },
  );

  it("needs the layout operations permission", async () => {
    const { world, warehouseId, created } = await storedWorld();
    const viewer = await seedSecondActorForOrgA(world, "SUPERVISOR");
    const pallet = await world.t.run((ctx) => ctx.db.get(created[0]!.id));
    expect(
      await call(
        world,
        palletShipments.shipPallet,
        {
          warehouseId,
          requestId: "ship-viewer",
          palletId: pallet!._id,
          expectedUpdatedAt: pallet!.updatedAt,
        },
        viewer.clerkUserId,
      ),
    ).toMatchObject({ ok: false });
    expect(await world.t.run((ctx) => ctx.db.get(pallet!._id))).toEqual(pallet);
  });
});

/** A created batch of two measured 50-piece units, before any storage. */
async function batchWorld() {
  const world = await createConvexTenantWorld({});
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  const productId = id(
    await call(world, workflow.saveProduct, {
      warehouseId,
      requestId: "batch-product",
      sku: "BATCH",
      name: "Batched boxes",
      unit: "pieces",
      storageFormat: "PALLET",
      storageCondition: "ANY",
      draft: false,
    }),
  );
  const row = {
    quantity: 50,
    lengthMm: 1200,
    widthMm: 1000,
    heightMm: 1400,
    dimensionsChecked: true,
  };
  const commit = {
    warehouseId,
    productId,
    requestId: "batch-1",
    totalQuantity: 100,
    storageFormat: "PALLET",
    packages: [row, row],
  };
  const batchId = value(await call(world, batches.commitBatch, commit))[
    "batchId"
  ] as Id<"finishedGoodsBatches">;
  const live = () =>
    world.t.run(async (ctx) =>
      (await ctx.db.query("finishedGoodsPallets").collect()).filter(
        (pallet) => pallet.retiredAt === undefined,
      ),
    );
  const ship = async (palletId: Id<"finishedGoodsPallets">) => {
    const pallet = await world.t.run((ctx) => ctx.db.get(palletId));
    return id(
      await call(world, palletShipments.shipPallet, {
        warehouseId,
        requestId: `ship-${palletId}`,
        palletId,
        expectedUpdatedAt: pallet!.updatedAt,
      }),
    );
  };
  // What the batch list and the packing screen read about this batch.
  const summary = async () => {
    const detail = value(
      await call(world, batches.getBatch, { warehouseId, batchId }),
    );
    const listed = (
      value(
        await call(world, batches.pageProductBatches, {
          warehouseId,
          productId,
          pageSize: 20,
        }),
      )["page"] as { batch: Record<string, unknown>; unitCount: number }[]
    )[0]!;
    const batch = detail["batch"] as { packages: { quantity: number }[] };
    return {
      editable: detail["editable"],
      blockedReason: detail["blockedReason"],
      packages: batch.packages.map((row) => row.quantity),
      units: (detail["units"] as unknown[]).length,
      unitCount: listed.unitCount,
      totalQuantity: listed.batch["totalQuantity"],
      shippedQuantity: listed.batch["shippedQuantity"],
    };
  };
  // An editor that loaded revision 1 before anything shipped.
  const staleEditor = {
    ...commit,
    requestId: "batch-stale",
    batchId,
    expectedRevision: 1,
  };
  return {
    world,
    warehouseId,
    batchId,
    row,
    live,
    ship,
    staleEditor,
    summary,
  };
}

describe("shipping batch units", () => {
  it("refuses a whole-batch replacement after a partial shipment", async () => {
    const { world, batchId, row, live, ship, staleEditor, summary } =
      await batchWorld();
    const [shipped, kept] = await live();
    expect(await summary()).toEqual({
      editable: true,
      blockedReason: undefined,
      packages: [50, 50],
      units: 2,
      unitCount: 2,
      totalQuantity: 100,
      shippedQuantity: undefined,
    });
    await ship(shipped!._id);
    expect(await world.t.run((ctx) => ctx.db.get(batchId))).toMatchObject({
      revision: 1,
      totalQuantity: 100,
      shippedQuantity: 50,
    });
    // Count and packages follow the live units; the packing screen stops
    // offering the whole-batch replacement the server would refuse.
    expect(await summary()).toEqual({
      editable: false,
      blockedReason: "BATCH_SHIPPED",
      packages: [50],
      units: 1,
      unitCount: 1,
      totalQuantity: 100,
      shippedQuantity: 50,
    });

    error(await call(world, batches.commitBatch, staleEditor), "BATCH_SHIPPED");
    // Replacing only what is left is still a whole-batch replacement.
    error(
      await call(world, batches.commitBatch, {
        ...staleEditor,
        requestId: "batch-remaining",
        totalQuantity: 50,
        packages: [row],
      }),
      "BATCH_SHIPPED",
    );
    expect((await live()).map((pallet) => pallet._id)).toEqual([kept!._id]);
  });

  it("refuses a whole-batch replacement after every unit shipped", async () => {
    const { world, batchId, live, ship, staleEditor, summary } =
      await batchWorld();
    for (const pallet of await live()) await ship(pallet._id);
    expect(await world.t.run((ctx) => ctx.db.get(batchId))).toMatchObject({
      shippedQuantity: 100,
    });
    expect(await summary()).toEqual({
      editable: false,
      blockedReason: "BATCH_SHIPPED",
      packages: [],
      units: 0,
      unitCount: 0,
      totalQuantity: 100,
      shippedQuantity: 100,
    });
    error(await call(world, batches.commitBatch, staleEditor), "BATCH_SHIPPED");
    expect(await live()).toEqual([]);
  });

  it("repacks the units left after a partial shipment", async () => {
    const { world, warehouseId, batchId, row, live, ship, summary } =
      await batchWorld();
    const [shipped, kept] = await live();
    await ship(shipped!._id);
    const repack = {
      warehouseId,
      batchId,
      requestId: "repack-left",
      expectedRevision: 1,
      unitIds: [kept!._id],
      packages: [
        { ...row, quantity: 25 },
        { ...row, quantity: 25 },
      ],
    };
    // A stale editor that still lists the shipped unit is refused.
    error(
      await call(world, batchManagement.repackAvailable, {
        ...repack,
        requestId: "repack-stale",
        unitIds: [shipped!._id, kept!._id],
        packages: [row, row],
      }),
      "STALE_REVISION",
    );
    id(await call(world, batchManagement.repackAvailable, repack));
    expect((await live()).map((pallet) => pallet.quantity)).toEqual([25, 25]);
    expect(await world.t.run((ctx) => ctx.db.get(batchId))).toMatchObject({
      revision: 2,
      totalQuantity: 100,
      shippedQuantity: 50,
    });
    expect(await summary()).toEqual({
      editable: false,
      blockedReason: "BATCH_SHIPPED",
      packages: [25, 25],
      units: 2,
      unitCount: 2,
      totalQuantity: 100,
      shippedQuantity: 50,
    });
    // The revision 2 receipt records what had shipped by then.
    const receipt = await world.t.run(async (ctx) =>
      (await ctx.db.query("finishedGoodsBatchRevisions").collect()).find(
        (row) => row.revision === 2,
      ),
    );
    expect(receipt).toMatchObject({ totalQuantity: 100, shippedQuantity: 50 });
    expect(receipt?.palletIds).toHaveLength(2);
    // The replacement labels name the repacked unit, not the shipped one.
    const labels = value(
      await call(world, batchManagement.replacementLabels, {
        warehouseId,
        batchId,
        revision: 2,
      }),
    );
    expect(labels["retired"]).toEqual([
      { id: kept!._id, code: kept!.code, quantity: 50 },
    ]);
    expect(labels["replacements"]).toHaveLength(2);
  });
});
