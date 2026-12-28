/** The most one change may do, with the limits of the real database. */
import { afterEach, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { sha256Hex } from "../../convex/lib/idempotency";
import { DRIVER_LIMITS } from "../../convex/model/stock/driver";
import { MAX_SHEETS } from "../../convex/model/stock/oldSheets";
import { MAX_JOBS } from "../../convex/model/stock/palletParts";
import { MAX_PLAN_JOBS, MAX_STOPS } from "../../convex/model/stock/truckPlan";
import * as arrivals from "../../convex/stock/arrivals";
import * as counts from "../../convex/stock/counts";
import * as dayChecks from "../../convex/stock/dayChecks";
import { MAX_ANSWER } from "../../convex/stock/dayChecksOffer";
import * as deliveries from "../../convex/stock/deliveries";
import * as driver from "../../convex/stock/driver";
import * as driverCodes from "../../convex/stock/driverCodes";
import * as fetching from "../../convex/stock/fetching";
import * as floor from "../../convex/stock/floor";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobsFromSheets from "../../convex/stock/jobsFromSheets";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as lots from "../../convex/stock/lots";
import * as moves from "../../convex/stock/moves";
import * as plans from "../../convex/stock/plans";
import { MAX_PLANS } from "../../convex/stock/plansReading";
import { MAX_PALLETS } from "../../convex/stock/shared";
import * as returns from "../../convex/stock/returns";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import { truckKey } from "../../convex/stock/shipmentsBooking";
import * as storing from "../../convex/stock/storing";
import * as transfers from "../../convex/stock/transfers";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
import { oldSheetsWorld } from "../fixtures/old-sheets";
import { insertPackJob } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  type StockWorld,
} from "../fixtures/stock-world";

vi.mock("../fixtures/convex-tenant-world", async (original) => {
  const fixture = await original<typeof tenantWorld>();
  return {
    ...fixture,
    createConvexTenantWorld: () =>
      fixture.createConvexTenantWorld({}, { transactionLimits: true }),
  };
});

/** The organisation's day, which is not UTC's for a part of the night. */
const isoDay = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

let requests = 0;
const ask = (world: StockWorld, fn: unknown, args: object = {}) =>
  call(world, fn, {
    warehouseId: world.warehouseId,
    requestId: `request-${++requests}`,
    ...args,
  });
const done = async (world: StockWorld, fn: unknown, args: object = {}) => {
  const answer = expectAllowed(await ask(world, fn, args));
  expect(answer).toMatchObject({ written: true });
  return answer as unknown as {
    readonly documentId: string;
    readonly historyId: Id<"stockHistory">;
    readonly dispatchId: Id<"stockDispatches">;
    readonly palletIds: Id<"finishedGoodsPallets">[];
  };
};

type PalletId = Id<"finishedGoodsPallets">;
const MOST = MAX_PALLETS;

afterEach(() => void vi.useRealTimers());
/** Minutes of one morning. */
const clock = (minute: number) =>
  Date.parse("2026-12-01T01:00:00Z") + minute * 60_000;

/** Each of these is packed for jobs of its own, which follow it. */
async function packForJobs(
  world: StockWorld,
  palletIds: readonly PalletId[],
  sharing = 1,
) {
  for (const [i, palletId] of palletIds.entries()) {
    const quantity = (await world.get(palletId))!.quantity;
    const pieces = quantity / sharing;
    const jobs: { jobId: Id<"stockPackJobs">; pieces: number }[] = [];
    for (let j = 0; j < sharing; j++) {
      const [first] = jobs;
      const jobId = await insertPackJob(world, `FO-${i}${j ? `-${j}` : ""}`, {
        productId: world.products.film,
        // Only jobs of one customer share a pallet.
        ...(first
          ? { customerId: (await world.get(first.jobId))!.customerId }
          : {}),
        ordered: pieces,
        perPallet: quantity,
        firstPackedAt: 1,
        lastNo: 1,
        here: pieces,
        palletsHere: 1,
      });
      jobs.push({ jobId, pieces });
      await world.t.run((ctx) =>
        ctx.db.insert("stockPalletLines", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          ...{ palletId, jobId, no: 1, pieces, left: 0, here: true },
        }),
      );
    }
    await world.t.run((ctx) =>
      ctx.db.patch(palletId, {
        packedAt: 1,
        ...(sharing > 1 ? { ofJob: true, jobs } : {}),
      }),
    );
  }
}
const jobsNow = async (world: StockWorld) =>
  (await world.rows("stockPackJobs")).map(({ here, left }) => ({
    here: here > 0,
    left: left > 0,
  }));

it("refuses more pieces than one change may hold", async () => {
  const world = await createStockWorld();
  for (let i = 0; i < MOST + 5; i++)
    await world.pallet({ at: ["SH1", i, 0], days: i });
  const lines = [
    { productId: world.products.film, unit: "PIECES", quantity: 500_000 },
  ];
  expect(
    expectAllowed(
      await ask(world, shipments.save, {
        buildingId: world.buildingId,
        to: { kind: "CUSTOMER", name: "Siam" },
        leavesOn: isoDay(1),
        lines,
        byHand: [],
        acceptShort: true,
      }),
    ),
  ).toMatchObject({ error: { code: "SHIPMENT_TOO_BIG", field: "lines" } });
});

it("receives, books, sends, takes in and holds as many pallets as one change may", async () => {
  const world = await createStockWorld();
  const productId = world.products.film;
  // The shelf is far too small for them; places are not what this is about.
  const packed: PalletId[] = [];
  for (let i = 0; i < MOST; i++)
    packed.push(await world.pallet({ at: ["SH1", i, 0], days: i }));
  await packForJobs(world, packed);
  const { documentId: shipmentId } = await done(world, shipments.save, {
    buildingId: world.buildingId,
    to: { kind: "BUILDING", buildingId: world.otherBuildingId, name: "" },
    leavesOn: isoDay(1),
    lines: [{ productId, unit: "PALLETS", quantity: MOST }],
    byHand: [],
  });
  for (const [fn, args] of [
    [shipments.list, { buildingId: world.buildingId }],
    [shipments.get, { shipmentId }],
  ] as const)
    expectAllowed(
      await call(world, fn, { warehouseId: world.warehouseId, ...args }),
    );
  await done(world, shipments.send, {
    shipmentId,
    palletIds: [],
    rest: "KEEP",
  });
  const [transfer] = await world.rows("stockTransfers");
  expect(transfer!.palletIds).toHaveLength(MOST);
  await done(world, transfers.arrive, {
    transferId: transfer!._id,
    palletIds: transfer!.palletIds,
    lost: false,
  });

  const { documentId: deliveryId } = await done(world, deliveries.save, {
    buildingId: world.buildingId,
    asked: false,
    supplierName: "Siam Film",
    expectedOn: isoDay(1),
    lines: [{ productId, quantity: MOST * 10 }],
  });
  await done(world, deliveries.receive, {
    deliveryId,
    lines: [{ productId, pieces: MOST * 10, piecesPerPallet: 10, lot: "FR-1" }],
  });
  const [lot] = await world.rows("stockLots");
  await done(world, lots.hold, {
    lotId: lot!._id,
    buildingId: world.buildingId,
    on: true,
    reason: "Wet",
  });
});

/** More spots like A01, each an area of its own. */
const spotsLikeA01 = (world: StockWorld, count: number) =>
  world.t.run(async (ctx) => {
    const { id, zoneId } = world.places.A01;
    const { _id: _a, _creationTime: _b, ...location } = (await ctx.db.get(id))!;
    const { _id: _c, _creationTime: _d, ...zone } = (await ctx.db.get(zoneId))!;
    const [first] = await ctx.db.query("storagePositions").collect();
    const { _id: _e, _creationTime: _f, ...position } = first!;
    const made: { locationId: Id<"locations">; zoneId: Id<"storageZones"> }[] =
      [];
    for (let i = 0; i < count; i++) {
      const code = `Z${i}`;
      const own = { code, label: code };
      const locationId = await ctx.db.insert("locations", {
        ...location,
        code,
      });
      const at = { ...own, locationId, xMm: i * 5_000, yMm: 9_000 };
      const newZone = await ctx.db.insert("storageZones", { ...zone, ...at });
      await ctx.db.insert("storagePositions", {
        ...position,
        ...at,
        zoneId: newZone,
      });
      made.push({ locationId, zoneId: newZone });
    }
    return made;
  });

/** Puts a pallet on spot number `i`, on the floor (0) or on another one. */
const standOn =
  (world: StockWorld, spots: Awaited<ReturnType<typeof spotsLikeA01>>) =>
  async (i: number, l: number, on?: PalletId) => {
    const id = await world.pallet({ at: ["A01", i, l], days: i });
    await world.t.run(async (ctx) => {
      const { placementId } = (await ctx.db.get(id))!;
      await ctx.db.patch(placementId!, {
        ...spots[i]!,
        slot: { c: 0, l },
        positionCode: `Z${i}-1-${l + 1}`,
        ...(on ? { supportPalletId: on } : {}),
      });
    });
    return id;
  };

/** Every pallet is of another lot. */
const ownLots = (world: StockWorld, pallets: readonly PalletId[]) =>
  world.t.run(async (ctx) => {
    for (const [i, id] of pallets.entries()) {
      const { orgId, warehouseId, productId } = (await ctx.db.get(id))!;
      const code = `L-${i}`;
      const lotId = await ctx.db.insert("stockLots", {
        ...{ orgId, warehouseId, productId, code, codeKey: code.toLowerCase() },
        ...{ receivedOn: isoDay(), createdAt: Date.now() },
        createdByUserId: world.userA,
        ...{ updatedAt: Date.now(), updatedByUserId: world.userA },
      });
      await ctx.db.patch(id, { lotId, lot: code });
    }
  });
/** What the book says about these lots since the truck left. */
const holdOwnLots = (
  world: StockWorld,
  historyId: Id<"stockHistory">,
  pallets: readonly PalletId[],
) =>
  world.t.run(async (ctx) => {
    const {
      _id: _was,
      _creationTime: _then,
      undoId: _undo,
      ...entry
    } = (await ctx.db.get(historyId))!;
    for (const id of pallets)
      await ctx.db.insert("stockHistory", {
        ...{ ...entry, kind: "HOLD", at: entry.at + 1, reason: "DAMAGED" },
        text: {
          key: "flows.lotHeld",
          values: { lot: (await ctx.db.get(id))!.lot!, pallets: 1 },
        },
      });
  });

it.each([
  ["a job", 1],
  ["as many jobs as share one", MAX_JOBS],
])(
  "fills one truck with as many, each for another customer and %s, and it comes back",
  async (_, sharing) => {
    const world = await createStockWorld();
    const { buildingId, warehouseId } = world;
    // Each stands on another one, at a spot of its own.
    const stand = standOn(world, await spotsLikeA01(world, MOST));
    const packed: PalletId[] = [];
    for (let i = 0; i < MOST; i++)
      packed.push(await stand(i, 1, await stand(i, 0)));
    await packForJobs(world, packed, sharing);
    // What waits in the building for the same customers is on the screen too.
    for (let i = 0; i < 20; i++) await world.pallet({ days: i });
    const read = async (fn: unknown, args: object) =>
      expectAllowed(
        await call(world, fn, { warehouseId, today: isoDay(), ...args }),
      );
    const { documentId: shipmentId } = await done(world, loads.put, {
      ...{
        buildingId,
        palletIds: packed,
        anyway: ["SAME_COLOUR", "OTHER_DAY"],
      },
    });
    const truck = { shipmentId };
    // Every sticker is read once more, and the last tap comes twice.
    await done(world, loads.put, {
      ...{ ...truck, buildingId, palletIds: packed, scanned: true },
    });
    expect(await read(loads.screen, { ...truck, buildingId })).toMatchObject({
      load: { status: "LOADING" },
    });
    await done(world, loads.leave, truck);
    expect(await world.rows("stockDispatches")).toHaveLength(MOST);
    expect(await jobsNow(world)).toEqual(
      Array.from({ length: MOST * sharing }, () => ({
        here: false,
        left: true,
      })),
    );
    for (const [fn, args] of [
      [loads.left, truck],
      [loads.open, {}],
      [shipments.sent, { buildingId }],
    ] as const)
      await read(fn, args);

    await done(world, loads.takeBack, truck);
    expect(await jobsNow(world)).toEqual(
      Array.from({ length: MOST * sharing }, () => ({
        here: true,
        left: false,
      })),
    );
    const onHold = { buildingId, palletIds: packed, reason: "DAMAGED" };
    await done(world, handling.hold, { ...onHold, on: true });
    expect(await read(loads.screen, { ...truck, buildingId })).toMatchObject({
      stopped: { length: MOST },
    });
    await done(world, handling.hold, { ...onHold, on: false });
    await ownLots(world, packed);
    const { historyId } = await done(world, loads.leave, truck);
    // Each lot is put on hold meanwhile, so all of them come back on hold.
    await holdOwnLots(world, historyId as Id<"stockHistory">, packed);
    await done(world, history.undo, { historyId });
    expect(await read(loads.screen, { ...truck, buildingId })).toMatchObject({
      stopped: { length: MOST },
    });
    await done(world, loads.takeOff, { ...truck, palletIds: packed });
    expect(await world.get(shipmentId as Id<"stockShipments">)).toMatchObject({
      status: "CANCELLED",
    });
  },
  60_000,
);

it.each([
  ["and all of these jobs are done with it", 0],
  ["and many more pallets of these jobs stay here", 9],
])(
  "plans the largest truck beside as many others, and it leaves %s",
  async (_, more) => {
    const world = await createStockWorld();
    const { buildingId, warehouseId } = world;
    const stand = standOn(world, await spotsLikeA01(world, MOST));
    const packed: PalletId[] = [];
    for (let i = 0; i < MOST; i++)
      packed.push(await stand(i, 1, await stand(i, 0)));
    // Each customer has the same number of jobs, and all of them share its
    // pallets.
    const each = MAX_PLAN_JOBS / MAX_STOPS;
    const stops: {
      customerId: Id<"customers">;
      jobs: { jobId: Id<"stockPackJobs">; pallets: number }[];
    }[] = [];
    const line = (palletId: PalletId, jobId: Id<"stockPackJobs">, no: number) =>
      world.t.run((ctx) =>
        ctx.db.insert("stockPalletLines", {
          ...{ orgId: world.orgA, warehouseId, palletId, jobId, no },
          ...{ pieces: 30, left: 0, here: true },
        }),
      );
    for (let i = 0; i < MAX_STOPS; i++) {
      const own = packed.filter((_, at) => at % MAX_STOPS === i);
      const jobIds: Id<"stockPackJobs">[] = [];
      let customerId: Id<"customers"> | undefined;
      for (let j = 0; j < each; j++) {
        const pallets = own.length + more;
        const jobId = await insertPackJob(world, `FO-${i}-${j}`, {
          productId: world.products.film,
          ...(customerId ? { customerId } : {}),
          ...{ ordered: 30 * pallets, perPallet: 30, firstPackedAt: 1 },
          ...{ lastNo: pallets, here: 30 * pallets, palletsHere: pallets },
          deliveryOn: isoDay(),
        });
        ({ customerId } = (await world.get(jobId))!);
        jobIds.push(jobId);
        for (const [at, palletId] of own.entries())
          await line(palletId, jobId, at + 1);
        for (let k = 0; k < more; k++) {
          const palletId = await world.pallet({ pieces: 30, days: k });
          await world.t.run((ctx) => ctx.db.patch(palletId, { packedAt: 1 }));
          await line(palletId, jobId, own.length + k + 1);
        }
      }
      for (const palletId of own)
        await world.t.run((ctx) =>
          ctx.db.patch(palletId, {
            ...{ packedAt: 1, ofJob: true, quantity: 30 * each },
            jobs: jobIds.map((jobId) => ({ jobId, pieces: 30 })),
          }),
        );
      stops.push({
        customerId: customerId!,
        jobs: jobIds.map((jobId) => ({ jobId, pallets: own.length })),
      });
    }
    await done(world, settings.save, {
      set: { flow: { plan: "must", order: "must" } },
    });
    for (let i = 1; i < MAX_PLANS; i++) {
      const jobId = await insertPackJob(world, `OTHER-${i}`);
      const { customerId } = (await world.get(jobId))!;
      await done(world, plans.save, {
        ...{ buildingId, set: { stops: [{ customerId, jobs: [{ jobId }] }] } },
      });
    }
    const read = async (fn: unknown, args: object = {}) =>
      expectAllowed(
        await call(world, fn, { warehouseId, today: isoDay(), ...args }),
      );
    const { documentId: shipmentId } = await done(world, plans.save, {
      ...{ buildingId, set: { stops } },
    });
    const truck = { shipmentId };
    expect(await read(plans.screen, truck)).toMatchObject({
      truck: { pallets: MOST },
      trucks: { length: MAX_PLANS },
    });
    expect(
      expectAllowed(
        await ask(world, plans.save, { buildingId, set: { stops } }),
      ),
    ).toMatchObject({ error: { code: "TOO_MANY_PLANS" } });
    await read(plans.jobs);
    const rev = (await world.get(shipmentId as Id<"stockShipments">))!
      .updatedAt;
    await done(world, plans.save, {
      ...{ ...truck, buildingId, rev, set: { stops: [...stops].reverse() } },
    });
    await done(world, loads.put, { ...truck, buildingId, palletIds: packed });
    expect(await read(loads.screen, { ...truck, buildingId })).toMatchObject({
      ...{ plan: { pallets: MOST, on: MOST }, stopped: [] },
    });
    await read(loads.open);
    await done(world, loads.leave, truck);
    expect(await world.rows("stockDispatches")).toHaveLength(MAX_STOPS);
    await done(world, loads.takeBack, truck);
    expect(await read(loads.screen, { ...truck, buildingId })).toMatchObject({
      ...{ plan: { pallets: MOST, on: MOST }, stopped: [] },
    });
    // The same truck, put on and sent with one yes to what its driver said.
    await done(world, loads.takeOff, { ...truck, palletIds: packed });
    await done(world, dayChecks.saveSettings, { set: { driver: true } });
    const { secret, codeId } = await codeAtTheDoor(
      world,
      shipmentId as Id<"stockShipments">,
    );
    const pallets = await Promise.all(
      packed.map(async (id) => (await world.get(id))!.code),
    );
    // As many trucks as may have one wait with a code of their own, and every
    // driver says that these pallets are on theirs.
    const codes = await codesOnTrucks(world, {
      except: shipmentId as Id<"stockShipments">,
      note: { palletIds: packed, numbers: pallets },
    });
    // The page at the door reads as many of those notes as it can, and that of
    // its own truck in any case.
    const last = (await world.rows("stockDriverCodes")).at(-1)!.shipmentId!;
    const page = async (own?: object) =>
      (await read(driverCodes.open, { buildingId, ...own })) as unknown as {
        codes: { truckId: string; note: object | null }[];
      };
    const noted = (await page({ shipmentId: last })).codes.filter(
      ({ note }) => note,
    );
    expect([noted.length, noted.at(-1)!.truckId]).toEqual([8, last]);
    expect((await page()).codes).toHaveLength(DRIVER_LIMITS.ofWarehouse);
    expect(
      await call(world, driver.say, { code: secret, pallets, rev: 0 }),
    ).toEqual({ said: true, rev: 1 });
    await done(world, driverCodes.yes, {
      ...{ codeId, rev: 1, truck: await truckKey([]) },
    });
    // The other trucks are still here, and their drivers have to say it again.
    const left = await world.rows("stockDriverCodes");
    expect([left.length, codes]).toEqual([
      codes,
      DRIVER_LIMITS.ofWarehouse - 1,
    ]);
    expect(left.filter(({ note, rev }) => note || rev !== 1)).toEqual([]);
    await done(world, loads.takeBack, truck);
    // All of the jobs move, while their pallets are on the truck.
    for (const { jobs } of stops)
      for (const { jobId } of jobs)
        await world.t.run((ctx) =>
          ctx.db.patch(jobId, { deliveryOn: isoDay(9) }),
        );
    const { historyId } = await done(world, loads.leave, truck);
    await done(world, history.undo, { historyId });
    expect(await read(loads.screen, { ...truck, buildingId })).toMatchObject({
      ...{ plan: { pallets: 0 }, stopped: { length: MOST } },
    });
    await done(world, loads.takeOff, { ...truck, palletIds: packed });
  },
  120_000,
);

it.each([
  ["as it is now", false],
  ["from before its lines kept their times", true],
])(
  "knows when a job of 250 pallets was packed and left, %s",
  async (_, old) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock(0));
    const world = await createStockWorld();
    const { buildingId, warehouseId, products } = world;
    const jobId = await insertPackJob(world, "FO-1", {
      ...{ productId: products.film, ordered: 100_000, perPallet: 100 },
      ...{ here: 25_000, palletsHere: 250, lastNo: 250, firstPackedAt: 1 },
    });
    const packed: PalletId[] = [];
    for (let i = 0; i < 250; i++) {
      const palletId = await world.pallet({ pieces: 100, days: i });
      packed.push(palletId);
      await world.t.run(async (ctx) => {
        await ctx.db.patch(palletId, { packedAt: i + 1, ofJob: true });
        await ctx.db.insert("stockPalletLines", {
          ...{ orgId: world.orgA, warehouseId, palletId, jobId, no: i + 1 },
          ...{ pieces: 100, left: 0, here: true },
          ...(old ? {} : { packedAt: i + 1 }),
        });
      });
    }
    // Four full trucks leave, and the last of them comes back.
    const trucks: { shipmentId: string }[] = [];
    for (let i = 0; i < 4; i++) {
      const { documentId } = await done(world, loads.put, {
        ...{ buildingId, anyway: ["SAME_COLOUR", "OTHER_DAY"] },
        palletIds: packed.slice(i * MOST, (i + 1) * MOST),
      });
      trucks.push({ shipmentId: documentId as string });
      vi.setSystemTime(clock(i + 1));
      await done(world, loads.leave, trucks[i]!);
    }
    if (old)
      await world.t.run(async (ctx) => {
        for (const { _id } of await ctx.db.query("stockPalletLines").collect())
          await ctx.db.patch(_id, { leftAt: undefined, packedAt: undefined });
      });
    const job = async () => (await world.get(jobId))!;
    expect(await job()).toMatchObject({ lastLeftAt: clock(4) });
    await done(world, loads.takeBack, trucks[3]!);
    expect(await job()).toMatchObject({
      ...{ left: 15_000, firstPackedAt: 1, lastLeftAt: clock(3) },
    });
    // All that left comes back, and then what was packed first is lost.
    for (const i of [0, 1, 2]) await done(world, loads.takeBack, trucks[i]!);
    expect(await job()).not.toHaveProperty("lastLeftAt");
    await done(world, loads.takeOff, {
      ...trucks[0]!,
      palletIds: packed.slice(0, MOST),
    });
    await done(world, handling.takeOut, {
      ...{ buildingId, palletIds: packed.slice(0, MOST), reason: "LOST" },
    });
    expect(await job()).toMatchObject({ here: 20_000, firstPackedAt: 51 });
  },
  120_000,
);

it("finds the first time of a job among more undone pallets than one change looks at", async () => {
  const world = await createStockWorld();
  const { buildingId, warehouseId, products } = world;
  const jobId = await insertPackJob(world, "FO-1", {
    ...{ productId: products.film, ordered: 100_000, perPallet: 100 },
    ...{ here: 200, palletsHere: 2, lastNo: 1_102, firstPackedAt: 1 },
  });
  const pallets = [
    await world.pallet({ pieces: 100 }),
    await world.pallet({ pieces: 100 }),
    await world.pallet({ pieces: 100 }),
  ] as const;
  const line = (palletId: PalletId, no: number, here: boolean) =>
    world.t.run(async (ctx) => {
      await ctx.db.patch(palletId, { packedAt: no, ofJob: true });
      await ctx.db.insert("stockPalletLines", {
        ...{ orgId: world.orgA, warehouseId, palletId, jobId, no },
        ...{ pieces: here ? 100 : 0, left: 0, here },
      });
    });
  await line(pallets[0], 1, true);
  // So many were undone after it, and then comes the one that stays.
  for (let no = 2; no < 1_102; no++) await line(pallets[1], no, false);
  await line(pallets[2], 1_102, true);
  await done(world, handling.takeOut, {
    ...{ buildingId, palletIds: [pallets[0]], reason: "LOST" },
  });
  expect(await world.get(jobId)).toMatchObject({
    ...{ here: 100, firstPackedAt: 1_102 },
  });
}, 60_000);

it("finds the first time of each job, however many lost pallets the others have", async () => {
  const world = await createStockWorld();
  const { buildingId, warehouseId, orgA } = world;
  const packed: PalletId[] = [];
  for (let i = 0; i < MOST; i++) packed.push(await world.pallet({ days: i }));
  await packForJobs(world, packed, MAX_JOBS);
  const [lost, next] = [
    await world.pallet({ pieces: 100 }),
    await world.pallet({ pieces: 100 }),
  ];
  await world.t.run(async (ctx) => {
    for (const { _id } of await ctx.db.query("stockPalletLines").collect())
      await ctx.db.patch(_id, { packedAt: 1 });
    for (const { _id: jobId, here } of await ctx.db
      .query("stockPackJobs")
      .collect()) {
      const line = { orgId: orgA, warehouseId, jobId, left: 0 };
      // More of these than one change reads, over all of its jobs.
      for (let no = 2; no < 8; no++)
        await ctx.db.insert("stockPalletLines", {
          ...{ ...line, palletId: lost, no, pieces: 0, here: false },
        });
      await ctx.db.insert("stockPalletLines", {
        ...{ ...line, palletId: next, no: 9, pieces: 10, here: true },
        packedAt: 777,
      });
      await ctx.db.patch(jobId, { lastNo: 9, here: here + 10, palletsHere: 2 });
    }
  });
  await done(world, handling.takeOut, {
    ...{ buildingId, palletIds: packed, reason: "LOST" },
  });
  const times = (await world.rows("stockPackJobs")).map(
    ({ firstPackedAt }) => firstPackedAt,
  );
  expect(times).toHaveLength(MOST * MAX_JOBS);
  expect(new Set(times)).toEqual(new Set([777]));
}, 60_000);

it("gives a job with more than 1,000 pallets another customer, also with one that shares some", async () => {
  const world = await createStockWorld();
  const { warehouseId, products, orgA } = world;
  const job = (number: string, more: object = {}) =>
    insertPackJob(world, number, { productId: products.film, ...more });
  const large = await job("FO-1", { ordered: 200_000, lastNo: 1_001 });
  const { customerId } = (await world.get(large))!;
  const small = await job("FO-2", { customerId, lastNo: 1_001 });
  const { customerId: right } = (await world.get(await job("FO-3")))!;
  const palletId = await world.pallet({ pieces: 100 });
  const line = { orgId: orgA, warehouseId, left: 0, pieces: 50, here: true };
  await world.t.run(async (ctx) => {
    await ctx.db.patch(palletId, {
      ofJob: true,
      jobs: [large, small].map((jobId) => ({ jobId, pieces: 50 })),
    });
    for (let no = 1; no <= 1_001; no++)
      await ctx.db.insert("stockPalletLines", {
        ...{ ...line, palletId, jobId: large, no },
      });
  });
  const change = async (more: object = {}) =>
    ask(world, jobs.change, {
      ...{ jobId: large, customerId: right, ...more },
      rev: (await world.get(large))!.updatedAt,
    });
  expect(await change()).toMatchObject({ value: { written: true } });
  expect((await world.get(large))!.customerId).toBe(right);
  // As many as that on shared pallets are too many to look at.
  await world.t.run(async (ctx) => {
    await ctx.db.patch(large, { customerId });
    for (const { _id } of await ctx.db.query("stockPalletLines").collect())
      await ctx.db.patch(_id, { shares: true });
  });
  expect(await change({ together: [small] })).toMatchObject({
    value: { written: false, error: { code: "JOBS_SHARE_TOO_MUCH" } },
  });
}, 60_000);

it("takes a truck back of which every job had a part on an earlier one", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock(0));
  const world = await createStockWorld();
  const stand = standOn(world, await spotsLikeA01(world, MOST));
  const packed: PalletId[] = [];
  for (let i = 0; i < MOST; i++) packed.push(await stand(i, 0));
  await packForJobs(world, packed, MAX_JOBS);
  const { buildingId } = world;
  const anyway = ["SAME_COLOUR", "OTHER_DAY"];
  // A piece of the first job of each pallet goes, then of the second...
  for (let j = 0; j < MAX_JOBS; j++) {
    let truck = {};
    for (const palletId of packed) {
      const { jobId } = (await world.get(palletId))!.jobs![j]!;
      const { documentId } = await done(world, loads.put, {
        ...{ ...truck, buildingId, anyway, pieces: 1, jobId },
        palletIds: [palletId],
      });
      truck = { shipmentId: documentId };
    }
    vi.setSystemTime(clock(j + 1));
    await done(world, loads.leave, truck);
  }
  const times = async () =>
    (await world.rows("stockPackJobs")).map(({ lastLeftAt }) => lastLeftAt);
  const before = await times();
  expect(new Set(before).size).toBe(MAX_JOBS);
  vi.setSystemTime(clock(MAX_JOBS + 1));
  // And then all that is left of them.
  const { documentId: shipmentId } = await done(world, loads.put, {
    ...{ buildingId, palletIds: packed, anyway },
  });
  await done(world, loads.leave, { shipmentId });
  expect(await times()).not.toEqual(before);
  await done(world, loads.takeBack, { shipmentId });
  expect(await jobsNow(world)).toEqual(
    before.map(() => ({ here: true, left: true })),
  );
  expect(await times()).toEqual(before);
}, 120_000);

it("sends as many pallets of as many jobs to a customer, and takes the truck back", async () => {
  const world = await createStockWorld();
  // Each comes from another spot, and has to go back to it.
  const stand = standOn(world, await spotsLikeA01(world, MOST));
  const packed: PalletId[] = [];
  for (let i = 0; i < MOST; i++) packed.push(await stand(i, 0));
  await packForJobs(world, packed);
  const { documentId: shipmentId } = await done(world, shipments.save, {
    buildingId: world.buildingId,
    to: { kind: "CUSTOMER", name: "Siam" },
    leavesOn: isoDay(1),
    lines: [],
    byHand: packed,
  });
  const sent = await done(world, shipments.send, {
    shipmentId,
    palletIds: [],
    rest: "KEEP",
  });
  const every = (job: object) => packed.map(() => job);
  const states = async () =>
    (await world.rows("stockPackJobs")).map((job) => job.closedBecause);
  expect(await jobsNow(world)).toEqual(every({ here: false, left: true }));
  expect(await states()).toEqual(packed.map(() => "ALL_LEFT"));
  await done(world, history.undo, { historyId: sent.historyId });
  expect(await jobsNow(world)).toEqual(every({ here: true, left: false }));
  expect(await states()).toEqual(packed.map(() => undefined));

  // They come back on hold with their lots, so the shipment goes without them.
  await ownLots(world, packed);
  const again = await done(world, shipments.send, {
    ...{ shipmentId, palletIds: [], rest: "KEEP" },
  });
  const { historyId } = again as { historyId: Id<"stockHistory"> };
  await holdOwnLots(world, historyId, packed);
  await done(world, history.undo, { historyId });
  for (const pallet of await world.rows("finishedGoodsPallets")) {
    expect(pallet).toMatchObject({ holdReason: "DAMAGED", status: "STORED" });
    expect(pallet).not.toHaveProperty("shipmentId");
  }
}, 60_000);

it("says what arrived of as many pallets of four jobs each, and takes that back", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock(0));
  const world = await createStockWorld();
  const stand = standOn(world, await spotsLikeA01(world, MOST));
  const packed: PalletId[] = [];
  for (let i = 0; i < MOST; i++) packed.push(await stand(i, 0));
  await packForJobs(world, packed, MAX_JOBS);
  const { version } = expectAllowed(
    await call(world, settings.get, { warehouseId: world.warehouseId }),
  ) as unknown as { version: number };
  await done(world, settings.save, {
    ...{ expectedVersion: version, set: { flow: { arrive: "must" } } },
  });
  /** All of them for one customer, as one sending. */
  const leave = async () => {
    const { documentId: shipmentId } = await done(world, shipments.save, {
      buildingId: world.buildingId,
      to: { kind: "CUSTOMER", name: "Siam" },
      ...{ leavesOn: "2026-12-02", lines: [], byHand: packed },
    });
    const { dispatchId } = await done(world, shipments.send, {
      ...{ shipmentId, palletIds: [], rest: "KEEP" },
    });
    return dispatchId;
  };
  const dispatchId = await leave();
  const gone = await jobsNow(world);
  expect(gone).toHaveLength(MOST * MAX_JOBS);
  expect(gone.every(({ left }) => left)).toBe(true);

  // Every pallet comes back, with all that is on it.
  vi.setSystemTime(clock(1));
  const say = (notAll: readonly object[]) =>
    done(world, arrivals.confirm, { dispatchId, notAll });
  await say(
    packed.map((palletId) => ({ palletId, arrived: 0, back: "DAMAGED" })),
  );
  expect((await jobsNow(world)).every(({ here, left }) => here && !left)).toBe(
    true,
  );
  await done(world, arrivals.takeBack, { dispatchId });
  expect(await jobsNow(world)).toEqual(gone);

  // Of every pallet some of each job is missing, or a part comes back.
  const sent = (await world.get(dispatchId))!.pallets;
  const some = (back: object) =>
    sent.map(({ palletId, jobs }) => ({
      ...{ palletId, arrived: MAX_JOBS, ...back },
      jobs: jobs!.map(({ jobId }) => ({ jobId, pieces: 1 })),
    }));
  vi.setSystemTime(clock(2));
  await say(some({}));
  const short = await world.rows("stockPackJobs");
  expect(
    short.every(({ left, status }) => left === 1 && status === "OPEN"),
  ).toBe(true);
  await done(world, arrivals.takeBack, { dispatchId });
  vi.setSystemTime(clock(3));
  await say(some({ back: "TOO_MANY" }));
  expect(await world.rows("finishedGoodsPallets")).toHaveLength(2 * MOST);
  await done(world, arrivals.takeBack, { dispatchId });
  expect(await jobsNow(world)).toEqual(gone);

  // All of it arrived, and all of it comes back weeks later.
  await say([]);
  vi.setSystemTime(clock(4) + 20 * DAY);
  const answer = await done(world, returns.comeBack, {
    ...{ dispatchId, reason: "WRONG_PRODUCT", hold: true },
    lines: sent.map(({ palletId, pieces }) => ({ palletId, pieces })),
  });
  expect(answer.palletIds).toEqual(sent.map(({ palletId }) => palletId));
  expect(await jobsNow(world)).toEqual(gone);
  await done(world, history.undo, { historyId: answer.historyId });
  expect(await jobsNow(world)).toEqual(gone);
}, 120_000);

it("moves, counts and takes out as many that all stand somewhere else", async () => {
  const world = await createStockWorld();
  const { buildingId } = world;
  const spots = await spotsLikeA01(world, 2 * MOST);
  const stand = standOn(world, spots);
  // Every spot has a pallet that stays. Half of them carry one that goes.
  const below: PalletId[] = [];
  for (let i = 0; i < 2 * MOST; i++) below.push(await stand(i, 0));
  const palletIds: PalletId[] = [];
  for (let i = 0; i < MOST; i++) palletIds.push(await stand(i, 1, below[i]));
  await packForJobs(world, palletIds);
  const at = { buildingId };
  const to = (from: number) => ({
    ...at,
    moves: palletIds.map((palletId, i) => ({
      palletId,
      locationId: spots[from + i]!.locationId,
    })),
  });
  await done(world, moves.plan, to(MOST));
  await done(world, moves.cancel, { ...at, palletIds });
  await done(world, moves.plan, to(MOST));
  await done(world, moves.arrive, { ...at, palletIds, scanned: "MANUAL" });
  await done(world, moves.plan, to(0));
  await done(world, moves.pickUp, { ...at, palletIds });
  await done(world, moves.putBack, { ...at, palletIds });
  await done(world, counts.start, {
    ...at,
    scope: { kind: "BUILDING" },
    locationIds: spots.slice(MOST).map(({ locationId }) => locationId),
    blind: false,
    still: false,
  });
  const takeOut = { ...at, palletIds, reason: "DAMAGED" };
  const out = await done(world, handling.takeOut, takeOut);
  const every = (job: object) => palletIds.map(() => job);
  expect(await jobsNow(world)).toEqual(every({ here: false, left: false }));
  await done(world, history.undo, { historyId: out.historyId });
  expect(await jobsNow(world)).toEqual(every({ here: true, left: false }));
  // Out while they are on their way: both spots become free.
  await done(world, moves.plan, to(0));
  const again = await done(world, handling.takeOut, takeOut);
  await done(world, history.undo, { historyId: again.historyId });
  expect(
    (await world.rows("finishedGoodsPallets")).map(({ status }) => status),
  ).toEqual([...below, ...palletIds].map(() => "STORED"));
}, 60_000);

it("lets as many arrive under what is planned for as many high stacks", async () => {
  const world = await createStockWorld();
  const targets = await spotsLikeA01(world, MOST);
  const sources = await spotsLikeA01(world, 5);
  const load = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000, rows: 1 };
  await world.t.run(async (ctx) => {
    for (const { zoneId } of targets)
      await ctx.db.patch(zoneId, { load: { ...load, columns: 1, high: 5 } });
    for (const { zoneId } of sources)
      await ctx.db.patch(zoneId, {
        use: "SHELF",
        widthMm: 13_000,
        load: { ...load, columns: 10, high: 5 },
      });
  });
  // Five pallets are planned for each stack.
  for (const [i, source] of sources.entries()) {
    const plans: { palletId: PalletId; locationId: Id<"locations"> }[] = [];
    for (let n = 0; n < MOST; n++) {
      const palletId = await world.pallet({
        at: ["SH1", n % 10, Math.floor(n / 10)],
      });
      await world.t.run(async (ctx) =>
        ctx.db.patch((await ctx.db.get(palletId))!.placementId!, source),
      );
      const { locationId } = targets[10 * i + (n % 10)]!;
      plans.push({ palletId, locationId });
    }
    await done(world, moves.plan, {
      buildingId: world.buildingId,
      moves: plans,
    });
  }
  // The second of each comes first, so its whole stack is another one.
  const second = (await world.rows("finishedGoodsPlacements")).flatMap((row) =>
    row.status === "RESERVED" && "slot" in row && row.slot?.l === 1
      ? [row.palletId]
      : [],
  );
  expect(second).toHaveLength(MOST);
  await done(world, moves.arrive, {
    buildingId: world.buildingId,
    palletIds: second,
  });
}, 30_000);

it.each([
  ["trucks of other customers", false],
  ["trucks of the one customer whose goods left", true],
])(
  "answers the evening question for as much as it offers, with codes on %s",
  async (_, same) => {
    const world = await createStockWorld();
    const palletIds: PalletId[] = [];
    for (let i = 0; i < MAX_ANSWER + 1; i++)
      palletIds.push(await world.pallet());
    await packForJobs(world, palletIds);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${isoDay()}T18:00:00+07:00`));
    const one = await world.t.run(async (ctx) => {
      const jobs = await ctx.db.query("stockPackJobs").collect();
      const { customerId } = jobs[0]!;
      for (const job of jobs)
        await ctx.db.patch(job._id, {
          ...(same ? { customerId } : {}),
          deliveryOn: isoDay(),
        });
      return customerId;
    });
    const { buildingId, warehouseId } = world;
    const asked = expectAllowed(
      await call(world, dayChecks.question, {
        ...{ warehouseId, buildingId, at: "x" },
      }),
    ) as unknown as {
      readonly more: boolean;
      readonly customers: readonly { readonly palletIds: PalletId[] }[];
    };
    const offered = asked.customers.flatMap((row) => row.palletIds);
    expect([offered.length, asked.more]).toEqual([MAX_ANSWER, true]);
    // Planned trucks wait, each with a code at the door.
    await done(world, dayChecks.saveSettings, { set: { driver: true } });
    await done(world, settings.save, { set: { flow: { plan: "skip" } } });
    for (let i = 1; i < DRIVER_LIMITS.ofWarehouse; i++) {
      const jobId = await insertPackJob(
        world,
        `PLANNED-${i}`,
        same ? { customerId: one } : {},
      );
      const { customerId } = (await world.get(jobId))!;
      await done(world, plans.save, {
        ...{ buildingId, set: { stops: [{ customerId, jobs: [{ jobId }] }] } },
      });
    }
    const codes = await codesOnTrucks(world);
    expect(codes).toBe(DRIVER_LIMITS.ofWarehouse - 1);
    await done(world, dayChecks.answer, {
      ...{ buildingId, day: isoDay(), truckIds: [], palletIds: offered },
    });
    expect(await world.rows("stockDriverCodes")).toHaveLength(codes);
    // The one that did not fit is asked again.
    expect(await world.rows("stockDayChecks")).toEqual([]);
    vi.useRealTimers();
  },
  120_000,
);

/** Codes on as many other planned trucks as may have one. Says how many. */
async function codesOnTrucks(
  world: StockWorld,
  {
    except,
    note,
  }: {
    readonly except?: Id<"stockShipments">;
    readonly note?: Doc<"stockDriverCodes">["note"];
  } = {},
): Promise<number> {
  const trucks = (await world.rows("stockShipments"))
    .filter(({ stops, status }) => stops && status === "PLANNED")
    .filter(({ _id }) => _id !== except)
    .slice(0, DRIVER_LIMITS.ofWarehouse - 1);
  for (const { _id } of trucks) {
    const codeId = await codeRow(world, _id);
    if (note) await world.t.run((ctx) => ctx.db.patch(codeId, { note }));
  }
  return trucks.length;
}

const codeRow = (world: StockWorld, shipmentId?: Id<"stockShipments">) =>
  world.t.run(async (ctx) => {
    const { orgA: orgId, warehouseId, buildingId, userA } = world;
    const truck = shipmentId && (await ctx.db.get(shipmentId));
    return ctx.db.insert("stockDriverCodes", {
      ...{ orgId, warehouseId, buildingId, day: isoDay() },
      ...(truck ? { shipmentId, leavesOn: truck.leavesOn } : {}),
      ...{ createdAt: Date.now(), createdByUserId: userA, rev: 0 },
    });
  });

/** A code that is open, as `driverCodes.make` leaves it. */
async function codeAtTheDoor(
  world: StockWorld,
  shipmentId?: Id<"stockShipments">,
) {
  const secret = "A".repeat(43);
  const codeId = await codeRow(world, shipmentId);
  await world.t.run(async (ctx) => {
    await ctx.db.insert("stockDriverRoutes", {
      codeHash: await sha256Hex(secret),
      ownerOrganizationId: world.orgA,
      codeId,
    });
  });
  return { secret, codeId };
}

it.each([
  ["a job", 1],
  ["as many jobs as share one", MAX_JOBS],
])(
  "loads and sends in one go what a driver said, each for another customer and %s",
  async (_, sharing) => {
    const world = await createStockWorld();
    const stand = standOn(world, await spotsLikeA01(world, MOST));
    const packed: PalletId[] = [];
    for (let i = 0; i < MOST; i++)
      packed.push(await stand(i, 1, await stand(i, 0)));
    // The page lists more than one truck takes, each with its spot.
    const more: PalletId[] = [];
    for (let i = MOST; i < DRIVER_LIMITS.listed + 1; i++)
      more.push(await world.pallet());
    await packForJobs(world, packed, sharing);
    await packForJobs(world, more);
    await done(world, dayChecks.saveSettings, { set: { driver: true } });
    await world.t.run(async (ctx) => {
      for (const job of await ctx.db.query("stockPackJobs").collect())
        await ctx.db.patch(job._id, { deliveryOn: isoDay() });
    });
    const { secret, codeId } = await codeAtTheDoor(world);
    const seen = (await call(world, driver.look, { code: secret })) as {
      more: boolean;
      customers: { pallets: { number: string }[] }[];
    };
    expect(seen.customers.flatMap(({ pallets }) => pallets)).toHaveLength(
      // Of so many jobs only the first are looked at, and the page says so.
      sharing > 1 ? MOST : DRIVER_LIMITS.listed,
    );
    expect(seen.more).toBe(true);
    // The dearest ones, whatever the list begins with.
    const pallets = await Promise.all(
      packed.map(async (id) => (await world.get(id))!.code),
    );
    expect(
      await call(world, driver.say, { code: secret, pallets, rev: 0 }),
    ).toEqual({ said: true, rev: 1 });
    await done(world, driverCodes.yes, {
      ...{ codeId, rev: 1, truck: await truckKey([]) },
      anyway: ["SAME_COLOUR"],
    });
    expect(await world.rows("stockDispatches")).toHaveLength(MOST);
    expect(await world.rows("stockDriverCodes")).toEqual([]);
  },
  120_000,
);

it("shows a driver a full truck of as many jobs whose pallets are all below others", async () => {
  const world = await createStockWorld();
  const { buildingId, products } = world;
  // One of each job goes, which fills the largest truck.
  const [jobs, perJob, pieces] = [48, 12, 120];
  const stand = standOn(world, await spotsLikeA01(world, jobs * perJob));
  const stops = new Map<Id<"customers">, Id<"stockPackJobs">[]>();
  let customerId: Id<"customers"> | undefined;
  for (let j = 0; j < jobs; j++) {
    const jobId: Id<"stockPackJobs"> = await insertPackJob(world, `FO-${j}`, {
      ...{ productId: products.film, perPallet: pieces, firstPackedAt: 1 },
      ...{ ordered: pieces * perJob, here: pieces * perJob, lastNo: perJob },
      ...{ palletsHere: perJob, deliveryOn: isoDay() },
      ...(j % Math.ceil(jobs / MAX_STOPS) && customerId ? { customerId } : {}),
    });
    customerId = (await world.get(jobId))!.customerId;
    stops.set(customerId, [...(stops.get(customerId) ?? []), jobId]);
    for (let no = 1; no <= perJob; no++) {
      const i = j * perJob + no - 1;
      const palletId = await stand(i, 0);
      await stand(i, 2, await stand(i, 1, palletId));
      await world.t.run(async (ctx) => {
        const { orgA: orgId, warehouseId } = world;
        await ctx.db.patch(palletId, { packedAt: 1, quantity: pieces });
        await ctx.db.insert("stockPalletLines", {
          ...{ orgId, warehouseId, palletId, jobId, no, pieces },
          ...{ left: 0, here: true },
        });
      });
    }
  }
  await done(world, dayChecks.saveSettings, { set: { driver: true } });
  await done(world, settings.save, { set: { flow: { plan: "skip" } } });
  const plan = await done(world, plans.save, {
    buildingId,
    set: {
      stops: [...stops].map(([customerId, ids]) => ({
        customerId,
        jobs: ids.map((jobId) => ({ jobId, pallets: 1 })),
      })),
    },
  });
  const { secret } = await codeAtTheDoor(
    world,
    plan.documentId as Id<"stockShipments">,
  );
  const seen = (await call(world, driver.look, { code: secret })) as {
    more: boolean;
    customers: { goes: number; pallets: { number: string }[] }[];
  };
  const listed = seen.customers.flatMap(({ pallets }) => pallets);
  expect([seen.more, listed.length]).toEqual([true, DRIVER_LIMITS.listed]);
  const pallets = seen.customers.flatMap(({ goes, pallets: some }) =>
    some.slice(0, goes).map(({ number }) => number),
  );
  expect(
    await call(world, driver.say, {
      ...{ code: secret, rev: 0 },
      pallets: pallets.slice(0, DRIVER_LIMITS.pallets),
    }),
  ).toEqual({ said: true, rev: 1 });
}, 120_000);

it("makes pallets of as many old sheets, and gives them all back", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const world = await oldSheetsWorld();
  const spots = await spotsLikeA01(world, MAX_SHEETS);
  const first = await world.sheet({ days: 60 });
  // Each stands somewhere else, was scanned at another time, names the
  // customer and the product in its own way, and has a long text from its
  // photo.
  await world.t.run(async (ctx) => {
    const {
      _id: _a,
      _creationTime: _b,
      ...linked
    } = (await ctx.db.get(first))!;
    const { customerId: _c, customerLinkSource: _d, ...sheet } = linked;
    for (let i = 1; i < MAX_SHEETS; i++)
      await ctx.db.insert("finishedGoodsJobScans", {
        ...sheet,
        ...spots[i]!,
        createdAt: sheet.createdAt + i * DAY,
        customer: `Siam Print ${i}`,
        partName: `Film roll ${i}`,
        customerReviewPending: true,
        aiRaw: "x".repeat(4_000),
      });
  });
  const more = { ordered: MAX_SHEETS * 1_000 };
  const args = { ...(await world.args("FO-1", more)), requestId: "all" };
  expect(args.sheets).toHaveLength(MAX_SHEETS);
  const one = expectAllowed(
    await call(world, jobsFromSheets.convert, {
      warehouseId: world.warehouseId,
      ...args,
    }),
  ) as { written: boolean; historyId: string; palletIds: string[] };
  expect(one).toMatchObject({ written: true });
  expect(one.palletIds).toHaveLength(MAX_SHEETS);
  const voided = async () =>
    (await world.rows("finishedGoodsJobScans")).filter((row) => row.voided);
  expect(await voided()).toHaveLength(MAX_SHEETS);
  // The page that prints their stickers reads all of them at once.
  expect((await world.seen())!.job!.pallets).toHaveLength(MAX_SHEETS);

  vi.setSystemTime(Date.now() + 60_000);
  await done(world, history.undo, { historyId: one.historyId });
  expect(await voided()).toEqual([]);

  // With one more nobody takes some of them: that is for the office.
  const extra = await world.sheet();
  const page = (await world.seen())!;
  expect(page).toMatchObject({ count: MAX_SHEETS + 1, sheets: [] });
  const answer = await ask(world, jobsFromSheets.convert, {
    ...args,
    sheets: [...args.sheets, { id: extra, version: 1 }],
    requestId: "too many",
  });
  expect(expectAllowed(answer)).toMatchObject({
    error: { code: "TOO_MANY_SHEETS", values: { most: MAX_SHEETS } },
  });
  expect(await voided()).toEqual([]);
});

it("lists what one building has, however much is due first in another", async () => {
  const world = await createStockWorld();
  const { orgA: orgId, warehouseId, buildingId, otherBuildingId } = world;
  const stamps = {
    ...{ createdAt: 1, createdByUserId: world.userA },
    ...{ updatedAt: 1, updatedByUserId: world.userA },
  };
  /** Jobs of twenty pallets each that wait in this building. */
  const waiting = async (
    jobs: number,
    name: string,
    deliveryOn: string,
    waitingBuildingId: Id<"storageBuildings">,
  ) => {
    for (let j = 0; j < jobs; j++) {
      const jobId = await insertPackJob(world, `${name}-${j}`, {
        ...{ productId: world.products.film, deliveryOn },
        ...{ here: 2_000, palletsHere: 20, lastNo: 20, firstPackedAt: 1 },
      });
      await world.t.run(async (ctx) => {
        for (let no = 1; no <= 20; no++) {
          const palletId = await ctx.db.insert("finishedGoodsPallets", {
            ...{ orgId, warehouseId, productId: world.products.film },
            ...{ code: `${name}-${j}-${no}`, quantity: 100, packedAt: 1 },
            ...{ arrivedAt: 1, status: "AWAITING_PLACEMENT" },
            ...{ waitingBuildingId, ...stamps },
          });
          await ctx.db.insert("stockPalletLines", {
            ...{ orgId, warehouseId, palletId, jobId, no },
            ...{ pieces: 100, left: 0, here: true },
          });
        }
      });
    }
  };
  // Of the first building more is due today than one list shows.
  await waiting(25, "FIRST", isoDay(), buildingId);
  await waiting(24, "SECOND", isoDay(1), otherBuildingId);
  const list = async (building: Id<"storageBuildings">) => {
    const { rows, more } = expectAllowed(
      await call(world, loads.screen, {
        ...{ warehouseId, today: isoDay(), buildingId: building },
      }),
    ) as unknown as {
      readonly rows: readonly { readonly pallets: readonly unknown[] }[];
      readonly more: boolean;
    };
    return {
      pallets: rows.reduce((sum, { pallets }) => sum + pallets.length, 0),
      more,
    };
  };
  expect(await list(buildingId)).toEqual({ pallets: 400, more: true });
  expect(await list(otherBuildingId)).toEqual({ pallets: 400, more: true });
}, 60_000);

it.each([
  ["for a planned truck", MAX_PALLETS, true],
  ["without a plan", 60, false],
])(
  "fetches %s out of the far ends of full rows",
  async (_, listed, plan) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const world = await createStockWorld();
    const { buildingId, warehouseId, products } = world;
    // The most a page lists, the depth of a row in the main hall, full stacks.
    const [deep, high] = [8, 3];
    const spots = await spotsLikeA01(world, listed * deep);
    await world.t.run(async (ctx) => {
      for (const [i, { zoneId }] of spots.entries()) {
        const zone = (await ctx.db.get(zoneId))!;
        const at = {
          xMm: (i % deep) * zone.widthMm,
          yMm: 20_000 + Math.floor(i / deep) * 4_000,
        };
        await ctx.db.patch(zoneId, {
          ...at,
          rowName: `R${Math.floor(i / deep)}`,
          planOrder: i % deep,
          load: { ...zone.load!, columns: 1, high },
        });
      }
      const area = (await ctx.db.get(world.places.OUT.zoneId))!;
      await ctx.db.patch(area._id, {
        load: { ...area.load!, columns: listed, rows: 1 },
        widthMm: listed * 1_300,
      });
    });
    const stand = standOn(world, spots);
    const wanted: PalletId[] = [];
    const front: PalletId[] = [];
    for (let row = 0; row < listed; row++) {
      for (let d = 0; d < deep - 1; d++) {
        let under: PalletId | undefined;
        for (let l = 0; l < high; l++) {
          under = await stand(row * deep + d, l, under);
          front.push(under);
        }
      }
      wanted.push(await stand(row * deep + deep - 1, 0));
    }
    // Each of them is shared by as many jobs as may, of one customer.
    const jobs: Id<"stockPackJobs">[] = [];
    const share = 1_000 / MAX_JOBS;
    let customerId: Id<"customers"> | undefined;
    for (let j = 0; j < Math.min(MAX_PLAN_JOBS, listed); j++) {
      jobs.push(
        await insertPackJob(world, `FO-${j}`, {
          ...{ productId: products.film, ordered: MAX_JOBS * share },
          ...(customerId ? { customerId } : {}),
          ...{ perPallet: 1_000, firstPackedAt: 1, lastNo: MAX_JOBS },
          ...{ here: MAX_JOBS * share, palletsHere: MAX_JOBS },
        }),
      );
      customerId ??= (await world.get(jobs[0]!))!.customerId;
    }
    await world.t.run(async (ctx) => {
      for (const [i, palletId] of wanted.entries()) {
        const own = Array.from({ length: MAX_JOBS }, (_, k) => ({
          jobId: jobs[(i + k) % jobs.length]!,
          pieces: share,
        }));
        for (const [k, { jobId }] of own.entries())
          await ctx.db.insert("stockPalletLines", {
            orgId: world.orgA,
            warehouseId,
            ...{
              palletId,
              jobId,
              no: k + 1,
              pieces: share,
              left: 0,
              here: true,
            },
          });
        await ctx.db.patch(palletId, {
          ...{ quantity: 1_000, packedAt: 1, ofJob: true, jobs: own },
        });
      }
      // Each job has ordered what is on its parts, so nothing is left to pack.
      const parts = await ctx.db.query("stockPalletLines").collect();
      for (const jobId of jobs) {
        const own = parts.filter((part) => part.jobId === jobId).length;
        await ctx.db.patch(jobId, {
          ...{ ordered: own * share, here: own * share },
          ...{ palletsHere: own, lastNo: own },
        });
      }
    });
    await done(world, settings.save, {
      set: {
        flow: { plan: plan ? "skip" : "off", fetch: "skip" },
        waitPlaces: 60,
      },
    });
    let truckId: string | undefined;
    if (plan)
      ({ documentId: truckId } = await done(world, plans.save, {
        buildingId,
        set: {
          stops: [{ customerId, jobs: jobs.map((jobId) => ({ jobId })) }],
        },
      }));
    else
      await world.t.run(async (ctx) => {
        for (const jobId of jobs)
          await ctx.db.patch(jobId, { deliveryOn: isoDay() });
      });
    const truck = truckId ? { truckId } : {};
    const read = async <Page>(fn: unknown, args: object = {}) =>
      expectAllowed(
        await call(world, fn, { warehouseId, today: isoDay(), ...args }),
      ) as unknown as Page;
    const page = await read<{ list: { id: PalletId; behind: unknown[] }[] }>(
      fetching.screen,
      truck,
    );
    expect(page.list).toHaveLength(listed);
    expect(page.list.some(({ behind }) => behind.length)).toBe(true);
    await done(world, fetching.fetch, {
      ...{ buildingId, ...truck, palletId: page.list[0]!.id, today: isoDay() },
    });
    // The door is full of pallets that no truck wants any more.
    await world.t.run(async (ctx) => {
      const { zoneId, id } = world.places.OUT;
      for (const [i, palletId] of front.slice(0, listed - 1).entries()) {
        const { placementId } = (await ctx.db.get(palletId))!;
        await ctx.db.patch(placementId!, {
          ...{ zoneId, locationId: id, positionCode: `OUT-${i + 2}-1` },
          slot: { c: i + 1, l: 0 },
          supportPalletId: undefined,
        });
        await ctx.db.patch(palletId, {
          fetched: { day: "2026-01-01", at: 1, by: world.userA },
        });
      }
    });
    expect(await read(floor.today)).toMatchObject({
      store: { pallets: expect.any(Number) },
    });
    await read(storing.spotFor, { buildingId });
  },
  120_000,
);
