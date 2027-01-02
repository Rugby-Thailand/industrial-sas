/** The local stock seed runs every part of the stock against real layouts. */
import { afterEach, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { TableNames } from "../../convex/_generated/dataModel";
import { LOCAL_WAREHOUSE_CODE } from "../../convex/model/storageMap/plans";
import { STOCK_DEMO_CONFIRMATION } from "../../convex/staging/stockDemo";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/_generated/*.{js,ts}",
      "../../convex/staging/*.ts",
      "../../convex/storageLayouts/plans*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);

afterEach(() => vi.unstubAllEnvs());

it("fills the layouts with stock and work in every state", async () => {
  const world = await createConvexTenantWorld(MODULES, {
    transactionLimits: true,
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  await world.t.run((ctx) =>
    ctx.db.patch(warehouseId, { code: LOCAL_WAREHOUSE_CODE }),
  );
  const member = {
    warehouseId,
    clerkUserId: "user_fixture_a",
    clerkOrganizationId: "org_fixture_a",
  };
  const seed = (confirmation = STOCK_DEMO_CONFIRMATION) =>
    world.t.action(internal.staging.stockDemo.seed, {
      ...member,
      confirmation,
    });
  await expect(seed()).rejects.toThrow("disabled");
  vi.stubEnv("ALLOW_LOCAL_TEST_SEED", "true");
  await expect(seed("yes")).rejects.toThrow("disabled");
  vi.stubEnv("CONVEX_CLOUD_URL", "https://shared.convex.cloud");
  await expect(seed()).rejects.toThrow("non-loopback");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3320");

  await world.t.action(internal.storageLayouts.plans.applyAllAs, member);
  const { created, pallets } = await seed();
  expect(created).toBe(true);
  expect(pallets).toBeGreaterThan(300);
  expect(await seed()).toEqual({ created: false, pallets: 0 });

  const states = (table: TableNames) =>
    world.t.run(async (ctx) => {
      const rows = (await ctx.db.query(table).collect()) as {
        status?: string;
      }[];
      const sums: Record<string, number> = {};
      for (const { status = "-" } of rows)
        sums[status] = (sums[status] ?? 0) + 1;
      return sums;
    });
  expect(await states("stockShipments")).toMatchObject({
    PLANNED: 4,
    LOADING: 1,
  });
  expect(await states("stockTransfers")).toEqual({ ON_THE_WAY: 1 });
  expect(await states("stockCounts")).toEqual({ OPEN: 1, REVIEW: 1, DONE: 1 });
  expect(await states("stockProblems")).toEqual({ OPEN: 2 });
  expect(await states("stockKeptApart")).toEqual({ WAITING: 1 });
  expect(await states("stockPackJobs")).toEqual({ OPEN: 13, CLOSED: 2 });
  // Jobs with none, some and all of their pallets, and one tapped by mistake.
  const { jobs, lines } = await world.t.run(async (ctx) => ({
    jobs: await ctx.db.query("stockPackJobs").collect(),
    lines: await ctx.db.query("stockPalletLines").collect(),
  }));
  const packed = jobs.map((job) => job.here / job.ordered);
  expect(packed.filter((part) => part === 0).length).toBeGreaterThan(1);
  expect(packed.filter((part) => part > 0 && part < 1).length).toBeGreaterThan(
    1,
  );
  expect(packed).toContain(1);
  // One undone, three on a truck that left today without a plan, and two of
  // three that left before it: the customer sent the third one back.
  expect(lines.filter(({ here }) => !here)).toHaveLength(6);
  expect(jobs.map(({ missing = 0 }) => missing)).toContain(20);
  // Two jobs of one customer share one pallet.
  const ofJobs = lines.map(({ palletId }) => palletId);
  expect(ofJobs.length - new Set(ofJobs).size).toBe(1);
  // Two jobs are still on paper, with five sheets.
  const sheets = await world.t.run((ctx) =>
    ctx.db.query("finishedGoodsJobScans").collect(),
  );
  expect(new Set(sheets.map(({ factoryOrder }) => factoryOrder)).size).toBe(2);
  expect(sheets.map(({ mapped }) => mapped)).toEqual(Array(5).fill(true));
  const left = await world.t.run((ctx) =>
    ctx.db
      .query("stockShipments")
      .filter((q) =>
        q.and(
          q.eq(q.field("unplanned"), true),
          q.eq(q.field("status"), "SENT"),
        ),
      )
      .collect(),
  );
  expect(left).toHaveLength(2);
  // One customer still has to say what arrived, the other one is not asked.
  const sendings = await world.t.run((ctx) =>
    ctx.db.query("stockDispatches").collect(),
  );
  expect(sendings.filter(({ awaits }) => awaits === "must")).toHaveLength(1);
  expect(sendings.filter(({ arrival }) => arrival)).toHaveLength(1);
  // What is on the road left these days, and not weeks ago.
  const offered = sendings.filter(({ awaits }) => awaits === "skip");
  expect(offered.length).toBeGreaterThan(1);
  for (const { sentAt } of offered)
    expect(sentAt).toBeGreaterThan(Date.now() - 4 * 24 * 60 * 60_000);
}, 180_000);
