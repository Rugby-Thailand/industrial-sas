/** The most one change may do, with the limits of the real database. */
import { expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as deliveries from "../../convex/stock/deliveries";
import * as lots from "../../convex/stock/lots";
import * as shipments from "../../convex/stock/shipments";
import * as transfers from "../../convex/stock/transfers";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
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
    readonly dispatchId: Id<"stockDispatches">;
    readonly palletIds: Id<"finishedGoodsPallets">[];
  };
};

const MOST = 60;

it("refuses more pieces than sixty pallets hold", async () => {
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

it("receives, books, sends, takes in and holds sixty pallets at once", async () => {
  const world = await createStockWorld();
  const productId = world.products.film;
  // The shelf is far too small for them; places are not what this is about.
  for (let i = 0; i < MOST; i++)
    await world.pallet({ at: ["SH1", i, 0], days: i });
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
