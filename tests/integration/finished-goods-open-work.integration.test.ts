/**
 * The read-only Open work queue over synthetic warehouse rows: groups,
 * oldest-first windows with honest truncation, pickup order with per-row
 * legacy flags, and warehouse/retirement scoping.
 */
import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as openWorkModule from "../../convex/finishedGoods/openWork";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const LIMIT = openWorkModule.OPEN_WORK_GROUP_LIMIT;

async function work(world: ConvexTenantWorld, warehouseId: Id<"warehouses">) {
  const outcome = await world.t
    .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
    .query(api.finishedGoods.openWork.openWork, { warehouseId });
  if (!outcome.ok) throw new Error("Expected warehouse access");
  return outcome.value;
}

/** One building, floor and zone; a product; and raw row writers. */
async function queueWorld() {
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/openWork.ts": () =>
      Promise.resolve(openWorkModule),
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  const orgId = world.orgA;
  const stamps = (at: number) => ({
    createdAt: at,
    createdByUserId: world.userA,
    updatedAt: at,
    updatedByUserId: world.userA,
  });
  const layout = await world.t.run(async (ctx) => {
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
      ...stamps(1),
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
      updatedAt: 1,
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
      ...stamps(1),
    });
    const productId = await ctx.db.insert("finishedGoodsProducts", {
      orgId,
      warehouseId,
      sku: "FG-001",
      name: "Boxes",
      unit: "pieces",
      storageFormat: "PALLET",
      storageCondition: "Dry",
      status: "ACTIVE",
      ...stamps(1),
    });
    return { buildingId, floorId, locationId, zoneId, productId };
  });
  let sequence = 0;
  const pallet = (
    status: DataModel["finishedGoodsPallets"]["document"]["status"],
    at: number,
    extra: { retiredAt?: number; warehouseId?: Id<"warehouses"> } = {},
  ) =>
    world.t.run(async (ctx) => {
      sequence += 1;
      return ctx.db.insert("finishedGoodsPallets", {
        orgId,
        warehouseId: extra.warehouseId ?? warehouseId,
        productId: layout.productId,
        code: `P-${String(sequence).padStart(6, "0")}`,
        quantity: 10,
        status,
        ...(extra.retiredAt ? { retiredAt: extra.retiredAt } : {}),
        ...stamps(at),
      });
    });
  const placement = (
    palletId: Id<"finishedGoodsPallets">,
    status: "RESERVED" | "STORED",
    positionCode: string,
    at: number,
  ) =>
    world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsPlacements", {
        orgId,
        warehouseId,
        palletId,
        buildingId: layout.buildingId,
        floorId: layout.floorId,
        zoneId: layout.zoneId,
        locationId: layout.locationId,
        positionCode,
        qrValue: `ISAS:POSITION:${positionCode}`,
        status,
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 800,
        depthMm: 600,
        heightMm: 1000,
        rotation: 0,
        ...stamps(at),
      }),
    );
  /** A move of a stored unit; in transit with `pickedUpAt` unless omitted. */
  const move = async (
    status: "RESERVED" | "IN_TRANSIT",
    at: number,
    options: { pickedUpAt?: number; issue?: string } = {},
  ) => {
    const palletId = await pallet("STORED", at);
    const source = await placement(palletId, "STORED", `S-${sequence}`, at);
    const target = await placement(palletId, "RESERVED", `T-${sequence}`, at);
    const moveId = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsMoves", {
        orgId,
        warehouseId,
        palletId,
        sourcePlacementId: source,
        targetPlacementId: target,
        sourceUpdatedAt: at,
        palletUpdatedAt: at,
        targetUpdatedAt: at,
        ownerUserId: world.userA,
        status,
        ...(options.pickedUpAt === undefined
          ? {}
          : { pickedUpAt: options.pickedUpAt }),
        ...(options.issue ? { issue: options.issue } : {}),
        ...stamps(at),
      }),
    );
    return { palletId, moveId };
  };
  return { world, warehouseId, pallet, placement, move };
}

describe("open work queue", () => {
  it("projects the batch packing mode for placement independently of sameSize", async () => {
    const q = await queueWorld();
    const simple = await q.pallet("AWAITING_PLACEMENT", 100);
    const measured = await q.pallet("AWAITING_PLACEMENT", 200);
    const [simpleBatch, measuredBatch] = await q.world.t.run(async ({ db }) => {
      const pallet = (await db.get("finishedGoodsPallets", simple))!;
      const batchFields = {
        orgId: pallet.orgId,
        warehouseId: pallet.warehouseId,
        productId: pallet.productId,
        revision: 1,
        status: "CREATED" as const,
        storageFormat: "PALLET" as const,
        sameSize: false,
        packages: [],
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: q.world.userA,
        updatedByUserId: q.world.userA,
      };
      const simpleBatch = await db.insert("finishedGoodsBatches", {
        ...batchFields,
        simplePacking: true,
      });
      const measuredBatch = await db.insert("finishedGoodsBatches", {
        ...batchFields,
        simplePacking: false,
      });
      await db.patch("finishedGoodsPallets", simple, {
        preparationBatchId: simpleBatch,
        sameSize: false,
      });
      await db.patch("finishedGoodsPallets", measured, {
        preparationBatchId: measuredBatch,
        sameSize: false,
      });
      return [simpleBatch, measuredBatch];
    });
    const result = await work(q.world, q.warehouseId);
    expect(result.groups.place).toMatchObject([
      { palletId: simple, batchId: simpleBatch, simplePacking: true },
      { palletId: measured, batchId: measuredBatch, simplePacking: false },
    ]);
  });

  it("groups each kind of unfinished work oldest first, without retired units or other warehouses", async () => {
    const q = await queueWorld();
    await q.pallet("AWAITING_MEASUREMENT", 300);
    const older = await q.pallet("AWAITING_MEASUREMENT", 100);
    await q.pallet("AWAITING_MEASUREMENT", 50, { retiredAt: 60 });
    await q.pallet("AWAITING_MEASUREMENT", 10, {
      warehouseId: q.world.warehouses.bravoA,
    });
    await q.pallet("AWAITING_PLACEMENT", 200);
    const held = await q.pallet("RESERVED", 150);
    const heldAt = await q.placement(held, "RESERVED", "POS-H", 140);
    await q.world.t.run((ctx) => ctx.db.patch(held, { placementId: heldAt }));
    const prepared = await q.move("RESERVED", 400);
    const stuck = await q.move("IN_TRANSIT", 500, {
      pickedUpAt: 600,
      issue: "Aisle blocked",
    });

    const queue = await work(q.world, q.warehouseId);
    expect(queue.limit).toBe(LIMIT);
    expect(queue.groups.measure.map((row) => row.key)).toEqual([
      `unit:${older}`,
      expect.stringMatching(/^unit:/),
    ]);
    expect(queue.groups.place).toHaveLength(1);
    expect(queue.groups.reserved.map((row) => row.state)).toEqual([
      "RESERVED",
      "MOVE_RESERVED",
    ]);
    expect(queue.groups.reserved[0]).toMatchObject({
      since: 140,
      owner: { mine: true },
      locations: [{ role: "RESERVED", positionCode: "POS-H" }],
    });
    expect(queue.groups.reserved[1]).toMatchObject({
      moveId: prepared.moveId,
      locations: [{ role: "SOURCE" }, { role: "TARGET" }],
    });
    // A move with a reported issue is listed under Issues, not Moving.
    expect(queue.groups.moving).toEqual([]);
    expect(queue.groups.issue).toMatchObject([
      { moveId: stuck.moveId, issue: "Aisle blocked", since: 600 },
    ]);
    expect(queue.groups.issue[0]).not.toHaveProperty("pickupUnknown");
    expect(Object.values(queue.truncated).every((cut) => !cut)).toBe(true);
  });

  it("orders moves in transit by pickup and labels each one without a pickup time on its own row", async () => {
    const q = await queueWorld();
    const total = LIMIT + 2;
    const created: string[] = [];
    for (let index = 0; index < total; index++) {
      // Created oldest first, picked up in reverse order; the last two
      // created have no recorded pickup (older records).
      const legacy = index >= total - 2;
      const { moveId } = await q.move("IN_TRANSIT", 1000 + index, {
        ...(legacy ? {} : { pickedUpAt: 100_000 - index }),
        ...(legacy && index === total - 1 ? { issue: "Forklift down" } : {}),
      });
      created.push(moveId);
    }
    const queue = await work(q.world, q.warehouseId);
    const listed = [...queue.groups.issue, ...queue.groups.moving];
    // The legacy moves come first (by preparation), then the earliest pickups.
    expect(queue.groups.issue).toMatchObject([
      { moveId: created[total - 1], pickupUnknown: true, since: 1000 + 51 },
    ]);
    expect(queue.groups.moving[0]).toMatchObject({
      moveId: created[total - 2],
      pickupUnknown: true,
      since: 1000 + 50,
    });
    expect(
      listed.filter((row) => row.pickupUnknown !== undefined),
    ).toHaveLength(2);
    expect(queue.groups.moving[1]?.moveId).toBe(created[total - 3]);
    const pickups = queue.groups.moving.slice(1).map((row) => row.since);
    expect([...pickups].sort((a, b) => a - b)).toEqual(pickups);
    expect(listed).toHaveLength(LIMIT);
    expect(listed.map((row) => row.moveId)).not.toContain(created[0]);
    // A cut-off move window makes Moving and Issues partial.
    expect(queue.truncated).toMatchObject({ moving: true, issue: true });
  });

  it("finds issues only among the moves read and says Issues is partial when a window is cut off", async () => {
    const q = await queueWorld();
    const prepared: string[] = [];
    for (let index = 0; index <= LIMIT; index++)
      prepared.push(
        (
          await q.move("RESERVED", 1000 + index, {
            ...(index === LIMIT ? { issue: "Label torn" } : {}),
          })
        ).moveId,
      );
    const queue = await work(q.world, q.warehouseId);
    // The newest prepared move is outside the window, so its issue is not
    // listed, and both groups say they are partial rather than complete.
    expect(queue.groups.reserved).toHaveLength(LIMIT);
    expect(queue.groups.issue).toEqual([]);
    expect(queue.truncated).toMatchObject({ reserved: true, issue: true });
    expect(queue.truncated["moving"]).toBe(false);
  });
});
