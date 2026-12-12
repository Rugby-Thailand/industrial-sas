import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type * as JobReads from "../../convex/dashboard/jobReads";
import type * as Shared from "../../convex/dashboard/shared";
import {
  at,
  dashboardRows,
  dashboardWorld,
  TODAY,
} from "../fixtures/dashboard-world";
import { expectAllowed } from "../fixtures/domain-results";
import { zeroCounts } from "../fixtures/dashboard-counts";
import type { DashboardPeriod } from "../../convex/model/dashboard/period";

/** Read limits small enough to reach in a test; 0 keeps the real ones. */
const cap = vi.hoisted(() => ({ rows: 0, customerRows: 0 }));
vi.mock("../../convex/dashboard/jobReads", async (importOriginal) => {
  const actual = await importOriginal<typeof JobReads>();
  return {
    ...actual,
    get MAX_JOB_ROWS() {
      return cap.rows || actual.MAX_JOB_ROWS;
    },
  };
});
vi.mock("../../convex/dashboard/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof Shared>();
  return {
    ...actual,
    get MAX_CUSTOMER_STAT_ROWS() {
      return cap.customerRows || actual.MAX_CUSTOMER_STAT_ROWS;
    },
  };
});
/** The week to date, against the seven days before it (27 Nov – 3 Dec). */
const WEEK = { mode: "custom", from: "2026-12-04", to: TODAY } as const;
const CYCLE = { mode: "cycle", year: 2026, month: 12 } as const;

afterEach(() => {
  cap.rows = 0;
  cap.customerRows = 0;
});

async function statsWorld() {
  const base = await dashboardWorld();
  const { actor, live } = base;
  const { stats, quality } = api.dashboard;
  const range = (period: DashboardPeriod, filters: object = {}) =>
    actor.query(stats.range, { ...live(filters), period }).then(expectAllowed);
  const byCustomer = (period: DashboardPeriod, filters: object = {}) =>
    actor
      .query(stats.byCustomer, { ...live(filters), period })
      .then(expectAllowed);
  const summary = (filters: object = {}) =>
    actor.query(quality.summary, live(filters)).then(expectAllowed);
  return { ...base, range, byCustomer, summary };
}

async function seedWorld() {
  const base = await statsWorld();
  const { world, warehouseId } = base;
  const ids = await world.t.run(async (ctx) => {
    const orgId = world.orgA;
    const { customer, historyFrom, stats, stock, scan, building, stamps } =
      dashboardRows(ctx, world);
    const alpha = await customer("ALPHA", "Alpha Buyer");
    const beta = await customer("BETA", "Beta Buyer");
    // A customer removed since: its history stays, without a name.
    const gone = await customer("GONE", "Gone Buyer");
    await ctx.db.delete(gone);

    await historyFrom("2026-11-25");
    // Before history began: never read.
    await stats("2026-11-24", { jobsIn: 50 });
    // The seven days before the week. Nightly counts began on the 28th.
    await stats("2026-11-28", { jobsIn: 2 });
    await stock("2026-11-28", 10, 1);
    await stats("2026-11-28", { jobsShipped: 1, daysInStockSum: 1 }, beta);
    // Counts but no stock: the night's count had not run that day.
    await stats("2026-12-02", { jobsIn: 1 });
    await stock("2026-12-03", 10, 3);
    // The week.
    await stats("2026-12-05", {
      jobsIn: 1,
      jobsShipped: 4,
      shippedOnTime: 1,
      shippedLate: 1,
      daysLateSum: 2,
      daysInStockSum: 28,
      palletsIn: 2,
    });
    await stock("2026-12-05", 8, 2);
    await stats("2026-12-06", { palletsOut: 1 });
    await stock("2026-12-06", 8, 4);
    await stats(
      "2026-12-05",
      {
        jobsShipped: 1,
        shippedLate: 1,
        daysLateSum: 2,
        daysInStockSum: 6,
      },
      alpha,
    );
    await stock("2026-12-05", 5, 2, alpha);
    await stock("2026-12-06", 5, 3, alpha);
    await stats(
      "2026-12-05",
      { jobsShipped: 1, shippedOnTime: 1, daysInStockSum: 2 },
      beta,
    );
    await stock("2026-12-05", 3, 0, beta);
    await stats("2026-12-06", { jobsShipped: 2, daysInStockSum: 20 }, gone);
    // Activity with nothing shipped: not ranked by days in stock.
    await stats("2026-12-07", { jobsIn: 1 }, beta);
    await stock("2026-12-07", 1, 0, beta);
    // Another warehouse.
    await stats(
      "2026-12-05",
      { jobsShipped: 5, daysInStockSum: 500 },
      alpha,
      world.warehouses.bravoA,
    );

    const { buildingId: buildingX } = await building("X");
    const ok = { deliveryDateStatus: "OK" as const, deliveryOn: "2026-12-20" };
    await scan("J-AI-KEPT", "2026-12-01", {
      ...ok,
      customerId: alpha,
      buildingId: buildingX,
      mapped: true,
      source: "AI",
      storageFormat: "PALLET",
    });
    await scan("J-AI-FIXED", "2026-12-01", {
      ...ok,
      customerId: beta,
      source: "AI",
      correctedAt: at("2026-12-02"),
      storageFormat: "BOX",
    });
    await scan("J-UNREADABLE", "2026-12-01", {
      customerId: alpha,
      deliveryDateStatus: "UNREADABLE",
      buildingId: buildingX,
      mapped: true,
    });
    await scan("J-MISSING", "2026-12-01", {
      deliveryDateStatus: "MISSING",
      source: "BARCODE",
    });
    // Saved before ticket dates were read.
    await scan("J-UNPARSED", "2026-12-01", { customerId: beta });
    // Not stock in this warehouse.
    await scan("J-SHIPPED", "2026-12-01", {
      ...ok,
      shippedAt: at("2026-12-05"),
    });
    await scan("J-VOIDED", "2026-12-01", { ...ok, voided: true });
    await scan("J-ELSEWHERE", "2026-12-01", {
      ...ok,
      warehouseId: world.warehouses.bravoA,
    });

    const product = await ctx.db.insert("finishedGoodsProducts", {
      orgId,
      warehouseId,
      sku: "SKU-1",
      name: "SKU-1",
      unit: "pcs",
      storageFormat: "PALLET",
      storageCondition: "DRY",
      status: "ACTIVE",
      ...stamps,
    });
    const size = { lengthMm: 1_200, widthMm: 1_000, heightMm: 900 };
    const pallet = (
      code: string,
      fields: Partial<Doc<"finishedGoodsPallets">>,
      warehouse: Id<"warehouses"> = warehouseId,
    ) =>
      ctx.db.insert("finishedGoodsPallets", {
        orgId,
        warehouseId: warehouse,
        productId: product,
        code,
        quantity: 1,
        status: "STORED",
        ...stamps,
        ...fields,
      });
    await pallet("P-MEASURED", size);
    await pallet("P-NO-HEIGHT", {
      lengthMm: 1_200,
      widthMm: 1_000,
      status: "AWAITING_MEASUREMENT",
    });
    await pallet("P-RETIRED", { ...size, retiredAt: at("2026-12-05") });
    await pallet("P-ELSEWHERE", size, world.warehouses.bravoA);
    return { alpha, beta, gone, buildingX };
  });
  return { ...base, ...ids };
}

describe("inventory dashboard stats: stock and comparison", () => {
  it("sums end-of-day stock over the period and the one before, from the history start", async () => {
    const { range } = await seedWorld();
    const week = await range(WEEK);
    expect(week).toMatchObject({
      stockStartedOn: "2026-11-28",
      period: { from: "2026-12-04", to: TODAY },
      prev: { from: "2026-11-27", to: "2026-12-03" },
      totals: {
        jobsShipped: 4,
        shippedOnTime: 1,
        shippedLate: 1,
        daysInStockSum: 28,
        palletsIn: 2,
        palletsOut: 1,
        stockJobs: 16,
        oldStockJobs: 6,
      },
      prevTotals: { jobsIn: 3, stockJobs: 20, oldStockJobs: 4 },
      days: [
        { date: "2026-12-05", stockJobs: 8, oldStockJobs: 2 },
        { date: "2026-12-06", stockJobs: 8, oldStockJobs: 4 },
      ],
    });
    // The cycle starts on 26 November; the 24th's row predates history.
    expect(await range(CYCLE)).toMatchObject({
      historyStartedOn: "2026-11-25",
      totals: { jobsIn: 4, stockJobs: 36, oldStockJobs: 10 },
    });
  });

  it("sums only the filtered customers' stock", async () => {
    const { range, alpha } = await seedWorld();
    const one = await range(WEEK, { customerIds: [alpha] });
    expect(one).toMatchObject({
      palletCounts: false,
      totals: { jobsShipped: 1, stockJobs: 10, oldStockJobs: 5 },
      prevTotals: { stockJobs: 0, oldStockJobs: 0 },
    });
    expect(one["totals"]).not.toHaveProperty("palletsIn");
  });
});

describe("inventory dashboard days in stock by customer", () => {
  it("ranks customers by average days from scan to shipped in the period", async () => {
    const { byCustomer, alpha, beta, gone } = await seedWorld();
    const week = await byCustomer(WEEK);
    const shipped = (jobsShipped: number, daysInStockSum: number) => ({
      jobsShipped,
      daysInStockSum,
    });
    expect(week).toMatchObject({
      historyStartedOn: "2026-11-25",
      period: { from: "2026-12-04", to: TODAY },
      unappliedFilters: [],
      moreCustomers: 0,
      customers: [
        { customerId: gone, name: null, ...shipped(2, 20) },
        {
          customerId: alpha,
          name: "Alpha Buyer",
          ...shipped(1, 6),
          shippedLate: 1,
          daysLateSum: 2,
        },
        { customerId: beta, name: "Beta Buyer", ...shipped(1, 2) },
      ],
    });
    // The cycle adds beta's shipment on 28 November.
    const cycle = await byCustomer(CYCLE);
    expect(cycle["customers"]).toMatchObject([
      { customerId: gone },
      { customerId: alpha },
      { customerId: beta, ...shipped(2, 3) },
    ]);
  });

  it("keeps to the filtered customers and names the filters it cannot apply", async () => {
    const { byCustomer, beta, buildingX } = await seedWorld();
    expect(
      await byCustomer(WEEK, { customerIds: [beta], buildingIds: [buildingX] }),
    ).toMatchObject({
      unappliedFilters: ["buildingIds"],
      customers: [{ customerId: beta }],
    });
  });

  it("reports no history before it starts, even with daily rows stored", async () => {
    const { world, byCustomer, range } = await seedWorld();
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("finishedGoodsHistoryStarts")
        .collect())
        await ctx.db.delete(row._id);
    });
    expect(await byCustomer(WEEK)).toMatchObject({
      historyStartedOn: null,
      customers: [],
      moreCustomers: 0,
    });
    expect(await range(WEEK)).toMatchObject({
      historyStartedOn: null,
      totals: { stockJobs: 0 },
    });
  });

  it("refuses too many customer rows with a shorter period to try, unless customers are chosen", async () => {
    const { byCustomer, alpha } = await seedWorld();
    // The week has six rows: two all-customer rows and four customer rows.
    cap.customerRows = 5;
    expect(await byCustomer(WEEK)).toEqual({
      ok: false,
      code: "HISTORY_TOO_LARGE",
    });
    // A chosen customer is read by its own rows, at most one a day.
    cap.customerRows = 1;
    expect(await byCustomer(WEEK, { customerIds: [alpha] })).toMatchObject({
      customers: [{ customerId: alpha, jobsShipped: 1 }],
    });
  });
});

describe("inventory dashboard data quality", () => {
  it("counts readable dates, matched locations, kept AI reads and measured pallets", async () => {
    const { summary } = await seedWorld();
    expect(await summary()).toEqual({
      ok: true,
      unappliedFilters: [],
      jobs: {
        total: 5,
        dates: { readable: 2, unreadable: 1, missing: 1, notRead: 1 },
        located: 2,
        aiRead: 2,
        aiAccepted: 1,
      },
      pallets: { total: 2, measured: 1 },
    });
  });

  it("narrows jobs by customer, building and storage type but never pallets", async () => {
    const { summary, alpha, buildingX } = await seedWorld();
    expect(
      await summary({
        customerIds: [alpha],
        buildingIds: [buildingX],
        storageFormats: ["PALLET"],
        lateOnly: true,
      }),
    ).toMatchObject({
      unappliedFilters: ["lateOnly"],
      jobs: {
        total: 1,
        dates: { readable: 1, unreadable: 0, missing: 0, notRead: 0 },
        located: 1,
        aiRead: 1,
        aiAccepted: 1,
      },
      pallets: { total: 2, measured: 1 },
    });
  });

  it("says when there are too many jobs to check, and when there are no pallets", async () => {
    const { summary, warehouseId, world } = await seedWorld();
    cap.rows = 3;
    expect(await summary()).toMatchObject({
      jobs: null,
      pallets: { total: 2 },
    });
    cap.rows = 0;
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("finishedGoodsPallets").collect())
        if (row.warehouseId === warehouseId) await ctx.db.delete(row._id);
    });
    expect(await summary()).toMatchObject({
      jobs: { total: 5 },
      pallets: { total: 0, measured: 0 },
    });
  });
});

describe("inventory dashboard stats", () => {
  async function totalsWorld() {
    const base = await statsWorld();
    const { world } = base;
    const ids = await world.t.run(async (ctx) => {
      const { customer, building, historyFrom, stats } = dashboardRows(
        ctx,
        world,
      );
      const { buildingId: buildingX } = await building("X");
      const alpha = await customer("ALPHA", "Alpha Buyer");
      const beta = await customer("BETA", "Beta Buyer");

      await historyFrom("2026-11-25");
      await stats("2026-11-24", { jobsIn: 50 });
      await stats("2026-11-28", {
        jobsIn: 2,
        jobsShipped: 1,
        shippedOnTime: 1,
        daysInStockSum: 4,
        palletsIn: 3,
      });
      await stats("2026-12-02", {
        jobsIn: 3,
        jobsShipped: 2,
        shippedLate: 2,
        daysLateSum: 5,
        daysInStockSum: 10,
        palletsOut: 1,
      });
      await stats(
        "2026-11-28",
        { jobsIn: 1, jobsShipped: 1, shippedOnTime: 1, daysInStockSum: 4 },
        alpha,
      );
      await stats(
        "2026-12-02",
        {
          jobsIn: 2,
          jobsShipped: 1,
          shippedLate: 1,
          daysLateSum: 2,
          daysInStockSum: 6,
        },
        alpha,
      );
      await stats(
        "2026-12-02",
        {
          jobsIn: 1,
          jobsShipped: 1,
          shippedLate: 1,
          daysLateSum: 3,
          daysInStockSum: 4,
        },
        beta,
      );
      await stats(
        "2026-12-02",
        { jobsIn: 99 },
        undefined,
        world.warehouses.bravoA,
      );

      return { alpha, beta, buildingX };
    });
    return { ...base, ...ids };
  }

  it("sums the all-customers rows from the history start, with pallets, against the period before", async () => {
    const { range } = await totalsWorld();
    const cycle = await range(CYCLE);
    expect(cycle).toEqual({
      ok: true,
      historyStartedOn: "2026-11-25",
      stockStartedOn: null,
      period: { from: "2026-11-26", to: TODAY, ongoing: true, days: 15 },
      prev: { from: "2026-10-26", to: "2026-11-09" },
      palletCounts: true,
      unappliedFilters: [],
      totals: {
        jobsIn: 5,
        jobsShipped: 3,
        shippedOnTime: 1,
        shippedLate: 2,
        daysLateSum: 5,
        daysInStockSum: 14,
        palletsIn: 3,
        palletsOut: 1,
        // No night's stock was recorded.
        stockJobs: 0,
        oldStockJobs: 0,
      },
      // Before history began: nothing was counted.
      prevTotals: { ...zeroCounts, stockJobs: 0, oldStockJobs: 0 },
      days: [
        expect.objectContaining({
          date: "2026-11-28",
          jobsIn: 2,
          palletsIn: 3,
        }),
        expect.objectContaining({
          date: "2026-12-02",
          jobsIn: 3,
          palletsOut: 1,
        }),
      ],
    });
    // The row dated before the history start is never summed.
    expect(
      await range({ mode: "custom", from: "2026-11-20", to: TODAY }),
    ).toMatchObject({ totals: { jobsIn: 5 } });
    // December to date compares with the first ten days of November.
    expect(await range({ mode: "month", year: 2026, month: 12 })).toMatchObject(
      {
        prev: { from: "2026-11-01", to: "2026-11-10" },
        totals: { jobsIn: 3, palletsOut: 1 },
      },
    );
  });

  it("reads one row per filtered customer per day and reports no pallets for them", async () => {
    const { range, alpha, beta, buildingX } = await totalsWorld();
    const one = await range(CYCLE, {
      customerIds: [alpha],
      buildingIds: [buildingX],
    });
    expect(one).toMatchObject({
      palletCounts: false,
      unappliedFilters: ["buildingIds"],
      totals: {
        jobsIn: 3,
        jobsShipped: 2,
        shippedOnTime: 1,
        shippedLate: 1,
        daysLateSum: 2,
        daysInStockSum: 10,
      },
    });
    expect(one["totals"]).not.toHaveProperty("palletsIn");
    expect(one["totals"]).not.toHaveProperty("palletsOut");
    expect(
      (one["days"] as object[]).every((day) => !("palletsIn" in day)),
    ).toBe(true);
    const both = await range(CYCLE, { customerIds: [alpha, beta] });
    expect(both).toMatchObject({
      totals: { jobsIn: 4, shippedLate: 2, daysLateSum: 5 },
      days: [
        { date: "2026-11-28", jobsIn: 1 },
        { date: "2026-12-02", jobsIn: 3 },
      ],
    });
  });

  it.each(["range", "byCustomer"] as const)(
    "refuses ranges over 366 days in %s",
    async (endpoint) => {
      const read = (await statsWorld())[endpoint];
      expect(
        await read({ mode: "custom", from: "2025-01-01", to: "2026-01-02" }),
      ).toEqual({ ok: false, code: "RANGE_TOO_LARGE" });
    },
  );
});
