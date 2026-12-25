import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import { mutationWithOrg } from "../../convex/lib/tenantFunctions";
import * as deliveries from "../../convex/stock/deliveries";
import * as lots from "../../convex/stock/lots";
import * as papers from "../../convex/stock/papers";
import * as products from "../../convex/stock/products";
import * as returns from "../../convex/stock/returns";
import * as shipments from "../../convex/stock/shipments";
import * as board from "../../convex/stock/board";
import * as transfers from "../../convex/stock/transfers";
import { undoChange, undoProblem } from "../../convex/stock/undoing";
import { expectRefused } from "../fixtures/domain-results";
import { lowIn } from "../fixtures/stock-board";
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
const read = async (world: StockWorld, fn: unknown, args: object = {}) =>
  expectAllowed(
    await call(world, fn, { warehouseId: world.warehouseId, ...args }),
  ) as never;
interface Written {
  readonly documentId: string;
  readonly historyId: Id<"stockHistory">;
  readonly lossHistoryId: Id<"stockHistory">;
  readonly dispatchId: Id<"stockDispatches">;
  readonly palletIds: Id<"finishedGoodsPallets">[];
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

const live = async (world: StockWorld) =>
  (await world.rows("finishedGoodsPallets")).filter(
    ({ retiredAt }) => retiredAt === undefined,
  );
const last = async (world: StockWorld) =>
  (await world.rows("stockHistory")).at(-1);
const refuse = async (
  world: StockWorld,
  fn: unknown,
  args: object,
  code: string,
) => expectRefused(await ask(world, fn, args), code);

/** Settings, products and costs as people set them, through the commands. */
const setUp = async (world: StockWorld, args: object = {}) =>
  done(world, products.save, {
    productId: world.products.film,
    piecesPerPallet: 100,
    size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 },
    supplierName: "Siam Film",
    unitCost: 2.5,
    ...args,
  });
const rules = (world: StockWorld, values: object) =>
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

describe("between buildings", () => {
  const sent = async (world: StockWorld, lines: object[], byHand: string[]) => {
    const { documentId } = await done(world, shipments.save, {
      buildingId: world.buildingId,
      to: { kind: "BUILDING", buildingId: world.otherBuildingId, name: "" },
      leavesOn: isoDay(),
      lines,
      byHand,
    });
    return done(world, shipments.send, {
      shipmentId: documentId,
      palletIds: [],
      rest: "KEEP",
    });
  };

  it("sends a part with a new code, in no building's stock until it arrives", async () => {
    const world = await createStockWorld();
    const whole = await world.pallet({ at: ["A01", 0, 0], days: 9 });
    const part = await world.pallet({ at: ["A01", 1, 0], days: 4, lot: "L1" });
    const line = { productId: world.products.film, unit: "PIECES" };
    await sent(world, [{ ...line, quantity: 130 }], []);
    const [transfer] = await world.rows("stockTransfers");
    expect(transfer).toMatchObject({
      number: "T-000001",
      status: "ON_THE_WAY",
    });
    const split = transfer!.palletIds.find((id) => id !== whole)!;
    const first = (await world.get(part))!;
    expect(first).toMatchObject({ quantity: 70, status: "STORED" });
    const made = (await world.get(split))!;
    expect(made).toMatchObject({
      quantity: 30,
      lot: "L1",
      arrivedAt: first.arrivedAt,
      transferId: transfer!._id,
    });
    expect(made.code).not.toBe(first.code);
    expect(await last(world)).toMatchObject({
      kind: "SENT_TO_BUILDING",
      party: "Building B",
    });
    const pieces = (await world.rows("stockDailyFlow")).reduce(
      (sum, row) => sum + row.pieces,
      0,
    );
    expect(pieces).toBe(-130);
    const inB = { buildingId: world.otherBuildingId };
    expect(await read(world, board.buildings, {})).toMatchObject([
      { id: world.buildingId, coming: 0 },
      { id: inB.buildingId, coming: 1 },
    ]);
    expect(await read(world, transfers.coming, inB)).toMatchObject({
      items: [{ pieces: 130, from: { name: "Building A" } }],
    });
    expect(
      await read(world, transfers.leaving, { buildingId: world.buildingId }),
    ).toMatchObject({ items: [{ to: { name: "Building B" } }] });

    const transferId = transfer!._id;
    const stranger = await world.pallet();
    await refuse(
      world,
      transfers.arrive,
      { transferId, palletIds: [stranger], lost: false },
      "PALLET_NOT_IN_TRANSFER",
    );
    await refuse(
      world,
      transfers.arrive,
      { transferId, palletIds: [], lost: false },
      "NOTHING_TICKED",
    );
    const some = await done(world, transfers.arrive, {
      transferId,
      palletIds: [whole],
      lost: false,
    });
    expect(await world.get(whole)).toMatchObject({
      waitingBuildingId: world.otherBuildingId,
    });
    expect(await world.get(transferId)).toMatchObject({
      status: "ON_THE_WAY",
      palletIds: [split],
    });
    await undo(world, some.historyId);
    expect(await world.get(whole)).toMatchObject({ transferId });

    const mixed = await done(world, transfers.arrive, {
      transferId,
      palletIds: [whole],
      lost: true,
      reason: "Fell off",
    });
    expect(await world.get(split)).toMatchObject({
      retirementKind: "WRITTEN_OFF",
    });
    expect(await world.get(transferId)).toMatchObject({
      status: "ARRIVED",
      palletIds: [],
    });
    expect(await world.get(mixed.lossHistoryId)).toMatchObject({
      buildingId: world.otherBuildingId,
      kind: "WRITTEN_OFF",
      reason: "LOST_ON_THE_WAY",
      lines: [{ pallets: -1, pieces: -30, lot: "L1" }],
    });
    await refuse(
      world,
      transfers.arrive,
      { transferId, palletIds: [whole], lost: false },
      "TRANSFER_ARRIVED",
    );
    await undo(world, mixed.historyId);
    await undo(world, mixed.lossHistoryId);
    expect((await world.get(transferId))!.palletIds).toHaveLength(2);
    // Taking back the shipment takes back the transfer.
    const sending = (await world.rows("stockHistory")).find(
      ({ kind }) => kind === "SENT_TO_BUILDING",
    );
    await undo(world, sending!._id);
    expect(await world.get(part)).toMatchObject({ quantity: 100 });
    await refuse(
      world,
      transfers.arrive,
      { transferId, palletIds: [whole], lost: false },
      "TRANSFER_CANCELLED",
    );
  });

  it("cannot be undone where it left once it arrived", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet({ at: ["A01", 0, 0] });
    const { historyId } = await sent(world, [], [palletId]);
    const [transfer] = await world.rows("stockTransfers");
    await done(world, transfers.arrive, {
      transferId: transfer!._id,
      palletIds: [palletId],
      lost: false,
    });
    expect(await read(world, undoFn, { historyId })).toMatchObject({
      code: "CHANGED_SINCE",
    });
  });
});

describe("deliveries", () => {
  const expected = async (world: StockWorld, args: object = {}) =>
    (
      await done(world, deliveries.save, {
        buildingId: world.buildingId,
        asked: false,
        supplierName: "Siam Film",
        expectedOn: isoDay(2),
        lines: [{ productId: world.products.film, quantity: 240 }],
        ...args,
      })
    ).documentId as Id<"stockDeliveries">;
  const came = (world: StockWorld, args: object = {}) => ({
    productId: world.products.film,
    pieces: 240,
    piecesPerPallet: 100,
    lot: "fr-1",
    ...args,
  });

  it("makes pallets, keeps what is too much apart, and undo takes it all back", async () => {
    const world = await createStockWorld();
    await setUp(world);
    const deliveryId = await expected(world);
    const receive = {
      requestId: "asked-twice",
      deliveryId,
      deliveryNote: "INV-1",
      lines: [came(world, { pieces: 300 })],
    };
    const { palletIds, historyId } = await done(
      world,
      deliveries.receive,
      receive,
    );
    // The first answer got lost: the second says the same.
    expect(await done(world, deliveries.receive, receive)).toMatchObject({
      replayed: true,
      palletIds,
    });
    const made = await live(world);
    expect(palletIds).toHaveLength(3);
    expect(made.map(({ quantity }) => quantity)).toEqual([100, 100, 40]);
    expect(made[0]).toMatchObject({
      lot: "FR-1",
      status: "AWAITING_PLACEMENT",
      widthMm: 1_100,
      waitingBuildingId: world.buildingId,
    });
    expect(await world.get(deliveryId)).toMatchObject({ status: "DONE" });
    expect(await world.rows("stockLots")).toMatchObject([
      { code: "FR-1", unitCost: 2.5, supplierName: "Siam Film" },
    ]);
    expect(await last(world)).toMatchObject({
      kind: "RECEIVED",
      lines: [{ pallets: 3, pieces: 240, value: 600 }],
      text: { values: { apart: 60, refused: 0, reference: "INV-1" } },
    });
    const at = { buildingId: world.buildingId };
    expect(await read(world, deliveries.keptApart, at)).toMatchObject({
      items: [{ number: "H-000001", pieces: 60, reason: "MORE_THAN_ORDERED" }],
    });
    expect(await read(world, deliveries.get, { deliveryId })).toMatchObject({
      lines: [{ received: 240, due: 0 }],
      came: [{ deliveryNote: "INV-1", lines: [{ pallets: 3, extra: 60 }] }],
    });
    await undo(world, historyId);
    expect(await live(world)).toEqual([]);
    expect(await world.get(deliveryId)).toMatchObject({
      status: "EXPECTED",
      lines: [{ received: 0 }],
    });
    expect(await read(world, deliveries.keptApart, at)).toMatchObject({
      items: [],
    });
  });

  it("takes in a little more where the warehouse allows it", async () => {
    const world = await createStockWorld();
    await rules(world, { overReceivePercent: 10 });
    const deliveryId = await expected(world);
    await done(world, deliveries.receive, {
      deliveryId,
      lines: [
        came(world, { pieces: 200 }),
        came(world, { pieces: 70, lot: "FR-2" }),
      ],
    });
    expect(
      (await live(world)).reduce((sum, { quantity }) => sum + quantity, 0),
    ).toBe(264);
    expect(await world.rows("stockKeptApart")).toMatchObject([
      { pieces: 6, lot: "FR-2" },
    ]);
  });

  it("leaves refused pieces due, and closes the rest with a reason", async () => {
    const world = await createStockWorld();
    const deliveryId = await expected(world);
    const line = came(world, { pieces: 140, refused: 100 });
    await refuse(
      world,
      deliveries.receive,
      { deliveryId, lines: [line] },
      "REFUSED_REASON_NEEDED",
    );
    await done(world, deliveries.receive, {
      deliveryId,
      lines: [{ ...line, refusedReason: "WET" }],
    });
    expect(await world.get(deliveryId)).toMatchObject({
      status: "EXPECTED",
      lines: [{ received: 140, refused: 100 }],
    });
    const change = (quantity: number) => ({
      buildingId: world.buildingId,
      deliveryId,
      asked: false,
      supplierName: "Siam Film",
      expectedOn: isoDay(2),
      lines: [{ productId: world.products.film, quantity }],
    });
    await refuse(world, deliveries.save, change(100), "BELOW_RECEIVED");
    await refuse(world, deliveries.cancel, { deliveryId }, "SOMETHING_CAME");
    await refuse(
      world,
      deliveries.closeRest,
      { deliveryId, reason: " " },
      "REASON_NEEDED",
    );
    const { historyId } = await done(world, deliveries.closeRest, {
      deliveryId,
      reason: "Out of stock",
    });
    await refuse(world, deliveries.save, change(200), "DELIVERY_DONE");
    expect(
      await read(world, deliveries.list, {
        buildingId: world.buildingId,
        closed: true,
      }),
    ).toMatchObject({ items: [{ closedReason: "Out of stock" }] });
    expect(
      await read(world, papers.find, {
        buildingId: world.buildingId,
        text: "siam",
      }),
    ).toMatchObject({ items: [{ kind: "came", id: deliveryId }] });
    await undo(world, historyId);
    await done(world, deliveries.save, change(140));
    expect(await world.get(deliveryId)).toMatchObject({ status: "DONE" });
  });

  it("notices the same delivery note, unless it is a separate delivery", async () => {
    const world = await createStockWorld();
    const [first, second] = [await expected(world), await expected(world)];
    const lines = [came(world, { pieces: 100 })];
    const one = await done(world, deliveries.receive, {
      deliveryId: first,
      deliveryNote: "INV-8841",
      lines,
    });
    const again = { deliveryId: second, deliveryNote: "inv-8841 ", lines };
    await refuse(world, deliveries.receive, again, "NOTE_USED");
    await done(world, deliveries.receive, { ...again, separate: true });
    await undo(world, one.historyId);
    expect(await live(world)).toHaveLength(1);
    // Part of an open delivery is found by its note; an undone one is not.
    const at = { buildingId: world.buildingId };
    expect(await read(world, papers.find, { ...at, text: "8841" })).toEqual({
      items: [
        {
          kind: "came",
          id: second,
          name: "Siam Film",
          paper: "inv-8841",
          at: expect.any(Number),
        },
      ],
      more: false,
    });
    expect(await read(world, papers.find, { ...at, text: " " })).toBeNull();
  });

  it("finds an older paper among many, and says when it stopped looking", async () => {
    const world = await createStockWorld();
    const deliveryId = await expected(world);
    await done(world, deliveries.receive, {
      deliveryId,
      deliveryNote: "OLD-1",
      lines: [came(world)],
    });
    const at = { buildingId: world.buildingId };
    const find = (text: string) => read(world, papers.find, { ...at, text });
    const copies = (from: number, to: number) =>
      world.t.run(async (ctx) => {
        const [receipt] = await ctx.db.query("stockReceipts").collect();
        const { _id, _creationTime, ...row } = receipt!;
        for (let n = from; n < to; n++)
          await ctx.db.insert("stockReceipts", {
            ...row,
            deliveryNote: `NEW-${n}`,
            receivedAt: row.receivedAt + n,
          });
      });
    await copies(1, 250);
    expect(await find("old-1")).toMatchObject({
      items: [{ id: deliveryId, paper: "OLD-1" }],
      more: false,
    });
    await copies(250, 520);
    expect(await find("old-1")).toMatchObject({ items: [], more: true });
  });

  it("takes parts of a unit for goods that are weighed", async () => {
    const world = await createStockWorld();
    const { film } = world.products;
    const order = (quantity: number) => ({
      buildingId: world.buildingId,
      supplierName: "Siam Film",
      expectedOn: isoDay(),
      lines: [{ productId: film, quantity }],
    });
    await refuse(world, deliveries.save, order(12.5), "QUANTITY_INVALID");
    await world.t.run((ctx) => ctx.db.patch(film, { unit: "kg" }));
    await refuse(world, deliveries.save, order(0.0001), "QUANTITY_INVALID");
    const { documentId } = await done(world, deliveries.save, order(12.5));
    await done(world, deliveries.receive, {
      deliveryId: documentId,
      lines: [came(world, { pieces: 12.5, piecesPerPallet: 7.25 })],
    });
    expect((await live(world)).map(({ quantity }) => quantity).sort()).toEqual([
      5.25, 7.25,
    ]);
    const least = { buildingId: world.buildingId, productId: film };
    await done(world, products.setMinimum, { ...least, least: 0.5 });
    const ship = (unit: string, quantity: number) => ({
      buildingId: world.buildingId,
      leavesOn: isoDay(),
      lines: [{ productId: film, unit, quantity }],
      byHand: [],
      acceptShort: true,
    });
    await done(world, shipments.save, ship("PIECES", 0.5));
    await refuse(
      world,
      shipments.save,
      ship("PALLETS", 0.5),
      "QUANTITY_INVALID",
    );
  });

  it("checks lots, dates and numbers before anything comes in", async () => {
    const world = await createStockWorld();
    await setUp(world, { shelfLifeDays: 180 });
    const label = world.products.label;
    const deliveryId = await expected(world, {
      lines: [
        { productId: world.products.film, quantity: 9_000 },
        { productId: label, quantity: 100 },
      ],
    });
    const wrong = async (args: object, code: string) =>
      refuse(
        world,
        deliveries.receive,
        { deliveryId, lines: [came(world, args)] },
        code,
      );
    await wrong({ lot: "" }, "LOT_MISSING");
    await wrong({}, "DATE_MISSING");
    await wrong({ expiresOn: isoDay(-1) }, "DATE_PASSED");
    await wrong({ expiresOn: "x" }, "DATE_INVALID");
    await wrong({ pieces: 1.5 }, "QUANTITY_INVALID");
    await wrong({ pieces: 0 }, "NOTHING_CHOSEN");
    await wrong({ piecesPerPallet: 0 }, "PER_PALLET_INVALID");
    await wrong({ pieces: 6_100, expiresOn: isoDay(90) }, "TOO_MANY_PALLETS");
    const two = (more: object) => ({
      deliveryId,
      lines: [came(world, { expiresOn: isoDay(90) }), came(world, more)],
    });
    await refuse(
      world,
      deliveries.receive,
      two({ expiresOn: isoDay(80) }),
      "LOT_OTHER_DATE",
    );
    await refuse(
      world,
      deliveries.receive,
      two({ productId: label }),
      "LOT_OTHER_PRODUCT",
    );
    await done(
      world,
      deliveries.receive,
      two({ expiresOn: isoDay(80), lot: "FR-2" }),
    );
    const check = (args: object) =>
      read(world, lots.check, {
        productId: world.products.film,
        code: "FR-1",
        ...args,
      });
    expect(await check({ expiresOn: isoDay(90) })).toBeNull();
    expect(await check({ expiresOn: isoDay(70) })).toMatchObject({
      code: "LOT_OTHER_DATE",
      values: { date: isoDay(90) },
    });
    expect(await check({ productId: label })).toMatchObject({
      code: "LOT_OTHER_PRODUCT",
      values: { product: "Film roll" },
    });
    // Nothing is said about a product of another warehouse.
    await world.t.run((ctx) =>
      ctx.db.patch(label, { warehouseId: world.warehouses.bravoA }),
    );
    expect(await check({ productId: label })).toBeNull();
  });

  it("asks first, and the request becomes an order", async () => {
    const world = await createStockWorld();
    const deliveryId = await expected(world, { asked: true, supplierName: "" });
    const lines = [came(world)];
    await refuse(
      world,
      deliveries.receive,
      { deliveryId, lines },
      "NOT_ORDERED_YET",
    );
    const order = {
      buildingId: world.buildingId,
      deliveryId,
      asked: false,
      expectedOn: isoDay(1),
      lines: [{ productId: world.products.film, quantity: 240 }],
      reference: "PO-9",
    };
    await refuse(
      world,
      deliveries.save,
      { ...order, supplierName: "" },
      "SUPPLIER_NEEDED",
    );
    const { historyId } = await done(world, deliveries.save, {
      ...order,
      supplierName: "Siam Film",
    });
    expect(await world.get(deliveryId)).toMatchObject({
      status: "EXPECTED",
      reference: "PO-9",
    });
    await undo(world, historyId);
    const cancelled = await done(world, deliveries.cancel, { deliveryId });
    await refuse(
      world,
      deliveries.receive,
      { deliveryId, lines },
      "DELIVERY_CANCELLED",
    );
    await undo(world, cancelled.historyId);
    expect(
      await read(world, deliveries.list, { buildingId: world.buildingId }),
    ).toMatchObject({ items: [{ status: "REQUESTED" }] });
  });

  it("keeps goods that were apart, or sends them back", async () => {
    const world = await createStockWorld();
    await setUp(world);
    const deliveryId = await expected(world);
    await done(world, deliveries.receive, {
      deliveryId,
      lines: [came(world, { pieces: 400 })],
    });
    const [kept] = await world.rows("stockKeptApart");
    const keptId = kept!._id;
    const args = { keptId, keep: true };
    await refuse(
      world,
      deliveries.decide,
      { ...args, piecesPerPallet: 0 },
      "PER_PALLET_INVALID",
    );
    await refuse(
      world,
      deliveries.decide,
      { ...args, piecesPerPallet: 1 },
      "TOO_MANY_PALLETS",
    );
    const { palletIds, historyId } = await done(world, deliveries.decide, args);
    expect(palletIds).toHaveLength(2);
    await refuse(world, deliveries.decide, args, "DECIDED_ALREADY");
    await undo(world, historyId);
    const before = await live(world);
    await done(world, deliveries.decide, {
      keptId,
      keep: false,
      reference: "RT-1",
    });
    expect(await live(world)).toEqual(before);
    expect(await last(world)).toMatchObject({
      kind: "SUPPLIER_RETURN",
      lines: [],
    });
  });

  it("refuses what cannot be expected", async () => {
    const world = await createStockWorld();
    const wrong = async (args: object, code: string) =>
      refuse(
        world,
        deliveries.save,
        {
          buildingId: world.buildingId,
          asked: false,
          supplierName: "Siam Film",
          expectedOn: isoDay(1),
          lines: [{ productId: world.products.film, quantity: 1 }],
          ...args,
        },
        code,
      );
    await wrong({ lines: [] }, "NOTHING_CHOSEN");
    await wrong({ supplierName: " " }, "SUPPLIER_NEEDED");
    await wrong({ expectedOn: isoDay(-1) }, "DATE_IN_THE_PAST");
    await wrong({ note: "x".repeat(501) }, "TEXT_TOO_LONG");
    await wrong(
      { lines: [{ productId: world.products.film, quantity: -1 }] },
      "QUANTITY_INVALID",
    );
  });
});

describe("returns", () => {
  it("come back as new pallets on hold, at most what left", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet({
      at: ["A01", 0, 0],
      expiresOn: isoDay(60),
    });
    const { documentId } = await done(world, shipments.save, {
      buildingId: world.buildingId,
      to: { kind: "CUSTOMER", name: "Siam Print" },
      leavesOn: isoDay(),
      lines: [],
      byHand: [palletId],
    });
    const { dispatchId } = await done(world, shipments.send, {
      shipmentId: documentId,
      palletIds: [],
      rest: "KEEP",
      reference: "DN-77",
    });
    const at = { buildingId: world.buildingId };
    const back = {
      dispatchId,
      lines: [{ palletId, pieces: 40 }],
      reason: "DAMAGED",
      hold: true,
    };
    const wrong = (args: object, code: string) =>
      refuse(world, returns.comeBack, { ...back, ...args }, code);
    await wrong({ reason: "" }, "REASON_NEEDED");
    await wrong({ lines: [] }, "NOTHING_CHOSEN");
    await wrong({ lines: [{ palletId, pieces: 101 }] }, "MORE_THAN_SENT");
    await wrong({ lines: [{ palletId, pieces: -1 }] }, "QUANTITY_INVALID");
    const stranger = await world.pallet();
    await wrong(
      { lines: [{ palletId: stranger, pieces: 1 }] },
      "PALLET_NOT_IN_SHIPMENT",
    );
    const { palletIds, historyId } = await done(world, returns.comeBack, back);
    expect(await world.get(palletIds[0]!)).toMatchObject({
      quantity: 40,
      holdReason: "CAME_BACK_CHECK",
      expiresOn: isoDay(60),
    });
    expect(await last(world)).toMatchObject({
      kind: "CUSTOMER_RETURN",
      reason: "DAMAGED",
      party: "Siam Print",
      lines: [{ pieces: 40 }],
    });
    await wrong({ lines: [{ palletId, pieces: 61 }] }, "MORE_THAN_SENT");
    const find = (text: string) =>
      read(world, returns.returnable, { ...at, text });
    expect(await find("dn-77")).toMatchObject({
      items: [{ pallets: [{ pieces: 100, returned: 40 }] }],
    });
    expect(await find("nobody")).toMatchObject({ items: [] });
    await done(world, returns.comeBack, {
      ...back,
      lines: [{ palletId, pieces: 60 }],
      hold: false,
    });
    expect(await find("dn-77")).toMatchObject({ items: [] });
    // Everything came back, but the paper is still found.
    expect(
      await read(world, papers.find, { ...at, text: " dn-77 " }),
    ).toMatchObject({
      items: [{ kind: "sent", id: dispatchId, paper: "DN-77" }],
      more: false,
    });
    expect(await read(world, undoFn, { historyId })).toMatchObject({
      code: "CHANGED_SINCE",
    });
    await undo(world, (await last(world))!._id);
    await undo(world, historyId);
    expect(await find("dn-77")).toMatchObject({
      items: [{ pallets: [{ returned: 0 }] }],
    });
  });
});

describe("a part of a pallet that comes back", () => {
  it("has the lot it left with, whatever the rest got since", async () => {
    const world = await createStockWorld();
    const { buildingId } = world;
    const palletId = await world.pallet({ at: ["A01", 0, 0] });
    await world.t.run((ctx) =>
      ctx.db.insert("stockProducts", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        productId: world.products.film,
        shelfLifeDays: 90,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    const give = (code: string, days: number) =>
      done(world, lots.give, {
        buildingId,
        palletIds: [palletId],
        lot: { code, expiresOn: isoDay(days) },
      });
    await give("LOT-A", 30);
    const { documentId } = await done(world, shipments.save, {
      buildingId,
      to: { kind: "CUSTOMER", name: "Siam Print" },
      leavesOn: isoDay(),
      lines: [{ productId: world.products.film, unit: "PIECES", quantity: 40 }],
      byHand: [],
    });
    const { dispatchId } = await done(world, shipments.send, {
      shipmentId: documentId,
      palletIds: [],
      rest: "KEEP",
    });
    await give("LOT-B", 60);
    const { palletIds } = await done(world, returns.comeBack, {
      dispatchId,
      lines: [{ palletId, pieces: 40 }],
      reason: "DAMAGED",
      hold: false,
    });
    const known = await world.rows("stockLots");
    const lotA = known.find(({ code }) => code === "LOT-A")!;
    expect(await world.get(palletIds[0]!)).toMatchObject({
      quantity: 40,
      lot: "LOT-A",
      lotId: lotA._id,
      expiresOn: isoDay(30),
    });
    expect(await world.get(palletId)).toMatchObject({
      quantity: 60,
      lot: "LOT-B",
    });
  });
});

describe("products and minimum stock", () => {
  it("shows what is here, coming and wanted, and asks for it", async () => {
    const world = await createStockWorld();
    const { historyId } = await setUp(world);
    const productId = world.products.film;
    const at = { buildingId: world.buildingId };
    await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A01", 1, 0], holdReason: "WET" });
    await world.pallet();
    await world.pallet({ at: ["B01", 0, 0] });
    const least = { ...at, productId, least: 500 };
    const wrong = (args: object, code: string) =>
      refuse(world, products.setMinimum, { ...least, ...args }, code);
    await wrong({ orderUpTo: 400 }, "ORDER_LEVEL_TOO_LOW");
    await wrong({ least: 0 }, "QUANTITY_INVALID");
    await wrong({ least: null }, "NOTHING_CHANGED");
    const minimum = await done(world, products.setMinimum, least);
    expect(await lowIn(world)).toMatchObject({
      items: [{ here: 300, coming: 0, wanted: { pieces: 700, pallets: 7 } }],
    });
    const detail = await read(world, products.detail, { ...at, productId });
    expect(detail).toMatchObject({
      here: {
        pieces: 300,
        free: { pieces: 100 },
        onHold: { pieces: 100 },
        waiting: { pieces: 100 },
      },
      buildings: expect.arrayContaining([
        expect.objectContaining({ name: "Building B", pieces: 100 }),
      ]) as unknown,
      settings: { unitCost: 2.5, supplierName: "Siam Film" },
      wanted: 700,
    });
    const all = { ...at, productIds: [productId, world.products.label] };
    const asked = await done(world, deliveries.askAll, all);
    expect(await world.rows("stockDeliveries")).toMatchObject([
      {
        status: "REQUESTED",
        supplierName: "Siam Film",
        lines: [{ quantity: 700 }],
      },
    ]);
    await refuse(world, deliveries.askAll, all, "NOTHING_NEEDED");
    expect(await lowIn(world)).toMatchObject({
      items: [{ coming: 700, wanted: { pieces: 0 } }],
    });
    await undo(world, asked.historyId);
    await done(world, products.setMinimum, { ...least, least: null });
    expect(await lowIn(world)).toMatchObject({ items: [] });
    expect(await read(world, undoFn, { historyId: minimum.historyId })).toEqual(
      expect.objectContaining({ code: "CHANGED_SINCE" }),
    );
    await undo(world, historyId);
    expect(await world.rows("stockProducts")).toEqual([]);
  });

  it("asks for whole pallets of goods that are weighed", async () => {
    const world = await createStockWorld();
    await world.t.run((ctx) =>
      ctx.db.patch(world.products.film, { unit: "kg" }),
    );
    await setUp(world, { piecesPerPallet: 16.8 });
    const at = { buildingId: world.buildingId };
    const productId = world.products.film;
    await done(world, products.setMinimum, {
      ...at,
      productId,
      least: 1,
      orderUpTo: 50,
    });
    // 50.4 divided by 16.8 is a little more than three for a computer.
    expect(await lowIn(world)).toMatchObject({
      items: [{ wanted: { pieces: 50.4, pallets: 3 } }],
    });
    await done(world, deliveries.askAll, { ...at, productIds: [productId] });
    const [delivery] = await world.rows("stockDeliveries");
    expect(delivery!.lines[0]!.quantity).toBe(50.4);
    const { documentId: deliveryId } = await done(world, deliveries.save, {
      ...at,
      deliveryId: delivery!._id,
      asked: false,
      supplierName: "Siam Film",
      expectedOn: delivery!.expectedOn,
      lines: [{ productId, quantity: 50.4 }],
    });
    const came = await done(world, deliveries.receive, {
      deliveryId,
      lines: [{ productId, pieces: 50.4, piecesPerPallet: 16.8, lot: "K" }],
    });
    // Three times 16.8 is a little less than 50.4 for a computer.
    expect((await world.get(came.historyId))!.lines[0]!.pieces).toBe(50.4);
    expect((await world.rows("stockDailyFlow"))[0]!.pieces).toBe(50.4);
  });

  it("counts everything that waits, also a very large import", async () => {
    const world = await createStockWorld();
    await setUp(world);
    const at = { buildingId: world.buildingId };
    const first = await world.pallet();
    await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(first))!;
      void _id;
      void _creationTime;
      for (let i = 0; i < 519; i++)
        await ctx.db.insert("finishedGoodsPallets", {
          ...row,
          code: `W-${i}`,
        });
    });
    const productId = world.products.film;
    await done(world, products.setMinimum, {
      ...at,
      productId,
      least: 51_000,
      orderUpTo: 52_000,
    });
    // 520 pallets of 100 are here.
    expect(await lowIn(world)).toEqual({ items: [], more: false });
    await refuse(
      world,
      deliveries.askAll,
      { ...at, productIds: [productId] },
      "NOTHING_NEEDED",
    );
  });

  it("refuses settings that cannot be right", async () => {
    const world = await createStockWorld();
    await setUp(world);
    const wrong = (args: object, code: string) =>
      refuse(
        world,
        products.save,
        { productId: world.products.film, ...args },
        code,
      );
    await wrong({}, "NOTHING_CHANGED");
    await wrong({ piecesPerPallet: 100 }, "NOTHING_CHANGED");
    await wrong({ piecesPerPallet: 0 }, "PER_PALLET_INVALID");
    await wrong(
      { size: { widthMm: 10, depthMm: 1_000, heightMm: 1_000 } },
      "SIZE_INVALID",
    );
    await wrong({ shelfLifeDays: 0 }, "SHELF_LIFE_INVALID");
    await wrong({ unitCost: -1 }, "COST_INVALID");
  });
});

describe("lots", () => {
  const received = async (world: StockWorld) => {
    await setUp(world, { shelfLifeDays: 180 });
    const { documentId } = await done(world, deliveries.save, {
      buildingId: world.buildingId,
      asked: false,
      supplierName: "Siam Film",
      expectedOn: isoDay(),
      lines: [{ productId: world.products.film, quantity: 200 }],
    });
    const { palletIds } = await done(world, deliveries.receive, {
      deliveryId: documentId,
      lines: [
        {
          productId: world.products.film,
          pieces: 200,
          piecesPerPallet: 100,
          lot: "FR-1",
          expiresOn: isoDay(20),
        },
      ],
    });
    const [lot] = await world.rows("stockLots");
    return { palletIds, lotId: lot!._id };
  };

  it("are corrected on every pallet, and undo puts it back", async () => {
    const world = await createStockWorld();
    const { palletIds, lotId } = await received(world);
    const save = (args: object) => ({ lotId, reason: "TYPED_WRONG", ...args });
    const wrong = (args: object, code: string) =>
      refuse(world, lots.save, save(args), code);
    await wrong({}, "NOTHING_CHANGED");
    await wrong({ expiresOn: isoDay(-2) }, "DATE_BEFORE_ARRIVAL");
    await wrong({ expiresOn: "x" }, "DATE_INVALID");
    await wrong({ supplierLot: "9", reason: "because" }, "REASON_NEEDED");
    const { historyId, left } = await done(
      world,
      lots.save,
      save({ expiresOn: isoDay(90), supplierLot: "SF-9", unitCost: 3 }),
    );
    expect(left).toBe(0);
    expect(await world.get(palletIds[0]!)).toMatchObject({
      expiresOn: isoDay(90),
    });
    expect(await read(world, lots.get, { code: "fr-1" })).toMatchObject({
      supplierLot: "SF-9",
      left: 200,
      value: 600,
      pallets: [{ pieces: 100 }, { pieces: 100 }],
      gone: [],
    });
    await undo(world, historyId);
    expect(await world.get(palletIds[1]!)).toMatchObject({
      expiresOn: isoDay(20),
    });
  });

  it("are found by their codes, however they are typed", async () => {
    const world = await createStockWorld();
    await received(world);
    const [lot] = await world.rows("stockLots");
    expect(
      await read(world, lots.ids, { codes: ["fr-1", "FR-1", "", "gone"] }),
    ).toEqual([{ id: lot!._id, code: "FR-1", productId: world.products.film }]);
  });

  it("have no date when their product has none", async () => {
    const world = await createStockWorld();
    const { documentId: deliveryId } = await done(world, deliveries.save, {
      buildingId: world.buildingId,
      asked: false,
      supplierName: "Siam Film",
      expectedOn: isoDay(),
      lines: [{ productId: world.products.film, quantity: 200 }],
    });
    const line = {
      productId: world.products.film,
      pieces: 100,
      piecesPerPallet: 100,
      lot: "FR-1",
    };
    await refuse(
      world,
      deliveries.receive,
      { deliveryId, lines: [{ ...line, productId: world.products.label }] },
      "PRODUCT_NOT_IN_DELIVERY",
    );
    await done(world, deliveries.receive, { deliveryId, lines: [line] });
    const [lot] = await world.rows("stockLots");
    const date = { lotId: lot!._id, expiresOn: isoDay(30) };
    await refuse(world, lots.save, date, "PRODUCT_WITHOUT_DATES");
    // Dates were turned on later: the old lot gets one before more comes in.
    await setUp(world, { shelfLifeDays: 180 });
    const dated = {
      deliveryId,
      lines: [{ ...line, expiresOn: isoDay(30) }],
    };
    await refuse(world, deliveries.receive, dated, "LOT_WITHOUT_DATE");
    await done(world, lots.save, date);
    await done(world, deliveries.receive, dated);
    expect(
      (await live(world)).every(({ expiresOn }) => expiresOn === isoDay(30)),
    ).toBe(true);
  });

  it("are given to pallets from before lots were kept", async () => {
    const world = await createStockWorld();
    await setUp(world, { shelfLifeDays: 180 });
    const old = await world.pallet({ lot: "old-7", days: 40 });
    const none = await world.pallet({ at: ["A01", 0, 0], days: 3 });
    const label = await world.pallet({ product: "label" });
    const give = (palletIds: string[], code: string, expiresOn?: string) => ({
      buildingId: world.buildingId,
      palletIds,
      lot: { code, ...(expiresOn ? { expiresOn } : {}) },
    });
    for (const [args, code] of [
      [give([], "OLD-7", isoDay(9)), "NO_PALLETS"],
      [give([old, label], "OLD-7", isoDay(9)), "LOT_ONE_PRODUCT"],
      [give([old], " ", isoDay(9)), "LOT_MISSING"],
      [give([old], "OLD-7"), "LOT_DATE_NEEDED"],
      [give([old], "OLD-7", "soon"), "DATE_INVALID"],
      [give([old], "O".repeat(25), isoDay(9)), "LOT_TOO_LONG"],
      [give([label], "L-1", isoDay(9)), "PRODUCT_WITHOUT_DATES"],
    ] as const)
      await refuse(world, lots.give, args, code);
    expect(await world.rows("stockLots")).toEqual([]);

    // They have been here for a while, so the date may have passed already.
    const { historyId, documentId } = await done(
      world,
      lots.give,
      give([old], "OLD-7", isoDay(-1)),
    );
    expect(await world.rows("stockLots")).toMatchObject([
      {
        _id: documentId,
        code: "OLD-7",
        receivedOn: isoDay(-40),
        expiresOn: isoDay(-1),
        unitCost: 2.5,
      },
    ]);
    expect(await last(world)).toMatchObject({
      kind: "CORRECTED",
      text: {
        key: "pallets.lotSet",
        values: { pallets: 1, product: "Film roll", lot: "OLD-7" },
      },
      lines: [],
    });
    // A known lot brings its own date, whoever types it in capitals or not.
    await refuse(
      world,
      lots.give,
      give([none], "OLD-7", isoDay(5)),
      "LOT_OTHER_DATE",
    );
    await done(world, lots.give, give([old, none], "old-7"));
    expect(await world.get(none)).toMatchObject({
      lot: "OLD-7",
      lotId: documentId,
      expiresOn: isoDay(-1),
    });
    await refuse(world, lots.give, give([none], "OLD-7"), "NOTHING_CHANGED");
    await refuse(world, lots.give, give([label], "OLD-7"), "LOT_OTHER_PRODUCT");
    expect(await read(world, lots.get, { code: "OLD-7" })).toMatchObject({
      left: 200,
      pallets: [{}, {}],
    });

    await undo(world, historyId);
    expect(await world.get(old)).toMatchObject({ lot: "old-7" });
    expect((await world.get(old))!.lotId).toBeUndefined();
    expect((await world.get(old))!.expiresOn).toBeUndefined();
  });

  it("never expire before they arrived", async () => {
    const world = await createStockWorld();
    await setUp(world, { shelfLifeDays: 180 });
    const id = await world.pallet({ days: 2 });
    await done(world, lots.give, {
      buildingId: world.buildingId,
      palletIds: [id],
      lot: { code: "X", expiresOn: isoDay(-30) },
    });
    expect(await world.rows("stockLots")).toMatchObject([
      { receivedOn: isoDay(-30), expiresOn: isoDay(-30) },
    ]);
  });

  it("go on hold in one building, and their shipment is short", async () => {
    const world = await createStockWorld();
    const { palletIds, lotId } = await received(world);
    const [first] = palletIds;
    await world.t.run(async (ctx) => {
      // Put away the way the screens of the pallets part do it.
      const placement = await ctx.db.insert("finishedGoodsPlacements", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        palletId: first!,
        buildingId: world.buildingId,
        floorId: (await ctx.db.get(world.places.A01.zoneId))!.floorId,
        zoneId: world.places.A01.zoneId,
        locationId: world.places.A01.id,
        positionCode: "A01-1-1",
        qrValue: "x",
        mode: "GEOMETRIC",
        slot: { c: 0, l: 0 },
        xMm: 100,
        yMm: 100,
        zMm: 0,
        widthMm: 1_100,
        depthMm: 1_000,
        heightMm: 1_000,
        rotation: 0,
        status: "STORED",
        createdAt: 0,
        createdByUserId: world.userA,
        updatedAt: 0,
        updatedByUserId: world.userA,
      });
      await ctx.db.patch(first!, { placementId: placement, status: "STORED" });
    });
    const { documentId: shipmentId } = await done(world, shipments.save, {
      buildingId: world.buildingId,
      leavesOn: isoDay(1),
      lines: [{ productId: world.products.film, unit: "PALLETS", quantity: 1 }],
      byHand: [],
    });
    const hold = {
      lotId,
      buildingId: world.buildingId,
      on: true,
      reason: "Smells odd",
    };
    await refuse(world, lots.hold, { ...hold, reason: "" }, "REASON_NEEDED");
    await refuse(
      world,
      lots.hold,
      { ...hold, buildingId: world.otherBuildingId },
      "NOTHING_TO_HOLD",
    );
    await refuse(world, lots.hold, { ...hold, on: false }, "NOTHING_ON_HOLD");
    const { historyId } = await done(world, lots.hold, hold);
    expect(await world.get(first!)).toMatchObject({ holdReason: "Smells odd" });
    expect(await world.get(first!)).not.toHaveProperty("shipmentId");
    expect(await read(world, shipments.get, { shipmentId })).toMatchObject({
      pallets: [],
      short: [{ quantity: 1 }],
    });
    await undo(world, historyId);
    expect(await world.get(first!)).toMatchObject({ shipmentId });
    await done(world, lots.hold, hold);
    await done(world, lots.hold, { ...hold, on: false, reason: "" });
    expect(await world.get(first!)).not.toHaveProperty("holdReason");
  });

  it("take their pallets off shipments that may not be short", async () => {
    const world = await createStockWorld();
    await rules(world, { shortShipments: "BLOCK" });
    const lotId = await world.t.run((ctx) =>
      ctx.db.insert("stockLots", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        productId: world.products.film,
        code: "L1",
        codeKey: "L1",
        receivedOn: isoDay(-9),
        createdAt: 0,
        createdByUserId: world.userA,
        updatedAt: 0,
        updatedByUserId: world.userA,
      }),
    );
    // Pallets from before lots were kept only have the lot's code.
    await world.pallet({ at: ["A01", 0, 0], lot: "L1", days: 9 });
    await world.pallet({ at: ["A01", 1, 0], lot: "L2", days: 1 });
    const planned = async (quantity: number) =>
      (
        await done(world, shipments.save, {
          buildingId: world.buildingId,
          leavesOn: isoDay(1),
          lines: [
            { productId: world.products.film, unit: "PALLETS", quantity },
          ],
          byHand: [],
        })
      ).documentId as Id<"stockShipments">;
    const hold = {
      lotId,
      buildingId: world.buildingId,
      on: true,
      reason: "Wet",
    };
    const two = await planned(2);
    const { historyId } = await done(world, lots.hold, hold);
    expect(await world.get(two)).toMatchObject({
      status: "PLANNED",
      lines: [{ quantity: 1 }],
    });
    await undo(world, historyId);
    await done(world, shipments.cancel, { shipmentId: two });
    const one = await planned(1);
    await done(world, lots.hold, hold);
    expect(await world.get(one)).toMatchObject({
      status: "CANCELLED",
      lines: [],
    });
  });
});
