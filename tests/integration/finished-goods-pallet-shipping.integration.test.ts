import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as batchManagement from "../../convex/finishedGoods/batchManagement";
import * as batches from "../../convex/finishedGoods/batches";
import * as palletShipments from "../../convex/finishedGoods/palletShipments";
import * as workflow from "../../convex/finishedGoods/workflow";
import { detail as locationDetail } from "../../convex/storageLayouts/locationCatalogue";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

import {
  call,
  expectAllowed,
  expectWritten,
  expectRefused,
  expectDenied,
} from "../fixtures/domain-results";
import { storePallets } from "../fixtures/stored-pallets";

async function storedWorld() {
  const world = await createConvexTenantWorld({});
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });

  return storePallets(world);
}

const occupancy = async (
  world: ConvexTenantWorld,
  warehouseId: Id<"warehouses">,
  zoneId: Id<"storageZones">,
) =>
  expectAllowed(await call(world, locationDetail, { warehouseId, zoneId }))[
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

    expectRefused(
      await call(world, palletShipments.shipPallet, {
        ...args,
        expectedUpdatedAt: first!.updatedAt - 1,
        requestId: "ship-stale",
      }),
      "STALE_REVISION",
    );
    expect(
      expectWritten(await call(world, palletShipments.shipPallet, args)),
    ).toBe(first!._id);
    expect(
      expectAllowed(await call(world, palletShipments.shipPallet, args)),
    ).toMatchObject({ written: true, replayed: true });
    expectRefused(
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
    const palletId = expectWritten(
      await call(world, workflow.createPallet, {
        warehouseId,
        requestId: "unplaced",
        productId,
      }),
    ) as Id<"finishedGoodsPallets">;
    const pallet = await world.t.run((ctx) => ctx.db.get(palletId));
    expectWritten(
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
      expectRefused(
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
    expectDenied(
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
    );
    expect(await world.t.run((ctx) => ctx.db.get(pallet!._id))).toEqual(pallet);
  });
});

/** A created batch of two measured 50-piece units, before any storage. */
async function batchWorld() {
  const world = await createConvexTenantWorld({});
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  const productId = expectWritten(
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
  const batchId = expectAllowed(await call(world, batches.commitBatch, commit))[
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
    return expectWritten(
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
    const detail = expectAllowed(
      await call(world, batches.getBatch, { warehouseId, batchId }),
    );
    const listed = (
      expectAllowed(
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

    expectRefused(
      await call(world, batches.commitBatch, staleEditor),
      "BATCH_SHIPPED",
    );
    // Replacing only what is left is still a whole-batch replacement.
    expectRefused(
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
    expectRefused(
      await call(world, batches.commitBatch, staleEditor),
      "BATCH_SHIPPED",
    );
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
    expectRefused(
      await call(world, batchManagement.repackAvailable, {
        ...repack,
        requestId: "repack-stale",
        unitIds: [shipped!._id, kept!._id],
        packages: [row, row],
      }),
      "STALE_REVISION",
    );
    expectWritten(await call(world, batchManagement.repackAvailable, repack));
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
    const labels = expectAllowed(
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
