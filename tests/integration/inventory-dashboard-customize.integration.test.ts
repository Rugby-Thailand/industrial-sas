import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { MAX_DASHBOARD_VIEWS } from "../../convex/model/dashboard/layout";
import { dashboardWorld, VIEWER } from "../fixtures/dashboard-world";
import { expectAllowed } from "../fixtures/domain-results";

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

const manager = { roleA: "WAREHOUSE_MANAGER" };
async function layoutWorld(
  options: Parameters<typeof dashboardWorld>[0] = VIEWER,
) {
  const base = await dashboardWorld(options);
  const { actor, warehouseId } = base;
  const { layouts } = api.dashboard;
  const get = () =>
    actor.query(layouts.get, { warehouseId }).then(expectAllowed);
  const save = (
    requestId: string,
    expectedVersion: number,
    tabs: ReturnType<typeof layout> | null = layout(),
    target = layouts.save,
  ) =>
    actor
      .mutation(target, { warehouseId, requestId, expectedVersion, tabs })
      .then(expectAllowed);
  return { ...base, get, save };
}

describe("own dashboard layout", () => {
  it("saves with the expected version, replays a retry and refuses a stale editor", async () => {
    const { get, save } = await layoutWorld();
    expect(await get()).toEqual({
      own: { tabs: null, version: 0 },
      warehouseDefault: { tabs: null, version: 0 },
    });
    const retry = () => save("layout-request-1", 0, layout("  Siam   Steel "));
    expect(await retry()).toEqual({ ok: true, replayed: false, version: 1 });
    expect((await get()).own).toEqual({ tabs: layout(), version: 1 });
    // A retry of the committed request gets its first answer back.
    expect(await retry()).toEqual({ ok: true, replayed: true, version: 1 });
    // The same request ID with other input is refused, not saved.
    expect(await save("layout-request-1", 0, null)).toEqual({
      ok: false,
      code: "REQUEST_ARGUMENT_CONFLICT",
    });
    // An editor that started before the save is told the current version.
    expect(await save("layout-request-2", 0, null)).toEqual({
      ok: false,
      code: "VERSION_STALE",
      currentVersion: 1,
    });
    // Reset: yours follows the warehouse default again; the version counts on.
    expect(await save("layout-request-3", 1, null)).toMatchObject({
      ok: true,
      version: 2,
    });
    expect((await get()).own).toEqual({ tabs: null, version: 2 });
  });

  it("checks widget keys, tab and name limits and request IDs without writing", async () => {
    const { world, save } = await layoutWorld();
    expect(
      await save("bad-layout-1", 0, [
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
    // The limits are part of the contract: 40-character names, 8 tabs, 24 widgets.
    expect(
      await save("bad-layout-2", 0, [
        { id: "t-x", name: "x".repeat(41), hidden: false, widgets: [] },
      ]),
    ).toMatchObject({ problem: { code: "NAME_TOO_LONG", tabId: "t-x" } });
    expect(
      await save(
        "bad-layout-3",
        0,
        Array.from({ length: 9 }, (_, index) => ({
          id: `t-${index}`,
          name: `Tab ${index}`,
          hidden: false,
          widgets: [],
        })),
      ),
    ).toMatchObject({ problem: { code: "TOO_MANY_TABS" } });
    expect(
      await save("bad-layout-4", 0, [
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
    expect(await save("bad", 0)).toEqual({
      ok: false,
      code: "REQUEST_ID_INVALID",
    });
    expect(
      await world.t.run((ctx) => ctx.db.query("dashboardLayouts").collect()),
    ).toEqual([]);
  });

  it("keeps each person's layout to themselves", async () => {
    const { world, warehouseId, get, save } = await layoutWorld();
    await save("layout-own-1", 0);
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
    expect((await get()).own).toEqual({ tabs: layout(), version: 1 });
  });
});

describe("warehouse default layout", () => {
  it("needs Configure and shows to everyone without their own layout", async () => {
    const { world, get, save } = await layoutWorld(manager);
    const saveDefault = api.dashboard.layouts.saveDefault;
    expect(await save("default-request-1", 0, layout(), saveDefault)).toEqual({
      ok: true,
      replayed: false,
      version: 1,
    });
    expect(await save("default-request-2", 0, null, saveDefault)).toEqual({
      ok: false,
      code: "VERSION_STALE",
      currentVersion: 1,
    });
    expect(await get()).toEqual({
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
});

describe("saved views", () => {
  async function viewWorld(
    options: Parameters<typeof dashboardWorld>[0] = VIEWER,
  ) {
    const base = await dashboardWorld(options);
    const { actor, warehouseId, world } = base;
    const { views } = api.dashboard;
    const save = (requestId: string, extra: Record<string, unknown> = {}) =>
      actor
        .mutation(views.save, {
          warehouseId,
          requestId,
          expectedVersion: 0,
          name: "Late at Siam",
          shared: false,
          filters: { lateOnly: true },
          period: { mode: "cycle", year: 2026, month: 11 },
          ...extra,
        })
        .then(expectAllowed);
    const remove = (
      requestId: string,
      viewId: string,
      expectedVersion: number,
    ) =>
      actor
        .mutation(views.remove, {
          warehouseId,
          requestId,
          viewId,
          expectedVersion,
        })
        .then(expectAllowed);
    const list = async () =>
      expectAllowed(await actor.query(views.list, { warehouseId }))
        .views as Record<string, unknown>[];
    const row = {
      orgId: world.orgA,
      warehouseId,
      ownerUserId: world.userA,
      shared: false,
      filters: {},
      version: 1,
      updatedAt: 1,
      updatedByUserId: world.userA,
    };
    return { world, save, remove, list, row };
  }

  it("lets Read save, update and delete its own views", async () => {
    const { save, remove, list } = await viewWorld();
    const created = await save("view-request-1");
    expect(created).toMatchObject({ ok: true, replayed: false, version: 1 });
    const viewId = created.viewId as string;
    // A retried create answers with the same view instead of a second one.
    expect(await save("view-request-1")).toEqual({
      ok: true,
      replayed: true,
      viewId,
      version: 1,
    });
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
    expect(
      await save("view-request-2", {
        viewId,
        expectedVersion: 1,
        period: undefined,
      }),
    ).toMatchObject({ ok: true, version: 2 });
    expect((await list())[0]).toMatchObject({ period: null, version: 2 });
    expect(await remove("view-remove-1", viewId, 1)).toEqual({
      ok: false,
      code: "VERSION_STALE",
      currentVersion: 2,
    });
    expect(await remove("view-remove-2", viewId, 2)).toEqual({
      ok: true,
      replayed: false,
    });
    expect(await list()).toEqual([]);
  });

  it("refuses shared views without Configure and keeps others' own views private", async () => {
    const { world, save, remove, list, row } = await viewWorld();
    expect(await save("view-shared-1", { shared: true })).toEqual({
      ok: false,
      code: "CONFIGURE_REQUIRED",
    });
    const [sharedId, theirsId, elsewhereId, missingId] = await world.t.run(
      async (ctx) => {
        const missing = await ctx.db.insert("dashboardViews", {
          ...row,
          name: "Gone",
        });
        await ctx.db.delete("dashboardViews", missing);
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
          missing,
        ] as const;
      },
    );
    expect((await list()).map((view) => view.id)).toEqual([sharedId]);
    const attempts = (viewId: string) => [
      remove(`remove-${viewId.slice(-8)}`, viewId, 1),
      save(`update-${viewId.slice(-8)}`, {
        viewId,
        expectedVersion: 1,
        name: "Mine now",
      }),
    ];
    // A shared view is visible, so it says why; someone else's own view, one
    // in another warehouse and a deleted one all answer the same.
    for (const outcome of await Promise.all(attempts(sharedId)))
      expect(outcome).toEqual({
        ok: false,
        code: "CONFIGURE_REQUIRED",
      });
    for (const viewId of [theirsId, elsewhereId, missingId])
      for (const outcome of await Promise.all(attempts(viewId)))
        expect(outcome).toEqual({
          ok: false,
          code: "VIEW_NOT_FOUND",
        });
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
    const { world, save, list } = await viewWorld(manager);
    const created = await save("view-shared-1", {
      shared: true,
      name: "Billing",
    });
    expect(created).toMatchObject({ ok: true, version: 1 });
    expect(await list()).toMatchObject([
      { name: "Billing", shared: true, mine: true },
    ]);
    // A shared view stays shared: un-sharing would hand it to its creator.
    expect(
      await save("view-shared-2", {
        viewId: created.viewId,
        expectedVersion: 1,
        shared: false,
      }),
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
    const { world, save, row } = await viewWorld();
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
          ...row,
          name: `View ${index}`,
        });
    });
    expect(await save("view-limit-1", {})).toEqual({
      ok: false,
      code: "TOO_MANY_VIEWS",
    });
  });
});
