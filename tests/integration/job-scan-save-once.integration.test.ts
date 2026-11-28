import { makeFunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import * as drafts from "../../convex/finishedGoods/jobScanDrafts";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import {
  callRegistered,
  registeredModules,
} from "../fixtures/convex-registered";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

/**
 * A Job Scan group commits at most once, through the registered functions
 * (argument and return validators run): a restored draft generation saved by
 * a second tab, and an exact retry after the replay window, are definite
 * "already saved" answers that never insert rows.
 */
const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const MODULES = {
  "finishedGoods/jobScans": jobScans,
  "finishedGoods/jobScanDrafts": drafts,
};
type Outcome = {
  ok: boolean;
  value?: { written: boolean; error?: { code: string; requestId?: string } };
};

async function setup() {
  const world = await createConvexTenantWorld(
    registeredModules({
      "finishedGoods/jobScans": () =>
        import("../../convex/finishedGoods/jobScans"),
      "finishedGoods/jobScanDrafts": () =>
        import("../../convex/finishedGoods/jobScanDrafts"),
    }),
  );
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  return world;
}
const call = (
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  identity: Record<string, string> = ADMIN,
) => callRegistered(world, MODULES, fn, args, identity) as Promise<Outcome>;
const rows = (world: ConvexTenantWorld) =>
  world.t.run(async (ctx) => ({
    scans: (await ctx.db.query("finishedGoodsJobScans").collect()).length,
    receipts: (await ctx.db.query("finishedGoodsJobScanReceipts").collect())
      .length,
  }));
const group = (world: ConvexTenantWorld, requestId: string) => ({
  warehouseId: world.warehouses.alphaA,
  requestId,
  locationText: "Dock",
  items: [
    { factoryOrder: "FO-1", productBarcodeText: "SKU", source: "MANUAL" },
  ],
});

describe("a job scan group saves once", () => {
  it("two tabs: a restored draft generation saved under a fresh request ID is already saved", async () => {
    const world = await setup();
    await world.t.run(async (ctx) => {
      const org = await ctx.db.get(world.orgA);
      await ctx.db.patch(world.orgA, {
        settings: { ...org!.settings, jobScanDraftRetentionMinutes: 60 },
      });
    });
    const GEN = "generation-twotab-0001";
    // Tab A creates the draft; tab B restores the same generation and version.
    expect(
      await call(world, drafts.writeJobScanDraft, {
        warehouseId: world.warehouses.alphaA,
        expectedVersion: 0,
        tabId: "tab-a",
        generation: GEN,
        location: JSON.stringify({ text: "Dock" }),
        tickets: [
          {
            key: "t1",
            source: "MANUAL",
            values: { factoryOrder: "FO-1", productBarcodeText: "SKU" },
          },
        ],
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    const fence = (tab: string) => ({
      clearDraftGeneration: GEN,
      clearDraftVersion: 1,
      clearDraftTab: tab,
    });
    // Tab A commits; its response is lost.
    expect(
      await call(world, jobScans.saveJobScans, {
        ...group(world, "save-tab-a"),
        ...fence("tab-a"),
      }),
    ).toMatchObject({ ok: true, value: { written: true } });
    // Tab B submits its restored copy with its own fresh request ID.
    expect(
      await call(world, jobScans.saveJobScans, {
        ...group(world, "save-tab-b"),
        ...fence("tab-b"),
      }),
    ).toMatchObject({
      ok: true,
      value: {
        written: false,
        error: {
          code: "DRAFT_ALREADY_SAVED",
          field: "clearDraftGeneration",
          requestId: "save-tab-a",
        },
      },
    });
    // Even an edited copy of the consumed generation is refused.
    expect(
      await call(world, jobScans.saveJobScans, {
        ...group(world, "save-tab-b-edited"),
        items: [
          { factoryOrder: "FO-2", productBarcodeText: "SKU", source: "MANUAL" },
        ],
        ...fence("tab-b"),
      }),
    ).toMatchObject({ value: { error: { code: "DRAFT_ALREADY_SAVED" } } });
    expect(await rows(world)).toEqual({ scans: 1, receipts: 1 });
    // The consumed generation is retired: never offered or continued again.
    expect(
      await call(world, drafts.readJobScanDraft, {
        warehouseId: world.warehouses.alphaA,
      }),
    ).toMatchObject({ ok: true, value: { enabled: true, draft: null } });
    expect(
      await call(world, drafts.writeJobScanDraft, {
        warehouseId: world.warehouses.alphaA,
        expectedVersion: 1,
        tabId: "tab-b",
        generation: GEN,
        tickets: [],
      }),
    ).toMatchObject({ value: { error: { code: "STALE_REVISION" } } });
  });

  it("an exact retry after the replay window answers the caller's own receipt", async () => {
    const world = await setup();
    const args = group(world, "save-expired");
    expect(await call(world, jobScans.saveJobScans, args)).toMatchObject({
      value: { written: true },
    });
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("idempotencyRecords").collect())
        if (row.requestId === "save-expired")
          await ctx.db.patch(row._id, { expiresAt: 1 });
    });
    expect(await call(world, jobScans.saveJobScans, args)).toMatchObject({
      ok: true,
      value: {
        written: false,
        error: {
          code: "REQUEST_IDENTITY_REUSED",
          field: "requestId",
          requestId: "save-expired",
        },
      },
    });
    expect(await rows(world)).toEqual({ scans: 1, receipts: 1 });
  });

  it("a signed-out save is a definite thrown ANONYMOUS answer that writes nothing", async () => {
    const world = await setup();
    const thrown = await world.t
      .mutation(
        makeFunctionReference<"mutation">(
          "finishedGoods/jobScans:saveJobScans",
        ),
        group(world, "save-anonymous") as never,
      )
      .catch((error: unknown) => error);
    expect(thrown).toMatchObject({ data: { code: "ANONYMOUS" } });
    expect(await rows(world)).toEqual({ scans: 0, receipts: 0 });
  });
});
