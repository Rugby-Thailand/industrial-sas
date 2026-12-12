import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type * as JobReads from "../../convex/dashboard/jobReads";
import { CUSTOMER_CHOICES_CHECKED } from "../../convex/dashboard/stock";
import { ZONE_OCCUPANCY_VERSION } from "../../convex/lib/zoneOccupancy";
import { normalizeCustomerName } from "../../convex/model/customers/customers";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../convex/model/dashboard/settings";
import { steadyZoneDay } from "../../convex/model/finishedGoods/dailyHistory";
import { monthOf, withDays } from "../../convex/model/finishedGoods/zoneMonths";
import { fromLocal } from "../../convex/model/hr/calendar";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

type Ctx = Parameters<Parameters<ConvexTenantWorld["t"]["run"]>[0]>[0];
type Scan = Omit<Doc<"finishedGoodsJobScans">, "_id" | "_creationTime">;
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
/** A job-read limit small enough to reach in a test; 0 keeps the real one. */
const cap = vi.hoisted(() => ({ rows: 0 }));
vi.mock("../../convex/dashboard/jobReads", async (importOriginal) => {
  const actual = await importOriginal<typeof JobReads>();
  return {
    ...actual,
    get MAX_JOB_ROWS() {
      return cap.rows || actual.MAX_JOB_ROWS;
    },
  };
});
const MODULES = Object.fromEntries(
  ["alerts", "delivery", "settings", "space", "stats", "stock"].map((name) => [
    `../convex/dashboard/${name}.ts`,
    () => import(`../../convex/dashboard/${name}.ts`),
  ]),
);
const TODAY = "2026-12-10";
/** 10:00 on a Bangkok wall clock. */
const at = (date: string) => fromLocal(date, 600, 420);

function value(outcome: unknown) {
  const result = outcome as { ok: boolean; value?: unknown };
  expect(result.ok, JSON.stringify(outcome)).toBe(true);
  return result.value as Record<string, unknown> & { ok?: boolean };
}
function denied(outcome: unknown) {
  expect(outcome).toMatchObject({
    ok: false,
    denial: { code: "AUTHORIZATION_DENIED" },
  });
}

async function seedWorld(roleA = "ORG_ADMIN") {
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, { roleA });
  const warehouseId = world.warehouses.alphaA;
  const ids = await world.t.run((ctx) => seed(ctx, world, warehouseId));
  const actor = world.t.withIdentity(identity);
  const live = (filters: object = {}) => ({
    warehouseId,
    today: TODAY,
    filters,
  });
  return { world, warehouseId, actor, live, ...ids };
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

  const area = { grossAreaSqMm: 1e8, reservedAreaSqMm: 0, usableAreaSqMm: 1e8 };
  const building = (code: string, status: "ACTIVE" | "DRAFT") =>
    ctx.db.insert("storageBuildings", {
      orgId,
      warehouseId,
      code,
      name: `Building ${code}`,
      widthMm: 10_000,
      depthMm: 10_000,
      defaultFloorHeightMm: 3_000,
      floorCount: 1,
      totalHeightMm: 3_000,
      ...area,
      status,
      version: 1,
      ...stamps,
    });
  const buildingX = await building("X", "ACTIVE");
  const buildingY = await building("Y", "ACTIVE");
  const draft = await building("D", "DRAFT");
  const floor = (buildingId: Id<"storageBuildings">) =>
    ctx.db.insert("storageFloors", {
      orgId,
      warehouseId,
      buildingId,
      floorNumber: 1,
      widthMm: 10_000,
      depthMm: 10_000,
      heightMm: 3_000,
      ...area,
      version: 1,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
  const floors = new Map<string, Id<"storageFloors">>();
  for (const id of [buildingX, buildingY, draft])
    floors.set(id, await floor(id));
  const zone = async (
    buildingId: Id<"storageBuildings">,
    code: string,
    status: "ACTIVE" | "INACTIVE" = "ACTIVE",
  ) => {
    const locationId = await ctx.db.insert("locations", {
      orgId,
      warehouseId,
      code,
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    return ctx.db.insert("storageZones", {
      orgId,
      warehouseId,
      buildingId,
      floorId: floors.get(buildingId)!,
      locationId,
      code,
      label: code,
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 0,
      yMm: 0,
      widthMm: 2_000,
      depthMm: 2_000,
      maxStackHeightMm: 3_000,
      status,
      ...stamps,
    });
  };
  const z1 = await zone(buildingX, "X-Z1");
  const z2 = await zone(buildingX, "X-Z2");
  const z4 = await zone(buildingY, "Y-Z4");
  await zone(buildingX, "X-OFF", "INACTIVE");
  const zDraft = await zone(draft, "D-Z1");
  const occupancy = (
    zoneId: Id<"storageZones">,
    buildingId: Id<"storageBuildings">,
    stored: number,
    held: number,
  ) =>
    ctx.db.insert("storageZoneOccupancy", {
      orgId,
      warehouseId,
      buildingId,
      zoneId,
      version: ZONE_OCCUPANCY_VERSION,
      complete: true,
      held,
      unmeasured: 0,
      buildingMismatch: false,
      storedFootprintAreaSqMm: stored,
      heldFootprintAreaSqMm: 0,
    });
  await occupancy(z1, buildingX, 3_900_000, 4); // 97.5% of 2 m × 2 m
  await occupancy(z2, buildingX, 1_000_000, 1); // 25%
  await occupancy(zDraft, draft, 4_000_000, 2); // full, but its building is a draft
  await ctx.db.insert("storageZoneOccupancyReadiness", {
    orgId,
    warehouseId,
    version: ZONE_OCCUPANCY_VERSION,
    ready: true,
  });
  const zoneDay = async (
    zoneId: Id<"storageZones">,
    date: string,
    peakPct: number,
  ) => {
    await ctx.db.insert("storageZoneDailyOccupancy", {
      orgId,
      warehouseId,
      buildingId: buildingX,
      zoneId,
      businessDate: date,
      peakPct,
      lastPct: peakPct,
      peakHeldCount: 1,
      lastHeldCount: 1,
    });
    // The month row the daily history writes beside it.
    const month = monthOf(date);
    const row = await ctx.db
      .query("storageZoneMonthlyOccupancy")
      .withIndex("by_orgId_zoneId_month", (q) =>
        q.eq("orgId", orgId).eq("zoneId", zoneId).eq("month", month),
      )
      .unique();
    const slots = withDays(month, row, [
      { date, day: steadyZoneDay({ pct: peakPct, held: 1 }) },
    ]);
    const values = {
      peakPcts: [...slots.peakPcts],
      lastPcts: [...slots.lastPcts],
    };
    if (row) await ctx.db.patch(row._id, values);
    else
      await ctx.db.insert("storageZoneMonthlyOccupancy", {
        orgId,
        warehouseId,
        buildingId: buildingX,
        zoneId,
        month,
        ...values,
      });
  };
  await zoneDay(z1, "2026-11-20", 99); // before the December cycle
  await zoneDay(z1, "2026-12-01", 96);
  await zoneDay(z1, "2026-12-02", 90);
  await zoneDay(z1, "2026-12-05", 99);
  await zoneDay(z2, "2026-12-03", 30);

  // History began on 25 November; a row dated before it was never counted.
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
    counts: Partial<typeof zero>,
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
  await stats("2026-12-02", { jobsIn: 99 }, undefined, world.warehouses.bravoA);

  const scan = (
    factoryOrder: string,
    scannedOn: string,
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
      createdAt: at(scannedOn),
      updatedAt: at(scannedOn),
      ...fields,
    });
  const dated = (deliveryOn: string) => ({
    deliveryOn,
    deliveryDateStatus: "OK" as const,
  });
  const ids = {
    lateOld: await scan("J-LATE-OLD", "2026-08-01", {
      ...dated("2026-11-20"),
      customerId: alpha,
      buildingId: buildingX,
      mapped: true,
      storageFormat: "PALLET",
    }),
    late: await scan("J-LATE", "2026-12-01", {
      ...dated("2026-12-07"),
      customerId: beta,
      buildingId: buildingX,
      mapped: true,
      storageFormat: "BOX",
    }),
    soon: await scan("J-SOON", "2026-12-05", {
      ...dated("2026-12-12"),
      customerId: alpha,
      storageFormat: "PALLET",
    }),
    later: await scan("J-LATER", "2026-12-09", {
      ...dated("2026-12-20"),
      customerId: beta,
    }),
    unreadable: await scan("J-UNREADABLE", "2026-12-02", {
      customerId: alpha,
      deliveryDate: "next Friday",
      deliveryDateStatus: "UNREADABLE",
    }),
    missing: await scan("J-MISSING", "2026-12-03", {
      customer: "Walk-in",
      deliveryDateStatus: "MISSING",
    }),
    // Saved before dates were read (and before history began): no status.
    unparsed: await scan("J-UNPARSED", "2026-09-01", {
      customerId: beta,
      deliveryDate: "15/9/2569",
    }),
  };
  // None of these is stock in this warehouse.
  await scan("J-SHIPPED", "2026-10-01", {
    ...dated("2026-11-01"),
    customerId: alpha,
    shippedAt: at("2026-12-01"),
  });
  await scan("J-VOIDED", "2026-10-01", {
    ...dated("2026-11-02"),
    customerId: beta,
    voided: true,
  });
  await scan(
    "J-ELSEWHERE",
    "2026-10-01",
    dated("2026-11-03"),
    world.warehouses.bravoA,
  );
  // Job-scan mutations keep one activity row per customer and warehouse.
  for (const customerId of [alpha, beta])
    await ctx.db.insert("customerWarehouseActivity", {
      orgId,
      warehouseId,
      customerId,
      linkedProductCount: 0,
    });
  return { alpha, beta, buildingX, buildingY, z1, z2, z4, ids };
}

describe("inventory dashboard alerts", () => {
  it("counts live jobs and full zones, leaving out shipped, voided and other warehouses' rows", async () => {
    const { actor, live } = await seedWorld();
    const summary = value(
      await actor.query(api.dashboard.alerts.summary, live()),
    );
    expect(summary).toMatchObject({
      ok: true,
      settings: DEFAULT_DASHBOARD_SETTINGS,
      late: { count: 2, capped: false, veryLate: 1, mostDaysLate: 20 },
      dueSoon: { count: 1, capped: false },
      oldStock: { count: 2, capped: false },
      unreadableDates: { count: 1, capped: false },
      noDeliveryDate: { count: 1, capped: false },
      notRead: { count: 1, capped: false },
      fullZones: { count: 1, codes: ["X-Z1"], occupancyReady: true },
    });
  });

  it("applies customer, building, storage-type and late-only filters", async () => {
    const { actor, live, alpha, buildingY } = await seedWorld();
    const summary = async (filters: object) =>
      value(await actor.query(api.dashboard.alerts.summary, live(filters)));
    expect(await summary({ customerIds: [alpha] })).toMatchObject({
      late: { count: 1, mostDaysLate: 20 },
      dueSoon: { count: 1 },
      oldStock: { count: 1 },
      unreadableDates: { count: 1 },
      noDeliveryDate: { count: 0 },
      notRead: { count: 0 },
    });
    expect(await summary({ storageFormats: ["BOX"] })).toMatchObject({
      late: { count: 1, mostDaysLate: 3 },
      dueSoon: { count: 0 },
    });
    expect(await summary({ lateOnly: true })).toMatchObject({
      late: { count: 2 },
      dueSoon: { count: 0 },
      unreadableDates: { count: 0 },
      noDeliveryDate: { count: 0 },
      notRead: { count: 0 },
    });
    // Building Y holds no jobs and an empty zone.
    expect(await summary({ buildingIds: [buildingY] })).toMatchObject({
      late: { count: 0 },
      fullZones: { count: 0, codes: [] },
    });
  });

  it("refuses an invalid or out-of-range date or an oversized filter", async () => {
    const { actor, warehouseId, alpha } = await seedWorld();
    // 1900 is a calendar date, but the 90-day aging cut-off would fall before it.
    for (const today of ["2026-02-30", "1900-01-05", "2101-01-01"])
      expect(
        value(
          await actor.query(api.dashboard.alerts.summary, {
            warehouseId,
            today,
          }),
        ),
      ).toEqual({ ok: false, code: "DATE_INVALID" });
    expect(
      value(
        await actor.query(api.dashboard.alerts.summary, {
          warehouseId,
          today: TODAY,
          filters: { customerIds: Array.from({ length: 21 }, () => alpha) },
        }),
      ),
    ).toEqual({ ok: false, code: "FILTER_TOO_LARGE" });
  });
});

describe("inventory dashboard reads at their limit", () => {
  afterEach(() => {
    cap.rows = 0;
  });

  it("reports a capped count as a lower bound only when no filter checks the rows", async () => {
    const { world, actor, live, alpha, beta, warehouseId } = await seedWorld();
    await world.t.run(async (ctx) => {
      const scan = (factoryOrder: string, scannedOn: string, fields: object) =>
        ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          warehouseId,
          factoryOrder,
          productBarcodeText: factoryOrder,
          locationText: "DOCK",
          mapped: false,
          source: "MANUAL",
          version: 1,
          createdAt: at(scannedOn),
          createdByUserId: world.userA,
          updatedAt: at(scannedOn),
          updatedByUserId: world.userA,
          ...fields,
        });
      const status = "OK" as const;
      // Four late jobs and four old ones, two due soon, four undated.
      await scan("J-LATE-3", "2026-07-01", {
        customerId: beta,
        deliveryOn: "2026-12-01",
        deliveryDateStatus: status,
        storageFormat: "BOX",
      });
      await scan("J-LATE-4", "2026-06-01", {
        deliveryOn: "2026-12-08",
        deliveryDateStatus: status,
      });
      await scan("J-SOON-2", "2026-12-08", {
        customerId: beta,
        deliveryOn: "2026-12-11",
        deliveryDateStatus: status,
      });
      await scan("J-NOT-READ-2", "2026-12-06", { customerId: alpha });
    });
    cap.rows = 3;
    const summary = async (filters: object = {}) =>
      value(await actor.query(api.dashboard.alerts.summary, live(filters)));

    expect(await summary()).toMatchObject({
      // The earliest delivery date is still read, so the most days late holds.
      late: { count: 3, capped: true, veryLate: null, mostDaysLate: 20 },
      dueSoon: { count: 2, capped: false },
      oldStock: { count: 3, capped: true },
      // Each date status is a check on the rows read.
      unreadableDates: { count: null, capped: true },
      noDeliveryDate: { count: null, capped: true },
      notRead: { count: null, capped: true },
    });
    expect(await summary({ customerIds: [alpha] })).toMatchObject({
      late: { count: null, capped: true, veryLate: null, mostDaysLate: 20 },
      // The customer's own index range is under the limit.
      oldStock: { count: 1, capped: false },
    });
    // The most late job is another customer's, so this one's is unknown.
    expect(await summary({ customerIds: [beta] })).toMatchObject({
      late: { count: null, mostDaysLate: null },
      oldStock: { count: 2, capped: false },
    });
    expect(await summary({ storageFormats: ["BOX"] })).toMatchObject({
      oldStock: { count: null, capped: true },
    });
    // Late only needs no due-soon or undated read.
    expect(await summary({ lateOnly: true })).toMatchObject({
      late: { count: 3, capped: true },
      dueSoon: { count: 0, capped: false },
      notRead: { count: 0, capped: false },
    });
    expect(value(await actor.query(api.dashboard.stock.aging, live()))).toEqual(
      { ok: false, code: "TOO_MANY_ROWS" },
    );

    cap.rows = 1;
    expect(
      value(await actor.query(api.dashboard.delivery.soon, live())),
    ).toEqual({ ok: true, soonDays: 3, capped: true, count: 1, days: [] });
    expect(
      value(
        await actor.query(
          api.dashboard.delivery.soon,
          live({ customerIds: [beta] }),
        ),
      ),
    ).toMatchObject({ capped: true, count: null });
  });
});

describe("inventory dashboard delivery", () => {
  it("pages late jobs, most days late first", async () => {
    const { actor, live, ids } = await seedWorld();
    const first = value(
      await actor.query(api.dashboard.delivery.late, {
        ...live(),
        pageSize: 1,
      }),
    );
    expect(first).toMatchObject({
      ok: true,
      isDone: false,
      items: [
        {
          id: ids.lateOld,
          factoryOrder: "J-LATE-OLD",
          customerName: "Alpha Buyer",
          deliveryOn: "2026-11-20",
          daysLate: 20,
          scannedOn: "2026-08-01",
          daysInStock: 131,
          storageFormat: "PALLET",
        },
      ],
    });
    const second = value(
      await actor.query(api.dashboard.delivery.late, {
        ...live(),
        pageSize: 1,
        cursor: first["continueCursor"] as string,
      }),
    );
    expect(second["items"]).toMatchObject([
      { id: ids.late, daysLate: 3, customerName: "Beta Buyer" },
    ]);
  });

  it("groups jobs due in the ship-soon window by date", async () => {
    const { actor, live } = await seedWorld();
    expect(
      value(await actor.query(api.dashboard.delivery.soon, live())),
    ).toEqual({
      ok: true,
      soonDays: 3,
      capped: false,
      count: 1,
      days: [
        {
          deliveryOn: "2026-12-12",
          jobs: 1,
          customers: [{ name: "Alpha Buyer", jobs: 1 }],
          customerCount: 1,
        },
      ],
    });
  });
});

describe("inventory dashboard stock", () => {
  it("buckets jobs in stock by days since scan, unparsed and pre-history jobs included", async () => {
    const { actor, live, ids } = await seedWorld();
    const aging = value(await actor.query(api.dashboard.stock.aging, live()));
    expect(aging).toMatchObject({
      ok: true,
      total: 7,
      oldStockDays: 90,
      oldStock: 2,
      buckets: [
        { minDays: 0, maxDays: 7, jobs: 3 },
        { minDays: 8, maxDays: 30, jobs: 2 },
        { minDays: 31, maxDays: 60, jobs: 0 },
        { minDays: 61, maxDays: 90, jobs: 0 },
        { minDays: 91, maxDays: 180, jobs: 2 },
        { minDays: 181, maxDays: 365, jobs: 0 },
        { minDays: 366, maxDays: null, jobs: 0 },
      ],
    });
    expect(
      (aging["oldest"] as { id: string }[]).slice(0, 2).map(({ id }) => id),
    ).toEqual([ids.lateOld, ids.unparsed]);
  });

  it("ranks customers by jobs in stock with their late, old and longer-than-usual jobs", async () => {
    const { actor, live, alpha, beta } = await seedWorld();
    const result = value(
      await actor.query(api.dashboard.stock.byCustomer, live()),
    );
    const customers = result["customers"] as { customerId: string | null }[];
    expect(result).toMatchObject({ ok: true, total: 7, longerThanUsual: 2 });
    expect(customers.find((row) => row.customerId === alpha)).toEqual({
      customerId: alpha,
      name: "Alpha Buyer",
      jobs: 3,
      late: 1,
      oldStock: 1,
      oldestDays: 131,
      medianDaysInStock: 8,
      longerThanUsual: 1,
    });
    expect(customers.find((row) => row.customerId === beta)).toMatchObject({
      jobs: 3,
      late: 1,
      medianDaysInStock: 9,
    });
    expect(customers[2]).toMatchObject({ customerId: null, jobs: 1 });
    expect(
      value(
        await actor.query(
          api.dashboard.stock.byCustomer,
          live({ customerIds: [beta], lateOnly: true }),
        ),
      )["customers"],
    ).toMatchObject([{ customerId: beta, jobs: 1, late: 1 }]);
  });
});

describe("inventory dashboard customer choices", () => {
  /** A customer, optionally linked to a warehouse and holding a job in stock in one. */
  const addCustomer = (
    world: ConvexTenantWorld,
    fields: {
      readonly name: string;
      readonly code: string;
      readonly orgId?: Id<"organizations">;
      readonly legalNameEn?: string;
      readonly aliasSearchText?: string;
      readonly linkedTo?: Id<"warehouses">;
      readonly stockIn?: Id<"warehouses">;
    },
  ) =>
    world.t.run(async (ctx) => {
      const orgId = fields.orgId ?? world.orgA;
      const stamps = {
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      };
      const customerId = await ctx.db.insert("customers", {
        orgId,
        code: fields.code,
        name: fields.name,
        normalizedName: normalizeCustomerName(fields.name),
        ...(fields.legalNameEn ? { legalNameEn: fields.legalNameEn } : {}),
        ...(fields.aliasSearchText
          ? { aliasSearchText: fields.aliasSearchText }
          : {}),
        status: "ACTIVE",
        version: 1,
        ...stamps,
      });
      if (fields.linkedTo)
        await ctx.db.insert("customerWarehouseActivity", {
          orgId,
          warehouseId: fields.linkedTo,
          customerId,
          linkedProductCount: 1,
        });
      if (fields.stockIn)
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId,
          warehouseId: fields.stockIn,
          customerId,
          factoryOrder: `J-${fields.code}`,
          productBarcodeText: `J-${fields.code}`,
          locationText: "DOCK",
          mapped: false,
          source: "MANUAL",
          version: 1,
          ...stamps,
        });
      return customerId;
    });

  it("lists the warehouse's customers with jobs in stock, matching any part of the name, code, legal name or alias", async () => {
    const { world, actor, warehouseId, alpha, beta, buildingX } =
      await seedWorld();
    const thai = await addCustomer(world, {
      name: "บริษัท อัลฟ่า แมนูแฟคเจอริ่ง จำกัด",
      code: "TH-01",
      legalNameEn: "Alpha Manufacturing Co., Ltd.",
      aliasSearchText: "alpha mfg",
      linkedTo: warehouseId,
      stockIn: warehouseId,
    });
    // Linked to the warehouse but with nothing in stock: not a choice.
    const idle = await addCustomer(world, {
      name: "Idle Buyer",
      code: "IDLE",
      linkedTo: warehouseId,
    });
    const choices = (args: object = {}) =>
      actor.query(api.dashboard.stock.customers, { warehouseId, ...args });
    const thaiChoice = { id: thai, name: "บริษัท อัลฟ่า แมนูแฟคเจอริ่ง จำกัด" };
    expect(value(await choices())).toEqual({
      ok: true,
      customers: [
        { id: alpha, name: "Alpha Buyer" },
        { id: beta, name: "Beta Buyer" },
        thaiChoice,
      ],
      capped: false,
      selected: [],
      unknownIds: [],
    });
    // Thai names start with the company prefix: a search finds the middle.
    for (const search of ["อัลฟ่า", "tH-0", "MANUFACTURING", "mfg"])
      expect(value(await choices({ search }))["customers"], search).toEqual([
        thaiChoice,
      ]);
    expect(value(await choices({ search: "  BE" }))["customers"]).toEqual([
      { id: beta, name: "Beta Buyer" },
    ]);
    // A malformed ID and another table's ID are reported, never thrown.
    expect(
      value(await choices({ selected: [idle, "abc", buildingX, idle] })),
    ).toMatchObject({
      selected: [{ id: idle, name: "Idle Buyer" }],
      unknownIds: ["abc", buildingX],
    });
    // Chip names alone skip the choices.
    expect(
      value(await choices({ selected: [alpha], namesOnly: true })),
    ).toEqual({
      ok: true,
      customers: [],
      capped: false,
      selected: [{ id: alpha, name: "Alpha Buyer" }],
      unknownIds: [],
    });
    expect(
      value(
        await choices({
          selected: Array.from({ length: 21 }, (_, i) => `${i}`),
        }),
      ),
    ).toEqual({ ok: false, code: "FILTER_TOO_LARGE" });
  });

  it("leaves out a customer whose stock is only in another warehouse", async () => {
    const { world, actor, warehouseId } = await seedWorld();
    await addCustomer(world, {
      name: "Gamma Buyer",
      code: "GAMMA",
      linkedTo: warehouseId,
      stockIn: world.warehouses.bravoA,
    });
    const result = value(
      await actor.query(api.dashboard.stock.customers, { warehouseId }),
    );
    expect(
      (result["customers"] as { name: string }[]).map(({ name }) => name),
    ).toEqual(["Alpha Buyer", "Beta Buyer"]);
  });

  it("checks a bounded number of matches and says when there are more", async () => {
    const { world, actor, warehouseId } = await seedWorld();
    for (let index = 0; index <= CUSTOMER_CHOICES_CHECKED; index += 1)
      await addCustomer(world, {
        name: `Aaa ${String(index).padStart(3, "0")}`,
        code: `C${index}`,
        linkedTo: warehouseId,
      });
    const choices = (args: object = {}) =>
      actor.query(api.dashboard.stock.customers, { warehouseId, ...args });
    // The first matches checked have no stock; Alpha and Beta sort after them.
    expect(value(await choices())).toMatchObject({
      customers: [],
      capped: true,
    });
    expect(value(await choices({ search: "alp" }))).toMatchObject({
      customers: [{ name: "Alpha Buyer" }],
      capped: false,
    });
  });

  it("drops another organisation's customer and IDs that are not the warehouse's buildings", async () => {
    const { world, actor, live, warehouseId, alpha, buildingX } =
      await seedWorld();
    const foreign = await addCustomer(world, {
      name: "Other Org Buyer",
      code: "OTHER",
      orgId: world.orgB,
    });
    const otherBuilding = await world.t.run((ctx) =>
      ctx.db.insert("storageBuildings", {
        orgId: world.orgA,
        warehouseId: world.warehouses.bravoA,
        code: "B",
        name: "Elsewhere",
        widthMm: 1_000,
        depthMm: 1_000,
        defaultFloorHeightMm: 3_000,
        floorCount: 1,
        totalHeightMm: 3_000,
        grossAreaSqMm: 1e6,
        reservedAreaSqMm: 0,
        usableAreaSqMm: 1e6,
        status: "ACTIVE",
        version: 1,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    const summary = async (filters: object) =>
      value(await actor.query(api.dashboard.alerts.summary, live(filters)));
    expect(
      await summary({ customerIds: ["abc", buildingX, foreign, alpha] }),
    ).toEqual(await summary({ customerIds: [alpha] }));
    // Nothing known is left, so the read is unfiltered.
    expect(await summary({ customerIds: [foreign] })).toEqual(
      await summary({}),
    );
    expect(
      await summary({ buildingIds: ["abc", otherBuilding, alpha] }),
    ).toEqual(await summary({}));
    expect(
      value(
        await actor.query(
          api.dashboard.stock.aging,
          live({ customerIds: ["j57abc"] }),
        ),
      ),
    ).toMatchObject({ ok: true, total: 7 });
    expect(
      value(
        await actor.query(api.dashboard.stock.customers, {
          warehouseId,
          selected: [foreign, alpha],
          namesOnly: true,
        }),
      ),
    ).toMatchObject({
      selected: [{ id: alpha, name: "Alpha Buyer" }],
      unknownIds: [foreign],
    });
  });
});

describe("inventory dashboard space", () => {
  const december = { mode: "cycle", year: 2026, month: 12 } as const;

  it("returns active zones with floor use and days full in the period", async () => {
    const { actor, live, z1, z2, z4, buildingX } = await seedWorld();
    const space = value(
      await actor.query(api.dashboard.space.zones, {
        ...live(),
        period: december,
      }),
    );
    expect(space).toMatchObject({
      ok: true,
      period: { from: "2026-11-26", to: TODAY },
      zoneFullPct: 95,
      occupancyReady: true,
      historyStartedOn: "2026-11-25",
      historyCapped: false,
      hasPlacements: true,
    });
    const zones = space["zones"] as { id: string }[];
    expect(zones.map(({ id }) => id).sort()).toEqual([z1, z2, z4].sort());
    expect(zones.find(({ id }) => id === z1)).toMatchObject({
      code: "X-Z1",
      buildingId: buildingX,
      pct: 97.5,
      held: 4,
      full: true,
      daysFull: 2,
      recordedDays: 3,
    });
    expect(zones.find(({ id }) => id === z2)).toMatchObject({
      pct: 25,
      full: false,
      daysFull: 0,
      recordedDays: 1,
    });
    // An active zone without an occupancy row is empty.
    expect(zones.find(({ id }) => id === z4)).toMatchObject({
      pct: 0,
      held: 0,
      daysFull: 0,
    });
    expect((space["floors"] as unknown[]).length).toBe(2);
  });

  it("filters by building, reports filters it cannot apply and hides floor use while occupancy rebuilds", async () => {
    const { world, actor, live, alpha, buildingX, z1, z2 } = await seedWorld();
    const filtered = value(
      await actor.query(api.dashboard.space.zones, {
        ...live({ buildingIds: [buildingX], customerIds: [alpha] }),
        period: december,
      }),
    );
    expect(
      (filtered["zones"] as { id: string }[]).map(({ id }) => id).sort(),
    ).toEqual([z1, z2].sort());
    expect(filtered["unappliedFilters"]).toEqual(["customerIds"]);
    // A building filter reads each of its zones' history.
    expect(filtered).toMatchObject({ historyCapped: false });
    expect(filtered["zones"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: z1, daysFull: 2, recordedDays: 3 }),
        expect.objectContaining({ id: z2, daysFull: 0, recordedDays: 1 }),
      ]),
    );

    await world.t.run(async (ctx) => {
      const row = await ctx.db.query("storageZoneOccupancyReadiness").first();
      await ctx.db.patch(row!._id, { ready: false });
    });
    const rebuilding = value(
      await actor.query(api.dashboard.space.zones, {
        ...live(),
        period: december,
      }),
    );
    expect(rebuilding).toMatchObject({ occupancyReady: false });
    expect(
      (rebuilding["zones"] as { pct: number | null }[]).every(
        ({ pct }) => pct === null,
      ),
    ).toBe(true);
    expect(
      value(await actor.query(api.dashboard.alerts.summary, live())),
    ).toMatchObject({ fullZones: { count: 0, occupancyReady: false } });
  });
});

describe("inventory dashboard stats", () => {
  const stats = async (
    actor: Awaited<ReturnType<typeof seedWorld>>["actor"],
    args: object,
  ) => value(await actor.query(api.dashboard.stats.range, args as never));

  it("sums the all-customers rows from the history start, with pallets, against the period before", async () => {
    const { actor, live } = await seedWorld();
    const cycle = await stats(actor, {
      ...live(),
      period: { mode: "cycle", year: 2026, month: 12 },
    });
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
      prevTotals: {
        jobsIn: 0,
        jobsShipped: 0,
        shippedOnTime: 0,
        shippedLate: 0,
        daysLateSum: 0,
        daysInStockSum: 0,
        palletsIn: 0,
        palletsOut: 0,
        stockJobs: 0,
        oldStockJobs: 0,
      },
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
      await stats(actor, {
        ...live(),
        period: { mode: "custom", from: "2026-11-20", to: TODAY },
      }),
    ).toMatchObject({ totals: { jobsIn: 5 } });
    // December to date compares with the first ten days of November.
    expect(
      await stats(actor, {
        ...live(),
        period: { mode: "month", year: 2026, month: 12 },
      }),
    ).toMatchObject({
      prev: { from: "2026-11-01", to: "2026-11-10" },
      totals: { jobsIn: 3, palletsOut: 1 },
    });
  });

  it("reads one row per filtered customer per day and reports no pallets for them", async () => {
    const { actor, live, alpha, beta, buildingX } = await seedWorld();
    const period = { mode: "cycle", year: 2026, month: 12 };
    const one = await stats(actor, {
      ...live({ customerIds: [alpha], buildingIds: [buildingX] }),
      period,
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
    const both = await stats(actor, {
      ...live({ customerIds: [alpha, beta] }),
      period,
    });
    expect(both).toMatchObject({
      totals: { jobsIn: 4, shippedLate: 2, daysLateSum: 5 },
      days: [
        { date: "2026-11-28", jobsIn: 1 },
        { date: "2026-12-02", jobsIn: 3 },
      ],
    });
  });

  it("refuses ranges over 366 days and periods that have not started", async () => {
    const { actor, live } = await seedWorld();
    expect(
      await stats(actor, {
        ...live(),
        period: { mode: "custom", from: "2025-01-01", to: "2026-01-02" },
      }),
    ).toEqual({ ok: false, code: "RANGE_TOO_LARGE" });
    expect(
      await stats(actor, {
        ...live(),
        period: { mode: "month", year: 2027, month: 1 },
      }),
    ).toEqual({ ok: false, code: "PERIOD_IN_FUTURE" });
    // Its comparison period would start in 1899.
    expect(
      await stats(actor, {
        ...live(),
        period: { mode: "custom", from: "1900-01-01", to: "1900-12-31" },
      }),
    ).toEqual({ ok: false, code: "PERIOD_INVALID" });
  });
});

describe("inventory dashboard settings", () => {
  it("reads defaults, saves with the expected version and refuses a stale editor", async () => {
    const { world, actor, live, warehouseId } = await seedWorld();
    expect(
      value(await actor.query(api.dashboard.settings.get, { warehouseId })),
    ).toEqual({
      settings: DEFAULT_DASHBOARD_SETTINGS,
      version: 0,
      timezone: "Asia/Bangkok",
    });
    const save = async (expectedVersion: number, changes: object) =>
      value(
        await actor.mutation(api.dashboard.settings.save, {
          warehouseId,
          expectedVersion,
          settings: { ...DEFAULT_DASHBOARD_SETTINGS, ...changes },
        }),
      );
    expect(await save(0, { cutoffDay: 20 })).toEqual({
      ok: true,
      version: 1,
      changed: true,
    });
    // A retry of the committed save finds its own values.
    expect(await save(0, { cutoffDay: 20 })).toEqual({
      ok: true,
      version: 1,
      changed: false,
    });
    expect(await save(0, { cutoffDay: 28 })).toEqual({
      ok: false,
      code: "STALE_VERSION",
      version: 1,
      settings: { ...DEFAULT_DASHBOARD_SETTINGS, cutoffDay: 20 },
    });
    expect(await save(1, { cutoffDay: 20, soonDays: 0 })).toEqual({
      ok: false,
      code: "SETTING_OUT_OF_RANGE",
      field: "soonDays",
    });
    expect(await save(1, { cutoffDay: 20, soonDays: 10 })).toMatchObject({
      ok: true,
      version: 2,
    });

    // Reads use the saved cut-off day and limits.
    expect(
      value(
        await actor.query(api.dashboard.space.zones, {
          ...live(),
          period: { mode: "cycle", year: 2026, month: 12 },
        }),
      ),
    ).toMatchObject({ period: { from: "2026-11-21", to: TODAY } });
    expect(
      value(await actor.query(api.dashboard.alerts.summary, live())),
    ).toMatchObject({ dueSoon: { count: 2 } });

    const audits = await world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) => event.action === "dashboard.settings.save",
      ),
    );
    expect(audits.map((event) => event.changes)).toEqual([
      [{ field: "cutoffDay", from: "25", to: "20" }],
      [{ field: "soonDays", from: "3", to: "10" }],
    ]);
  });
});

describe("inventory dashboard access", () => {
  const readArgs = (warehouseId: Id<"warehouses">) => ({
    warehouseId,
    today: TODAY,
  });
  const saveArgs = (warehouseId: Id<"warehouses">) => ({
    warehouseId,
    expectedVersion: 0,
    settings: { ...DEFAULT_DASHBOARD_SETTINGS, cutoffDay: 20 },
  });

  it("lets a warehouse manager read and configure", async () => {
    const { actor, warehouseId } = await seedWorld("WAREHOUSE_MANAGER");
    expect(
      value(
        await actor.query(api.dashboard.alerts.summary, readArgs(warehouseId)),
      ),
    ).toMatchObject({ ok: true });
    expect(
      value(
        await actor.mutation(
          api.dashboard.settings.save,
          saveArgs(warehouseId),
        ),
      ),
    ).toMatchObject({ ok: true, version: 1 });
  });

  it("lets a supervisor read but not configure", async () => {
    const { world, actor, warehouseId } = await seedWorld("SUPERVISOR");
    for (const outcome of [
      await actor.query(api.dashboard.alerts.summary, readArgs(warehouseId)),
      await actor.query(api.dashboard.stock.aging, readArgs(warehouseId)),
      await actor.query(api.dashboard.settings.get, { warehouseId }),
    ])
      value(outcome);
    denied(
      await actor.mutation(api.dashboard.settings.save, saveArgs(warehouseId)),
    );
    expect(
      await world.t.run((ctx) => ctx.db.query("dashboardSettings").collect()),
    ).toEqual([]);
  });

  it("denies an HR-only role every dashboard read and write", async () => {
    const { actor, warehouseId } = await seedWorld("HR_ADMIN");
    const period = { mode: "month", year: 2026, month: 12 } as const;
    denied(
      await actor.query(api.dashboard.alerts.summary, readArgs(warehouseId)),
    );
    denied(
      await actor.query(api.dashboard.delivery.late, readArgs(warehouseId)),
    );
    denied(
      await actor.query(api.dashboard.delivery.soon, readArgs(warehouseId)),
    );
    denied(await actor.query(api.dashboard.stock.aging, readArgs(warehouseId)));
    denied(
      await actor.query(api.dashboard.stock.byCustomer, readArgs(warehouseId)),
    );
    denied(await actor.query(api.dashboard.stock.customers, { warehouseId }));
    denied(
      await actor.query(api.dashboard.space.zones, {
        ...readArgs(warehouseId),
        period,
      }),
    );
    denied(
      await actor.query(api.dashboard.stats.range, {
        ...readArgs(warehouseId),
        period,
      }),
    );
    denied(await actor.query(api.dashboard.settings.get, { warehouseId }));
    denied(
      await actor.mutation(api.dashboard.settings.save, saveArgs(warehouseId)),
    );
  });

  it("lets a role with Read alone see the dashboard but not change its settings", async () => {
    const world = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(world, {
      roleA: "DASHBOARD_VIEWER",
      extraRoles: [
        {
          key: "DASHBOARD_VIEWER",
          permissionCodes: ["finishedGoods.dashboard.read"],
        },
      ],
    });
    const actor = world.t.withIdentity(identity);
    const warehouseId = world.warehouses.alphaA;
    expect(
      value(
        await actor.query(api.dashboard.stats.range, {
          ...readArgs(warehouseId),
          period: { mode: "month", year: 2026, month: 12 },
        }),
      ),
    ).toMatchObject({ ok: true, historyStartedOn: null, days: [] });
    // Customer choices need the dashboard Read only, not customers Read.
    expect(
      value(await actor.query(api.dashboard.stock.customers, { warehouseId })),
    ).toMatchObject({ ok: true, customers: [] });
    denied(
      await actor.mutation(api.dashboard.settings.save, saveArgs(warehouseId)),
    );
  });
});
