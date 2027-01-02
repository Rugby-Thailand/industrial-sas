import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as arrivals from "../../convex/stock/arrivals";
import * as deliveries from "../../convex/stock/deliveries";
import * as history from "../../convex/stock/history";
import * as lots from "../../convex/stock/lots";
import * as papers from "../../convex/stock/papers";
import * as products from "../../convex/stock/products";
import * as returns from "../../convex/stock/returns";
import * as road from "../../convex/stock/road";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import * as transfers from "../../convex/stock/transfers";
import { recordEntitlement } from "../fixtures/convex-tenant-world";
import { dashboardRows } from "../fixtures/dashboard-world";
import { expectRefused } from "../fixtures/domain-results";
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

const query = (world: StockWorld, fn: unknown, args: object = {}) =>
  call(world, fn, { warehouseId: world.warehouseId, ...args });

/** One record of every kind, and a call of every command on them. */
async function everything() {
  const world = await createStockWorld();
  const { buildingId, otherBuildingId } = world;
  const productId = world.products.film;
  const pallets = [
    await world.pallet({ at: ["A01", 0, 0] }),
    await world.pallet({ at: ["A01", 1, 0] }),
    await world.pallet({ at: ["A02", 0, 0] }),
  ];
  const plan = (to: object, palletId: string) => ({
    buildingId,
    to,
    leavesOn: isoDay(1),
    lines: [],
    byHand: [palletId],
  });
  const customer = { kind: "CUSTOMER", name: "Siam Print" };
  const building = { kind: "BUILDING", buildingId: otherBuildingId, name: "" };
  const shipment = plan(customer, pallets[0]!);
  const { documentId: shipmentId } = await done(
    world,
    shipments.save,
    shipment,
  );
  const send = { palletIds: [], rest: "KEEP" };
  const left = await done(world, shipments.save, plan(customer, pallets[1]!));
  const { dispatchId } = await done(world, shipments.send, {
    shipmentId: left.documentId,
    ...send,
  });
  const moved = await done(world, shipments.save, plan(building, pallets[2]!));
  await done(world, shipments.send, { shipmentId: moved.documentId, ...send });
  const [transfer] = await world.rows("stockTransfers");
  const delivery = {
    buildingId,
    asked: false,
    supplierName: "Siam Film",
    expectedOn: isoDay(1),
    lines: [{ productId, quantity: 200 }],
  };
  const { documentId: deliveryId } = await done(
    world,
    deliveries.save,
    delivery,
  );
  const line = { productId, piecesPerPallet: 100, lot: "FR-1" };
  await done(world, deliveries.receive, {
    deliveryId: (await done(world, deliveries.save, delivery)).documentId,
    lines: [{ ...line, pieces: 300 }],
  });
  const [kept] = await world.rows("stockKeptApart");
  const [lot] = await world.rows("stockLots");
  const lotId = lot!._id;

  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("C-1", "Siam Print"),
  );

  const commands: readonly [string, unknown, object, string][] = [
    ["shipments.save", shipments.save, shipment, "stock.plan"],
    ["shipments.cancel", shipments.cancel, { shipmentId }, "stock.plan"],
    ["shipments.fill", shipments.fill, { shipmentId }, "stock.plan"],
    [
      "shipments.bringOut",
      shipments.bringOut,
      { shipmentId },
      "stock.pallets.move",
    ],
    [
      "shipments.tick",
      shipments.tick,
      { shipmentId, palletId: pallets[0], on: true },
      "stock.goods.handle",
    ],
    [
      "shipments.send",
      shipments.send,
      { shipmentId, ...send },
      "stock.goods.handle",
    ],
    [
      "transfers.arrive",
      transfers.arrive,
      { transferId: transfer!._id, palletIds: [pallets[2]], lost: false },
      "stock.goods.handle",
    ],
    ["deliveries.save", deliveries.save, delivery, "stock.plan"],
    ["deliveries.cancel", deliveries.cancel, { deliveryId }, "stock.plan"],
    [
      "deliveries.closeRest",
      deliveries.closeRest,
      { deliveryId, reason: "None" },
      "stock.plan",
    ],
    [
      "deliveries.askAll",
      deliveries.askAll,
      { buildingId, productIds: [productId] },
      "stock.plan",
    ],
    [
      "deliveries.receive",
      deliveries.receive,
      { deliveryId, lines: [{ ...line, pieces: 1 }] },
      "stock.goods.handle",
    ],
    [
      "deliveries.decide",
      deliveries.decide,
      { keptId: kept!._id, keep: true },
      "stock.approve",
    ],
    [
      "returns.comeBack",
      returns.comeBack,
      {
        dispatchId,
        lines: [{ palletId: pallets[1], pieces: 1 }],
        reason: "DAMAGED",
        hold: true,
      },
      "stock.goods.handle",
    ],
    [
      "road.change",
      road.change,
      { dispatchId, set: { trackingNumber: "TH-1" } },
      "stock.goods.handle",
    ],
    ["road.delivered", road.delivered, { dispatchId }, "stock.goods.handle"],
    [
      "road.notDelivered",
      road.notDelivered,
      { dispatchId },
      "stock.goods.handle",
    ],
    [
      "arrivals.confirm",
      arrivals.confirm,
      { dispatchId, notAll: [] },
      "stock.goods.handle",
    ],
    [
      "arrivals.takeBack",
      arrivals.takeBack,
      { dispatchId },
      "stock.goods.handle",
    ],
    [
      "settings.saveCustomer",
      settings.saveCustomer,
      { customerId, set: { scan: true } },
      "stock.places",
    ],
    [
      "products.save",
      products.save,
      { productId, piecesPerPallet: 90 },
      "stock.places",
    ],
    [
      "products.setMinimum",
      products.setMinimum,
      { buildingId, productId, least: 10 },
      "stock.places",
    ],
    ["lots.save", lots.save, { lotId, supplierLot: "9" }, "stock.approve"],
    [
      "lots.hold",
      lots.hold,
      { lotId, buildingId, on: true, reason: "Wet" },
      "stock.approve",
    ],
  ];
  const at = { buildingId };
  /** The last one: what it answers where there is nothing, unless null. */
  const reads: readonly [string, unknown, object, object?][] = [
    ["shipments.list", shipments.list, at],
    ["shipments.get", shipments.get, { shipmentId }],
    ["shipments.sent", shipments.sent, at],
    ["shipments.dispatch", shipments.dispatch, { dispatchId }],
    ["road.list", road.list, {}, { items: [], more: false }],
    ["road.due", road.due, {}, { times: [], moreAt: null }],
    ["arrivals.truck", arrivals.truck, { shipmentId: left.documentId }],
    ["arrivals.sending", arrivals.sending, { dispatchId }],
    ["transfers.coming", transfers.coming, at],
    ["transfers.leaving", transfers.leaving, at],
    ["deliveries.list", deliveries.list, at],
    ["deliveries.get", deliveries.get, { deliveryId }],
    ["deliveries.keptApart", deliveries.keptApart, at],
    ["returns.returnable", returns.returnable, at],
    ["papers.find", papers.find, { ...at, text: "d" }],
    ["products.detail", products.detail, { ...at, productId }],
    ["products.minimums", products.minimums, at],
    ["lots.get", lots.get, { lotId }],
  ];
  return { world, commands, reads, lotId, productId };
}

/** Takes one right away from every role. */
const without = (world: StockWorld, code: string) =>
  world.t.run(async (ctx) => {
    for (const row of await ctx.db.query("rolePermissions").collect())
      if (row.permissionCode === code) await ctx.db.delete(row._id);
  });

describe("who may do it", () => {
  it("needs the right of each command, and nothing is written without it", async () => {
    const { world, commands } = await everything();
    const count = async () => (await world.rows("stockHistory")).length;
    const before = await count();
    for (const right of new Set(commands.map(([, , , code]) => code)))
      await without(world, right);
    for (const [name, fn, args] of commands)
      expect(await ask(world, fn, args), name).toMatchObject({
        ok: false,
        denial: { code: "AUTHORIZATION_DENIED" },
      });
    expect(await count()).toBe(before);
  });

  it("asks for exactly that right", async () => {
    const codes = [
      "stock.plan",
      "stock.pallets.move",
      "stock.goods.handle",
      "stock.approve",
      "stock.places",
    ];
    for (const right of codes) {
      const { world, commands } = await everything();
      for (const code of codes) if (code !== right) await without(world, code);
      for (const [name, fn, args, needs] of commands)
        expect(
          await ask(world, fn, args),
          `${name} with ${right}`,
        ).toMatchObject({ ok: needs === right });
    }
  });

  it("needs the right to write off for pallets that were lost on the way", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet({ at: ["A01", 0, 0] });
    const at = { buildingId: world.buildingId };
    const { documentId: shipmentId } = await done(world, shipments.save, {
      ...at,
      to: { kind: "BUILDING", buildingId: world.otherBuildingId, name: "" },
      leavesOn: isoDay(),
      lines: [],
      byHand: [palletId],
    });
    await done(world, shipments.send, {
      shipmentId,
      palletIds: [],
      rest: "KEEP",
    });
    const [transfer] = await world.rows("stockTransfers");
    const arrive = { transferId: transfer!._id, palletIds: [] };
    await without(world, "stock.approve");
    expectRefused(
      await ask(world, transfers.arrive, { ...arrive, lost: true }),
      "NOT_ALLOWED",
    );
    // It stays on the way, or it comes after all.
    expect(await world.get(palletId)).toMatchObject({
      transferId: transfer!._id,
    });
    await done(world, transfers.arrive, {
      ...arrive,
      palletIds: [palletId],
      lost: false,
    });
  });

  it.each([undefined, "Fell off"])(
    "needs the same right to undo such a loss (%s)",
    async (reason) => {
      const world = await createStockWorld();
      const palletId = await world.pallet({ at: ["A01", 0, 0] });
      const { documentId: shipmentId } = await done(world, shipments.save, {
        buildingId: world.buildingId,
        to: { kind: "BUILDING", buildingId: world.otherBuildingId, name: "" },
        leavesOn: isoDay(),
        lines: [],
        byHand: [palletId],
      });
      await done(world, shipments.send, {
        shipmentId,
        palletIds: [],
        rest: "KEEP",
      });
      const [transfer] = await world.rows("stockTransfers");
      const { historyId } = await done(world, transfers.arrive, {
        transferId: transfer!._id,
        palletIds: [],
        lost: true,
        ...(reason ? { reason } : {}),
      });
      await without(world, "stock.approve");
      expectRefused(
        await ask(world, history.undo, { historyId }),
        "NOT_ALLOWED",
      );
      expect((await world.get(palletId))!.retirementKind).toBe("WRITTEN_OFF");
    },
  );

  it("lets the person who brings pallets out take that back", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet({ at: ["A01", 0, 0] });
    const { documentId: shipmentId } = await done(world, shipments.save, {
      buildingId: world.buildingId,
      to: { kind: "CUSTOMER", name: "Siam" },
      leavesOn: isoDay(),
      lines: [],
      byHand: [palletId],
    });
    await without(world, "stock.plan");
    const { historyId } = await done(world, shipments.bringOut, { shipmentId });
    await done(world, history.undo, { historyId });
    expect((await world.get(palletId))!.status).toBe("STORED");
  });

  it("brings no cost back without the right to see costs", async () => {
    const { world, lotId, productId } = await everything();
    await done(world, products.save, { productId, unitCost: 5 });
    const first = { productId: world.products.label, unitCost: 3 };
    const changes = [
      await done(world, products.save, first),
      await done(world, products.save, { productId, unitCost: 9 }),
      await done(world, lots.save, { lotId, unitCost: 7 }),
    ];
    const { historyId: other } = await done(world, lots.save, {
      lotId,
      supplierLot: "77",
    });
    await without(world, "stock.costs");
    for (const { historyId } of changes)
      expectRefused(
        await ask(world, history.undo, { historyId }),
        "NOT_ALLOWED",
      );
    // What has nothing to do with money can still go back.
    await done(world, history.undo, { historyId: other });
  });

  it("hides costs, and refuses them, without the right to see them", async () => {
    const { world, lotId, productId } = await everything();
    expect(
      expectAllowed(await query(world, lots.get, { lotId })),
    ).toHaveProperty("unitCost");
    await without(world, "stock.costs");
    const at = { buildingId: world.buildingId, productId };
    const lot = expectAllowed(await query(world, lots.get, { lotId }));
    expect(lot).not.toHaveProperty("unitCost");
    expect(lot).not.toHaveProperty("value");
    expect(
      expectAllowed(await query(world, products.detail, at)).settings,
    ).not.toHaveProperty("unitCost");
    for (const [fn, args] of [
      [lots.save, { lotId }],
      [products.save, { productId }],
    ] as const)
      expectRefused(
        await ask(world, fn, { ...args, unitCost: 1 }),
        "COST_RIGHT_NEEDED",
      );
  });
});

describe("another warehouse", () => {
  it("does not find records of this one", async () => {
    const { world, commands, reads } = await everything();
    const warehouseId = world.warehouses.bravoA;
    await world.t.run(async (ctx) => {
      // The same person works in both.
      for (const row of await ctx.db.query("memberships").collect())
        await ctx.db.patch(row._id, { scopeMode: "ORG_WIDE" });
    });
    const before = await world.rows("stockHistory");
    for (const [name, fn, args] of commands)
      expect(
        expectAllowed(await ask(world, fn, { ...args, warehouseId })),
        name,
      ).toMatchObject({
        written: false,
        error: { code: expect.stringMatching(/_NOT_FOUND$/) as unknown },
      });
    expect(await world.rows("stockHistory")).toEqual(before);
    for (const [name, fn, args, nothing = null] of reads) {
      expect(
        await query(world, fn, { ...args, warehouseId }),
        name,
      ).toMatchObject({ ok: true, value: nothing });
      expect(expectAllowed(await query(world, fn, args)), name).not.toBeNull();
    }
    const codes = ["FR-1"];
    expect(
      expectAllowed(await query(world, lots.ids, { codes, warehouseId })),
    ).toEqual([]);
  });

  it("of another organisation is refused", async () => {
    const { world, commands, reads } = await everything();
    const warehouseId = world.warehouses.alphaB;
    for (const [, fn, args] of [...commands, ...reads])
      await expect(ask(world, fn, { ...args, warehouseId })).rejects.toThrow(
        "WAREHOUSE_UNKNOWN",
      );
  });
});

describe("purchasing", () => {
  const order = (world: StockWorld) =>
    world.t.run(async (ctx) => {
      const audited = {
        createdAt: 0,
        createdByUserId: world.userA,
        updatedAt: 0,
        updatedByUserId: world.userA,
      };
      const orgId = world.orgA;
      const supplierId = await ctx.db.insert("procurementSuppliers", {
        orgId,
        name: "Siam Film Co., Ltd.",
        normalizedName: "siam film co., ltd.",
        status: "ACTIVE",
        currency: "THB",
        version: 1,
        ...audited,
      });
      const orderId = await ctx.db.insert("procurementOrders", {
        orgId,
        number: "PO-9",
        sequence: 9,
        status: "ACTIVE",
        supplierId,
        supplierName: "Siam Film Co., Ltd.",
        currency: "THB",
        destinationWarehouseId: world.warehouseId,
        destination: "Alpha",
        revision: 1,
        issuedRevision: 1,
        revisionStatus: "AUTHORIZED",
        dispatchStatus: "ISSUED",
        receivingStatus: "AWAITING",
        totalMinor: 0,
        nextLineNumber: 1,
        buyerUserId: world.userA,
        ...audited,
      });
      return { supplierId, orderId };
    });

  it("links an order only for people who receive orders", async () => {
    const world = await createStockWorld();
    await recordEntitlement(world, {
      orgId: world.orgA,
      key: "procurement",
      enabled: true,
    });
    await world.t.run(async (ctx) => {
      const [held] = await ctx.db.query("rolePermissions").take(1);
      const { _id, _creationTime, ...row } = held!;
      void [_id, _creationTime];
      await ctx.db.insert("rolePermissions", {
        ...row,
        permissionCode: "procurement.receipt.record",
      });
    });
    const { supplierId, orderId } = await order(world);
    const save = {
      buildingId: world.buildingId,
      asked: false,
      supplierName: "",
      supplierId,
      expectedOn: isoDay(1),
      purchaseOrderId: orderId,
      lines: [{ productId: world.products.film, quantity: 100 }],
    };
    expect(await query(world, deliveries.orders)).toMatchObject({
      value: { items: [{ id: orderId, number: "PO-9" }] },
    });
    const { documentId } = await done(world, deliveries.save, save);
    expect(await world.get(documentId as Id<"stockDeliveries">)).toMatchObject({
      supplierName: "Siam Film Co., Ltd.",
      purchaseOrderId: orderId,
    });
    // The company stopped using it; the right is still there.
    const using = (enabled: boolean) =>
      world.t.run(async (ctx) => {
        const rows = await ctx.db.query("entitlements").collect();
        const row = rows.find(({ key }) => key === "procurement")!;
        await ctx.db.patch(row._id, { enabled });
      });
    await using(false);
    expectRefused(await ask(world, deliveries.save, save), "ORDER_NOT_FOUND");
    await using(true);
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (row.permissionCode.startsWith("procurement"))
          await ctx.db.delete(row._id);
    });
    expect(await query(world, deliveries.orders)).toMatchObject({
      value: null,
    });
    expectRefused(await ask(world, deliveries.save, save), "ORDER_NOT_FOUND");
    expectRefused(
      await ask(world, deliveries.save, {
        ...save,
        purchaseOrderId: undefined,
      }),
      "SUPPLIER_NOT_FOUND",
    );
    // What is linked already stays, whoever changes the rest.
    await done(world, deliveries.save, {
      ...save,
      deliveryId: documentId,
      reference: "J-1",
    });
  });
});
