/**
 * Applying the layouts in code through the real functions: rows, ids, what is
 * refused, and that every step stays inside the limits of one transaction.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { LayoutApi } from "../../convex/model/storageMap/language";
import {
  FACTORY_SITE,
  LOCAL_WAREHOUSE_CODE,
} from "../../convex/model/storageMap/plans";
import * as handling from "../../convex/stock/handling";
import * as placeSettings from "../../convex/stock/placeSettings";
import * as plans from "../../convex/storageLayouts/plans";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { dashboardRows } from "../fixtures/dashboard-world";
import { call, expectAllowed, expectDenied } from "../fixtures/domain-results";

/** FG1 is swapped for a layout of the test, so a test can change it. */
const fg1Layout = vi.hoisted(() => ({
  now: undefined as ((api: LayoutApi) => void) | undefined,
}));
vi.mock(import("../../convex/model/storageMap/layouts/fg1"), async (load) => {
  const { fg1 } = await load();
  return { fg1: (api) => (fg1Layout.now ?? fg1)(api) };
});

const FULL = { pallet: { width: 1.2, depth: 1, height: 1.4 }, high: 2 };
/** `T-1` to `T-n` side by side on one floor. */
const small =
  (n: number, options: { width?: number; high?: number; use?: "shelf" } = {}) =>
  ({ building, row, cells, measure }: LayoutApi) => {
    building("FG1", { width: Math.max(30, n * 4), depth: 10, height: 3.3 });
    const width =
      options.width ?? measure("spot", { th: "ช่อง", en: "Spot" }, 2.6);
    const { high = 2, use } = options;
    row(
      "T-#",
      { x: 0, y: 1, depth: 2.4, ...FULL, high, ...(use ? { use } : {}) },
      [cells(n, { over: n * width })],
    );
  };

type Block = { kind: string; code?: string } & Record<string, unknown>;
interface Summary {
  key: string;
  buildingId?: Id<"storageBuildings">;
  inApp: boolean;
  upToDate: boolean;
  revision: string;
  places: number;
  added: number;
  changed: number;
  details: number;
  removed: number;
  blocks: Block[];
  blockCount: number;
  measures: { id: string; value: number; measured?: number }[];
}
type Step =
  | { written: true; done: boolean; left: number }
  | { written: false; error: { code: string }; blocks: Block[] };

async function localWorld() {
  const world = await createConvexTenantWorld({}, { transactionLimits: true });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  await world.t.run((ctx) =>
    ctx.db.patch(warehouseId, { code: LOCAL_WAREHOUSE_CODE }),
  );
  const list = async () =>
    expectAllowed(
      await call(world, plans.list, { warehouseId }),
    ) as unknown as Summary[];
  const plan = async (key: string) =>
    (await list()).find((entry) => entry.key === key)!;
  const step = async (key: string, more: object = {}) =>
    expectAllowed(
      await call(world, plans.apply, { warehouseId, key, ...more }),
    ) as unknown as Step;
  const applyAll = async (key: string, more: object = {}) => {
    const left: number[] = [];
    for (;;) {
      const result = await step(key, more);
      if (!result.written) throw new Error(JSON.stringify(result));
      left.push(result.left);
      if (result.done) return left;
    }
  };
  return { world, warehouseId, list, plan, step, applyAll };
}

const rowsOf = <T extends "storageZones" | "locations" | "storagePositions">(
  world: ConvexTenantWorld,
  table: T,
) => world.t.run((ctx) => ctx.db.query(table).collect()) as Promise<Doc<T>[]>;

/** Everything a place consists of, by its code. */
async function placeRows(world: ConvexTenantWorld, code: string) {
  const [zones, locations, positions] = await Promise.all([
    rowsOf(world, "storageZones"),
    rowsOf(world, "locations"),
    rowsOf(world, "storagePositions"),
  ]);
  const one = <T extends { code: string }>(rows: T[]) => {
    const found = rows.filter((row) => row.code === code);
    expect(found, code).toHaveLength(1);
    return found[0]!;
  };
  return {
    zone: one(zones),
    location: one(locations),
    position: one(positions),
  };
}

/** Puts one pallet of this height on a place, straight into the tables. */
async function putPallet(
  world: ConvexTenantWorld,
  zone: Doc<"storageZones">,
  slot: { c: number; l: number },
  status: "RESERVED" | "STORED" = "STORED",
) {
  return world.t.run(async (ctx) => {
    const stamps = {
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    };
    const scope = { orgId: world.orgA, warehouseId: zone.warehouseId };
    const code = `P-${slot.c}-${slot.l}-${zone.code}`;
    const productId = await ctx.db.insert("finishedGoodsProducts", {
      ...scope,
      sku: code,
      name: "Boxes",
      unit: "pieces",
      storageFormat: "PALLET",
      storageCondition: "Dry",
      status: "ACTIVE",
      ...stamps,
    });
    const palletId = await ctx.db.insert("finishedGoodsPallets", {
      ...scope,
      productId,
      code,
      quantity: 10,
      status,
      widthMm: 1200,
      lengthMm: 1000,
      heightMm: 1400,
      ...stamps,
    });
    return ctx.db.insert("finishedGoodsPlacements", {
      ...scope,
      palletId,
      buildingId: zone.buildingId,
      floorId: zone.floorId,
      zoneId: zone._id,
      locationId: zone.locationId,
      positionCode: code,
      qrValue: code,
      status,
      slot,
      xMm: 0,
      yMm: 0,
      zMm: slot.l * 1400,
      widthMm: 1200,
      depthMm: 1000,
      heightMm: 1400,
      rotation: 0,
      ...stamps,
    });
  });
}

let clock: MockInstance<() => number>;
beforeEach(() => {
  vi.stubEnv("ALLOW_LOCAL_TEST_SEED", "true");
  // Every reading later than the last, so a version always moves on.
  let now = Date.now();
  clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 1));
});
afterEach(() => {
  clock.mockRestore();
  vi.unstubAllEnvs();
  fg1Layout.now = undefined;
});

describe("applying every layout of a warehouse", () => {
  it("writes all places in steps, and nothing the second time", async () => {
    const { world, warehouseId, list, step, applyAll } = await localWorld();
    const before = await list();
    expect(
      before.map(({ key, inApp, upToDate, places, added }) => [
        key,
        inApp,
        upToDate,
        places,
        added,
      ]),
    ).toEqual([
      ["main-hall", false, false, 486, 486],
      ["fg1", false, false, 15, 15],
      ["pd", false, false, 198, 198],
      ["sb", false, false, 52, 52],
      ["sample-racks", false, false, 162, 162],
      ["sample-odd", false, false, 57, 57],
    ]);
    expect(before.flatMap(({ blocks }) => blocks)).toEqual([]);
    expect(before[0]!.measures).toHaveLength(11);
    expect(before[0]!.measures.every((m) => m.measured === undefined)).toBe(
      true,
    );

    expect(await applyAll("main-hall")).toEqual([
      426, 366, 306, 246, 186, 126, 66, 6, 0,
    ]);
    for (const { key } of before.slice(1)) await applyAll(key);

    const after = await list();
    for (const plan of after)
      expect(plan, plan.key).toMatchObject({
        inApp: true,
        upToDate: true,
        added: 0,
        changed: 0,
        details: 0,
        removed: 0,
        blockCount: 0,
      });

    // One simple zone, its default position and its location share one id.
    const [zones, locations, positions] = await Promise.all([
      rowsOf(world, "storageZones"),
      rowsOf(world, "locations"),
      rowsOf(world, "storagePositions"),
    ]);
    expect([zones.length, locations.length, positions.length]).toEqual([
      970, 970, 970,
    ]);
    const byLocation = new Map(positions.map((p) => [p.locationId, p]));
    const places = new Map(locations.map((l) => [l._id, l]));
    for (const zone of zones) {
      const qrValue = `ISAS:LOCATION:1:${zone.locationId}`;
      expect(zone).toMatchObject({ mode: "SIMPLE", status: "ACTIVE", qrValue });
      expect(byLocation.get(zone.locationId)).toMatchObject({
        zoneId: zone._id,
        code: zone.code,
        qrValue,
        isDefault: true,
        widthMm: zone.widthMm,
      });
      expect(places.get(zone.locationId)).toMatchObject({
        code: zone.code,
        buildingId: zone.buildingId,
        floorId: zone.floorId,
        status: "ACTIVE",
      });
    }
    const rack = zones.find(
      (z) => z.code === "A-01A-2" || z.code === "A-01-2",
    )!;
    expect(rack).toMatchObject({ rowName: "A", rackLevel: 2 });
    expect(rack.baseElevationMm).toBeGreaterThan(0);

    const hall = await world.t.run(async (ctx) => {
      const id = after[0]!.buildingId!;
      const drawings = await ctx.db.query("storageLayoutDrawings").collect();
      const floors = await ctx.db.query("storageFloors").collect();
      return {
        building: (await ctx.db.get(id))!,
        drawing: drawings.filter((row) => row.buildingId === id),
        floors: floors.filter((row) => row.buildingId === id),
      };
    });
    expect(hall.building).toMatchObject({
      code: "F1-F2",
      floorCount: 2,
      layoutPlan: { key: "main-hall", revision: after[0]!.revision },
    });
    expect(hall.floors.map(({ name }) => name)).toEqual(["F1", "F2"]);
    expect(hall.floors[1]!.outline!.length).toBeGreaterThan(4);
    expect(hall.drawing).toHaveLength(1);
    expect(hall.drawing[0]!.areas.length).toBeGreaterThan(50);

    const audits = (await rowsAudited(world)).length;
    expect(await step("main-hall")).toEqual({
      written: true,
      done: true,
      left: 0,
    });
    expect(await rowsOf(world, "storageZones")).toEqual(zones);
    expect((await rowsAudited(world)).length).toBe(audits);

    // A small change in a full warehouse of pallets stays inside the limits.
    for (const zone of zones.filter((z) => z.buildingId === hall.building._id))
      if (!zone.use) await putPallet(world, zone, { c: 0, l: 0 });
    const values = [{ measureId: "strip", value: 0.29 }];
    expect(
      expectAllowed(
        await call(world, plans.setMeasures, {
          warehouseId,
          key: "main-hall",
          requestId: "strip",
          values,
        }),
      ),
    ).toEqual({ written: true, replayed: false });
    const kept = zones.map((zone) => [zone._id, zone.locationId]);
    expect((await applyAll("main-hall")).length).toBeGreaterThan(1);
    expect(
      (await rowsOf(world, "storageZones")).map((z) => [z._id, z.locationId]),
    ).toEqual(kept);
  }, 120_000);

  it("goes on after a stop half way", async () => {
    const { world, plan, step, applyAll } = await localWorld();
    expect(await step("pd")).toEqual({ written: true, done: false, left: 138 });
    expect(await plan("pd")).toMatchObject({ upToDate: false, added: 138 });
    const first = await rowsOf(world, "storageZones");
    await applyAll("pd");
    const all = await rowsOf(world, "storageZones");
    expect(all).toHaveLength(198);
    expect(all.slice(0, 60)).toEqual(first);
    expect(await plan("pd")).toMatchObject({ upToDate: true });
  });

  it("refuses a version nobody looked at, and a plan it does not know", async () => {
    const { step, plan } = await localWorld();
    expect(await step("fg1", { revision: "old" })).toMatchObject({
      written: false,
      error: { code: "PLAN_CHANGED" },
    });
    expect(await step("load-test")).toMatchObject({
      written: false,
      error: { code: "NOT_FOUND" },
    });
    const { revision } = await plan("fg1");
    expect(await step("fg1", { revision })).toMatchObject({ written: true });
  });

  it("applies everything without a browser, as a member", async () => {
    const { world, warehouseId, list } = await localWorld();
    fg1Layout.now = small(3);
    const args = {
      warehouseId,
      clerkUserId: "user_fixture_a",
      clerkOrganizationId: "org_fixture_a",
    };
    type Next = { _handler: (ctx: unknown, args: unknown) => Promise<unknown> };
    const next = (more: object = {}) =>
      world.t.run((ctx) =>
        (plans.applyNextAs as unknown as Next)._handler(ctx, {
          ...args,
          ...more,
        }),
      );
    expect(await next()).toEqual({ key: "main-hall", left: 426 });
    let steps = 1;
    while (await next()) steps++;
    expect(steps).toBe(9 + 1 + 4 + 1 + 3 + 1);
    expect((await list()).every(({ upToDate }) => upToDate)).toBe(true);
    await expect(next({ clerkUserId: "nobody" })).rejects.toThrow();
  }, 60_000);
});

const rowsAudited = (world: ConvexTenantWorld) =>
  world.t.run(async (ctx) =>
    (await ctx.db.query("auditEvents").collect()).filter(
      ({ action }) => action === "storageLayout.plan.apply",
    ),
  );

describe("changing a layout that is in use", () => {
  it("changes a place in place", async () => {
    const { world, plan, applyAll } = await localWorld();
    fg1Layout.now = small(3);
    await applyAll("fg1");
    const was = await placeRows(world, "T-2");
    fg1Layout.now = small(3, { width: 3 });
    expect(await plan("fg1")).toMatchObject({
      upToDate: false,
      changed: 3,
      added: 0,
      removed: 0,
    });
    await applyAll("fg1");
    const now = await placeRows(world, "T-2");
    expect(now.zone).toMatchObject({
      _id: was.zone._id,
      xMm: 3000,
      widthMm: 3000,
      version: 2,
    });
    expect(now.position).toMatchObject({ _id: was.position._id, xMm: 3000 });
    expect(now.location).toEqual(was.location);
  });

  it("archives an empty place and brings the same one back", async () => {
    const { world, plan, applyAll } = await localWorld();
    fg1Layout.now = small(3);
    await applyAll("fg1");
    const was = await placeRows(world, "T-3");
    fg1Layout.now = small(2);
    expect(await plan("fg1")).toMatchObject({ removed: 1, changed: 0 });
    await applyAll("fg1");
    const gone = await placeRows(world, "T-3");
    for (const row of [gone.zone, gone.location, gone.position])
      expect(row.status).toBe("INACTIVE");
    expect(await plan("fg1")).toMatchObject({ upToDate: true });

    fg1Layout.now = small(3);
    expect(await plan("fg1")).toMatchObject({ added: 1 });
    await applyAll("fg1");
    const back = await placeRows(world, "T-3");
    for (const key of ["zone", "location", "position"] as const)
      expect(back[key]).toMatchObject({
        _id: was[key]._id,
        code: "T-3",
        status: "ACTIVE",
      });
    expect(back.zone.qrValue).toBe(was.zone.qrValue);
  });

  it.each(["STORED", "RESERVED"] as const)(
    "refuses to remove a place with a %s pallet, and writes nothing",
    async (status) => {
      const { world, plan, step, applyAll } = await localWorld();
      fg1Layout.now = small(4);
      await applyAll("fg1");
      const { zone } = await placeRows(world, "T-4");
      await putPallet(world, zone, { c: 0, l: 0 }, status);
      // T-1 changes too: it must stay as it is while T-4 blocks the plan.
      fg1Layout.now = small(3, { width: 2.8 });
      const before = await rowsOf(world, "storageZones");
      const blocks = [{ kind: "HOLDS_PALLETS", code: "T-4", pallets: 1 }];
      expect((await plan("fg1")).blocks).toEqual(blocks);
      expect(await step("fg1")).toEqual({
        written: false,
        error: { code: "BLOCKED" },
        blocks,
        blockCount: 1,
      });
      expect(await rowsOf(world, "storageZones")).toEqual(before);
    },
  );

  it("refuses to remove a place with a job ticket in stock", async () => {
    const { world, warehouseId, step, applyAll } = await localWorld();
    fg1Layout.now = small(4);
    await applyAll("fg1");
    const [third, fourth] = [
      await placeRows(world, "T-3"),
      await placeRows(world, "T-4"),
    ];
    await world.t.run(async (ctx) => {
      const { scan } = dashboardRows(ctx, world);
      await scan("JOB-1", "2026-12-01", {
        mapped: true,
        zoneId: fourth.zone._id,
        locationId: fourth.location._id,
      });
      // Shipped, so it no longer counts.
      await scan("JOB-2", "2026-12-01", {
        mapped: true,
        zoneId: third.zone._id,
        shippedAt: 1,
      });
      // From when the place was only registered by name: no zone.
      await ctx.db.patch(third.location._id, { version: 1 });
      await scan("JOB-3", "2026-12-01", {
        mapped: true,
        warehouseId,
        locationId: third.location._id,
      });
    });
    fg1Layout.now = small(2);
    expect(await step("fg1")).toMatchObject({
      written: false,
      blocks: [
        { kind: "HOLDS_TICKETS", code: "T-3", tickets: 1 },
        { kind: "HOLDS_TICKETS", code: "T-4", tickets: 1 },
      ],
    });
    expect((await placeRows(world, "T-4")).zone.status).toBe("ACTIVE");
  });

  it("lets a place shrink while its pallets still fit", async () => {
    const { world, plan, step, applyAll } = await localWorld();
    fg1Layout.now = small(2);
    await applyAll("fg1");
    const { zone } = await placeRows(world, "T-1");
    await putPallet(world, zone, { c: 0, l: 0 });
    await putPallet(world, zone, { c: 0, l: 1 });
    fg1Layout.now = small(2, { width: 2.4 });
    expect((await plan("fg1")).blocks).toEqual([]);
    await applyAll("fg1");

    fg1Layout.now = small(2, { width: 2.4, high: 1 });
    expect(await step("fg1")).toMatchObject({
      written: false,
      blocks: [
        {
          kind: "PALLETS_DO_NOT_FIT",
          code: "T-1",
          pallets: 2,
          reason: { code: "STACKS_TOO_HIGH", high: 2 },
        },
      ],
    });
  });

  it("seats a stack again whose position went away", async () => {
    const { world, applyAll } = await localWorld();
    // Three wide and two deep, then two wide.
    fg1Layout.now = small(1, { width: 3.9 });
    await applyAll("fg1");
    const { zone } = await placeRows(world, "T-1");
    const ids = [
      await putPallet(world, zone, { c: 1, l: 0 }),
      await putPallet(world, zone, { c: 5, l: 0 }),
      await putPallet(world, zone, { c: 5, l: 1 }),
    ];
    fg1Layout.now = small(1, { width: 2.6 });
    await applyAll("fg1");
    const rows = await world.t.run((ctx) =>
      Promise.all(ids.map((id) => ctx.db.get(id))),
    );
    // Its position is one of those the place has now, so nothing else is
    // offered it, and it can be moved away and back. The other one stays.
    expect(rows.map((row) => row && "slot" in row && row.slot)).toEqual([
      { c: 1, l: 0 },
      { c: 3, l: 0 },
      { c: 3, l: 1 },
    ]);
    const across = rows.map((row) => (row && "xMm" in row ? row.xMm : NaN));
    expect(across[2]).toBe(across[1]);
    expect(across[1]! + 1200).toBeLessThanOrEqual(2600);
  });

  it("leaves a stack where it stands when its place gets wider", async () => {
    const { world, warehouseId, applyAll } = await localWorld();
    // Two wide and two deep, then three wide: the back row is counted from 3.
    fg1Layout.now = small(1, { width: 2.6 });
    await applyAll("fg1");
    const { zone } = await placeRows(world, "T-1");
    const old = await putPallet(world, zone, { c: 2, l: 0 });
    fg1Layout.now = small(1, { width: 3.9 });
    await applyAll("fg1");
    const back = await world.t.run((ctx) => ctx.db.get(old));
    expect(back).toMatchObject({ slot: { c: 3, l: 0 }, xMm: 50, yMm: 1300 });

    // One that comes to the front row does not stand in the same box.
    const waiting = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...pallet } = (await ctx.db.get(
        back!.palletId,
      ))!;
      return ctx.db.insert("finishedGoodsPallets", {
        ...pallet,
        code: "P-new",
        status: "AWAITING_PLACEMENT",
      });
    });
    expectAllowed(
      await call(world, handling.putAway, {
        warehouseId,
        requestId: "put-away",
        buildingId: zone.buildingId,
        locationId: zone.locationId,
        palletIds: [waiting],
        how: "PLACE",
        scanned: "MANUAL",
        slots: [{ column: 2, level: 0 }],
      }),
    );
    const boxes = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsPlacements").collect(),
    );
    expect(boxes).toMatchObject([
      { slot: { c: 3, l: 0 }, xMm: 50, yMm: 1300 },
      { slot: { c: 2, l: 0 }, xMm: 2650, yMm: 100 },
    ]);
  });

  it("changes a step's worth of places that are full, within the limits", async () => {
    const { world, applyAll } = await localWorld();
    fg1Layout.now = small(60, { width: 2.6 });
    await applyAll("fg1");
    const zones = await rowsOf(world, "storageZones");
    // Two positions side by side, two deep, two high.
    for (const zone of zones)
      for (let c = 0; c < 4; c++)
        for (const l of [0, 1]) await putPallet(world, zone, { c, l });
    fg1Layout.now = small(60, { width: 3.9 });
    // The step ends early when the pallets are many.
    expect(await applyAll("fg1")).toEqual([45, 30, 15, 0]);
    const placements = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsPlacements").collect(),
    );
    const columns = placements.map((p) => "slot" in p && p.slot?.c);
    expect(new Set(columns)).toEqual(new Set([0, 1, 3, 4]));
    // Limits of that many full places go in parts, and say how many.
    const at = zones.map(({ locationId }) => locationId);
    const save = async (locationIds: readonly Id<"locations">[], n: number) =>
      expectAllowed(
        await call(world, placeSettings.save, {
          warehouseId: zones[0]!.warehouseId,
          buildingId: zones[0]!.buildingId,
          requestId: `limits-${n}`,
          locationIds,
          set: { palletWidthMm: 900, palletDepthMm: 900 },
        }),
      );
    expect(await save(at, 60)).toMatchObject({
      written: false,
      error: { code: "TOO_MANY_PLACES", values: { most: 15 } },
    });
    expect(await save(at.slice(0, 15), 15)).toMatchObject({ written: true });
  }, 60_000);

  it("puts a pallet of the upper shelf on the floor when the shelf goes", async () => {
    const { world, applyAll } = await localWorld();
    fg1Layout.now = small(1, { use: "shelf" });
    await applyAll("fg1");
    const { zone } = await placeRows(world, "T-1");
    const id = await putPallet(world, zone, { c: 0, l: 1 });
    fg1Layout.now = small(1);
    await applyAll("fg1");
    expect(await world.t.run((ctx) => ctx.db.get(id))).toMatchObject({
      slot: { c: 0, l: 0 },
      zMm: 0,
    });
  });

  it("does not remove a floor", async () => {
    const { step, applyAll } = await localWorld();
    fg1Layout.now = (api) => {
      small(2)(api);
      api.floor(2);
    };
    await applyAll("fg1");
    fg1Layout.now = small(2);
    expect(await step("fg1")).toMatchObject({
      written: false,
      blocks: [{ kind: "FLOOR_REMOVED", floor: 2 }],
    });
  });
});

describe("a building from before layouts were code", () => {
  it("keeps the ids, and archives the exact spots of an area", async () => {
    const { world, plan, step, applyAll } = await localWorld();
    fg1Layout.now = small(2);
    const old = await world.t.run(async (ctx) => {
      const { building, zone, stamps } = dashboardRows(ctx, world);
      const floor = await building("FG1", { status: "DRAFT", name: "Hall 1" });
      const first = await zone(floor, "T-1", {
        label: "By the door",
        storageCondition: "Dry",
      });
      const area = await zone(floor, "T-2", { mode: "FLOOR_POSITIONS" });
      const locationId = await ctx.db.insert("locations", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        code: "T-2-P1",
        locationType: "FLOOR_BLOCK",
        status: "ACTIVE",
      });
      const spotId = await ctx.db.insert("storagePositions", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        ...floor,
        zoneId: area.zoneId,
        locationId,
        code: "T-2-P1",
        label: "T-2-P1",
        qrValue: "spot",
        kind: "FLOOR",
        isDefault: false,
        status: "ACTIVE",
        ...stamps,
      });
      return { floor, first, area, spotId, locationId };
    });
    const area = (await placeRowsOf(world, old.area.zoneId))!;
    const placement = await putPallet(world, area, { c: 0, l: 0 });
    // An area with pallets on its exact spots cannot become one place.
    expect(await step("fg1")).toMatchObject({
      written: false,
      blocks: [{ kind: "HOLDS_PALLETS", code: "T-2" }],
    });
    await world.t.run((ctx) => ctx.db.patch(placement, { status: "RELEASED" }));

    expect(await plan("fg1")).toMatchObject({ inApp: false, changed: 2 });
    await applyAll("fg1");
    const first = await placeRows(world, "T-1");
    expect(first.zone).toMatchObject({
      _id: old.first.zoneId,
      label: "By the door",
      storageCondition: "Dry",
      rowName: "T",
    });
    expect(first.location).toMatchObject({
      _id: old.first.locationId,
      ...old.floor,
    });
    expect(first.position).toMatchObject({ kind: "DEFAULT", isDefault: true });
    await world.t.run(async (ctx) => {
      expect(await ctx.db.get(old.floor.buildingId)).toMatchObject({
        name: "Hall 1",
        status: "ACTIVE",
        layoutPlan: { key: "fg1" },
      });
      expect(await ctx.db.get(old.spotId)).toMatchObject({
        status: "INACTIVE",
      });
      expect(await ctx.db.get(old.locationId)).toMatchObject({
        status: "INACTIVE",
      });
    });
    expect((await placeRows(world, "T-2")).zone.mode).toBe("SIMPLE");
    expect(await plan("fg1")).toMatchObject({ upToDate: true });
  });

  it("draws a place that staff registered by name in this building", async () => {
    const { world, warehouseId, applyAll } = await localWorld();
    fg1Layout.now = small(2);
    await applyAll("fg1");
    const { zone } = await placeRows(world, "T-1");
    const locationId = await world.t.run((ctx) =>
      ctx.db.insert("locations", {
        orgId: world.orgA,
        warehouseId,
        code: "T-3",
        label: "ข้างประตู",
        locationType: "NAMED_STORAGE",
        buildingId: zone.buildingId,
        version: 1,
        status: "ACTIVE",
      }),
    );
    fg1Layout.now = small(3);
    await applyAll("fg1");
    const drawn = await placeRows(world, "T-3");
    expect(drawn.location).toMatchObject({
      _id: locationId,
      locationType: "FLOOR_BLOCK",
      floorId: zone.floorId,
      version: 2,
    });
    expect(drawn.zone).toMatchObject({ locationId, label: "ข้างประตู" });
  });
});

const placeRowsOf = (world: ConvexTenantWorld, id: Id<"storageZones">) =>
  world.t.run((ctx) => ctx.db.get(id));

describe("a code that another building already uses", () => {
  it("is reported, and only renamed when asked", async () => {
    const { world, plan, step, applyAll } = await localWorld();
    fg1Layout.now = small(2);
    const other = await world.t.run(async (ctx) => {
      const { building, zone } = dashboardRows(ctx, world);
      const floor = await building("OLD");
      await zone(floor, "OLD-T-2");
      return {
        first: await zone(floor, "T-1", { label: "Old hall, row 1" }),
        second: await zone(floor, "T-2"),
      };
    });
    const held = (await placeRowsOf(world, other.first.zoneId))!;
    const placement = await putPallet(world, held, { c: 0, l: 0 });
    const blocks = [
      { kind: "CODE_USED", code: "T-1", building: "OLD", newCode: "OLD-T-1" },
      { kind: "CODE_USED", code: "T-2", building: "OLD", newCode: "OLD-T-2-2" },
    ];
    expect((await plan("fg1")).blocks).toEqual(blocks);
    expect(await step("fg1")).toMatchObject({ written: false, blocks });
    expect(await rowsOf(world, "storageZones")).toHaveLength(3);

    await applyAll("fg1", { renameOld: true });
    await world.t.run(async (ctx) => {
      expect(await ctx.db.get(other.first.zoneId)).toMatchObject({
        code: "OLD-T-1",
        label: "Old hall, row 1",
        qrValue: held.qrValue,
        buildingId: other.first.buildingId,
        status: "ACTIVE",
      });
      expect(await ctx.db.get(other.first.locationId)).toMatchObject({
        code: "OLD-T-1",
      });
      expect(await ctx.db.get(other.second.zoneId)).toMatchObject({
        code: "OLD-T-2-2",
        label: "OLD-T-2-2",
      });
      // The stock stays on the old place.
      expect(await ctx.db.get(placement)).toMatchObject({
        zoneId: other.first.zoneId,
        locationId: other.first.locationId,
        status: "STORED",
      });
    });
    const fresh = await placeRows(world, "T-1");
    expect(fresh.zone._id).not.toBe(other.first.zoneId);
    expect(await plan("fg1")).toMatchObject({ upToDate: true });
  });
});

describe("sizes measured on site", () => {
  const values = (value: number | null) => [{ measureId: "spot", value }];

  it("redraw the building once they are saved, and can be taken back", async () => {
    const { world, warehouseId, plan, applyAll } = await localWorld();
    fg1Layout.now = small(2);
    const save = async (requestId: string, value: number | null) =>
      expectAllowed(
        await call(world, plans.setMeasures, {
          warehouseId,
          key: "fg1",
          requestId,
          values: values(value),
        }),
      );
    expect(await save("early", 2.5)).toMatchObject({
      error: { code: "NOT_IN_APP" },
    });
    await applyAll("fg1");
    const planned = await plan("fg1");

    // The plan's own value counts as measured once somebody confirms it.
    expect(await save("same", 2.6)).toEqual({ written: true, replayed: false });
    expect(await plan("fg1")).toMatchObject({
      upToDate: true,
      measures: [{ id: "spot", value: 2.6, measured: 2.6 }],
    });

    expect(
      expectAllowed(
        await call(world, plans.tryMeasures, {
          warehouseId,
          key: "fg1",
          values: values(2.5),
        }),
      ),
    ).toMatchObject({
      drawn: true,
      canSave: true,
      changed: 2,
      problems: [],
      // What the map draws while the size is typed.
      layout: {
        floors: [{ n: 1 }],
        places: [
          { code: "T-1", x: 0, w: 2500 },
          { code: "T-2", x: 2500, w: 2500 },
        ],
      },
    });
    expect(await save("less", 2.5)).toMatchObject({ written: true });
    expect(await save("less", 2.5)).toEqual({ written: true, replayed: true });
    const measured = await plan("fg1");
    expect(measured).toMatchObject({ upToDate: false, changed: 2 });
    expect(measured.revision).not.toBe(planned.revision);
    const was = await placeRows(world, "T-2");
    await applyAll("fg1");
    expect((await placeRows(world, "T-2")).zone).toMatchObject({
      _id: was.zone._id,
      xMm: 2500,
      widthMm: 2500,
    });

    expect(await save("back", null)).toMatchObject({ written: true });
    await applyAll("fg1");
    const back = await plan("fg1");
    expect(back).toMatchObject({ upToDate: true, revision: planned.revision });
    expect(back.measures[0]!.measured).toBeUndefined();
  });

  it("are refused when the stock would not fit or nothing can be drawn", async () => {
    const { world, warehouseId, applyAll } = await localWorld();
    fg1Layout.now = (api) => {
      small(2)(api);
      const size = api.measure("rest", "Rest", 8);
      api.row("U-#", { y: 5, depth: 2, width: size }, [api.cells(2), 1.5]);
    };
    await applyAll("fg1");
    const { zone } = await placeRows(world, "T-1");
    // Two wide and two deep; at 1.4 m only the two behind each other are left.
    for (const c of [0, 1, 2]) await putPallet(world, zone, { c, l: 0 });
    const args = (measureId: string, value: number) => ({
      warehouseId,
      key: "fg1",
      values: [{ measureId, value }],
    });
    const tried = async (measureId: string, value: number) =>
      expectAllowed(
        await call(world, plans.tryMeasures, args(measureId, value)),
      );
    const saved = async (measureId: string, value: number) =>
      expectAllowed(
        await call(world, plans.setMeasures, {
          ...args(measureId, value),
          requestId: `${measureId}-${value}`,
        }),
      );
    const blocks = [{ kind: "PALLETS_DO_NOT_FIT", code: "T-1", pallets: 3 }];
    expect(await tried("spot", 1.4)).toMatchObject({ canSave: false, blocks });
    expect(await saved("spot", 1.4)).toMatchObject({
      error: { code: "STOCK_DOES_NOT_FIT" },
      blocks,
    });
    expect(await tried("rest", 1)).toEqual({
      drawn: false,
      code: "CANNOT_DRAW",
    });
    expect(await saved("rest", 1)).toMatchObject({
      error: { code: "CANNOT_DRAW" },
    });
    expect(await saved("rest", Number.NaN)).toMatchObject({
      error: { code: "SIZE_INVALID", field: "rest" },
    });
    expect(await saved("other", 1)).toMatchObject({
      error: { code: "SIZE_UNKNOWN", field: "other" },
    });
    // A row past the wall may be saved, to measure the rest later.
    expect(await tried("spot", 20)).toMatchObject({
      canSave: true,
      problems: [{ kind: "PAST_EDGE", code: "T-2" }],
    });
    expect(
      await world.t.run((ctx) => ctx.db.query("storageMeasurements").collect()),
    ).toEqual([]);
  });
});

describe("who may see and apply layouts", () => {
  it("gives the factory its own, and other organizations nothing", async () => {
    vi.stubEnv("ALLOW_LOCAL_TEST_SEED", "");
    const { world, warehouseId, list } = await localWorld();
    expect(await list()).toEqual([]);
    await world.t.run(async (ctx) => {
      await ctx.db.patch(world.orgB, {
        clerkOrganizationId: FACTORY_SITE.clerkOrganizationId,
      });
      for (const id of [warehouseId, world.warehouses.alphaB])
        await ctx.db.patch(id, { code: FACTORY_SITE.warehouseCode });
    });
    // The same warehouse code in another organization is not the factory.
    expect(await list()).toEqual([]);
    const asFactory = world.t.withIdentity({
      subject: "user_fixture_a",
      org_id: FACTORY_SITE.clerkOrganizationId,
    });
    type Handler = {
      _handler: (ctx: unknown, args: unknown) => Promise<unknown>;
    };
    const factory = expectAllowed(
      await asFactory.run((ctx) =>
        (plans.list as unknown as Handler)._handler(ctx, {
          warehouseId: world.warehouses.alphaB,
        }),
      ),
    ) as unknown as Summary[];
    expect(factory.map(({ key }) => key)).toEqual([
      "main-hall",
      "fg1",
      "pd",
      "sb",
    ]);
  });

  it("refuses a member without the right to change building layouts", async () => {
    const { world, warehouseId } = await localWorld();
    const { clerkUserId } = await seedSecondActorForOrgA(world, "SUPERVISOR");
    const key = "fg1";
    for (const [fn, args] of [
      [plans.list, { warehouseId }],
      [plans.apply, { warehouseId, key }],
      [plans.tryMeasures, { warehouseId, key, values: [] }],
      [plans.setMeasures, { warehouseId, key, requestId: "r", values: [] }],
    ] as const)
      expectDenied(await call(world, fn, args, clerkUserId));
    expect(await rowsOf(world, "storageZones")).toEqual([]);
  });
});
