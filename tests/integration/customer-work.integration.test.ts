import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { CAPABILITY_GRANTS } from "../../convex/customerLine/policy";
import * as activity from "../../convex/customers/activity";
import * as due from "../../convex/customers/due";
import * as places from "../../convex/customers/places";
import * as records from "../../convex/customers/records";
import * as requirements from "../../convex/customers/requirements";
import * as jobRequirements from "../../convex/finishedGoods/jobRequirements";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import { addDays } from "../../convex/model/hr/calendar";
import { customerWorld, FLOOR_STAFF } from "../fixtures/customer-world";
import { at, TODAY } from "../fixtures/dashboard-world";
import { call, expectRefused } from "../fixtures/domain-results";
import { insertPackJob } from "../fixtures/pack-jobs";

type Scan = Id<"finishedGoodsJobScans">;
type Work = {
  complete: boolean;
  stock: {
    due: Record<string, number>;
    jobs: number;
    jobsOnPallets: number;
    soonDays: number | null;
    oldest: { factoryOrder: string; days: number } | null;
    ready: { name: string; jobs: number }[];
    ages: { jobs: number }[];
    palletJobs: {
      count: number;
      cut: "late" | "soon" | "later" | null;
      first: { number: string; pallets: object }[];
    };
  } | null;
  shipped: Record<string, number | string | null> | null;
};

describe("what is due for a customer", () => {
  it("groups stock by delivery date and names the warehouses to ship from", async () => {
    const { world, customerId, run, seed, seeEveryWarehouse } =
      await customerWorld();
    await seeEveryWarehouse();
    const { bravoA } = world.warehouses;
    await seed(async (_ctx, { scan, customer }) => {
      const mine = { customerId };
      await scan("FO-LATE", "2026-10-01", {
        ...mine,
        deliveryOn: "2026-12-09",
      });
      await scan("FO-TODAY", "2026-12-08", { ...mine, deliveryOn: TODAY });
      await scan("FO-SOON", "2026-12-08", {
        ...mine,
        deliveryOn: "2026-12-12",
      });
      await scan("FO-LATER", "2026-12-08", {
        ...mine,
        deliveryOn: "2027-01-05",
      });
      await scan("FO-NONE", "2026-12-08", mine);
      await scan("FO-BRAVO", "2026-12-08", {
        ...mine,
        warehouseId: bravoA,
        deliveryOn: TODAY,
      });
      await scan("FO-GONE", "2026-12-01", {
        ...mine,
        deliveryOn: "2026-12-02",
        shippedAt: at("2026-12-03"),
      });
      await scan("FO-OTHER", "2026-12-08", {
        customerId: await customer("B", "Beta"),
        deliveryOn: TODAY,
      });
    });
    const work = await run<Work>(due.getCustomerWork, {
      customerId,
      today: TODAY,
    });
    expect(work).toMatchObject({
      complete: true,
      stock: {
        due: { late: 1, today: 2, soon: 1, later: 1, undated: 1 },
        soonDays: 3,
        jobs: 6,
        oldest: { factoryOrder: "FO-LATE", days: 70 },
        ready: [
          { name: "Warehouse ALPHA", jobs: 2 },
          { name: "Warehouse BRAVO", jobs: 1 },
        ],
      },
      // No shipping history has been kept yet.
      shipped: null,
    });
    expect(work.stock!.ages.reduce((sum, { jobs }) => sum + jobs, 0)).toBe(6);
    // They have no job on pallets, so nothing on the page speaks of them.
    expect(work.stock!.jobsOnPallets).toBe(0);
    expect(work.stock!.palletJobs).toEqual({
      count: 0,
      cut: null,
      first: [],
    });

    const bravo = await run<Work>(due.getCustomerWork, {
      customerId,
      today: TODAY,
      warehouseId: bravoA,
    });
    expect(bravo.stock).toMatchObject({ jobs: 1, ready: [{ jobs: 1 }] });
  });

  it("gives counts first, and a percentage only with enough history", async () => {
    const { customerId, run, seed } = await customerWorld();
    await seed(async (_ctx, { historyFrom, stats }) => {
      await historyFrom("2026-12-01");
      await stats(
        "2026-12-05",
        { jobsShipped: 9, shippedOnTime: 7, shippedLate: 1, daysLateSum: 2 },
        customerId,
      );
    });
    const read = async () =>
      (await run<Work>(due.getCustomerWork, { customerId, today: TODAY }))
        .shipped;
    expect(await read()).toEqual({
      since: "2026-12-01",
      jobs: 9,
      onTime: 7,
      late: 1,
      undated: 1,
      averageDaysLate: 2,
      share: null,
    });
    await seed(async (ctx, { stats }) => {
      const start = await ctx.db.query("finishedGoodsHistoryStarts").first();
      await ctx.db.patch(start!._id, { startedAt: at("2026-06-01") });
      await stats(
        "2026-08-05",
        { jobsShipped: 12, shippedOnTime: 11, shippedLate: 1, daysLateSum: 4 },
        customerId,
      );
    });
    expect(await read()).toMatchObject({ share: 0.9, averageDaysLate: 3 });
  });

  it("leaves a warehouse out whole when its shipping days do not fit", async () => {
    const { world, customerId, run, seed, seeEveryWarehouse } =
      await customerWorld();
    await seeEveryWarehouse();
    await seed(async (ctx, { historyFrom, stats }) => {
      await historyFrom("2025-01-01");
      const { alphaA, bravoA, charlieA } = world.warehouses;
      const more = await Promise.all(
        ["E", "F", "G"].map((code) =>
          ctx.db.insert("warehouses", {
            orgId: world.orgA,
            code,
            name: code,
            status: "ACTIVE",
          }),
        ),
      );
      // A year in each of six warehouses: 2,190 rows, and 2,000 may be read.
      for (const warehouse of [alphaA, bravoA, charlieA, ...more])
        for (let day = 0; day < 365; day += 1)
          await stats(
            addDays(TODAY, -day),
            { jobsShipped: 1, shippedOnTime: 1 },
            customerId,
            warehouse,
          );
    });
    const read = (fields: object = {}) =>
      run<Work>(due.getCustomerWork, { customerId, today: TODAY, ...fields });
    expect(await read()).toMatchObject({
      complete: false,
      stock: { jobs: 0 },
      shipped: { jobs: 5 * 365, onTime: 5 * 365 },
    });
    expect(await read({ warehouseId: world.warehouses.bravoA })).toMatchObject({
      complete: true,
      shipped: { jobs: 365 },
    });
  });

  it("answers nothing for one warehouse the member may not see", async () => {
    const { world, customerId, run } = await customerWorld();
    const { alphaA, bravoA, deltaA, alphaB } = world.warehouses;
    const today = { today: TODAY };
    for (const warehouseId of [bravoA, deltaA, alphaB, "gone"]) {
      const args = { ...today, warehouseId };
      expect(
        await run(due.getCustomerWork, { customerId, ...args }),
      ).toBeNull();
      expect(await run(due.listDueCustomers, args)).toBeNull();
    }
    expect(
      await run(due.listDueCustomers, { ...today, warehouseId: alphaA }),
    ).toMatchObject({ customers: [], complete: true });
  });

  it("shows nothing about work to someone without warehouse access", async () => {
    const { customerId, run } = await customerWorld({
      roleA: "CUSTOMER_READER",
      extraRoles: [
        {
          key: "CUSTOMER_READER",
          permissionCodes: ["masterData.customer.read"],
        },
      ],
    });
    expect(
      await run(due.getCustomerWork, { customerId, today: TODAY }),
    ).toBeNull();
    expect(await run(due.listDueCustomers, { today: TODAY })).toBeNull();
  });
});

describe("what is due for a customer with jobs on pallets", () => {
  it("counts sheets and jobs on pallets together, and names the jobs due first", async () => {
    const { world, customerId, run, seed, seeEveryWarehouse } =
      await customerWorld();
    await seeEveryWarehouse();
    const { alphaA, bravoA } = world.warehouses;
    const read = (args: object = {}) =>
      run<Work>(due.getCustomerWork, { customerId, today: TODAY, ...args });
    const job = (
      number: string,
      deliveryOn: string,
      fields: Parameters<typeof insertPackJob>[2] = {},
    ) => insertPackJob(world, number, { customerId, deliveryOn, ...fields });
    await seed(async (_ctx, { scan }) => {
      await scan("FO-LATE", "2026-12-01", {
        customerId,
        deliveryOn: "2026-12-07",
      });
      await scan("FO-NONE", "2026-12-01", { customerId });
    });
    // The same day as the sheet. Three of its five pallets left.
    const half = await job("P-HALF", "2026-12-07", {
      firstPackedAt: at("2026-10-01"),
      ordered: 5_000,
      here: 1_000,
      palletsHere: 1,
      left: 3_000,
      palletsLeft: 3,
    });
    await job("P-TODAY", TODAY, { warehouseId: bravoA });
    await job("P-SOON", "2026-12-13");
    for (const number of ["P-L1", "P-L2", "P-L3"])
      await job(number, "2027-01-05");
    await job("P-DONE", "2026-12-01", { status: "CLOSED", left: 2310 });
    await insertPackJob(world, "P-OTHER", { deliveryOn: TODAY });

    const work = await read();
    expect(work).toMatchObject({
      complete: true,
      stock: {
        due: { late: 2, today: 1, soon: 1, later: 3, undated: 1 },
        // In stock are the two sheets and the job with a pallet here.
        jobs: 3,
        jobsOnPallets: 1,
        oldest: { factoryOrder: "P-HALF", days: 70 },
        // Only a sheet is shipped by choosing it from a list.
        ready: [{ name: "Warehouse ALPHA", jobs: 1 }],
        palletJobs: { count: 6, cut: null },
      },
    });
    expect(work.stock!.palletJobs.first).toEqual([
      {
        jobId: half,
        warehouseId: alphaA,
        number: "P-HALF",
        deliveryOn: "2026-12-07",
        pallets: { left: 3, due: 2, all: 5 },
      },
      expect.objectContaining({ number: "P-TODAY", warehouseId: bravoA }),
      expect.objectContaining({
        number: "P-SOON",
        pallets: { left: 0, due: 3, all: 3 },
      }),
      expect.objectContaining({ number: "P-L1" }),
      expect.objectContaining({ number: "P-L2" }),
    ]);
    expect(
      work.stock!.ages.map(({ jobs }) => jobs).filter((jobs) => jobs > 0),
    ).toEqual([2, 1]);
    expect((await read({ warehouseId: bravoA })).stock).toMatchObject({
      due: { late: 0, today: 1, soon: 0, later: 0, undated: 0 },
      jobs: 0,
      jobsOnPallets: 0,
      oldest: null,
      palletJobs: { count: 1 },
    });
  });

  it("tells when jobs on pallets came in and left, on one line with the sheets of that day", async () => {
    const { world, customerId, run, seed } = await customerWorld();
    const job = (
      number: string,
      fields: Parameters<typeof insertPackJob>[2] = {},
    ) => insertPackJob(world, number, { customerId, ...fields });
    await seed((_ctx, { scan }) =>
      scan("FO-1", "2026-12-01", {
        customerId,
        shippedAt: at("2026-12-04"),
      }),
    );
    // Here since the 1st; some of it left on the 3rd, which is not all of it.
    await job("P-HERE", {
      firstPackedAt: at("2026-12-01"),
      palletsHere: 1,
      lastLeftAt: at("2026-12-03"),
    });
    await job("P-GONE", {
      firstPackedAt: at("2026-12-02"),
      lastLeftAt: at("2026-12-04"),
      status: "CLOSED",
      closedBecause: "ALL_LEFT",
    });
    await job("P-NOT-PACKED");
    await job("P-CANCELLED", { status: "CLOSED", closedBecause: "CANCELLED" });
    await insertPackJob(world, "P-OTHER", { firstPackedAt: at("2026-12-01") });
    const events = await run<Record<string, unknown>[]>(
      activity.getCustomerActivity,
      { customerId },
    );
    expect(
      events.map(({ kind, factoryOrders }) => [
        kind,
        [...(factoryOrders as string[])].sort(),
      ]),
    ).toEqual([
      ["SHIPPED", ["FO-1", "P-GONE"]],
      ["SCANNED", ["P-GONE"]],
      ["SCANNED", ["FO-1", "P-HERE"]],
    ]);
  });

  it("does not say what is in stock when more jobs on pallets were started than one read holds", async () => {
    const { world, customerId, run, seed } = await customerWorld();
    const one = await insertPackJob(world, "P-0", {
      customerId,
      firstPackedAt: at("2026-12-01"),
      palletsHere: 1,
    });
    const more = (from: number, to: number) =>
      seed(async (ctx) => {
        const { _id, _creationTime, ...row } = (await ctx.db.get(one))!;
        for (let i = from; i < to; i += 1)
          await ctx.db.insert("stockPackJobs", {
            ...row,
            number: `P-${i}`,
            numberKey: `P${i}`,
            // Every second one has nothing here.
            palletsHere: (i + 1) % 2,
          });
      });
    const stock = async () =>
      (await run<Work>(due.getCustomerWork, { customerId, today: TODAY }))
        .stock;
    // Past what the due figures read, those in stock are still all counted.
    await more(1, 600);
    expect(await stock()).toMatchObject({
      jobs: 300,
      jobsOnPallets: 300,
      palletJobs: { count: 500, cut: "later" },
    });
    await more(600, 2_001);
    expect(await stock()).toBeNull();
  });

  it("lists a customer with only jobs on pallets, and puts both kinds in one line", async () => {
    const { world, customerId, run, seed } = await customerWorld();
    await seed((_ctx, { scan }) =>
      scan("FO-1", "2026-12-08", { customerId, deliveryOn: "2026-12-09" }),
    );
    await insertPackJob(world, "P-1", { customerId, deliveryOn: "2026-12-05" });
    await insertPackJob(world, "P-2", { customerId, deliveryOn: TODAY });
    await insertPackJob(world, "P-3", { deliveryOn: "2026-12-12" });
    // Not due yet, closed, or in a warehouse the member does not see.
    await insertPackJob(world, "P-4", { deliveryOn: "2027-02-01" });
    await insertPackJob(world, "P-5", {
      deliveryOn: "2026-12-01",
      status: "CLOSED",
    });
    await insertPackJob(world, "P-6", {
      deliveryOn: TODAY,
      warehouseId: world.warehouses.bravoA,
    });
    expect(await run(due.listDueCustomers, { today: TODAY })).toEqual({
      soonDays: 3,
      complete: true,
      unlinked: 0,
      undated: { jobs: 0, complete: true },
      customers: [
        {
          customerId,
          name: "Acme Parts",
          code: "ACME",
          group: "LATE",
          late: 2,
          today: 1,
          soon: 0,
          earliestOn: "2026-12-05",
        },
        expect.objectContaining({ code: "C-P-3", group: "SOON", soon: 1 }),
      ],
    });
    expect(
      await run(due.listDueCustomers, { today: TODAY, summaryOnly: true }),
    ).toMatchObject({ dueCustomerCount: 2, complete: true });
  });

  it("says when there are more jobs on pallets than one read holds", async () => {
    const { world, customerId, run, seed } = await customerWorld();
    const one = await insertPackJob(world, "P-0", {
      customerId,
      deliveryOn: "2026-12-05",
    });
    await seed(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(one))!;
      for (let i = 1; i <= 500; i += 1)
        await ctx.db.insert("stockPackJobs", {
          ...row,
          number: `P-${i}`,
          numberKey: `P${i}`,
          deliveryOn: i <= 400 ? TODAY : "2026-12-12",
        });
    });
    // The latest delivery day is what is left out.
    expect(
      await run<Work>(due.getCustomerWork, { customerId, today: TODAY }),
    ).toMatchObject({
      stock: {
        due: { late: 1, today: 400, soon: 99 },
        palletJobs: { count: 500, cut: "soon" },
      },
    });
    expect(await run(due.listDueCustomers, { today: TODAY })).toMatchObject({
      complete: false,
      customers: [{ customerId, late: 1, today: 400, soon: 99 }],
    });
  });
});

describe("more jobs on pallets than one read holds, in two warehouses", () => {
  /** `count` jobs of one customer in one warehouse, and one late in the other. */
  async function twoWarehouses(
    [full, other]: readonly ["alphaA" | "bravoA", "alphaA" | "bravoA"],
    count: number,
    deliveryOn: string,
  ) {
    const base = await customerWorld();
    const { world, customerId, seed, seeEveryWarehouse } = base;
    await seeEveryWarehouse();
    const one = await insertPackJob(world, "P-0", {
      customerId,
      deliveryOn,
      warehouseId: world.warehouses[full],
    });
    await seed(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(one))!;
      for (let i = 1; i < count; i += 1)
        await ctx.db.insert("stockPackJobs", {
          ...row,
          number: `P-${i}`,
          numberKey: `P${i}`,
        });
    });
    await insertPackJob(world, "P-LATE", {
      customerId,
      deliveryOn: "2026-12-05",
      warehouseId: world.warehouses[other],
    });
    return base;
  }

  it.each([
    ["alphaA", "bravoA"],
    ["bravoA", "alphaA"],
  ] as const)(
    "a late job is never hidden: many in %s, the late one in %s",
    async (full, other) => {
      // Due next year: 500 of them, so they alone fill the read.
      const later = await twoWarehouses([full, other], 500, "2027-02-01");
      const page = await later.run<Work>(due.getCustomerWork, {
        customerId: later.customerId,
        today: TODAY,
      });
      expect(page.stock).toMatchObject({
        due: { late: 1, today: 0, soon: 0, later: 499 },
        palletJobs: { count: 500, cut: "later" },
      });
      expect(page.stock!.palletJobs.first[0]).toMatchObject({
        number: "P-LATE",
      });
      expect(
        await later.run(due.listDueCustomers, { today: TODAY }),
      ).toMatchObject({
        complete: true,
        customers: [{ customerId: later.customerId, group: "LATE", late: 1 }],
      });

      // Due in two days: the Due list reads those too.
      const soon = await twoWarehouses([full, other], 500, "2026-12-12");
      expect(
        (
          await soon.run<Work>(due.getCustomerWork, {
            customerId: soon.customerId,
            today: TODAY,
          })
        ).stock,
      ).toMatchObject({
        due: { late: 1, soon: 499 },
        palletJobs: { cut: "soon" },
      });
      expect(
        await soon.run(due.listDueCustomers, { today: TODAY }),
      ).toMatchObject({
        complete: false,
        customers: [
          { customerId: soon.customerId, group: "LATE", late: 1, soon: 499 },
        ],
      });
    },
  );
});

describe("customers with something due", () => {
  it("lists each customer once, most urgent first, and counts what it leaves out", async () => {
    const { world, customerId, run, seed } = await customerWorld();
    await seed(async (_ctx, { scan, customer }) => {
      const beta = await customer("B", "Beta");
      const calm = await customer("C", "Calm");
      await scan("A-1", "2026-12-08", { customerId, deliveryOn: "2026-12-09" });
      await scan("A-2", "2026-12-08", { customerId, deliveryOn: TODAY });
      await scan("B-1", "2026-12-08", {
        customerId: beta,
        deliveryOn: "2026-12-12",
      });
      await scan("C-1", "2026-12-08", {
        customerId: calm,
        deliveryOn: "2027-02-01",
      });
      await scan("C-2", "2026-12-08", { customerId: calm });
      await scan("X-1", "2026-12-08", { deliveryOn: TODAY });
      await scan("OTHER-ORG", "2026-12-08", {
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
        deliveryOn: TODAY,
      });
    });
    expect(await run(due.listDueCustomers, { today: TODAY })).toEqual({
      soonDays: 3,
      complete: true,
      unlinked: 1,
      undated: { jobs: 1, complete: true },
      customers: [
        {
          customerId,
          name: "Acme Parts",
          code: "ACME",
          group: "LATE",
          late: 1,
          today: 1,
          soon: 0,
          earliestOn: "2026-12-09",
        },
        expect.objectContaining({ name: "Beta", group: "SOON", soon: 1 }),
      ],
    });
  });

  it("fills the list past customers that no longer exist, by name when equal", async () => {
    const { run, seed } = await customerWorld();
    const add = (from: number, to: number) =>
      seed(async (_ctx, { scan, customer }) => {
        const ids: Id<"customers">[] = [];
        // Added in reverse, so the names are what sorts them.
        for (let i = to; i > from; i -= 1) {
          const code = String(i).padStart(3, "0");
          const customerId = await customer(code, `Buyer ${code}`);
          await scan(code, "2026-12-08", { customerId, deliveryOn: TODAY });
          ids.push(customerId);
        }
        return ids;
      });
    const list = () =>
      run<{ complete: boolean; customers: { name: string }[] }>(
        due.listDueCustomers,
        { today: TODAY },
      );
    const ids = await add(0, 205);
    await seed(async (ctx) => {
      for (const id of ids.slice(0, 5)) await ctx.db.delete(id);
    });
    const full = await list();
    expect(full.complete).toBe(true);
    expect(full.customers).toHaveLength(200);
    expect(full.customers[0]!.name).toBe("Buyer 001");
    expect(full.customers.at(-1)!.name).toBe("Buyer 200");

    // Equal customers are not cut before their names have been compared.
    await add(300, 330);
    const cut = await list();
    expect(cut.complete).toBe(false);
    expect(cut.customers).toEqual(full.customers);
    const summary = await run(due.listDueCustomers, {
      today: TODAY,
      summaryOnly: true,
    });
    expect(summary).toMatchObject({
      customers: [],
      dueCustomerCount: 200,
      undated: { jobs: 0, complete: false },
      complete: false,
    });
  });

  it("adds nothing from a warehouse the member cannot see", async () => {
    const { world, customerId, run, seed } = await customerWorld({
      roleA: "SALES",
      extraRoles: [
        {
          key: "SALES",
          permissionCodes: [
            "masterData.customer.read",
            "masterData.storageLayout.read",
            "finishedGoods.scanRecords.read",
          ],
        },
      ],
    });
    await seed(async (_ctx, { scan }) => {
      await scan("HIDDEN", "2026-12-08", {
        customerId,
        warehouseId: world.warehouses.bravoA,
        deliveryOn: TODAY,
      });
    });
    expect(await run(due.listDueCustomers, { today: TODAY })).toMatchObject({
      customers: [],
      undated: { jobs: 0 },
    });
    expect(
      await run(due.getCustomerWork, { customerId, today: TODAY }),
    ).toMatchObject({ stock: { jobs: 0 } });
    expect(await run(activity.getCustomerActivity, { customerId })).toEqual([]);
  });
});

it("lists what happened with a customer, newest first", async () => {
  const { customerId, run, save, seed } = await customerWorld();
  await seed(async (_ctx, { scan }) => {
    await scan("FO-1", "2026-12-01", { customerId });
    await scan("FO-2", "2026-12-01", { customerId });
    await scan("FO-3", "2026-12-02", {
      customerId,
      shippedAt: at("2026-12-04"),
      shipmentRef: "DN-7",
      shipmentSiteName: "Plant 2",
    });
  });
  await save(records.addCustomerNote, { text: "Prefers mornings" });
  await save(requirements.saveCustomerRequirements, {
    expectedVersion: 0,
    palletType: "WOOD",
    rules: [],
  });
  const events = await run<Record<string, unknown>[]>(
    activity.getCustomerActivity,
    { customerId },
  );
  expect(events.slice(2)).toEqual([
    expect.objectContaining({
      kind: "SHIPPED",
      jobs: 1,
      shipmentRef: "DN-7",
      siteName: "Plant 2",
      warehouseName: "Warehouse ALPHA",
    }),
    expect.objectContaining({ kind: "SCANNED", factoryOrders: ["FO-3"] }),
    expect.objectContaining({ kind: "SCANNED", jobs: 2 }),
  ]);
  expect(events.slice(0, 2)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "NOTE",
        text: "Prefers mornings",
        by: "Fixture A",
      }),
      expect.objectContaining({
        kind: "CHANGED",
        action: "customer.requirements.save",
      }),
    ]),
  );
});

describe("the last delivery of a customer", () => {
  type Last = { last: { jobs: number; factoryOrders: string[] } | null };

  it("is the newest of every warehouse, on sheets or pallets, however much came since", async () => {
    const { world, customerId, run, save, seed, seeEveryWarehouse } =
      await customerWorld();
    await seeEveryWarehouse();
    const read = () => run<Last>(activity.getLastDelivery, { customerId });
    expect(await read()).toEqual({ last: null });

    await seed(async (_ctx, { scan, customer }) => {
      await scan("HERE", "2026-12-07", { customerId });
      await scan("OTHER", "2026-12-01", {
        customerId: await customer("B", "Beta"),
        shippedAt: at("2026-12-08"),
      });
      for (const [job, warehouseId, day] of [
        ["A-1", world.warehouses.alphaA, "2026-12-03"],
        ["B-1", world.warehouses.bravoA, "2026-12-04"],
        ["B-2", world.warehouses.bravoA, "2026-12-04"],
      ] as const)
        await scan(job, "2026-12-01", {
          customerId,
          warehouseId,
          shippedAt: at(day),
        });
    });
    for (let i = 0; i < 21; i += 1)
      await save(records.addCustomerNote, { text: `Note ${i}` });
    // The activity has 20 newer things to say.
    expect(
      (
        await run<{ kind: string }[]>(activity.getCustomerActivity, {
          customerId,
        })
      ).some(({ kind }) => kind === "SHIPPED"),
    ).toBe(false);
    expect(await read()).toEqual({
      last: {
        at: at("2026-12-04"),
        jobs: 2,
        factoryOrders: expect.arrayContaining(["B-1", "B-2"]),
      },
    });

    await insertPackJob(world, "P-1", {
      customerId,
      firstPackedAt: at("2026-12-01"),
      lastLeftAt: at("2026-12-05"),
      status: "CLOSED",
      closedBecause: "ALL_LEFT",
    });
    expect(await read()).toEqual({
      last: { at: at("2026-12-05"), jobs: 1, factoryOrders: ["P-1"] },
    });
    // The whole day counts, and nothing of the night before.
    for (const [job, time] of [
      ["P-MORNING", "2026-12-05T00:10:00+07:00"],
      ["P-BEFORE", "2026-12-04T23:50:00+07:00"],
    ] as const)
      await insertPackJob(world, job, {
        customerId,
        firstPackedAt: at("2026-12-01"),
        lastLeftAt: Date.parse(time),
        status: "CLOSED",
        closedBecause: "ALL_LEFT",
      });
    expect(await read()).toEqual({
      last: {
        at: at("2026-12-05"),
        jobs: 2,
        factoryOrders: ["P-1", "P-MORNING"],
      },
    });
    // Some of its pallets left, and the others are still to come.
    await insertPackJob(world, "P-2", {
      customerId,
      firstPackedAt: at("2026-12-01"),
      lastLeftAt: at("2026-12-06"),
      palletsHere: 2,
    });
    expect(await read()).toEqual({
      last: { at: at("2026-12-06"), jobs: 1, factoryOrders: ["P-2"] },
    });
  });

  it("is nothing, and not “none”, for somebody who sees no warehouse", async () => {
    const { customerId, run, seed } = await customerWorld({
      roleA: "CHATS",
      extraRoles: [
        { key: "CHATS", permissionCodes: ["masterData.customer.read"] },
      ],
    });
    await seed((_ctx, { scan }) =>
      scan("GONE", "2026-12-01", {
        customerId,
        shippedAt: at("2026-12-03"),
      }),
    );
    expect(await run(activity.getLastDelivery, { customerId })).toBeNull();
  });
});

describe("where a customer's activity stops", () => {
  type Event = { kind: string; at: number; [field: string]: unknown };
  /** A note at each time; nothing else in the feed. */
  async function feed(options?: Parameters<typeof customerWorld>[0]) {
    const base = await customerWorld(options);
    const { world, customerId, run, seed } = base;
    const note = (text: string, createdAt: number) =>
      seed((ctx) =>
        ctx.db.insert("customerNotes", {
          orgId: world.orgA,
          customerId,
          text,
          createdAt,
          createdByUserId: world.userA,
        }),
      );
    /** The customer's audit rows; one that changed nothing records access. */
    const audit = (
      count: number,
      from: number,
      changes?: { field: string }[],
    ) =>
      seed(async (ctx) => {
        for (let i = 0; i < count; i += 1)
          await ctx.db.insert("auditEvents", {
            orgId: world.orgA,
            occurredAt: from + i,
            actorKind: "USER",
            actorUserId: world.userA,
            action: "customer.update",
            entityTable: "customers",
            entityId: customerId,
            outcome: "ALLOWED",
            requestId: `audit-${from + i}`,
            ...(changes ? { changes } : {}),
          });
      });
    const read = async () =>
      (await run<Event[]>(activity.getCustomerActivity, { customerId })).map(
        ({ kind, text, factoryOrders, jobs, more }) =>
          kind === "NOTE" || kind === "LINE_MESSAGE"
            ? text
            : kind === "CHANGED"
              ? kind
              : [kind, jobs, (factoryOrders as string[])[0], more],
      );
    return { ...base, note, audit, read };
  }

  it("still finds a change behind many rows that only record access", async () => {
    const { note, audit, read } = await feed();
    await note("Older", 500);
    await audit(1, 1_000, [{ field: "name" }]);
    await audit(60, 2_000);
    expect(await read()).toEqual(["CHANGED", "Older"]);
  });

  it("keeps newer events when a full read had nothing to show", async () => {
    const { note, audit, read } = await feed();
    await note("Older", 500);
    await note("Newer", 9_000);
    await audit(120, 2_000);
    // What came before the read is unknown, so the older note is left out.
    expect(await read()).toEqual(["Newer"]);
  });

  it("stops scans by scan time and shipments by shipping time", async () => {
    const { customerId, note, seed, read } = await feed();
    const fifty = (prefix: string, date: string, fields: object = {}) =>
      seed(async (_ctx, { scan }) => {
        for (let i = 0; i < 51; i += 1)
          await scan(`${prefix}-${i}`, date, { customerId, ...fields });
      });
    await note("Before", at("2026-12-02"));
    await note("Between", at("2026-12-04"));
    await fifty("STOCK", "2026-12-03");
    // Scanned long before the stock read stopped, and shipped after it.
    await seed((_ctx, { scan }) =>
      scan("GONE", "2026-10-01", {
        customerId,
        shippedAt: at("2026-12-05"),
      }),
    );
    expect(await read()).toEqual([
      ["SHIPPED", 1, "GONE", false],
      "Between",
      ["SCANNED", 50, expect.stringMatching(/^STOCK-/), true],
    ]);

    // Now shipments are cut too, at the day they left and not when scanned.
    await fifty("SENT", "2026-10-02", { shippedAt: at("2026-12-06") });
    await note("After", at("2026-12-07"));
    expect(await read()).toEqual([
      "After",
      ["SHIPPED", 50, expect.stringMatching(/^SENT-/), true],
    ]);
  });

  it("stops jobs on pallets by the same two clocks", async () => {
    const { world, customerId, note, seed, read } = await feed();
    const fifty = async (prefix: string, fields: object) => {
      const one = await insertPackJob(world, `${prefix}-0`, {
        customerId,
        ...fields,
      });
      await seed(async (ctx) => {
        const { _id, _creationTime, ...row } = (await ctx.db.get(one))!;
        for (let i = 1; i < 51; i += 1)
          await ctx.db.insert("stockPackJobs", {
            ...row,
            number: `${prefix}-${i}`,
            numberKey: `${prefix}${i}`,
          });
      });
    };
    await note("Before", at("2026-12-02"));
    await note("Between", at("2026-12-04"));
    await fifty("HERE", { firstPackedAt: at("2026-12-03"), palletsHere: 1 });
    expect(await read()).toEqual([
      "Between",
      ["SCANNED", 50, expect.stringMatching(/^HERE-/), true],
    ]);
    await fifty("LEFT", {
      firstPackedAt: at("2026-10-02"),
      lastLeftAt: at("2026-12-06"),
      status: "CLOSED",
      closedBecause: "ALL_LEFT",
    });
    await note("After", at("2026-12-07"));
    expect(await read()).toEqual([
      "After",
      ["SHIPPED", 50, expect.stringMatching(/^LEFT-/), true],
    ]);
  });

  it("reads what the customer wrote in LINE past deleted messages, also once archived", async () => {
    const { world, customerId, seed, note, read } = await feed({
      roleA: "LINE_READER",
      extraRoles: [
        {
          key: "LINE_READER",
          permissionCodes: CAPABILITY_GRANTS.read,
        },
      ],
    });
    const { connectionId, chatIds } = await seed(async (ctx) => {
      const { orgA: orgId, userA } = world;
      const connectionId = await ctx.db.insert("customerLineConnections", {
        orgId,
        botUserId: `U${"a".repeat(32)}`,
        basicId: "@fixture",
        name: "Fixture OA",
        state: "active",
        primary: true,
        webhookKey: "webhook",
        revision: 1,
        identityVerifiedAt: 0,
        updatedAt: 0,
        updatedByUserId: userA,
      });
      const chatIds: Id<"customerLineChats">[] = [];
      for (let i = 1; i <= 6; i += 1)
        chatIds.push(
          await ctx.db.insert("customerLineChats", {
            orgId,
            connectionId,
            lineId: `C${i}`,
            kind: "GROUP",
            state: "LINKED",
            customerId,
            away: false,
            // Only the first chat is older than the five that are read.
            lastAt: i * 1_000,
            version: 1,
          }),
        );
      return { connectionId, chatIds };
    });
    const write = (chat: number, at: number, fields: object) =>
      seed((ctx) =>
        ctx.db.insert("customerLineMessages", {
          orgId: world.orgA,
          connectionId,
          chatId: chatIds[chat - 1]!,
          at,
          from: "CUSTOMER",
          kind: "TEXT",
          ...fields,
        }),
      );
    await note("Older", 500);
    await note("Newer", 1_500);
    await write(1, 900, { text: "Chat that is not read" });
    await write(2, 1_800, { text: "Where is it?" });
    // What we wrote is no news about the customer.
    await write(2, 1_900, { from: "STAFF", text: "On its way" });
    expect(await read()).toEqual(["Where is it?", "Newer"]);

    // Every message read in this chat was deleted by who wrote it.
    for (let i = 0; i < 21; i += 1) await write(6, 5_000 + i, { deletedAt: 1 });
    await note("Newest", 9_000);
    expect(await read()).toEqual(["Newest"]);
    await seed(async (ctx) => {
      for (const { _id, deletedAt } of await ctx.db
        .query("customerLineMessages")
        .collect())
        if (deletedAt !== undefined) await ctx.db.delete(_id);
    });

    // Nobody can answer an archived customer, and what they wrote can be read.
    await seed((ctx) => ctx.db.patch(customerId, { status: "ARCHIVED" }));
    expect(await read()).toEqual(["Newest", "Where is it?", "Newer"]);
  });
});

/** Two customers' jobs and one without a customer, in one warehouse. */
async function shipping(options?: Parameters<typeof customerWorld>[0]) {
  const base = await customerWorld(options);
  const { world, customerId, seed } = base;
  const warehouseId = world.warehouses.alphaA;
  const ids = await seed(async (ctx, { scan, customer, stamps }) => {
    const beta = await customer("B", "Beta", {
      taxId: "0105551234567",
      notes: "Private note",
    });
    const site = (owner: Id<"customers">, label: string) =>
      ctx.db.insert("customerSites", {
        orgId: world.orgA,
        customerId: owner,
        label,
        isDefault: true,
        status: "ACTIVE",
        version: 1,
        ...stamps,
      });
    await ctx.db.insert("customerRequirements", {
      orgId: world.orgA,
      customerId,
      palletType: "PLASTIC",
      rules: [
        {
          text: "Photograph the load",
          appliesTo: "SHIPPING",
          setAt: 1,
          setByUserId: world.userA,
        },
      ],
      version: 1,
      ...stamps,
    });
    return {
      acmeSite: await site(customerId, "Acme gate"),
      betaSite: await site(beta, "Beta gate"),
      beta,
      acme1: await scan("A-1", "2026-12-08", {
        customerId,
        deliveryOn: "2026-12-09",
      }),
      acme2: await scan("A-2", "2026-12-08", { customerId, deliveryOn: TODAY }),
      beta1: await scan("B-1", "2026-12-08", {
        customerId: beta,
        deliveryOn: "2026-12-20",
      }),
      loose: await scan("X-1", "2026-12-08"),
    };
  });
  const stored = (id: Scan) => world.t.run((ctx) => ctx.db.get(id));
  let requests = 0;
  const ship = async (selected: readonly Scan[], fields: object) =>
    call(world, jobShipments.shipJobScans, {
      warehouseId,
      requestId: `ship-${(requests += 1)}`,
      ids: selected,
      expectedVersions: await Promise.all(
        selected.map(async (id) => ({
          id,
          version: (await stored(id))!.version,
        })),
      ),
      ...fields,
    });
  return { ...base, ...ids, warehouseId, stored, ship };
}

describe("shipping for several customers", () => {
  it("shows floor staff each customer's name, lines and sites, and nothing private", async () => {
    const { run, warehouseId, customerId, beta, ...ids } =
      await shipping(FLOOR_STAFF);
    const groups = await run<unknown[]>(jobRequirements.forJobs, {
      warehouseId,
      jobScanIds: [ids.loose, ids.beta1, ids.acme1, ids.acme2],
    });
    expect(groups).toMatchObject([
      {
        customer: {
          customerId,
          name: "Acme Parts",
          requirements: {
            palletType: "PLASTIC",
            rules: [{ text: "Photograph the load", appliesTo: "SHIPPING" }],
          },
          sites: [{ siteId: ids.acmeSite, name: "Acme gate", isDefault: true }],
        },
        jobScanIds: [ids.acme1, ids.acme2],
      },
      { customer: { customerId: beta, requirements: null } },
      { customer: null, jobScanIds: [ids.loose] },
    ]);
    expect(JSON.stringify(groups)).not.toMatch(/0105551234567|Private note/);
  });

  it("ships a job whose customer no longer exists as one without", async () => {
    const world = await shipping();
    const { run, seed, warehouseId, customerId, beta, stored, ship } = world;
    await seed((ctx) => ctx.db.delete(beta));
    const selected = [world.acme1, world.beta1, world.loose];
    const groups = await run<
      { customer: { customerId: string } | null; jobScanIds: Scan[] }[]
    >(jobRequirements.forJobs, { warehouseId, jobScanIds: selected });
    expect(groups).toMatchObject([
      { customer: { customerId }, jobScanIds: [world.acme1] },
      { customer: null, jobScanIds: [world.beta1, world.loose] },
    ]);
    // Exactly the groups shown are what shipping expects back.
    expect(
      await ship(selected, {
        shipments: groups.map(({ customer }) => ({
          customerId: customer?.customerId ?? null,
          shipmentRef: customer ? "DN-A" : "DN-X",
        })),
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    expect(
      await Promise.all(
        selected.map(async (id) => (await stored(id))!.shipmentRef),
      ),
    ).toEqual(["DN-A", "DN-X", "DN-X"]);
  });

  it("saves each customer's own reference and site together", async () => {
    const world = await shipping();
    const { customerId, beta, stored, ship } = world;
    expect(
      await ship([world.acme1, world.beta1, world.loose], {
        shipments: [
          { customerId, shipmentRef: " DN-A ", siteId: world.acmeSite },
          { customerId: beta, shipmentRef: "DN-B" },
          { customerId: null },
        ],
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    expect(await stored(world.acme1)).toMatchObject({
      shipmentRef: "DN-A",
      shipmentSiteId: world.acmeSite,
      shipmentSiteName: "Acme gate",
    });
    expect(await stored(world.beta1)).toMatchObject({ shipmentRef: "DN-B" });
    expect((await stored(world.beta1))!.shipmentSiteId).toBeUndefined();
    const loose = await stored(world.loose);
    expect(loose!.shippedAt).toBeDefined();
    expect(loose!.shipmentRef).toBeUndefined();

    // Back in stock, the delivery it did not make is forgotten.
    await call(world.world, jobShipments.returnJobScansToStock, {
      warehouseId: world.warehouseId,
      requestId: "return",
      ids: [world.acme1],
      expectedVersions: [
        { id: world.acme1, version: (await stored(world.acme1))!.version },
      ],
    });
    const back = await stored(world.acme1);
    expect(back!.shippedAt).toBeUndefined();
    expect(back!.shipmentSiteName).toBeUndefined();
  });

  it.each([
    [
      "a customer is missing",
      "STALE_REVISION",
      (w: Awaited<ReturnType<typeof shipping>>) => [
        { customerId: w.customerId, shipmentRef: "DN-A" },
      ],
    ],
    [
      "a customer is not in the selection",
      "STALE_REVISION",
      (w: Awaited<ReturnType<typeof shipping>>) => [
        { customerId: w.customerId },
        { customerId: null },
      ],
    ],
    [
      "a site belongs to someone else",
      "SITE_UNAVAILABLE",
      (w: Awaited<ReturnType<typeof shipping>>) => [
        { customerId: w.customerId, siteId: w.betaSite },
        { customerId: w.beta },
      ],
    ],
    [
      "one reference is too long",
      "FIELD_TOO_LONG",
      (w: Awaited<ReturnType<typeof shipping>>) => [
        { customerId: w.customerId, shipmentRef: "DN-A" },
        { customerId: w.beta, shipmentRef: "x".repeat(500) },
      ],
    ],
  ])("ships nothing when %s", async (_, code, shipments) => {
    const world = await shipping();
    expectRefused(
      await world.ship([world.acme1, world.beta1], {
        shipments: shipments(world),
      }),
      code,
    );
    for (const id of [world.acme1, world.beta1])
      expect((await world.stored(id))!.shippedAt).toBeUndefined();
  });

  it("does not offer or accept a site that was removed", async () => {
    const world = await shipping();
    const extra = await world.save(places.saveCustomerSite, {
      expectedVersion: 0,
      label: "Old gate",
      isDefault: false,
    });
    await world.save(places.removeCustomerSite, {
      siteId: extra.documentId,
      expectedVersion: 1,
    });
    expectRefused(
      await world.ship([world.acme1], {
        shipments: [{ customerId: world.customerId, siteId: extra.documentId }],
      }),
      "SITE_UNAVAILABLE",
    );
  });
});

describe("the scanned records list", () => {
  type Page = { items: { factoryOrder: string }[] };
  const orders = ({ items }: Page) => items.map((item) => item.factoryOrder);

  it("filters by customer and by due date, the most urgent first", async () => {
    const { run, warehouseId, customerId, beta } = await shipping();
    const list = async (fields: object) =>
      orders(
        await run<Page>(jobScans.listJobScans, {
          warehouseId,
          filter: "ALL",
          pageSize: 50,
          ...fields,
        }),
      );
    expect((await list({ customerId })).sort()).toEqual(["A-1", "A-2"]);
    expect(await list({ customerId, dueBy: TODAY })).toEqual(["A-1", "A-2"]);
    expect(await list({ dueBy: "2026-12-31" })).toEqual(["A-1", "A-2", "B-1"]);
    expect(await list({ customerId: beta, dueBy: TODAY })).toEqual([]);
    expect(await list({ customerId: "gone" })).toEqual([]);
  });

  it("tells staff a job has a customer without naming the filter's customer", async () => {
    const { run, warehouseId, customerId } = await shipping(FLOOR_STAFF);
    const page = await run<{ items: Record<string, unknown>[] }>(
      jobScans.listJobScans,
      { warehouseId, filter: "ALL", pageSize: 50 },
    );
    expect(
      page.items.map(({ factoryOrder, hasCustomer }) => [
        factoryOrder,
        hasCustomer,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["A-1", true],
        ["X-1", false],
      ]),
    );
    expect(JSON.stringify(page)).not.toContain(customerId);
    // Naming a customer they may not read finds nothing rather than its jobs.
    expect(
      orders(
        await run<Page>(jobScans.listJobScans, {
          warehouseId,
          filter: "ALL",
          customerId,
        }),
      ),
    ).toEqual([]);
  });
});
