import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

let world: ConvexTenantWorld;

beforeEach(async () => {
  world = await createConvexTenantWorld({
    "../convex/finishedGoods/jobScans.ts": () =>
      import("../../convex/finishedGoods/jobScans"),
    "../convex/finishedGoods/jobScanAiRaw.ts": () =>
      import("../../convex/finishedGoods/jobScanAiRaw"),
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
});

const actor = () =>
  world.t.withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" });

const scans = () =>
  world.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect());
const sideRows = () =>
  world.t.run((ctx) => ctx.db.query("finishedGoodsJobScanAiRaw").collect());

/** A scan saved before the side table existed, with `aiRaw` on the scan. */
function legacyScan(
  orgId: Id<"organizations">,
  warehouseId: Id<"warehouses">,
  factoryOrder: string,
  aiRaw?: string,
) {
  return world.t.run((ctx) =>
    ctx.db.insert("finishedGoodsJobScans", {
      orgId,
      warehouseId,
      factoryOrder,
      productBarcodeText: `BOX-${factoryOrder}`,
      source: "AI",
      ...(aiRaw === undefined ? {} : { aiRaw }),
      locationText: "Dock",
      mapped: false,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    }),
  );
}

describe("job scan AI raw text", () => {
  it("saves new scans without aiRaw on the scan and deletes the side row with it", async () => {
    const warehouseId = world.warehouses.alphaA;
    const saved = await actor().mutation(
      api.finishedGoods.jobScans.saveJobScans,
      {
        warehouseId,
        requestId: "save-raw",
        locationText: "Shelf A",
        items: [
          {
            factoryOrder: "FO1",
            productBarcodeText: "BOX1",
            source: "MANUAL",
            aiRaw: '{"factory_order":"FO1"}',
          },
          { factoryOrder: "FO2", productBarcodeText: "BOX2", source: "MANUAL" },
        ],
      },
    );
    expect(saved).toMatchObject({ ok: true, value: { written: true } });
    const rows = await scans();
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.aiRaw === undefined)).toBe(true);
    const first = rows.find((row) => row.factoryOrder === "FO1")!;
    expect(await sideRows()).toEqual([
      expect.objectContaining({
        orgId: world.orgA,
        jobScanId: first._id,
        aiRaw: '{"factory_order":"FO1"}',
      }),
    ]);

    const deleted = await actor().mutation(
      api.finishedGoods.jobScans.deleteJobScans,
      {
        warehouseId,
        requestId: "delete-raw",
        ids: rows.map((row) => row._id),
        expectedVersions: rows.map((row) => ({ id: row._id, version: 1 })),
      },
    );
    expect(deleted).toMatchObject({ ok: true, value: { written: true } });
    expect(await sideRows()).toEqual([]);
  });

  it("moves legacy aiRaw in bounded, idempotent pages and keeps each row in its tenant", async () => {
    const a1 = await legacyScan(
      world.orgA,
      world.warehouses.alphaA,
      "FO-A1",
      "raw-a1",
    );
    const a2 = await legacyScan(
      world.orgA,
      world.warehouses.bravoA,
      "FO-A2",
      "raw-a2",
    );
    await legacyScan(world.orgA, world.warehouses.alphaA, "FO-A3");
    const b1 = await legacyScan(
      world.orgB,
      world.warehouses.alphaB,
      "FO-B1",
      "raw-b1",
    );
    // A partial earlier run already wrote this row but did not clear the scan.
    await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScanAiRaw", {
        orgId: world.orgA,
        jobScanId: a1,
        aiRaw: "raw-a1",
      }),
    );

    const migrate = internal.finishedGoods.jobScanAiRaw.migrateLegacyAiRaw;
    await expect(world.t.mutation(migrate, { batchSize: 101 })).rejects.toThrow(
      /batchSize/,
    );
    let page = await world.t.mutation(migrate, { batchSize: 2 });
    expect(page).toMatchObject({ scanned: 2, isDone: false });
    let moved = page.moved;
    while (!page.isDone) {
      page = await world.t.mutation(migrate, {
        batchSize: 2,
        cursor: page.continueCursor,
      });
      expect(page.scanned).toBeLessThanOrEqual(2);
      moved += page.moved;
    }
    expect(moved).toBe(3);
    expect((await scans()).every((row) => row.aiRaw === undefined)).toBe(true);
    const rows = await sideRows();
    expect(
      rows
        .map(({ orgId, jobScanId, aiRaw }) => ({ orgId, jobScanId, aiRaw }))
        .sort((x, y) => x.aiRaw.localeCompare(y.aiRaw)),
    ).toEqual([
      { orgId: world.orgA, jobScanId: a1, aiRaw: "raw-a1" },
      { orgId: world.orgA, jobScanId: a2, aiRaw: "raw-a2" },
      { orgId: world.orgB, jobScanId: b1, aiRaw: "raw-b1" },
    ]);

    const again = await world.t.mutation(migrate, {});
    expect(again).toMatchObject({ moved: 0, isDone: true });
    expect(await sideRows()).toHaveLength(3);
  });

  it("chains pages to the end when asked", async () => {
    vi.useFakeTimers();
    for (let i = 0; i < 5; i++)
      await legacyScan(
        world.orgA,
        world.warehouses.alphaA,
        `FO-C${i}`,
        `raw-${i}`,
      );
    await world.t.mutation(
      internal.finishedGoods.jobScanAiRaw.migrateLegacyAiRaw,
      { batchSize: 2, chain: true },
    );
    await world.t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();
    expect((await scans()).every((row) => row.aiRaw === undefined)).toBe(true);
    expect(await sideRows()).toHaveLength(5);
  });
});
