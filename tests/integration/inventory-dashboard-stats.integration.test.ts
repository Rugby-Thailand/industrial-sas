import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type * as JobReads from "../../convex/dashboard/jobReads";
import type * as Shared from "../../convex/dashboard/shared";
import { fromLocal } from "../../convex/model/hr/calendar";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

type Ctx = Parameters<Parameters<ConvexTenantWorld["t"]["run"]>[0]>[0];
type Scan = Omit<Doc<"finishedGoodsJobScans">, "_id" | "_creationTime">;
type Stats = Omit<
  Doc<"finishedGoodsDailyStats">,
  "_id" | "_creationTime" | "orgId" | "warehouseId" | "businessDate"
>;
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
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
const MODULES = Object.fromEntries(
  ["quality", "stats"].map((name) => [
    `../convex/dashboard/${name}.ts`,
    () => import(`../../convex/dashboard/${name}.ts`),
  ]),
);
const TODAY = "2026-12-10";
/** 10:00 on a Bangkok wall clock. */
const at = (date: string) => fromLocal(date, 600, 420);
/** The week to date, against the seven days before it (27 Nov – 3 Dec). */
const WEEK = { mode: "custom", from: "2026-12-04", to: TODAY } as const;
const CYCLE = { mode: "cycle", year: 2026, month: 12 } as const;

afterEach(() => {
  cap.rows = 0;
  cap.customerRows = 0;
});

function value(outcome: unknown) {
  const result = outcome as { ok: boolean; value?: unknown };
  expect(result.ok, JSON.stringify(outcome)).toBe(true);
  return result.value as Record<string, unknown>;
}

async function seedWorld() {
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  const ids = await world.t.run((ctx) => seed(ctx, world, warehouseId));
  const actor = world.t.withIdentity(identity);
  const args = (period: object, filters: object = {}) => ({
    warehouseId,
    today: TODAY,
    filters,
    period,
  });
  return { world, warehouseId, actor, args, ...ids };
}

async function seed(
  ctx: Ctx,
  world: ConvexTenantWorld,
  warehouseId: Id<"warehouses">,
) {
  const orgId = world.orgA;
  const stamps = {
    createdAt: 1,
    createdByUserId: world.userA,
    updatedAt: 1,
    updatedByUserId: world.userA,
  };
  const customer = (code: string, name: string) =>
    ctx.db.insert("customers", {
      orgId,
      code,
      name,
      normalizedName: name.toLowerCase(),
      status: "ACTIVE",
      version: 1,
      ...stamps,
    });
  const alpha = await customer("ALPHA", "Alpha Buyer");
  const beta = await customer("BETA", "Beta Buyer");
  // A customer removed since: its history stays, without a name.
  const gone = await customer("GONE", "Gone Buyer");
  await ctx.db.delete(gone);

  await ctx.db.insert("finishedGoodsHistoryStarts", {
    orgId,
    startedAt: at("2026-11-25"),
  });
  const zero = {
    jobsIn: 0,
    jobsShipped: 0,
    shippedOnTime: 0,
    shippedLate: 0,
    daysLateSum: 0,
    daysInStockSum: 0,
    palletsIn: 0,
    palletsOut: 0,
  };
  const stats = (
    date: string,
    counts: Partial<Stats>,
    customerId?: Id<"customers">,
    warehouse: Id<"warehouses"> = warehouseId,
  ) =>
    ctx.db.insert("finishedGoodsDailyStats", {
      orgId,
      warehouseId: warehouse,
      businessDate: date,
      ...(customerId ? { customerId } : {}),
      ...zero,
      ...counts,
    });
  const stock = (
    date: string,
    stockJobs: number,
    oldStockJobs: number,
    customerId?: Id<"customers">,
  ) =>
    ctx.db.insert("finishedGoodsDailyStock", {
      orgId,
      warehouseId,
      businessDate: date,
      ...(customerId ? { customerId } : {}),
      stockJobs,
      oldStockJobs,
    });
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

  const scan = (
    factoryOrder: string,
    fields: Partial<Scan>,
    warehouse: Id<"warehouses"> = warehouseId,
  ) =>
    ctx.db.insert("finishedGoodsJobScans", {
      orgId,
      warehouseId: warehouse,
      factoryOrder,
      productBarcodeText: factoryOrder,
      locationText: "DOCK",
      mapped: false,
      source: "MANUAL",
      version: 1,
      ...stamps,
      createdAt: at("2026-12-01"),
      updatedAt: at("2026-12-01"),
      ...fields,
    });
  const buildingX = await ctx.db.insert("storageBuildings", {
    orgId,
    warehouseId,
    code: "X",
    name: "Building X",
    widthMm: 10_000,
    depthMm: 10_000,
    defaultFloorHeightMm: 3_000,
    floorCount: 1,
    totalHeightMm: 3_000,
    grossAreaSqMm: 1e8,
    reservedAreaSqMm: 0,
    usableAreaSqMm: 1e8,
    status: "ACTIVE",
    version: 1,
    ...stamps,
  });
  const ok = { deliveryDateStatus: "OK" as const, deliveryOn: "2026-12-20" };
  await scan("J-AI-KEPT", {
    ...ok,
    customerId: alpha,
    buildingId: buildingX,
    mapped: true,
    source: "AI",
    storageFormat: "PALLET",
  });
  await scan("J-AI-FIXED", {
    ...ok,
    customerId: beta,
    source: "AI",
    correctedAt: at("2026-12-02"),
    storageFormat: "BOX",
  });
  await scan("J-UNREADABLE", {
    customerId: alpha,
    deliveryDateStatus: "UNREADABLE",
    buildingId: buildingX,
    mapped: true,
  });
  await scan("J-MISSING", { deliveryDateStatus: "MISSING", source: "BARCODE" });
  // Saved before ticket dates were read.
  await scan("J-UNPARSED", { customerId: beta });
  // Not stock in this warehouse.
  await scan("J-SHIPPED", { ...ok, shippedAt: at("2026-12-05") });
  await scan("J-VOIDED", { ...ok, voided: true });
  await scan("J-ELSEWHERE", ok, world.warehouses.bravoA);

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
}

describe("inventory dashboard stats: stock and comparison", () => {
  it("sums end-of-day stock over the period and the one before, from the history start", async () => {
    const { actor, args } = await seedWorld();
    const week = value(
      await actor.query(api.dashboard.stats.range, args(WEEK) as never),
    );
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
    expect(
      value(await actor.query(api.dashboard.stats.range, args(CYCLE) as never)),
    ).toMatchObject({
      historyStartedOn: "2026-11-25",
      totals: { jobsIn: 4, stockJobs: 36, oldStockJobs: 10 },
    });
  });

  it("sums only the filtered customers' stock", async () => {
    const { actor, args, alpha } = await seedWorld();
    const one = value(
      await actor.query(
        api.dashboard.stats.range,
        args(WEEK, { customerIds: [alpha] }) as never,
      ),
    );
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
    const { actor, args, alpha, beta, gone } = await seedWorld();
    const week = value(
      await actor.query(api.dashboard.stats.byCustomer, args(WEEK) as never),
    );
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
    const cycle = value(
      await actor.query(api.dashboard.stats.byCustomer, args(CYCLE) as never),
    );
    expect(cycle["customers"]).toMatchObject([
      { customerId: gone },
      { customerId: alpha },
      { customerId: beta, ...shipped(2, 3) },
    ]);
  });

  it("keeps to the filtered customers and names the filters it cannot apply", async () => {
    const { actor, args, beta, buildingX } = await seedWorld();
    expect(
      value(
        await actor.query(
          api.dashboard.stats.byCustomer,
          args(WEEK, {
            customerIds: [beta],
            buildingIds: [buildingX],
          }) as never,
        ),
      ),
    ).toMatchObject({
      unappliedFilters: ["buildingIds"],
      customers: [{ customerId: beta }],
    });
  });

  it("reports no history before it starts, and refuses a period over 366 days", async () => {
    const { world, actor, args } = await seedWorld();
    expect(
      await actor.query(
        api.dashboard.stats.byCustomer,
        args({ mode: "custom", from: "2025-01-01", to: "2026-01-02" }) as never,
      ),
    ).toMatchObject({
      ok: true,
      value: { ok: false, code: "RANGE_TOO_LARGE" },
    });
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("finishedGoodsHistoryStarts")
        .collect())
        await ctx.db.delete(row._id);
    });
    expect(
      value(
        await actor.query(api.dashboard.stats.byCustomer, args(WEEK) as never),
      ),
    ).toMatchObject({
      historyStartedOn: null,
      customers: [],
      moreCustomers: 0,
    });
    expect(
      value(await actor.query(api.dashboard.stats.range, args(WEEK) as never)),
    ).toMatchObject({ historyStartedOn: null, totals: { stockJobs: 0 } });
  });
  it("refuses too many customer rows with a shorter period to try, unless customers are chosen", async () => {
    const { actor, args, alpha } = await seedWorld();
    // The week has six rows: two all-customer rows and four customer rows.
    cap.customerRows = 5;
    expect(
      value(
        await actor.query(api.dashboard.stats.byCustomer, args(WEEK) as never),
      ),
    ).toEqual({ ok: false, code: "HISTORY_TOO_LARGE" });
    // A chosen customer is read by its own rows, at most one a day.
    cap.customerRows = 1;
    expect(
      value(
        await actor.query(
          api.dashboard.stats.byCustomer,
          args(WEEK, { customerIds: [alpha] }) as never,
        ),
      ),
    ).toMatchObject({ customers: [{ customerId: alpha, jobsShipped: 1 }] });
  });
});

describe("inventory dashboard data quality", () => {
  const summary = async (
    actor: Awaited<ReturnType<typeof seedWorld>>["actor"],
    warehouseId: Id<"warehouses">,
    filters: object = {},
  ) =>
    value(
      await actor.query(api.dashboard.quality.summary, {
        warehouseId,
        today: TODAY,
        filters,
      } as never),
    );

  it("counts readable dates, matched locations, kept AI reads and measured pallets", async () => {
    const { actor, warehouseId } = await seedWorld();
    expect(await summary(actor, warehouseId)).toEqual({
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
    const { actor, warehouseId, alpha, buildingX } = await seedWorld();
    expect(
      await summary(actor, warehouseId, {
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
    const { actor, warehouseId, world } = await seedWorld();
    cap.rows = 3;
    expect(await summary(actor, warehouseId)).toMatchObject({
      jobs: null,
      pallets: { total: 2 },
    });
    cap.rows = 0;
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("finishedGoodsPallets").collect())
        if (row.warehouseId === warehouseId) await ctx.db.delete(row._id);
    });
    expect(await summary(actor, warehouseId)).toMatchObject({
      jobs: { total: 5 },
      pallets: { total: 0, measured: 0 },
    });
  });

  it("is denied without the dashboard Read", async () => {
    const world = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
    expect(
      await world.t
        .withIdentity(identity)
        .query(api.dashboard.quality.summary, {
          warehouseId: world.warehouses.alphaA,
          today: TODAY,
        }),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
  });
});
