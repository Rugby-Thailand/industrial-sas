import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import { mutationWithOrg } from "../../convex/lib/tenantFunctions";
import * as shipments from "../../convex/stock/shipments";
import { undoChange, undoProblem } from "../../convex/stock/undoing";
import {
  canFill,
  type ShortShipment,
} from "../../src/features/storageMap/parts/canLeave";
import { expectRefused } from "../fixtures/domain-results";
import { boardOf } from "../fixtures/stock-board";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  type StockWorld,
} from "../fixtures/stock-world";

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
const read = async <T = never>(
  world: StockWorld,
  fn: unknown,
  args: object = {},
) =>
  expectAllowed(
    await call(world, fn, { warehouseId: world.warehouseId, ...args }),
  ) as T;
interface Written {
  readonly documentId: Id<"stockShipments">;
  readonly historyId: Id<"stockHistory">;
  readonly dispatchId: Id<"stockDispatches">;
  readonly left: number;
}
const done = async (world: StockWorld, fn: unknown, args: object = {}) => {
  const answer = expectAllowed(await ask(world, fn, args));
  expect(answer).toMatchObject({ written: true });
  return answer as unknown as Written;
};
const undoFn = mutationWithOrg({
  writer: inventoryWriter,
  args: { warehouseId: v.id("warehouses"), historyId: v.id("stockHistory") },
  returns: v.any(),
  permissionCode: "stock.pallets.move",
  target: { table: "stockHistory" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, { historyId }) => {
    const entry = await ctx.tenantDb.getX<Doc<"stockHistory">>(
      "stockHistory",
      historyId,
    );
    const problem = await undoProblem(ctx, entry);
    if (!problem) await undoChange(ctx, entry);
    return problem;
  },
});
const undo = async (world: StockWorld, historyId: Id<"stockHistory">) =>
  expect(await read(world, undoFn, { historyId })).toBeNull();

const listedIn = async (world: StockWorld): Promise<ShortShipment[]> => {
  const args = { buildingId: world.buildingId };
  const { items } = await read<{ items: ShortShipment[] }>(
    world,
    shipments.list,
    args,
  );
  return items;
};
/** Does the page offer to add what came in to the first shipment? */
const fillable = async (world: StockWorld) =>
  canFill(
    (await boardOf(world)).stock.places,
    (await listedIn(world))[0]!,
    isoDay(),
  );

const pieces = (world: StockWorld, quantity: number) => ({
  productId: world.products.film,
  unit: "PIECES" as const,
  quantity,
});
const pallets = (world: StockWorld, quantity: number) => ({
  productId: world.products.film,
  unit: "PALLETS" as const,
  quantity,
});
const plan = (world: StockWorld, args: object = {}) => ({
  buildingId: world.buildingId,
  to: { kind: "CUSTOMER", name: "Siam Print" },
  leavesOn: isoDay(1),
  lines: [pallets(world, 1)],
  byHand: [],
  ...args,
});
const booked = async (world: StockWorld) =>
  (await world.rows("stockShipmentPallets")).filter(({ active }) => active);

describe("planning a shipment", () => {
  it("books what came first or expires first, and undo frees it", async () => {
    const world = await createStockWorld();
    // Goods with a date go by that day, the others by the day they came.
    const young = await world.pallet({
      at: ["A01", 0, 0],
      days: 40,
      expiresOn: isoDay(50),
    });
    const old = await world.pallet({ at: ["A01", 1, 0], days: 20 });
    const dated = await world.pallet({
      at: ["A02", 0, 0],
      days: 2,
      expiresOn: isoDay(5),
    });
    await world.pallet({ at: ["SH1", 0, 0], days: 90, expiresOn: isoDay(-1) });
    await world.pallet({ at: ["SH1", 1, 0], days: 90, holdReason: "WET" });
    const { documentId, historyId } = await done(
      world,
      shipments.save,
      plan(world, { lines: [pallets(world, 2)] }),
    );
    const taken = (await booked(world)).map(({ palletId }) => palletId);
    expect(new Set(taken)).toEqual(new Set([dated, old]));
    expect(await world.get(old)).toMatchObject({ shipmentId: documentId });
    expect(await world.get(young)).not.toHaveProperty("shipmentId");
    expect(await world.get(documentId)).toMatchObject({
      number: "S-000001",
      status: "PLANNED",
    });
    await undo(world, historyId);
    expect(await booked(world)).toEqual([]);
    expect(await world.get(old)).not.toHaveProperty("shipmentId");
    expect(await world.get(documentId)).toMatchObject({ status: "CANCELLED" });
  });

  it("takes only the pieces it needs from the last pallet", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 0, 0], days: 9 });
    const last = await world.pallet({ at: ["A01", 1, 0], days: 3 });
    await done(
      world,
      shipments.save,
      plan(world, { lines: [pieces(world, 130)] }),
    );
    expect(await booked(world)).toContainEqual(
      expect.objectContaining({ palletId: last, pieces: 30 }),
    );
  });

  it("says what is short first, and only plans it when somebody agrees", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 0, 0] });
    const wanted = plan(world, { lines: [pallets(world, 3)] });
    expectRefused(await ask(world, shipments.save, wanted), "SHORT");
    expect(await world.rows("stockShipments")).toEqual([]);
    const { documentId } = await done(world, shipments.save, {
      ...wanted,
      acceptShort: true,
    });
    const [listed] = await listedIn(world);
    expect(listed).toMatchObject({ pallets: 1, short: [{ quantity: 2 }] });
    expect(await fillable(world)).toBe(false);
    expectRefused(
      await ask(world, shipments.fill, { shipmentId: documentId }),
      "NOTHING_TO_ADD",
    );
    await world.pallet({ at: ["A02", 0, 0] });
    expect(await fillable(world)).toBe(true);
    const filled = await done(world, shipments.fill, {
      shipmentId: documentId,
    });
    expect(await booked(world)).toHaveLength(2);
    await undo(world, filled.historyId);
    expect(await booked(world)).toHaveLength(1);
  });

  it("does not plan short shipments where the warehouse forbids them", async () => {
    const world = await createStockWorld();
    await settings(world, { shortShipments: "BLOCK" });
    expectRefused(
      await ask(
        world,
        shipments.save,
        plan(world, { acceptShort: true, byHand: [] }),
      ),
      "SHORT_BLOCKED",
    );
  });

  it("changes a shipment and keeps the pallets that still fit", async () => {
    const world = await createStockWorld();
    const old = await world.pallet({ at: ["A01", 0, 0], days: 9 });
    const mine = await world.pallet({ at: ["A01", 1, 0], days: 1 });
    const { documentId } = await done(world, shipments.save, plan(world));
    const changed = await done(
      world,
      shipments.save,
      plan(world, { shipmentId: documentId, lines: [], byHand: [mine] }),
    );
    expect(await booked(world)).toMatchObject([
      { palletId: mine, byHand: true },
    ]);
    expect(await world.get(old)).not.toHaveProperty("shipmentId");
    await undo(world, changed.historyId);
    expect(await booked(world)).toMatchObject([{ palletId: old }]);
  });

  it("refuses what cannot be planned", async () => {
    const world = await createStockWorld();
    const inA = await world.pallet({ at: ["A01", 0, 0] });
    const held = await world.pallet({ at: ["A01", 1, 0], holdReason: "WET" });
    const late = await world.pallet({
      at: ["A02", 0, 0],
      expiresOn: isoDay(-2),
    });
    const inB = await world.pallet({ at: ["B01", 0, 0] });
    const waits = await world.pallet();
    const refuse = async (args: object, code: string) =>
      expectRefused(await ask(world, shipments.save, plan(world, args)), code);
    await refuse({ lines: [] }, "NOTHING_CHOSEN");
    await refuse({ leavesOn: isoDay(-3) }, "DATE_IN_THE_PAST");
    await refuse({ leavesOn: "soon" }, "DATE_INVALID");
    await refuse({ lines: [pieces(world, 0)] }, "QUANTITY_INVALID");
    await refuse(
      { lines: [pieces(world, 1), pallets(world, 1)] },
      "PRODUCT_TWICE",
    );
    await refuse({ byHand: [held] }, "PALLET_ON_HOLD");
    await refuse({ byHand: [late] }, "PALLET_EXPIRED");
    await refuse({ byHand: [inB] }, "PALLET_NOT_IN_A_SPOT");
    await refuse({ byHand: [waits] }, "PALLET_NOT_IN_A_SPOT");
    await refuse({ reference: "x".repeat(81) }, "TEXT_TOO_LONG");
    await refuse(
      { to: { kind: "CUSTOMER", name: " " } },
      "DESTINATION_NOT_FOUND",
    );
    await refuse(
      { to: { kind: "BUILDING", buildingId: world.buildingId, name: "" } },
      "DESTINATION_NOT_FOUND",
    );
    await refuse(
      { lines: [pallets(world, 61)], acceptShort: true },
      "SHIPMENT_TOO_BIG",
    );
    await done(
      world,
      shipments.save,
      plan(world, { lines: [], byHand: [inA] }),
    );
    await refuse({ byHand: [inA] }, "PALLET_BOOKED");
    expect(
      await read(world, shipments.pick, {
        buildingId: world.buildingId,
        lines: [pallets(world, 1)],
        byHand: [],
      }),
    ).toMatchObject({ pallets: [], short: [{ quantity: 1 }] });
  });

  it("cancels, and nothing can be done with it afterwards", async () => {
    const world = await createStockWorld();
    const pallet = await world.pallet({ at: ["A01", 0, 0] });
    const { documentId } = await done(world, shipments.save, plan(world));
    const args = { shipmentId: documentId };
    const { historyId } = await done(world, shipments.cancel, args);
    expect(await world.get(pallet)).not.toHaveProperty("shipmentId");
    expectRefused(await ask(world, shipments.fill, args), "SHIPMENT_CANCELLED");
    await undo(world, historyId);
    expect(await world.get(pallet)).toMatchObject({ shipmentId: documentId });
  });
});

const settings = (world: StockWorld, values: object) =>
  world.t.run(async (ctx) => {
    await ctx.db.insert("stockSettings", {
      orgId: world.orgA,
      warehouseId: world.warehouseId,
      suggest: "SAME",
      scanLabels: false,
      countEveryDays: 90,
      expirySoonDays: 30,
      shortShipments: "KEEP",
      secondApprover: false,
      blindCounts: false,
      overReceivePercent: 0,
      createdAt: 0,
      createdByUserId: world.userA,
      updatedAt: 0,
      updatedByUserId: world.userA,
      ...values,
    });
  });

describe("loading and sending", () => {
  const planned = async (world: StockWorld, args: object = {}) =>
    (await done(world, shipments.save, plan(world, args))).documentId;

  it("brings pallets to the waiting area, not the ones under others", async () => {
    const world = await createStockWorld();
    const under = await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A01", 0, 1] });
    const free = await world.pallet({ at: ["A01", 1, 0] });
    const shipmentId = await planned(world, {
      lines: [],
      byHand: [under, free],
    });
    const { left, historyId } = await done(world, shipments.bringOut, {
      shipmentId,
    });
    expect(left).toBe(1);
    const moves = await world.rows("finishedGoodsMoves");
    expect(moves).toMatchObject([{ palletId: free, status: "RESERVED" }]);
    await undo(world, historyId);
    expect(await world.rows("finishedGoodsMoves")).toMatchObject([
      { status: "CANCELLED" },
    ]);
  });

  it("loads from the top and unloads what stands below", async () => {
    const world = await createStockWorld();
    const low = await world.pallet({ at: ["A01", 0, 0] });
    const top = await world.pallet({ at: ["A01", 0, 1] });
    const shipmentId = await planned(world, { lines: [], byHand: [low, top] });
    const tick = (palletId: string, on: boolean) =>
      ask(world, shipments.tick, { shipmentId, palletId, on });
    const loaded = async () =>
      (await booked(world)).filter(({ loadedAt }) => loadedAt).length;
    expectRefused(await tick(low, true), "PALLET_ON_TOP");
    expectAllowed(await tick(top, true));
    expectAllowed(await tick(low, true));
    expect(await loaded()).toBe(2);
    expect(await read(world, shipments.get, { shipmentId })).toMatchObject({
      loaded: 2,
      pallets: [{ id: top }, { id: low }],
    });
    expectAllowed(await tick(top, false));
    expect(await loaded()).toBe(0);
    const other = await world.pallet({ at: ["A02", 0, 0] });
    expectRefused(await tick(other, true), "PALLET_NOT_IN_SHIPMENT");
  });

  it("asks for a scan where the warehouse works with labels", async () => {
    const world = await createStockWorld();
    await settings(world, { scanLabels: true });
    const palletId = await world.pallet({ at: ["A01", 0, 0] });
    const shipmentId = await planned(world);
    const args = { shipmentId, palletId, on: true };
    const all = { shipmentId, palletIds: [], rest: "KEEP" };
    expectRefused(await ask(world, shipments.tick, args), "SCAN_THE_PALLET");
    expectRefused(await ask(world, shipments.send, all), "SCAN_THE_PALLETS");
    await done(world, shipments.tick, { ...args, scanned: "SCAN" });
    await done(world, shipments.send, all);
  });

  it("sends everything, and undo brings it back", async () => {
    const world = await createStockWorld();
    const whole = await world.pallet({ at: ["A01", 0, 0], days: 9 });
    await world.pallet({ at: ["A01", 1, 0] });
    const shipmentId = await planned(world, { lines: [pieces(world, 130)] });
    await world.pallet({ at: ["A01", 1, 1], product: "label" });
    const args = { shipmentId, palletIds: [], rest: "KEEP" };
    expectRefused(await ask(world, shipments.send, args), "PALLET_ON_TOP");
    const sent = await done(world, shipments.send, {
      ...args,
      palletIds: [whole],
    });
    expect(await world.get(whole)).toMatchObject({
      retirementKind: "SHIPPED",
    });
    expect(await world.get(shipmentId)).toMatchObject({
      status: "PLANNED",
      lines: [{ unit: "PIECES", quantity: 30 }],
    });
    expect((await world.rows("stockHistory")).at(-1)).toMatchObject({
      kind: "SHIPPED",
      party: "Siam Print",
      text: { key: "flows.shipped" },
      lines: [{ pallets: -1, pieces: -100 }],
    });
    await undo(world, sent.historyId);
    expect(await world.get(whole)).toMatchObject({
      status: "STORED",
      shipmentId,
    });
    expect(await world.get(shipmentId)).toMatchObject({
      lines: [{ quantity: 130 }],
    });
    const { items } = (await read(world, shipments.sent, {
      buildingId: world.buildingId,
    })) as { items: unknown[] };
    expect(items).toEqual([]);
  });

  it("keeps the rest of a pallet that leaves in part", async () => {
    const world = await createStockWorld();
    const pallet = await world.pallet({ at: ["A01", 0, 0] });
    const shipmentId = await planned(world, { lines: [pieces(world, 30)] });
    const { dispatchId, historyId } = await done(world, shipments.send, {
      shipmentId,
      palletIds: [],
      rest: "KEEP",
      reference: "DN-7",
    });
    const kept = await world.get(pallet);
    expect(kept).toMatchObject({ quantity: 70, status: "STORED" });
    expect(kept).not.toHaveProperty("shipmentId");
    expect(await world.get(shipmentId)).toMatchObject({ status: "SENT" });
    expect(await read(world, shipments.dispatch, { dispatchId })).toMatchObject(
      {
        number: "S-000001",
        reference: "DN-7",
        pieces: 30,
        building: { name: "Building A" },
        pallets: [{ pieces: 30 }],
      },
    );
    await undo(world, historyId);
    expect(await world.get(pallet)).toMatchObject({
      quantity: 100,
      shipmentId,
    });
  });

  it("lets go of the rest when it will not follow", async () => {
    const world = await createStockWorld();
    const [a, b] = [
      await world.pallet({ at: ["A01", 0, 0] }),
      await world.pallet({ at: ["A01", 1, 0] }),
    ];
    const shipmentId = await planned(world, { lines: [pallets(world, 2)] });
    await done(world, shipments.send, {
      shipmentId,
      palletIds: [a],
      rest: "DROP",
    });
    expect(await world.get(b)).not.toHaveProperty("shipmentId");
    expect(await world.get(shipmentId)).toMatchObject({ status: "SENT" });
    expectRefused(
      await ask(world, shipments.send, {
        shipmentId,
        palletIds: [],
        rest: "KEEP",
      }),
      "SHIPMENT_SENT",
    );
  });

  it("says why nothing can go to the waiting area", async () => {
    const world = await createStockWorld();
    const spots = [
      ["A01", 0, 0],
      ["A01", 1, 0],
      ["A02", 0, 0],
      ["SH1", 0, 0],
    ] as const;
    const four = [];
    for (const at of spots) four.push(await world.pallet({ at }));
    const shipmentId = await planned(world, { lines: [], byHand: four });
    const bring = () => ask(world, shipments.bringOut, { shipmentId });
    // Three positions on the floor, so one pallet is left.
    expect(expectAllowed(await bring())).toMatchObject({
      written: true,
      left: 1,
    });
    expectRefused(await bring(), "WAITING_AREA_FULL");

    const other = await createStockWorld();
    const waiting = await other.pallet({ at: ["OUT", 0, 0] });
    const second = await planned(other, { lines: [], byHand: [waiting] });
    const again = { shipmentId: second };
    expectRefused(
      await ask(other, shipments.bringOut, again),
      "NOTHING_TO_BRING",
    );
    await done(
      other,
      shipments.save,
      plan(other, {
        shipmentId: second,
        lines: [],
        byHand: [await other.pallet({ at: ["A01", 0, 0] })],
      }),
    );
    await other.t.run((ctx) =>
      ctx.db.patch(other.places.OUT.zoneId, { status: "INACTIVE" }),
    );
    expectRefused(
      await ask(other, shipments.bringOut, again),
      "NO_WAITING_AREA",
    );
  });

  it("does not load or send what somebody is moving or counting", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet({ at: ["A01", 0, 0] });
    const shipmentId = await planned(world);
    const send = { shipmentId, palletIds: [], rest: "KEEP" };
    await done(world, shipments.bringOut, { shipmentId });
    const [move] = await world.rows("finishedGoodsMoves");
    const moveTo = (status: "IN_TRANSIT" | "CANCELLED") =>
      world.t.run((ctx) => ctx.db.patch(move!._id, { status }));
    await moveTo("IN_TRANSIT");
    expectRefused(
      await ask(world, shipments.tick, { shipmentId, palletId, on: true }),
      "PALLET_IN_HAND",
    );
    expectRefused(await ask(world, shipments.send, send), "PALLET_IN_HAND");
    await moveTo("CANCELLED");

    const countLine = await world.t.run(async (ctx) => {
      const at = {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
      };
      const stamps = {
        createdAt: 0,
        createdByUserId: world.userA,
        updatedAt: 0,
        updatedByUserId: world.userA,
      };
      const countId = await ctx.db.insert("stockCounts", {
        ...at,
        number: "C-1",
        status: "OPEN",
        scope: { kind: "PLACE" },
        blind: false,
        still: true,
        places: 1,
        counted: 0,
        ...stamps,
      });
      return ctx.db.insert("stockCountLines", {
        ...at,
        countId,
        locationId: world.places.A01.id,
        order: 1,
        status: "WAITING",
        active: true,
        still: true,
        expected: [],
        missing: [],
        found: [],
      });
    });
    expectRefused(
      await ask(world, shipments.send, send),
      "PLACE_BEING_COUNTED",
    );
    await world.t.run((ctx) => ctx.db.patch(countLine, { active: false }));

    const set = (fields: {
      holdReason?: string | undefined;
      expiresOn?: string | undefined;
    }) =>
      world.t.run((ctx) =>
        ctx.db.patch(palletId, fields as Partial<Doc<"finishedGoodsPallets">>),
      );
    await set({ expiresOn: isoDay(-1) });
    expectRefused(await ask(world, shipments.send, send), "PALLET_EXPIRED");
    await set({ expiresOn: undefined, holdReason: "WET" });
    expectRefused(await ask(world, shipments.send, send), "PALLET_ON_HOLD");
    await set({ holdReason: undefined });
    await done(world, shipments.send, send);
  });

  it("cannot send nothing, or book what is gone or about to move", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet({ at: ["A01", 0, 0] });
    await settings(world, { shortShipments: "KEEP" });
    const empty = await planned(world, {
      lines: [{ ...pallets(world, 1), productId: world.products.label }],
      acceptShort: true,
    });
    expectRefused(
      await ask(world, shipments.send, {
        shipmentId: empty,
        palletIds: [],
        rest: "KEEP",
      }),
      "NOTHING_TO_SEND",
    );
    const byHand = { lines: [], byHand: [palletId] };
    const first = await planned(world, byHand);
    await done(world, shipments.bringOut, { shipmentId: first });
    await world.t.run(async (ctx) => {
      await ctx.db.patch(palletId, { shipmentId: undefined });
    });
    expectRefused(
      await ask(world, shipments.save, plan(world, byHand)),
      "PALLET_BEING_MOVED",
    );
    await world.t.run(async (ctx) => {
      await ctx.db.patch(palletId, { retiredAt: 1 });
    });
    expectRefused(
      await ask(world, shipments.save, plan(world, byHand)),
      "PALLET_GONE",
    );
    expectRefused(
      await ask(
        world,
        shipments.save,
        plan(world, {
          lines: Array.from({ length: 21 }, () => pallets(world, 1)),
        }),
      ),
      "TOO_MANY_PRODUCTS",
    );
  });
});
