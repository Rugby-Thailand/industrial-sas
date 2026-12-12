import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type * as JobReads from "../../convex/dashboard/jobReads";
import { CUSTOMER_CHOICES_CHECKED } from "../../convex/dashboard/stock";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../convex/model/dashboard/settings";
import {
  at,
  dashboardRows,
  dashboardWorld,
  TODAY,
  VIEWER,
  warehouseWithZones,
} from "../fixtures/dashboard-world";
import { expectAllowed, expectDenied } from "../fixtures/domain-results";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import registrations from "../fixtures/convex-registrations.json";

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

async function seedWorld() {
  const base = await warehouseWithZones();
  const { world, warehouseId, alpha, buildingX } = base;
  const jobs = await world.t.run(async (ctx) => {
    const { customer, scan } = dashboardRows(ctx, world);
    const beta = await customer("BETA", "Beta Buyer");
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

    await scan("J-ELSEWHERE", "2026-10-01", {
      ...dated("2026-11-03"),
      warehouseId: world.warehouses.bravoA,
    });
    // Job-scan mutations keep one activity row per customer and warehouse.
    for (const customerId of [alpha, beta])
      await ctx.db.insert("customerWarehouseActivity", {
        orgId: world.orgA,
        warehouseId,
        customerId,
        linkedProductCount: 0,
      });

    return { ids, beta };
  });
  const summary = (filters: object = {}) =>
    base.actor
      .query(api.dashboard.alerts.summary, base.live(filters))
      .then(expectAllowed);
  const choices = (args: object = {}) =>
    base.actor
      .query(api.dashboard.stock.customers, { warehouseId, ...args })
      .then(expectAllowed);
  return { ...base, ...jobs, summary, choices };
}

describe("inventory dashboard alerts", () => {
  it("counts live jobs and full zones, leaving out shipped, voided and other warehouses' rows", async () => {
    const { summary } = await seedWorld();
    expect(await summary()).toMatchObject({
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
    const { summary, alpha, buildingY } = await seedWorld();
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

  it("refuses an invalid date or an oversized filter", async () => {
    const { actor, warehouseId, alpha } = await seedWorld();
    expect(
      expectAllowed(
        await actor.query(api.dashboard.alerts.summary, {
          warehouseId,
          today: "2026-02-30",
        }),
      ),
    ).toEqual({ ok: false, code: "DATE_INVALID" });
    expect(
      expectAllowed(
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
    const { world, actor, live, alpha, beta, summary } = await seedWorld();
    await world.t.run(async (ctx) => {
      const { scan } = dashboardRows(ctx, world);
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
    expect(
      expectAllowed(await actor.query(api.dashboard.stock.aging, live())),
    ).toEqual({ ok: false, code: "TOO_MANY_ROWS" });

    cap.rows = 1;
    expect(
      expectAllowed(await actor.query(api.dashboard.delivery.soon, live())),
    ).toEqual({ ok: true, soonDays: 3, capped: true, count: 1, days: [] });
    expect(
      expectAllowed(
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
    const first = expectAllowed(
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
    const second = expectAllowed(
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
      expectAllowed(await actor.query(api.dashboard.delivery.soon, live())),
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
    const aging = expectAllowed(
      await actor.query(api.dashboard.stock.aging, live()),
    );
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
    const result = expectAllowed(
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
      expectAllowed(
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

      const { code, name, linkedTo, stockIn, ...extra } = fields;
      const { customer, scan } = dashboardRows(ctx, world);
      const customerId = await customer(code, name, extra);
      if (linkedTo)
        await ctx.db.insert("customerWarehouseActivity", {
          orgId,
          warehouseId: linkedTo,
          customerId,
          linkedProductCount: 1,
        });

      if (stockIn)
        await scan(`J-${code}`, TODAY, {
          orgId,
          warehouseId: stockIn,
          customerId,
        });
      return customerId;
    });
  it("lists the warehouse's customers with jobs in stock, matching any part of the name, code, legal name or alias", async () => {
    const { world, choices, warehouseId, alpha, beta, buildingX } =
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
    const thaiChoice = { id: thai, name: "บริษัท อัลฟ่า แมนูแฟคเจอริ่ง จำกัด" };
    expect(await choices()).toEqual({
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
      expect((await choices({ search })).customers, search).toEqual([
        thaiChoice,
      ]);
    expect((await choices({ search: "  BE" })).customers).toEqual([
      { id: beta, name: "Beta Buyer" },
    ]);
    // A malformed ID and another table's ID are reported, never thrown.
    expect(
      await choices({ selected: [idle, "abc", buildingX, idle] }),
    ).toMatchObject({
      selected: [{ id: idle, name: "Idle Buyer" }],
      unknownIds: ["abc", buildingX],
    });
    // Chip names alone skip the choices.
    expect(await choices({ selected: [alpha], namesOnly: true })).toEqual({
      ok: true,
      customers: [],
      capped: false,
      selected: [{ id: alpha, name: "Alpha Buyer" }],
      unknownIds: [],
    });
    expect(
      await choices({
        selected: Array.from({ length: 21 }, (_, i) => `${i}`),
      }),
    ).toEqual({ ok: false, code: "FILTER_TOO_LARGE" });
  });

  it("leaves out a customer whose stock is only in another warehouse", async () => {
    const { world, choices, warehouseId } = await seedWorld();
    await addCustomer(world, {
      name: "Gamma Buyer",
      code: "GAMMA",
      linkedTo: warehouseId,
      stockIn: world.warehouses.bravoA,
    });
    const result = await choices();
    expect(
      (result["customers"] as { name: string }[]).map(({ name }) => name),
    ).toEqual(["Alpha Buyer", "Beta Buyer"]);
  });

  it("checks a bounded number of matches and says when there are more", async () => {
    const { world, choices, warehouseId } = await seedWorld();
    for (let index = 0; index <= CUSTOMER_CHOICES_CHECKED; index += 1)
      await addCustomer(world, {
        name: `Aaa ${String(index).padStart(3, "0")}`,
        code: `C${index}`,
        linkedTo: warehouseId,
      });
    // The first matches checked have no stock; Alpha and Beta sort after them.
    expect(await choices()).toMatchObject({
      customers: [],
      capped: true,
    });
    expect(await choices({ search: "alp" })).toMatchObject({
      customers: [{ name: "Alpha Buyer" }],
      capped: false,
    });
  });

  it("drops another organisation's customer and IDs that are not the warehouse's buildings", async () => {
    const { world, actor, live, warehouseId, alpha, buildingX, summary } =
      await seedWorld();
    const foreign = await addCustomer(world, {
      name: "Other Org Buyer",
      code: "OTHER",
      orgId: world.orgB,
    });

    const [otherBuilding, foreignBuilding] = await world.t.run(async (ctx) => {
      const { building } = dashboardRows(ctx, world);
      return [
        (await building("B", { warehouseId: world.warehouses.bravoA }))
          .buildingId,
        (
          await building("C", {
            orgId: world.orgB,
            warehouseId: world.warehouses.alphaB,
          })
        ).buildingId,
      ];
    });
    expect(
      await summary({ customerIds: ["abc", buildingX, foreign, alpha] }),
    ).toEqual(await summary({ customerIds: [alpha] }));
    // Nothing known is left, so the read is unfiltered.
    expect(await summary({ customerIds: [foreign] })).toEqual(
      await summary({}),
    );
    expect(
      await summary({
        buildingIds: ["abc", otherBuilding, foreignBuilding, alpha],
      }),
    ).toEqual(await summary({}));
    expect(
      expectAllowed(
        await actor.query(
          api.dashboard.stock.aging,
          live({ customerIds: ["j57abc"] }),
        ),
      ),
    ).toMatchObject({ ok: true, total: 7 });
    expect(
      expectAllowed(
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

describe("inventory dashboard settings", () => {
  it("reads defaults, saves with the expected version and refuses a stale editor", async () => {
    const { world, actor, live, warehouseId } = await seedWorld();
    expect(
      expectAllowed(
        await actor.query(api.dashboard.settings.get, { warehouseId }),
      ),
    ).toEqual({
      settings: DEFAULT_DASHBOARD_SETTINGS,
      version: 0,
      timezone: "Asia/Bangkok",
    });
    const save = async (expectedVersion: number, changes: object) =>
      expectAllowed(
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
      expectAllowed(
        await actor.query(api.dashboard.space.zones, {
          ...live(),
          period: { mode: "cycle", year: 2026, month: 12 },
        }),
      ),
    ).toMatchObject({ period: { from: "2026-11-21", to: TODAY } });
    expect(
      expectAllowed(await actor.query(api.dashboard.alerts.summary, live())),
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

type DashboardWorld = Awaited<ReturnType<typeof dashboardWorld>>;

function accessCases({ actor, warehouseId }: DashboardWorld) {
  const {
    alerts,
    delivery,
    layouts,
    quality,
    settings,
    space,
    spaceInsights,
    stats,
    stock,
    views,
  } = api.dashboard;
  const scope = { warehouseId };
  const live = { warehouseId, today: TODAY };
  const range = {
    ...live,
    period: { mode: "month", year: 2026, month: 12 } as const,
  };
  const layout = {
    warehouseId,
    requestId: "role-layout",
    expectedVersion: 0,
    tabs: [
      {
        id: "today",
        hidden: false,
        widgets: [{ key: "doNow", size: "full" as const }],
      },
    ],
  };
  const saveView = () =>
    actor.mutation(views.save, {
      warehouseId,
      requestId: "role-view",
      expectedVersion: 0,
      shared: false,
      name: "Late",
      filters: { lateOnly: true },
    });
  return {
    "dashboard/alerts:summary": () => actor.query(alerts.summary, live),
    "dashboard/delivery:late": () => actor.query(delivery.late, live),
    "dashboard/delivery:soon": () => actor.query(delivery.soon, live),
    "dashboard/layouts:get": () => actor.query(layouts.get, scope),
    "dashboard/layouts:save": () => actor.mutation(layouts.save, layout),
    "dashboard/layouts:saveDefault": () =>
      actor.mutation(layouts.saveDefault, layout),
    "dashboard/quality:summary": () => actor.query(quality.summary, live),
    "dashboard/settings:get": () => actor.query(settings.get, scope),
    "dashboard/settings:save": () =>
      actor.mutation(settings.save, {
        warehouseId,
        expectedVersion: 0,
        settings: { ...DEFAULT_DASHBOARD_SETTINGS, cutoffDay: 20 },
      }),
    "dashboard/space:zones": () => actor.query(space.zones, range),
    "dashboard/spaceInsights:history": () =>
      actor.query(spaceInsights.history, live),
    "dashboard/spaceInsights:fit": () => actor.query(spaceInsights.fit, live),
    "dashboard/spaceInsights:zone": () =>
      actor.query(spaceInsights.zone, { ...live, zoneId: "not-a-zone" }),
    "dashboard/stats:range": () => actor.query(stats.range, range),
    "dashboard/stats:byCustomer": () => actor.query(stats.byCustomer, range),
    "dashboard/stock:aging": () => actor.query(stock.aging, live),
    "dashboard/stock:byCustomer": () => actor.query(stock.byCustomer, live),
    "dashboard/stock:customers": () => actor.query(stock.customers, scope),
    "dashboard/views:list": () => actor.query(views.list, scope),
    "dashboard/views:save": saveView,
    "dashboard/views:remove": async () => {
      const created = await saveView();
      // HR cannot create a private view. Removal must still fail at authorization.
      const viewId = created.ok
        ? (expectAllowed(created).viewId as string)
        : "not-a-view";
      return actor.mutation(views.remove, {
        warehouseId,
        viewId,
        expectedVersion: 1,
        requestId: "role-remove",
      });
    },
  };
}

const endpoints = Object.entries(registrations)
  .filter(
    ([name, visibility]) =>
      name.startsWith("dashboard/") && visibility === "public",
  )
  .map(([name]) => name as keyof ReturnType<typeof accessCases>);
it("checks access for every public dashboard function", async () => {
  // An empty or partial list would silently drop role cases below.
  const cases = accessCases(await dashboardWorld());
  expect([...endpoints].sort()).toEqual(Object.keys(cases).sort());
});
describe.each([
  { roleA: "HR_ADMIN", read: false, configure: false },
  { roleA: VIEWER.roleA, read: true, configure: false },
  { roleA: "SUPERVISOR", read: true, configure: false },
  { roleA: "WAREHOUSE_MANAGER", read: true, configure: true },
  { roleA: "ORG_ADMIN", read: true, configure: true },
])("inventory dashboard access for $roleA", ({ roleA, read, configure }) => {
  it.each(endpoints)("%s", async (name) => {
    const base = await dashboardWorld(
      roleA === VIEWER.roleA ? VIEWER : { roleA },
    );
    const result = await accessCases(base)[name]();
    const table =
      name === "dashboard/settings:save"
        ? "dashboardSettings"
        : name === "dashboard/layouts:saveDefault"
          ? "dashboardDefaultLayouts"
          : null;
    if (!read || (table && !configure)) {
      expectDenied(result);
      if (table)
        expect(
          await base.world.t.run((ctx) => ctx.db.query(table).collect()),
        ).toEqual([]);
      return;
    }
    const body = expectAllowed(result);
    if (name === "dashboard/stats:range")
      expect(body).toMatchObject({
        ok: true,
        historyStartedOn: null,
        days: [],
      });
    else if (name === "dashboard/stock:customers")
      expect(body).toMatchObject({ ok: true, customers: [] });
    else if (table) expect(body).toMatchObject({ ok: true, version: 1 });
    else if (
      ![
        "dashboard/layouts:get",
        "dashboard/settings:get",
        "dashboard/views:list",
      ].includes(name)
    )
      expect(body).toMatchObject({ ok: true });
  });
});
