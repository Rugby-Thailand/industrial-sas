/**
 * Storing with a phone in a large building, with the limits of the real
 * database: what the live question reads, and what is asked once.
 */
import { expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { ZONE_OCCUPANCY_VERSION } from "../../convex/lib/zoneOccupancy";
import type { RowWays } from "../../convex/model/storageMap/palletWay";
import * as handling from "../../convex/stock/handling";
import * as settings from "../../convex/stock/settings";
import * as storing from "../../convex/stock/storing";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
import { countedReads } from "../fixtures/counted-reads";
import { insertPackJob } from "../fixtures/pack-jobs";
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
const USUAL = 4_600;
const WAITING = 400;
const AT_ONCE = 500;

/**
 * Rows of spots like A01, filled with four or five pallets each. `dense`: with
 * so many, in three stacks of four that are filled one after the other.
 */
async function largeBuilding(dense?: number) {
  const COUNT = dense ? 200 : ROWS * IN_ROW;
  const STORED = dense ? COUNT * dense : USUAL;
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
  for (let from = 0; from < COUNT; from += AT_ONCE)
    await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...zone } = (await ctx.db.get(
        world.places.A01.zoneId,
      ))!;
      for (let i = from; i < from + AT_ONCE && i < COUNT; i++) {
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
          ...(dense
            ? {
                ...{ widthMm: 3_900, maxStackHeightMm: 20_000 },
                load: { ...zone.load!, columns: 3, high: 4 },
              }
            : {}),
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
          slot: dense
            ? { c: Math.floor(n / 4), l: n % 4 }
            : { c: n % 2, l: Math.floor(n / 2) },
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
  await world.drawDoor();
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
  // The way to the spot comes along, and never the layout it follows from.
  for (const args of [
    { skip: Object.values(world.places).map(({ id }) => id) },
    { planOf: spot },
  ]) {
    const found = expectAllowed(
      await call(world, storing.suggest, {
        ...{ warehouseId, palletId: mine, ...args },
      }),
    );
    const { ways } = found as unknown as { ways: RowWays[] };
    expect(ways[0]!.places).toHaveLength(IN_ROW);
    expect(ways[0]!.places[0]!.beside).not.toBeNull();
    expect(JSON.stringify(found).length).toBeLessThan(10_000);
  }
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

/** Every pallet leaves sooner than the first one that waits. */
async function inTheWay(dense?: number) {
  const { world, spots, waiting } = await largeBuilding(dense);
  const { warehouseId, orgA: orgId } = world;
  const film = { productId: world.products.film, ordered: 1_000_000 };
  const soon = await insertPackJob(world, "FO-1", {
    ...{ ...film, deliveryOn: "2026-12-28" },
  });
  const later = await insertPackJob(world, "FO-2", {
    ...{ ...film, deliveryOn: "2026-12-30" },
  });
  const mine = waiting[0]!._id;
  // Not prepared, so what stands on a spot is read from its placements: that
  // is the most this can take.
  const [prepared] = await world.rows("storageZoneOccupancyReadiness");
  await world.t.run((ctx) => ctx.db.delete(prepared!._id));
  const pallets = await world.rows("finishedGoodsPallets");
  for (let from = 0; from < pallets.length; from += AT_ONCE)
    await world.t.run(async (ctx) => {
      for (const [i, { _id }] of pallets
        .slice(from, from + AT_ONCE)
        .entries()) {
        await ctx.db.patch(_id, { packedAt: 1, ofJob: true });
        await ctx.db.insert("stockPalletLines", {
          ...{ orgId, warehouseId, palletId: _id },
          ...{ jobId: _id === mine ? later : soon, no: from + i + 1 },
          ...{ pieces: 100, left: 0, here: true },
        });
      }
    });
  const rule = async (deep: "skip" | "must") =>
    expectWritten(
      await call(world, settings.save, {
        ...{ warehouseId, requestId: deep, set: { flow: { deep } } },
      }),
    );
  return { world, spots, mine, rule };
}

it("stays within the limits when every free spot is in somebody's way", async () => {
  const { world, spots, mine, rule } = await inTheWay();
  const { warehouseId, buildingId } = world;
  for (const deep of ["skip", "must"] as const) {
    await rule(deep);
    const args = {
      ...{ warehouseId, palletId: mine },
      // The few empty places of the world itself.
      skip: Object.values(world.places).map(({ id }) => id),
    };
    const found = expectAllowed(await call(world, storing.suggest, args));
    // It gives up after some hundred pallets, and says so where it is a must.
    if (deep === "skip")
      expect(found).toMatchObject({
        spot: { code: expect.stringMatching(/^F1-R/) },
        none: null,
      });
    else expect(found).toMatchObject({ spot: null, none: "NOT_FOUND" });
    const ranked = await countedReads(world, storing.suggest, args);
    process.stdout.write(
      `suggest, ${deep}: ${ranked.total} ${JSON.stringify([...ranked.reads])}\n`,
    );
    const live = {
      ...{ warehouseId, palletId: mine, spot: spots[0]!.locationId },
    };
    const answer = expectAllowed(await call(world, storing.spotFor, live));
    expect(answer).toMatchObject({
      spot:
        deep === "must"
          ? { refused: { code: "BLOCKS_SOONER" } }
          : { refused: null, blocks: 2 },
    });
    const look = await countedReads(world, storing.spotFor, live);
    expect(look.total).toBeLessThan(600);
  }
  expectWritten(
    await call(world, settings.save, {
      ...{ warehouseId, requestId: "off", set: { flow: { deep: "skip" } } },
    }),
  );
  expectWritten(
    await call(world, handling.putAway, {
      ...{ warehouseId, buildingId, requestId: "there" },
      ...{ locationId: spots[0]!.locationId, palletIds: [mine], how: "PLACE" },
    }),
  );
}, 180_000);

it("stays within them where ten and more pallets stand on a spot", async () => {
  const { world, mine, rule } = await inTheWay(10);
  for (const deep of ["skip", "must"] as const) {
    await rule(deep);
    const found = expectAllowed(
      await call(world, storing.suggest, {
        ...{ warehouseId: world.warehouseId, palletId: mine },
        skip: Object.values(world.places).map(({ id }) => id),
      }),
    );
    expect(found).toMatchObject(
      deep === "skip" ? { none: null } : { spot: null, none: "NOT_FOUND" },
    );
  }
}, 180_000);
