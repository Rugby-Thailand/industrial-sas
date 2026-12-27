/**
 * Storing with a phone in a large building, with the limits of the real
 * database: what the live question reads, and what is asked once.
 */
import { expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { ZONE_OCCUPANCY_VERSION } from "../../convex/lib/zoneOccupancy";
import * as handling from "../../convex/stock/handling";
import * as storing from "../../convex/stock/storing";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
import { countedReads } from "../fixtures/counted-reads";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

vi.mock("../fixtures/convex-tenant-world", async (original) => {
  const fixture = await original<typeof tenantWorld>();
  return {
    ...fixture,
    createConvexTenantWorld: () =>
      fixture.createConvexTenantWorld({}, { transactionLimits: true }),
  };
});

const ROWS = 50;
const IN_ROW = 20;
const STORED = 4_600;
const WAITING = 400;
const AT_ONCE = 500;

/** Rows of spots like A01, filled with four or five pallets each. */
async function largeBuilding() {
  const world = await createStockWorld();
  const { orgA: orgId, warehouseId, buildingId, userA } = world;
  const shared = { orgId, warehouseId };
  const stamps = {
    createdAt: 1,
    createdByUserId: userA,
    updatedAt: 1,
    updatedByUserId: userA,
  };
  const spots: {
    locationId: Id<"locations">;
    zoneId: Id<"storageZones">;
    floorId: Id<"storageFloors">;
    held: number;
  }[] = [];
  for (let from = 0; from < ROWS * IN_ROW; from += AT_ONCE)
    await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...zone } = (await ctx.db.get(
        world.places.A01.zoneId,
      ))!;
      for (let i = from; i < from + AT_ONCE && i < ROWS * IN_ROW; i++) {
        const rowName = `F1-R${Math.floor(i / IN_ROW)}`;
        const code = `${rowName}-${(i % IN_ROW) + 1}`;
        const locationId = await ctx.db.insert("locations", {
          ...shared,
          code,
          locationType: "FLOOR_BLOCK",
          status: "ACTIVE",
        });
        const zoneId = await ctx.db.insert("storageZones", {
          ...zone,
          locationId,
          code,
          label: code,
          rowName,
          qrValue: `ISAS:LOCATION:1:${locationId}`,
          planOrder: 10 + i,
        });
        spots.push({ locationId, zoneId, floorId: zone.floorId, held: 0 });
      }
    });
  for (let from = 0; from < STORED + WAITING; from += AT_ONCE)
    await world.t.run(async (ctx) => {
      for (let i = from; i < from + AT_ONCE && i < STORED + WAITING; i++) {
        const stored = i < STORED;
        const palletId = await ctx.db.insert("finishedGoodsPallets", {
          ...shared,
          productId: world.products.film,
          code: `P-${String(i + 1).padStart(6, "0")}`,
          quantity: 100,
          widthMm: 1_100,
          lengthMm: 1_000,
          heightMm: 1_000,
          arrivedAt: 1,
          status: stored ? "STORED" : "AWAITING_PLACEMENT",
          ...(stored
            ? { storedAt: 1 }
            : { waitingBuildingId: buildingId, packedAt: 1 }),
          ...stamps,
        });
        if (!stored) continue;
        const spot = spots[i % spots.length]!;
        const n = spot.held++;
        const at = `${spot.zoneId}-${n}`;
        const placementId = await ctx.db.insert("finishedGoodsPlacements", {
          ...shared,
          palletId,
          buildingId,
          floorId: spot.floorId,
          zoneId: spot.zoneId,
          locationId: spot.locationId,
          positionCode: at,
          qrValue: at,
          mode: "GEOMETRIC",
          slot: { c: n % 2, l: Math.floor(n / 2) },
          xMm: 100,
          yMm: 100,
          zMm: 0,
          widthMm: 1_100,
          depthMm: 1_000,
          heightMm: 1_000,
          rotation: 0,
          status: "STORED",
          ...stamps,
        });
        await ctx.db.patch(palletId, { placementId });
      }
    });
  // The first pallet that the app itself stores starts its summaries, and the
  // derived rows below are trusted from that generation on.
  const [first] = (await world.rows("finishedGoodsPallets")).filter(
    ({ status }) => status === "AWAITING_PLACEMENT",
  );
  expectWritten(
    await call(world, handling.putAway, {
      warehouseId,
      buildingId,
      requestId: "first",
      locationId: world.places.A01.id,
      palletIds: [first!._id],
      how: "PLACE",
    }),
  );
  const [summaries] = await world.rows("finishedGoodsSummaryReadiness");
  await world.t.run(async (ctx) => {
    await ctx.db.insert("storageZoneOccupancyReadiness", {
      ...shared,
      version: ZONE_OCCUPANCY_VERSION,
      ready: true,
      summaryGeneration: summaries?.generation ?? 0,
    });
  });
  for (let from = 0; from < spots.length; from += AT_ONCE)
    await world.t.run(async (ctx) => {
      for (const { zoneId, held } of spots.slice(from, from + AT_ONCE))
        await ctx.db.insert("storageZoneOccupancy", {
          ...shared,
          buildingId,
          zoneId,
          version: ZONE_OCCUPANCY_VERSION,
          complete: true,
          held,
          unmeasured: 0,
          buildingMismatch: false,
          storedFootprintAreaSqMm: 0,
          heldFootprintAreaSqMm: 0,
        });
    });
  const waiting = (await world.rows("finishedGoodsPallets")).filter(
    ({ status }) => status === "AWAITING_PLACEMENT",
  );
  return { world, spots, waiting };
}

it("reads one row while it is open, and ranks the building only when asked", async () => {
  const { world, spots, waiting } = await largeBuilding();
  const { warehouseId, buildingId } = world;
  const mine = waiting[0]!._id;
  const spot = spots[0]!.locationId;
  const live = { warehouseId, palletId: mine, spot };
  const before = await countedReads(world, storing.spotFor, live);
  // Within the limits of the real database, too.
  expectAllowed(await call(world, storing.spotFor, live));
  expectAllowed(
    await call(world, storing.suggest, { warehouseId, palletId: mine }),
  );
  const ranked = await countedReads(world, storing.suggest, {
    warehouseId,
    palletId: mine,
  });
  process.stdout.write(
    `spotFor ${before.total} ${JSON.stringify([...before.reads])}\n` +
      `suggest ${ranked.total} ${JSON.stringify([...ranked.reads])}\n`,
  );
  // Its own row only, and of the pallets the first that wait.
  expect(before.reads.get("storageZones")).toBeLessThanOrEqual(IN_ROW + 2);
  expect(before.reads.get("storageZoneOccupancy")).toBe(IN_ROW);
  expect(before.reads.get("finishedGoodsPallets")).toBeLessThanOrEqual(303);
  expect(before.total).toBeLessThan(500);

  // Another phone stores a pallet in another row: nothing that was read.
  const theirs = waiting.at(-1)!._id;
  const other = spots.at(-1)!;
  expectWritten(
    await call(world, handling.putAway, {
      warehouseId,
      buildingId,
      requestId: "elsewhere",
      locationId: other.locationId,
      palletIds: [theirs],
      how: "PLACE",
    }),
  );
  const after = await countedReads(world, storing.spotFor, live);
  expect([...after.ids].sort()).toEqual([...before.ids].sort());
  for (const id of [theirs, other.zoneId, other.locationId])
    expect(before.ids.has(id)).toBe(false);
}, 120_000);
