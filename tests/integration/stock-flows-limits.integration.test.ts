/** The most one change may do, with the limits of the real database. */
import { expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as counts from "../../convex/stock/counts";
import * as dayChecks from "../../convex/stock/dayChecks";
import { MAX_ANSWER } from "../../convex/stock/dayChecksOffer";
import * as deliveries from "../../convex/stock/deliveries";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as lots from "../../convex/stock/lots";
import * as moves from "../../convex/stock/moves";
import { MAX_PALLETS } from "../../convex/stock/shared";
import * as shipments from "../../convex/stock/shipments";
import * as transfers from "../../convex/stock/transfers";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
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

/** Each of these is packed for a job of its own, which follows it. */
async function packForJobs(world: StockWorld, palletIds: readonly PalletId[]) {
  for (const [i, palletId] of palletIds.entries()) {
    const pieces = (await world.get(palletId))!.quantity;
    const jobId = await insertPackJob(world, `FO-${i}`, {
      productId: world.products.film,
      ordered: pieces,
      perPallet: pieces,
      firstPackedAt: 1,
      lastNo: 1,
      here: pieces,
      palletsHere: 1,
    });
    await world.t.run(async (ctx) => {
      await ctx.db.patch(palletId, { packedAt: 1 });
      await ctx.db.insert("stockPalletLines", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        ...{ palletId, jobId, no: 1, pieces, left: 0, here: true },
      });
    });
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

it("fills one truck with as many, each for another customer, and it comes back", async () => {
  const world = await createStockWorld();
  const { buildingId, warehouseId } = world;
  // Each stands on another one, at a spot of its own.
  const stand = standOn(world, await spotsLikeA01(world, MOST));
  const packed: PalletId[] = [];
  for (let i = 0; i < MOST; i++)
    packed.push(await stand(i, 1, await stand(i, 0)));
  await packForJobs(world, packed);
  // What waits in the building for the same customers is on the screen too.
  for (let i = 0; i < 20; i++) await world.pallet({ days: i });
  const read = async (fn: unknown, args: object) =>
    expectAllowed(
      await call(world, fn, { warehouseId, today: isoDay(), ...args }),
    );
  const { documentId: shipmentId } = await done(world, loads.put, {
    ...{ buildingId, palletIds: packed, anyway: ["SAME_COLOUR", "OTHER_DAY"] },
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
    Array.from({ length: MOST }, () => ({ here: false, left: true })),
  );
  for (const [fn, args] of [
    [loads.left, truck],
    [loads.open, {}],
    [shipments.sent, { buildingId }],
  ] as const)
    await read(fn, args);

  await done(world, loads.takeBack, truck);
  expect(await jobsNow(world)).toEqual(
    Array.from({ length: MOST }, () => ({ here: true, left: false })),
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
}, 60_000);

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

it("answers the evening question for as much as it offers", async () => {
  const world = await createStockWorld();
  const palletIds: PalletId[] = [];
  for (let i = 0; i < MAX_ANSWER + 1; i++) palletIds.push(await world.pallet());
  await packForJobs(world, palletIds);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${isoDay()}T18:00:00+07:00`));
  await world.t.run(async (ctx) => {
    for (const job of await ctx.db.query("stockPackJobs").collect())
      await ctx.db.patch(job._id, { deliveryOn: isoDay() });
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
  await done(world, dayChecks.answer, {
    ...{ buildingId, day: isoDay(), truckIds: [], palletIds: offered },
  });
  // The one that did not fit is asked again.
  expect(await world.rows("stockDayChecks")).toEqual([]);
  vi.useRealTimers();
}, 120_000);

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
