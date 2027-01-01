/**
 * A job without a delivery day: the customer needs the goods later. It is
 * packed and kept like any other, and it is never late, never due and on no
 * truck, wherever somebody looks, until it gets a day.
 */
import { v } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as due from "../../convex/customers/due";
import * as alerts from "../../convex/dashboard/alerts";
import * as delivery from "../../convex/dashboard/delivery";
import * as dashboardStock from "../../convex/dashboard/stock";
import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import { mutationWithOrg } from "../../convex/lib/tenantFunctions";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { ORDER_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as fetching from "../../convex/stock/fetching";
import * as floor from "../../convex/stock/floor";
import * as handling from "../../convex/stock/handling";
import { addJob, changeJob } from "../../convex/stock";
import * as jobs from "../../convex/stock/jobs";
import * as imports from "../../convex/stock/jobsImport";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as plans from "../../convex/stock/plans";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import * as storing from "../../convex/stock/storing";
import { dashboardRows } from "../fixtures/dashboard-world";
import { expectRefused } from "../fixtures/domain-results";
import { jobDays } from "../fixtures/job-days";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import { planWorld } from "../fixtures/plan-world";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type JobId = Id<"stockPackJobs">;
type PalletId = Id<"finishedGoodsPallets">;
type Values = Record<string, unknown>;

/** Only who has a right on orders makes a job without a day. */
const ORDER_RIGHT = ORDER_PERMISSION.plan;
const YESTERDAY = "2026-12-27";
const TODAY = "2026-12-28";
const TOMORROW = "2026-12-29";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T09:00:00+07:00`));
});
afterEach(() => void vi.useRealTimers());

let requests = 0;
/** Four jobs of one customer, each with one of its two pallets packed. */
async function noDayWorld(grants: readonly string[] = [ORDER_RIGHT]) {
  const world = await createStockWorld({ grants });
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("C-001", "Siam Print"),
  );
  const ask = (fn: unknown, args: object = {}) =>
    call(world, fn, {
      warehouseId,
      requestId: `no-day-${++requests}`,
      ...args,
    });
  const done = async (fn: unknown, args: object = {}) => {
    const answer = await ask(fn, args);
    expectWritten(answer);
    return expectAllowed(answer) as Values;
  };
  const read = async <T>(fn: unknown, args: object = { today: TODAY }) =>
    expectAllowed(
      await call(world, fn, { warehouseId, ...args }),
    ) as unknown as T;
  const typed = (number: string, deliveryOn: string | null) => ({
    number,
    customerId,
    productId: products.film,
    ordered: 800,
    perPallet: 400,
    deliveryOn,
  });
  const add = async (number: string, deliveryOn: string | null) =>
    (await done(jobs.create, typed(number, deliveryOn))).documentId as JobId;
  const pack = async (jobId: JobId) =>
    (
      (await done(packing.full, { jobId, buildingId, pieces: 400 }))
        .palletIds as PalletId[]
    )[0]!;
  const row = async (jobId: JobId) => (await world.get(jobId))!;
  const change = async (jobId: JobId, fields: object) =>
    ask(jobs.change, { jobId, rev: (await row(jobId)).updatedAt, ...fields });
  return {
    ...{ world, warehouseId, buildingId, products, customerId },
    ...{ ask, done, read, typed, add, pack, row, change },
  };
}

/** The same four jobs everywhere: late, of today, of tomorrow, without a day. */
async function fourJobs() {
  const own = await noDayWorld();
  // The one without a day first: it is not to be first in any list.
  const none = await own.add("FO-NONE", null);
  const late = await own.add("FO-LATE", YESTERDAY);
  const now = await own.add("FO-NOW", TODAY);
  const next = await own.add("FO-NEXT", TOMORROW);
  const pallets = {
    none: await own.pack(none),
    late: await own.pack(late),
    now: await own.pack(now),
    next: await own.pack(next),
  };
  return { ...own, none, late, now, next, pallets };
}

const numbers = (
  items: readonly {
    readonly number?: string;
    readonly factoryOrder?: string;
  }[],
) => items.map(({ number, factoryOrder }) => number ?? factoryOrder);
const listed = (rows: readonly { pallets: readonly { id: string }[] }[]) =>
  rows.flatMap(({ pallets }) => pallets.map(({ id }) => id));

describe("A job without a day", () => {
  it("is saved without one, and is last in the list of open jobs", async () => {
    const { read, row, none } = await fourJobs();
    expect(await row(none)).not.toHaveProperty("deliveryOn");
    const { items, more } = await read<{ items: Values[]; more: boolean }>(
      jobs.list,
      { status: "OPEN" },
    );
    expect(numbers(items)).toEqual(["FO-LATE", "FO-NOW", "FO-NEXT", "FO-NONE"]);
    expect(items.at(-1)).toMatchObject({ deliveryOn: null, palletsHere: 1 });
    expect(more).toBe(false);
  });

  it("has to be said: a day that was only forgotten is refused", async () => {
    const { ask, typed } = await noDayWorld();
    expectRefused(await ask(jobs.create, typed("FO-1", "")), "DATE_INVALID");
  });

  it("is not late or due on the floor, but is still packed", async () => {
    const { read } = await fourJobs();
    expect(await read(floor.today)).toMatchObject({
      // All four still have a pallet to make.
      pack: { jobs: 4, more: false },
      load: { pallets: 3, late: 1, more: false },
      jobs: { today: 1, late: 1, more: false },
    });
  });

  it("is in no list of what goes on a truck, is fetched or left today", async () => {
    const { read, done, ask, buildingId, pallets } = await fourJobs();
    const { rows } = await read<{ rows: { pallets: { id: string }[] }[] }>(
      loads.screen,
      { buildingId, today: TODAY },
    );
    expect(listed(rows).sort()).toEqual(
      [pallets.late, pallets.now, pallets.next].sort(),
    );
    await done(settings.save, { set: { flow: { fetch: "skip" } } });
    const { list } = await read<{ list: { id: string }[] }>(fetching.screen);
    expect(list.map(({ id }) => id)).not.toContain(pallets.none);
    expect(list.map(({ id }) => id)).toContain(pallets.late);

    await done(dayChecks.saveSettings, {
      set: { evening: true, late: true },
    });
    vi.setSystemTime(new Date(`${TODAY}T20:00:00+07:00`));
    const evening = await read<{ late: { jobs: number } | null }>(
      dayChecks.rows,
      { at: "20:00" },
    );
    expect(evening.late).toMatchObject({ jobs: 1 });
    const question = await read<{
      customers: { palletIds: string[] }[];
    }>(dayChecks.question, { buildingId, at: "20:00" });
    expect(
      question.customers.flatMap(({ palletIds }) => palletIds).sort(),
    ).toEqual([pallets.late, pallets.now].sort());
    // Nobody can fetch it by its code either.
    expectRefused(
      await ask(fetching.fetch, { buildingId, palletId: pallets.none }),
      "JOB_HAS_NO_DAY",
    );
  });

  it("is not on the dashboard as late or due, and is there as stock", async () => {
    const { read } = await fourJobs();
    const live = { today: TODAY };
    const { items } = await read<{ items: Values[] }>(delivery.late, live);
    expect(numbers(items)).toEqual(["FO-LATE"]);
    const { count } = await read<{ count: number }>(delivery.soon, live);
    expect(count).toBe(2);
    expect(await read(alerts.summary, live)).toMatchObject({
      late: { count: 1 },
    });
    const aging = await read<{ total: number; oldest: Values[] }>(
      dashboardStock.aging,
      live,
    );
    expect(aging.total).toBe(4);
    expect(
      aging.oldest.find(({ factoryOrder }) => factoryOrder === "FO-NONE"),
    ).toMatchObject({ deliveryOn: null, daysLate: 0 });
    const byCustomer = await read<{
      total: number;
      customers: Values[];
      lateBy: { customers: Values[] };
    }>(dashboardStock.byCustomer, live);
    expect(byCustomer.total).toBe(4);
    expect(byCustomer.customers).toMatchObject([{ jobs: 4, late: 1 }]);
    expect(byCustomer.lateBy.customers).toMatchObject([{ late: 1, open: 3 }]);
  });

  it("is a choice of the customer filter when it is all they have", async () => {
    const { read, add, customerId } = await noDayWorld();
    await add("FO-1", null);
    const { customers } = await read<{ customers: Values[] }>(
      dashboardStock.customers,
      {},
    );
    expect(customers).toMatchObject([{ id: customerId }]);
  });

  it("is on the customer's page as kept for them, and not as due", async () => {
    const { read, none, customerId, warehouseId } = await fourJobs();
    const work = await read<{ stock: Values }>(due.getCustomerWork, {
      customerId,
      today: TODAY,
    });
    expect(work.stock).toMatchObject({
      due: { late: 1, today: 1, soon: 1, later: 0, undated: 0 },
      palletJobs: { count: 3, cut: null },
      jobs: 4,
      jobsOnPallets: 4,
      kept: {
        ...{ count: 1, more: false, pallets: 1 },
        first: [
          {
            ...{ jobId: none, warehouseId, number: "FO-NONE", here: 1 },
            since: Date.now(),
          },
        ],
      },
    });
    const { customers } = await read<{ customers: Values[] }>(
      due.listDueCustomers,
      { today: TODAY },
    );
    expect(customers).toMatchObject([
      { late: 1, today: 1, soon: 1, earliestOn: YESTERDAY },
    ]);
  });

  it("says on its sticker and its page for whom it is kept", async () => {
    const { read, pallets, world } = await fourJobs();
    const { pallets: stickers } = await read<{ pallets: Values[] }>(
      packing.stickers,
      { palletIds: [pallets.none, pallets.now] },
    );
    expect(stickers).toMatchObject([
      { job: { deliveryOn: null, customer: { name: "Siam Print" } } },
      { job: { deliveryOn: TODAY } },
    ]);
    expect(
      await read(handling.pallet, { palletId: pallets.none }),
    ).toMatchObject({ job: { deliveryOn: null, keptFor: "Siam Print" } });
    expect(
      await read(handling.pallet, { palletId: pallets.now }),
    ).toMatchObject({ job: { deliveryOn: TODAY, keptFor: null } });
    const code = (await world.get(pallets.none))!.code;
    expect(await read(floor.seen, { code })).toMatchObject({
      job: { deliveryOn: null, customer: { name: "Siam Print" } },
    });
  });
});

describe("The day of a job", () => {
  it("is given later, changed and taken off, after packing as well", async () => {
    const { change, row, none, read } = await fourJobs();
    expectWritten(await change(none, { deliveryOn: TODAY }));
    expect((await row(none)).deliveryOn).toBe(TODAY);
    expect(await read(floor.today)).toMatchObject({ jobs: { today: 2 } });
    expectWritten(await change(none, { deliveryOn: TOMORROW }));
    expect((await row(none)).deliveryOn).toBe(TOMORROW);
    expectWritten(await change(none, { deliveryOn: null }));
    expect(await row(none)).not.toHaveProperty("deliveryOn");
    // Another change leaves the day as it is, with or without one.
    expectWritten(await change(none, { ordered: 1_200 }));
    expect(await row(none)).not.toHaveProperty("deliveryOn");
    expectRefused(await change(none, { deliveryOn: "soon" }), "DATE_INVALID");
    // The same rules after packing: its number stays.
    expectRefused(
      await change(none, { deliveryOn: TODAY, number: "FO-X" }),
      "JOB_IS_PACKED",
    );
  });

  it("is needed before its pallets go on a truck", async () => {
    const { ask, done, change, buildingId, none, pallets } = await fourJobs();
    const put = () =>
      ask(loads.put, {
        ...{ buildingId, palletIds: [pallets.none], today: TODAY },
        anyway: ["OTHER_DAY", "SAME_COLOUR"],
      });
    const answer = await put();
    expectRefused(answer, "JOB_HAS_NO_DAY");
    expect(expectAllowed(answer)).toMatchObject({
      error: { values: { job: "FO-NONE", customer: "Siam Print" } },
    });
    expectWritten(await change(none, { deliveryOn: TODAY }));
    const { documentId: shipmentId } = await done(loads.put, {
      ...{ buildingId, palletIds: [pallets.none] },
    });
    // Taken off while the pallet is on the truck: the truck does not leave
    // with it, and leaves again once it has a day.
    expectWritten(await change(none, { deliveryOn: null }));
    expectRefused(await ask(loads.leave, { shipmentId }), "JOB_HAS_NO_DAY");
    expectWritten(await change(none, { deliveryOn: TOMORROW }));
    expectWritten(await ask(loads.leave, { shipmentId }));
  });

  it("can be taken off a job that left in part, and closes as it does", async () => {
    const own = await fourJobs();
    const { done, change, row, buildingId, none, pallets, pack, read } = own;
    const days = jobDays();
    const rows = async () =>
      Object.fromEntries(
        await Promise.all(
          (
            [
              "stockPackJobs",
              "stockPalletLines",
              "finishedGoodsPallets",
              "stockDispatches",
              "finishedGoodsDailyStats",
              "finishedGoodsJobScans",
            ] as const
          ).map(async (table) => [table, await own.world.rows(table)]),
        ),
      ) as Parameters<typeof days>[0];
    expectWritten(await change(none, { deliveryOn: YESTERDAY }));
    const leaves = async (palletId: PalletId, more: object = {}) => {
      const { documentId: shipmentId } = await done(loads.put, {
        ...{ buildingId, palletIds: [palletId], ...more },
      });
      await done(loads.leave, { shipmentId });
    };
    await leaves(pallets.none);
    expect(days(await rows())).toEqual([]);
    const last = await pack(none);
    expectWritten(await change(none, { deliveryOn: null }));
    expect(await row(none)).toMatchObject({ status: "OPEN", palletsLeft: 1 });
    expect(await read(floor.today)).toMatchObject({ jobs: { late: 1 } });
    // With the last pallet it is done, and judged by the day it has then.
    expectWritten(await change(none, { deliveryOn: TOMORROW }));
    await leaves(last);
    expect(await row(none)).toMatchObject({ status: "CLOSED" });
    expect(days(await rows())).toEqual([]);
  });

  it("is not judged when a job without one was closed and left", async () => {
    const own = await noDayWorld();
    const { world, add, pack, done, change, row, buildingId } = own;
    const jobId = await add("FO-1", TODAY);
    const both = [await pack(jobId), await pack(jobId)];
    const { documentId: shipmentId } = await done(loads.put, {
      ...{ buildingId, palletIds: both },
    });
    // The driver is gone already when the office takes the day off.
    expectWritten(await change(jobId, { deliveryOn: null }));
    vi.setSystemTime(new Date(`${TODAY}T20:00:00+07:00`));
    await done(dayChecks.answer, {
      ...{ buildingId, day: TODAY, palletIds: [], truckIds: [shipmentId] },
    });
    expect(await row(jobId)).toMatchObject({ status: "CLOSED", left: 800 });
    const [stats] = (await world.rows("finishedGoodsDailyStats")).filter(
      ({ customerId, jobsShipped }) => !customerId && jobsShipped,
    );
    expect(stats).toMatchObject({
      ...{ jobsShipped: 1, shippedOnTime: 0, shippedLate: 0, daysLateSum: 0 },
    });
    const { items } = await own.read<{ items: Values[] }>(jobs.list, {
      status: "CLOSED",
    });
    expect(items).toMatchObject([{ number: "FO-1", deliveryOn: null }]);
  });
});

describe("A planned truck", () => {
  it("takes no job without a day, and lists none", async () => {
    const {
      world,
      siam,
      hana,
      changeJob: set,
      saving,
      read,
    } = await planWorld(undefined, { grants: [ORDER_RIGHT] });
    await set(hana, { deliveryOn: null });
    const { jobs: choices } = await read<{ jobs: { id: string }[] }>(
      plans.jobs,
    );
    expect(choices.map(({ id }) => id)).toContain(siam);
    expect(choices.map(({ id }) => id)).not.toContain(hana);
    expectRefused(await saving({ stops: [[siam], [hana]] }), "JOB_HAS_NO_DAY");
    expect(await world.rows("stockShipments")).toEqual([]);
  });

  it("loses a job whose day is taken off, and gets it back with the day", async () => {
    const {
      siam,
      hana,
      plan,
      told,
      truckOf,
      changeJob: set,
    } = await planWorld(undefined, { grants: [ORDER_RIGHT] });
    const truck = await plan([[siam], [hana]]);
    await set(hana, { deliveryOn: null });
    expect(await told(truck)).toBe("Siam 3");
    expect((await truckOf(truck)).moved).toMatchObject([
      { why: "DAY", day: null },
    ]);
    await set(hana, { deliveryOn: TODAY });
    expect(await told(truck)).toBe("Siam 3, Hana 2");
  });
});

describe("Keeping rows free", () => {
  it("puts what has no day behind what leaves on one", async () => {
    const own = await fourJobs();
    const { world, done, read, change, buildingId, next, pallets } = own;
    await done(settings.save, { set: { flow: { deep: "skip" } } });
    const store = (palletId: PalletId, place: "A01" | "A02") =>
      done(handling.putAway, {
        ...{ buildingId, locationId: world.places[place].id },
        ...{ palletIds: [palletId], how: "PLACE" },
        slots: [{ column: 0, level: 0 }],
      });
    const look = async (palletId: PalletId, place: "A01" | "A02") =>
      (
        await read<{ spot: Values }>(storing.spotFor, {
          ...{ palletId, spot: world.places[place].id },
        })
      ).spot;
    await store(pallets.none, "A01");
    await store(pallets.now, "A02");
    // On top of the one that stays, nothing is in the way of anything.
    expect(await look(pallets.late, "A01")).not.toHaveProperty("blocks");
    expectWritten(await change(next, { deliveryOn: null }));
    expect(await look(pallets.next, "A02")).toMatchObject({ blocks: 1 });
  });
});

describe("Shipments of the storage map", () => {
  it("pick nothing by themselves that is kept without a day", async () => {
    const { world, none, now, pack, change, done, ask, products, buildingId } =
      await fourJobs();
    const stored: PalletId[] = [];
    for (const jobId of [none, now]) {
      const palletId = await pack(jobId);
      await done(handling.putAway, {
        ...{ buildingId, locationId: world.places.A01.id },
        ...{ palletIds: [palletId], how: "PLACE" },
      });
      stored.push(palletId);
    }
    const wanted = (more: object = {}) => ({
      buildingId,
      to: { kind: "CUSTOMER", name: "Siam Print" },
      leavesOn: TOMORROW,
      lines: [{ productId: products.film, unit: "PALLETS", quantity: 1 }],
      byHand: [],
      ...more,
    });
    expectRefused(
      await ask(shipments.save, wanted({ byHand: [stored[0]], lines: [] })),
      "JOB_HAS_NO_DAY",
    );
    await done(shipments.save, wanted());
    const booked = async () =>
      (await world.rows("stockShipmentPallets"))
        .filter(({ active }) => active)
        .map(({ palletId }) => palletId);
    // The one without a day was stored first, and it stays.
    expect(await booked()).toEqual([stored[1]]);
    expectRefused(await ask(shipments.save, wanted()), "SHORT");
    expectWritten(await change(none, { deliveryOn: TODAY }));
    await done(shipments.save, wanted());
    expect((await booked()).sort()).toEqual([...stored].sort());
  });
  it("leave what stands below one that is kept, as it cannot be got at", async () => {
    const { world, done, ask, products, buildingId, pallets } =
      await fourJobs();
    await done(settings.save, { set: { flow: { deep: "skip" } } });
    const store = (palletId: PalletId, place: "A01" | "A02", level = 0) =>
      done(handling.putAway, {
        ...{ buildingId, locationId: world.places[place].id },
        ...{ palletIds: [palletId], how: "PLACE" },
        slots: [{ column: 0, level }],
      });
    await store(pallets.now, "A01");
    await store(pallets.none, "A01", 1);
    await store(pallets.next, "A02");
    const wanted = {
      buildingId,
      to: { kind: "CUSTOMER", name: "Siam Print" },
      leavesOn: TOMORROW,
      lines: [{ productId: products.film, unit: "PALLETS", quantity: 1 }],
      byHand: [],
    };
    const { documentId: shipmentId } = await done(shipments.save, wanted);
    const active = (await world.rows("stockShipmentPallets")).filter(
      (one) => one.active,
    );
    expect(active.map(({ palletId }) => palletId)).toEqual([pallets.next]);
    await done(shipments.tick, {
      shipmentId,
      palletId: pallets.next,
      on: true,
    });
    expectRefused(await ask(shipments.save, wanted), "SHORT");
  });
  it("do not leave with one whose day was taken off meanwhile", async () => {
    const { world, now, pallets, change, done, ask, buildingId } =
      await fourJobs();
    await done(handling.putAway, {
      ...{ buildingId, locationId: world.places.A01.id },
      ...{ palletIds: [pallets.now], how: "PLACE" },
    });
    const { documentId: shipmentId } = await done(shipments.save, {
      buildingId,
      to: { kind: "CUSTOMER", name: "Siam Print" },
      leavesOn: TOMORROW,
      lines: [],
      byHand: [pallets.now],
    });
    const tick = { shipmentId, palletId: pallets.now, on: true };
    const send = { shipmentId, palletIds: [pallets.now], rest: "DROP" };
    expectWritten(await change(now, { deliveryOn: null }));
    expectRefused(await ask(shipments.tick, tick), "JOB_HAS_NO_DAY");
    expectRefused(await ask(shipments.send, send), "JOB_HAS_NO_DAY");
    expectWritten(await change(now, { deliveryOn: TOMORROW }));
    await done(shipments.tick, tick);
    await done(shipments.send, send);
  });
});

describe("An import", () => {
  it("asks for the day of a new job, and gives none to a job that has none", async () => {
    const { done, change, row, world, ask } = await noDayWorld();
    const file = (number: string, deliveryOn?: string) => ({
      ref: 2,
      number,
      customer: "Siam Print",
      product: "Film roll",
      ordered: 500,
      perPallet: 100,
      ...(deliveryOn ? { deliveryOn } : {}),
    });
    const { items } = expectAllowed(
      await ask(imports.check, { rows: [file("FO-1")] }),
    ) as { items: Values[] };
    expect(items).toMatchObject([
      { kind: "SKIP", problem: { code: "IMPORT_MISSING" } },
    ]);
    await done(imports.run, { rows: [file("FO-1", TOMORROW)] });
    const [job] = await world.rows("stockPackJobs");
    expectWritten(await change(job!._id, { deliveryOn: null }));
    await done(imports.run, { rows: [file("FO-1", "2026-12-30")] });
    expect(await row(job!._id)).not.toHaveProperty("deliveryOn");
    // The office sees what the file says, and can take it with one tap.
    const shown = expectAllowed(await ask(jobs.get, { jobId: job!._id })) as {
      differs: Values[];
    };
    expect(shown.differs).toMatchObject([
      { field: "deliveryOn", value: "2026-12-30" },
    ]);
  });
});

/** As a customer's order will use it: a change of its own that makes a job. */
const order = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    customerId: v.id("customers"),
    productId: v.id("finishedGoodsProducts"),
    numbers: v.array(v.string()),
    deliveryOn: v.union(v.string(), v.null()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockPackJobs" },
  warehouseId: (args) => args.warehouseId,
  writer: inventoryWriter,
  handler: async (ctx, { warehouseId, numbers: all, ...fields }) => {
    const made: unknown[] = [];
    for (const number of all)
      made.push(
        await addJob(ctx, warehouseId, {
          ...{ ...fields, number, ordered: 800, perPallet: 400 },
        }),
      );
    return made;
  },
});
const orderGivesDay = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    jobId: v.id("stockPackJobs"),
    rev: v.number(),
    deliveryOn: v.union(v.string(), v.null()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockPackJobs" },
  warehouseId: (args) => args.warehouseId,
  writer: inventoryWriter,
  handler: (ctx, args) => changeJob(ctx, args),
});

describe("An order", () => {
  it("makes jobs without a day, and gives them one later", async () => {
    const own = await noDayWorld();
    const { ask, customerId, products, row } = own;
    const [first, second] = expectAllowed(
      await ask(order, {
        ...{ customerId, productId: products.film, deliveryOn: null },
        numbers: ["FO-1", "FO-1"],
      }),
    ) as unknown as [{ jobId: JobId }, unknown];
    expect(second).toMatchObject({
      written: false,
      error: { code: "JOB_EXISTS" },
    });
    const { jobId } = first;
    const added = await row(jobId);
    expect(added).toMatchObject({ number: "FO-1", source: "MANUAL" });
    expect(added).not.toHaveProperty("deliveryOn");
    expect(
      expectAllowed(
        await ask(orderGivesDay, {
          ...{ jobId, rev: added.updatedAt, deliveryOn: TOMORROW },
        }),
      ),
    ).toMatchObject({ documentId: jobId });
    expect((await row(jobId)).deliveryOn).toBe(TOMORROW);
    expect(
      expectAllowed(
        await ask(orderGivesDay, {
          ...{ jobId, rev: added.updatedAt, deliveryOn: null },
        }),
      ),
    ).toMatchObject({ written: false, error: { code: "CHANGED_MEANWHILE" } });
  });
});

it("shows no job without a day to another organisation", async () => {
  const { world, read, customerId, add } = await noDayWorld();
  const jobId = await add("FO-1", null);
  await world.t.run((ctx) => ctx.db.patch(jobId, { orgId: world.orgB }));
  expect(await read(jobs.list, { status: "OPEN" })).toMatchObject({
    items: [],
  });
  expect(await read(floor.today)).toMatchObject({ pack: { jobs: 0 } });
  expect(
    await read(due.getCustomerWork, { customerId, today: TODAY }),
  ).toMatchObject({ stock: { kept: { count: 0 }, jobs: 0 } });
  // A job of this one, added past the pages, is there.
  await insertPackJob(world, "FO-2", { customerId, deliveryOn: undefined });
  expect(await read(floor.today)).toMatchObject({ pack: { jobs: 1 } });
});
