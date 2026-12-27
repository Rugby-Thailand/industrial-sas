/**
 * What is late and due as the goods move: a truck leaves with pallets of a job
 * and comes back, and every place that answers "late" or "due" follows at once.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as due from "../../convex/customers/due";
import * as alerts from "../../convex/dashboard/alerts";
import * as delivery from "../../convex/dashboard/delivery";
import * as stock from "../../convex/dashboard/stock";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as packing from "../../convex/stock/packing";
import * as shipments from "../../convex/stock/shipments";
import { expectRefused } from "../fixtures/domain-results";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
const day = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );
const today = day(0);

let requests = 0;
/** A job of three pallets that is two days late, and a sheet of that day. */
async function lateWorld() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object) =>
    call(world, fn, { warehouseId, requestId: `due-${++requests}`, ...args });
  const jobId = await insertPackJob(world, "FO-1", {
    productId: products.film,
    ordered: 1000,
    perPallet: 400,
    deliveryOn: day(-2),
  });
  const { customerId } = (await world.get(jobId))!;
  const pack = async (pieces: number) => {
    const answer = await ask(packing.full, { jobId, buildingId, pieces });
    expectWritten(answer);
    return (expectAllowed(answer).palletIds as PalletId[])[0]!;
  };
  const sheet = (factoryOrder: string) =>
    ask(jobScans.saveJobScans, {
      locationText: "Loose",
      items: [
        {
          factoryOrder,
          productBarcodeText: "FILM",
          quantity: 10,
          source: "MANUAL",
        },
      ],
    });
  /** Every place that says what is late, with one figure each. */
  const late = async () => {
    const live = { warehouseId, today };
    const read = async <T>(fn: unknown, args: object = live) =>
      expectAllowed(await call(world, fn, args)) as T;
    type Customers = readonly { customerId: string; late: number }[];
    const theirs = (rows: Customers) =>
      rows.find((row) => row.customerId === customerId)?.late;
    const { items } = await read<{
      items: { factoryOrder: string; pallets?: object }[];
    }>(delivery.late);
    const { late: card } = await read<{ late: { count: number } }>(
      alerts.summary,
    );
    const { lateBy } = await read<{ lateBy: { customers: Customers } }>(
      stock.byCustomer,
    );
    const work = await read<{ stock: { due: { late: number } } }>(
      due.getCustomerWork,
      { customerId, today },
    );
    const { customers } = await read<{ customers: Customers }>(
      due.listDueCustomers,
      { today },
    );
    return {
      card: card.count,
      list: items.map(({ factoryOrder }) => factoryOrder),
      pallets: items.find((job) => job.pallets)?.pallets ?? null,
      byCustomer: theirs(lateBy.customers),
      customerPage: work.stock.due.late,
      customers: theirs(customers),
    };
  };
  return { world, ask, jobId, pack, sheet, late, buildingId, products };
}
type LateWorld = Awaited<ReturnType<typeof lateWorld>>;
const LATE = {
  card: 1,
  list: ["FO-1"],
  byCustomer: 1,
  customerPage: 1,
  customers: 1,
};
const NOT_LATE = {
  card: 0,
  list: [],
  pallets: null,
  byCustomer: undefined,
  customerPage: 0,
  customers: undefined,
};

/** The ways a truck leaves with these pallets; each gives its change in the book. */
const trucks: readonly {
  readonly name: string;
  readonly leave: (
    world: LateWorld,
    palletIds: readonly PalletId[],
  ) => Promise<string>;
}[] = [
  {
    name: "a planned shipment",
    async leave({ ask, buildingId, world }, byHand) {
      // A plan takes pallets that stand in a spot.
      expectWritten(
        await ask(handling.putAway, {
          buildingId,
          locationId: world.places.A01.id,
          palletIds: byHand,
          how: "PLACE",
        }),
      );
      const shipmentId = expectWritten(
        await ask(shipments.save, {
          buildingId,
          to: { kind: "CUSTOMER", name: "Siam Print" },
          leavesOn: day(1),
          lines: [],
          byHand,
          acceptShort: true,
        }),
      );
      const sent = await ask(shipments.send, {
        shipmentId,
        palletIds: [],
        rest: "DROP",
      });
      expectWritten(sent);
      return expectAllowed(sent).historyId as string;
    },
  },
];

describe.each(trucks)("a truck that leaves by $name", ({ leave }) => {
  it("ends a late job with its last pallet, everywhere at once, and taking it back brings it back", async () => {
    const world = await lateWorld();
    const { ask, pack, late } = world;
    // Late before anything is packed, and the figures don't move with packing.
    expect(await late()).toEqual({
      ...LATE,
      pallets: { left: 0, due: 3, all: 3 },
    });
    const palletIds = [await pack(400), await pack(400), await pack(200)];
    expect(await late()).toEqual({
      ...LATE,
      pallets: { left: 0, due: 3, all: 3 },
    });

    await leave(world, palletIds.slice(0, 2));
    const half = { ...LATE, pallets: { left: 2, due: 1, all: 3 } };
    expect(await late()).toEqual(half);

    const last = await leave(world, palletIds.slice(2));
    expect(await late()).toEqual(NOT_LATE);

    expectWritten(await ask(history.undo, { historyId: last }));
    expect(await late()).toEqual(half);
  });

  it("leaves a job that is packed too little late, until somebody closes it", async () => {
    const world = await lateWorld();
    const { ask, pack, late, jobId } = world;
    await leave(world, [await pack(400)]);
    expect(await late()).toEqual({
      ...LATE,
      pallets: { left: 1, due: 2, all: 3 },
    });
    const { updatedAt: rev } = (await world.world.get(jobId))!;
    expectWritten(await ask(jobs.finish, { jobId, rev }));
    expect(await late()).toEqual(NOT_LATE);
  });
});

it("never counts one number on both sides: the second is refused", async () => {
  const { world, ask, sheet, late, products } = await lateWorld();
  const before = await late();
  expectRefused(await sheet("FO-1"), "JOB_ON_PALLETS");
  expectRefused(await sheet(" fo-1 "), "JOB_ON_PALLETS");
  expect(await late()).toEqual(before);

  // The other way round: a sheet is here, so no job on pallets with its number.
  expectWritten(await sheet("FO-2"));
  const [scan] = await world.rows("finishedGoodsJobScans");
  const { customerId } = (await world.rows("stockPackJobs"))[0]!;
  await world.t.run((ctx) =>
    ctx.db.patch(scan!._id, {
      customerId,
      deliveryOn: day(-2),
      deliveryDateStatus: "OK",
    }),
  );
  const both = {
    card: 2,
    list: ["FO-2", "FO-1"],
    pallets: before.pallets,
    byCustomer: 2,
    customerPage: 2,
    customers: 2,
  };
  expect(await late()).toEqual(both);
  expectRefused(
    await ask(jobs.create, {
      number: "FO-2",
      customerId,
      productId: products.film,
      ordered: 1000,
      perPallet: 400,
      deliveryOn: day(-2),
    }),
    "JOB_HAS_SHEETS",
  );
  expect(await late()).toEqual(both);
});
