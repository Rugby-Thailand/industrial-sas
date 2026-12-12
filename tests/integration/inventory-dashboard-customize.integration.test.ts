import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { MAX_DASHBOARD_VIEWS } from "../../convex/model/dashboard/layout";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const MODULES = Object.fromEntries(
  ["layouts", "views", "settings"].map((name) => [
    `../convex/dashboard/${name}.ts`,
    () => import(`../../convex/dashboard/${name}.ts`),
  ]),
);
const VIEWER = {
  roleA: "DASHBOARD_VIEWER",
  extraRoles: [
    {
      key: "DASHBOARD_VIEWER",
      permissionCodes: ["finishedGoods.dashboard.read"],
    },
  ],
};

async function seedWorld(
  options: Parameters<typeof seedConvexAuthorization>[1] = {
    roleA: "WAREHOUSE_MANAGER",
  },
) {
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, options);
  return {
    world,
    actor: world.t.withIdentity(identity),
    warehouseId: world.warehouses.alphaA,
  };
}

function value(outcome: unknown) {
  const result = outcome as { ok: boolean; value?: unknown };
  expect(result.ok, JSON.stringify(outcome)).toBe(true);
  return result.value as Record<string, unknown>;
}
function denied(outcome: unknown) {
  expect(outcome).toMatchObject({
    ok: false,
    denial: { code: "AUTHORIZATION_DENIED" },
  });
}

const layout = (name = "Siam Steel") => [
  {
    id: "today",
    hidden: false,
    widgets: [
      { key: "doNow", size: "full" as const },
      { key: "jobsInStock", size: "full" as const },
    ],
  },
  {
    id: "t-siam01",
    name,
    hidden: false,
    widgets: [{ key: "lateList", size: "full" as const }],
  },
];
const layoutArgs = (
  warehouseId: Id<"warehouses">,
  requestId: string,
  expectedVersion: number,
  tabs: ReturnType<typeof layout> | null = layout(),
) => ({ warehouseId, requestId, expectedVersion, tabs });

describe("own dashboard layout", () => {
  it("saves with the expected version, replays a retry and refuses a stale editor", async () => {
    const { actor, warehouseId } = await seedWorld(VIEWER);
    const get = async () =>
      value(await actor.query(api.dashboard.layouts.get, { warehouseId }));
    expect(await get()).toEqual({
      own: { tabs: null, version: 0 },
      warehouseDefault: { tabs: null, version: 0 },
    });
    const save = async (args: ReturnType<typeof layoutArgs>) =>
      value(await actor.mutation(api.dashboard.layouts.save, args));

    expect(
      await save(
        layoutArgs(
          warehouseId,
          "layout-request-1",
          0,
          layout("  Siam   Steel "),
        ),
      ),
    ).toEqual({ ok: true, replayed: false, version: 1 });
    expect((await get()).own).toEqual({ tabs: layout(), version: 1 });
    // A retry of the committed request gets its first answer back.
    expect(
      await save(
        layoutArgs(
          warehouseId,
          "layout-request-1",
          0,
          layout("  Siam   Steel "),
        ),
      ),
    ).toEqual({ ok: true, replayed: true, version: 1 });
    // The same request ID with other input is refused, not saved.
    expect(
      await save(layoutArgs(warehouseId, "layout-request-1", 0, null)),
    ).toEqual({ ok: false, code: "REQUEST_ARGUMENT_CONFLICT" });
    // An editor that started before the save is told the current version.
    expect(
      await save(layoutArgs(warehouseId, "layout-request-2", 0, null)),
    ).toEqual({ ok: false, code: "VERSION_STALE", currentVersion: 1 });
    // Reset: yours follows the warehouse default again; the version counts on.
    expect(
      await save(layoutArgs(warehouseId, "layout-request-3", 1, null)),
    ).toMatchObject({ ok: true, version: 2 });
    expect((await get()).own).toEqual({ tabs: null, version: 2 });
  });

  it("checks widget keys, tab and name limits on the server", async () => {
    const { world, actor, warehouseId } = await seedWorld(VIEWER);
    const save = async (tabs: unknown) =>
      value(
        await actor.mutation(api.dashboard.layouts.save, {
          warehouseId,
          requestId: `bad-layout-${Math.random().toString(36).slice(2)}`,
          expectedVersion: 0,
          tabs: tabs as ReturnType<typeof layout>,
        }),
      );
    expect(
      await save([
        {
          id: "today",
          hidden: false,
          widgets: [{ key: "secret", size: "full" }],
        },
      ]),
    ).toEqual({
      ok: false,
      code: "LAYOUT_INVALID",
      problem: { code: "WIDGET_UNKNOWN", tabId: "today", key: "secret" },
    });
    expect(
      await save([
        { id: "t-x", name: "x".repeat(41), hidden: false, widgets: [] },
      ]),
    ).toMatchObject({ problem: { code: "NAME_TOO_LONG", tabId: "t-x" } });
    expect(
      await save(
        Array.from({ length: 9 }, (_, index) => ({
          id: `t-${index}`,
          name: `Tab ${index}`,
          hidden: false,
          widgets: [],
        })),
      ),
    ).toMatchObject({ problem: { code: "TOO_MANY_TABS" } });
    expect(
      await save([
        {
          id: "today",
          hidden: false,
          widgets: Array.from({ length: 25 }, () => ({
            key: "doNow",
            size: "full",
          })),
        },
      ]),
    ).toMatchObject({ problem: { code: "TOO_MANY_WIDGETS" } });
    expect(
      value(
        await actor.mutation(api.dashboard.layouts.save, {
          ...layoutArgs(warehouseId, "bad", 0),
        }),
      ),
    ).toEqual({ ok: false, code: "REQUEST_ID_INVALID" });
    expect(
      await world.t.run((ctx) => ctx.db.query("dashboardLayouts").collect()),
    ).toEqual([]);
  });

  it("keeps each person's layout to themselves", async () => {
    const { world, actor, warehouseId } = await seedWorld(VIEWER);
    value(
      await actor.mutation(
        api.dashboard.layouts.save,
        layoutArgs(warehouseId, "layout-own-1", 0),
      ),
    );
    // Another user's row in the same warehouse is not read as yours.
    await world.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: "user_other",
        displayName: "Other",
        status: "ACTIVE",
      });
      await ctx.db.insert("dashboardLayouts", {
        orgId: world.orgA,
        userId,
        warehouseId,
        tabs: [{ id: "stats", hidden: false, widgets: [] }],
        version: 7,
        updatedAt: 1,
      });
    });
    expect(
      value(await actor.query(api.dashboard.layouts.get, { warehouseId })).own,
    ).toEqual({ tabs: layout(), version: 1 });
  });
});

describe("warehouse default layout", () => {
  it("needs Configure and shows to everyone without their own layout", async () => {
    const { world, actor, warehouseId } = await seedWorld();
    expect(
      value(
        await actor.mutation(
          api.dashboard.layouts.saveDefault,
          layoutArgs(warehouseId, "default-request-1", 0),
        ),
      ),
    ).toEqual({ ok: true, replayed: false, version: 1 });
    expect(
      value(
        await actor.mutation(
          api.dashboard.layouts.saveDefault,
          layoutArgs(warehouseId, "default-request-2", 0, null),
        ),
      ),
    ).toEqual({ ok: false, code: "VERSION_STALE", currentVersion: 1 });
    expect(
      value(await actor.query(api.dashboard.layouts.get, { warehouseId })),
    ).toEqual({
      own: { tabs: null, version: 0 },
      warehouseDefault: { tabs: layout(), version: 1 },
    });
    const audits = await world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) => event.action === "dashboard.defaultLayout.save",
      ),
    );
    expect(audits.map((event) => event.changes)).toEqual([
      [{ field: "tabs", from: "registry default", to: "today:2,t-siam01:1" }],
    ]);
  });

  it("is refused to a role with Read alone", async () => {
    const { world, actor, warehouseId } = await seedWorld(VIEWER);
    denied(
      await actor.mutation(
        api.dashboard.layouts.saveDefault,
        layoutArgs(warehouseId, "default-request-1", 0),
      ),
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.query("dashboardDefaultLayouts").collect(),
      ),
    ).toEqual([]);
  });

  it("denies an HR-only role every layout and view call", async () => {
    const { actor, warehouseId } = await seedWorld({ roleA: "HR_ADMIN" });
    denied(await actor.query(api.dashboard.layouts.get, { warehouseId }));
    denied(
      await actor.mutation(
        api.dashboard.layouts.save,
        layoutArgs(warehouseId, "layout-request-1", 0),
      ),
    );
    denied(await actor.query(api.dashboard.views.list, { warehouseId }));
  });
});

describe("saved views", () => {
  const viewArgs = (
    warehouseId: Id<"warehouses">,
    requestId: string,
    extra: Record<string, unknown> = {},
  ) => ({
    warehouseId,
    requestId,
    expectedVersion: 0,
    name: "Late at Siam",
    shared: false,
    filters: { lateOnly: true },
    period: { mode: "cycle" as const, year: 2026, month: 11 },
    ...extra,
  });

  it("lets Read save, update and delete its own views", async () => {
    const { actor, warehouseId } = await seedWorld(VIEWER);
    const created = value(
      await actor.mutation(
        api.dashboard.views.save,
        viewArgs(warehouseId, "view-request-1"),
      ),
    );
    expect(created).toMatchObject({ ok: true, replayed: false, version: 1 });
    const viewId = created.viewId as string;
    // A retried create answers with the same view instead of a second one.
    expect(
      value(
        await actor.mutation(
          api.dashboard.views.save,
          viewArgs(warehouseId, "view-request-1"),
        ),
      ),
    ).toEqual({ ok: true, replayed: true, viewId, version: 1 });
    const list = async () =>
      value(await actor.query(api.dashboard.views.list, { warehouseId }))
        .views as Record<string, unknown>[];
    expect(await list()).toEqual([
      {
        id: viewId,
        name: "Late at Siam",
        shared: false,
        mine: true,
        filters: { lateOnly: true },
        period: { mode: "cycle", year: 2026, month: 11 },
        version: 1,
      },
    ]);
    // Update to "follows today": the saved period is cleared.
    const { period: _period, ...followsToday } = viewArgs(
      warehouseId,
      "view-request-2",
      { viewId, expectedVersion: 1 },
    );
    void _period;
    expect(
      value(await actor.mutation(api.dashboard.views.save, followsToday)),
    ).toMatchObject({ ok: true, version: 2 });
    expect((await list())[0]).toMatchObject({ period: null, version: 2 });
    expect(
      value(
        await actor.mutation(api.dashboard.views.remove, {
          warehouseId,
          requestId: "view-remove-1",
          viewId,
          expectedVersion: 1,
        }),
      ),
    ).toEqual({ ok: false, code: "VERSION_STALE", currentVersion: 2 });
    expect(
      value(
        await actor.mutation(api.dashboard.views.remove, {
          warehouseId,
          requestId: "view-remove-2",
          viewId,
          expectedVersion: 2,
        }),
      ),
    ).toEqual({ ok: true, replayed: false });
    expect(await list()).toEqual([]);
  });

  it("refuses shared views without Configure and keeps others' own views private", async () => {
    const { world, actor, warehouseId } = await seedWorld(VIEWER);
    expect(
      value(
        await actor.mutation(
          api.dashboard.views.save,
          viewArgs(warehouseId, "view-shared-1", { shared: true }),
        ),
      ),
    ).toEqual({ ok: false, code: "CONFIGURE_REQUIRED" });
    const [sharedId, theirsId, elsewhereId] = await world.t.run(async (ctx) => {
      const ownerUserId = world.userA;
      const row = {
        orgId: world.orgA,
        warehouseId,
        ownerUserId,
        filters: {},
        version: 1,
        updatedAt: 1,
        updatedByUserId: ownerUserId,
      };
      const userId = await ctx.db.insert("users", {
        clerkUserId: "user_other",
        displayName: "Other",
        status: "ACTIVE",
      });
      return [
        await ctx.db.insert("dashboardViews", {
          ...row,
          shared: true,
          name: "Whole warehouse",
        }),
        await ctx.db.insert("dashboardViews", {
          ...row,
          ownerUserId: userId,
          updatedByUserId: userId,
          shared: false,
          name: "Not yours",
        }),
        // Your own view, but in another warehouse.
        await ctx.db.insert("dashboardViews", {
          ...row,
          warehouseId: world.warehouses.bravoA,
          shared: false,
          name: "Elsewhere",
        }),
      ];
    });
    const views = value(
      await actor.query(api.dashboard.views.list, { warehouseId }),
    ).views as { id: string; shared: boolean }[];
    expect(views.map((view) => view.id)).toEqual([sharedId]);
    const missingId = await world.t.run(async (ctx) => {
      const id = await ctx.db.insert("dashboardViews", {
        orgId: world.orgA,
        warehouseId,
        ownerUserId: world.userA,
        shared: false,
        name: "Gone",
        filters: {},
        version: 1,
        updatedAt: 1,
        updatedByUserId: world.userA,
      });
      await ctx.db.delete("dashboardViews", id);
      return id;
    });
    const attempts = (viewId: string) => [
      actor.mutation(api.dashboard.views.remove, {
        warehouseId,
        requestId: `remove-${viewId.slice(-8)}`,
        viewId,
        expectedVersion: 1,
      }),
      actor.mutation(
        api.dashboard.views.save,
        viewArgs(warehouseId, `update-${viewId.slice(-8)}`, {
          viewId,
          expectedVersion: 1,
          name: "Mine now",
        }),
      ),
    ];
    // A shared view is visible, so it says why; someone else's own view, one
    // in another warehouse and a deleted one all answer the same.
    for (const outcome of await Promise.all(attempts(sharedId)))
      expect(value(outcome)).toEqual({ ok: false, code: "CONFIGURE_REQUIRED" });
    for (const viewId of [theirsId, elsewhereId, missingId])
      for (const outcome of await Promise.all(attempts(viewId)))
        expect(value(outcome)).toEqual({ ok: false, code: "VIEW_NOT_FOUND" });
    const untouched = await world.t.run(async (ctx) => [
      await ctx.db.get("dashboardViews", theirsId),
      await ctx.db.get("dashboardViews", elsewhereId),
    ]);
    expect(untouched.map((row) => row?.name)).toEqual([
      "Not yours",
      "Elsewhere",
    ]);
  });

  it("lets Configure share a view with the warehouse, audited", async () => {
    const { world, actor, warehouseId } = await seedWorld();
    const created = value(
      await actor.mutation(
        api.dashboard.views.save,
        viewArgs(warehouseId, "view-shared-1", {
          shared: true,
          name: "Billing",
        }),
      ),
    );
    expect(created).toMatchObject({ ok: true, version: 1 });
    expect(
      value(await actor.query(api.dashboard.views.list, { warehouseId })).views,
    ).toMatchObject([{ name: "Billing", shared: true, mine: true }]);
    // A shared view stays shared: un-sharing would hand it to its creator.
    expect(
      value(
        await actor.mutation(
          api.dashboard.views.save,
          viewArgs(warehouseId, "view-shared-2", {
            viewId: created.viewId,
            expectedVersion: 1,
            shared: false,
          }),
        ),
      ),
    ).toEqual({ ok: false, code: "SHARING_FIXED" });
    const audits = await world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) => event.action === "dashboard.view.save",
      ),
    );
    expect(audits.map((event) => event.changes)).toEqual([
      [{ field: "name", to: "Billing" }],
    ]);
    // Sharing needed Configure, so that is the permission on record.
    expect(audits.map((event) => event.permissionCode)).toEqual([
      "finishedGoods.dashboard.configure",
    ]);
  });

  it("checks names, filter sizes, periods and the view limit", async () => {
    const { world, actor, warehouseId } = await seedWorld(VIEWER);
    const save = async (requestId: string, extra: Record<string, unknown>) =>
      value(
        await actor.mutation(
          api.dashboard.views.save,
          viewArgs(warehouseId, requestId, extra) as never,
        ),
      );
    expect(await save("view-name-1", { name: "   " })).toEqual({
      ok: false,
      code: "NAME_REQUIRED",
    });
    expect(
      await save("view-filter-1", {
        filters: { customerIds: Array.from({ length: 21 }, (_, i) => `c${i}`) },
      }),
    ).toEqual({ ok: false, code: "FILTER_TOO_LARGE" });
    // Values are ID-shaped and listed once, as in a link: no megabyte strings.
    const id = "k57a2b3c4d5e6f7g8h9j0kmnpqrstvwx";
    for (const [index, filters] of [
      { customerIds: ["x".repeat(65)] },
      { buildingIds: ["Not an id at all"] },
      { customerIds: [id, id] },
      { storageFormats: ["PALLET", "PALLET"] },
    ].entries())
      expect(await save(`view-filter-shape-${index}`, { filters })).toEqual({
        ok: false,
        code: "FILTER_INVALID",
      });
    expect(
      await save("view-filter-ok", { filters: { customerIds: [id] } }),
    ).toMatchObject({ ok: true, version: 1 });
    expect(
      await save("view-period-1", {
        period: { mode: "custom", from: "2025-01-01", to: "2026-06-01" },
      }),
    ).toEqual({ ok: false, code: "PERIOD_INVALID" });
    await world.t.run(async (ctx) => {
      for (let index = 0; index < MAX_DASHBOARD_VIEWS; index += 1)
        await ctx.db.insert("dashboardViews", {
          orgId: world.orgA,
          warehouseId,
          ownerUserId: world.userA,
          shared: false,
          name: `View ${index}`,
          filters: {},
          version: 1,
          updatedAt: 1,
          updatedByUserId: world.userA,
        });
    });
    expect(await save("view-limit-1", {})).toEqual({
      ok: false,
      code: "TOO_MANY_VIEWS",
    });
  });
});

describe("dashboard settings editor", () => {
  it("refuses a stale save with the values saved meanwhile", async () => {
    const { actor, warehouseId } = await seedWorld();
    const settings = {
      cutoffDay: 20,
      soonDays: 3,
      veryLateDays: 7,
      oldStockDays: 90,
      longerThanUsual: 2,
      zoneFullPct: 95,
    };
    expect(
      value(
        await actor.mutation(api.dashboard.settings.save, {
          warehouseId,
          expectedVersion: 0,
          settings,
        }),
      ),
    ).toMatchObject({ ok: true, version: 1 });
    expect(
      value(
        await actor.mutation(api.dashboard.settings.save, {
          warehouseId,
          expectedVersion: 0,
          settings: { ...settings, zoneFullPct: 90 },
        }),
      ),
    ).toEqual({ ok: false, code: "STALE_VERSION", version: 1, settings });
  });
});
