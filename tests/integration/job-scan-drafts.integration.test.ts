import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import * as drafts from "../../convex/finishedGoods/jobScanDrafts";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as retention from "../../convex/operations/temporaryRetention";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

type Runtime = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
async function call(world: ConvexTenantWorld, fn: unknown, args: unknown) {
  return (await world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as Runtime)._handler(ctx as GenericMutationCtx<DataModel>, args),
    )) as Record<string, unknown>;
}
async function internal(world: ConvexTenantWorld, fn: unknown, args: unknown) {
  return world.t.run((ctx) =>
    (fn as Runtime)._handler(ctx as GenericMutationCtx<DataModel>, args),
  );
}
const value = (result: Record<string, unknown>) => {
  expect(result["ok"], JSON.stringify(result)).toBe(true);
  return result["value"] as Record<string, unknown>;
};
const ticket = {
  key: "ticket-1",
  source: "AI" as const,
  values: { factoryOrder: "FO1", productBarcodeText: "SKU", customer: "Acme" },
  needsPhoto: true as const,
};

async function setup() {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  return { ...world, warehouseId: world.warehouses.alphaA };
}
const read = async (
  world: Awaited<ReturnType<typeof setup>>,
  warehouseId = world.warehouseId,
) => value(await call(world, drafts.readJobScanDraft, { warehouseId }));
const GEN = "generation-0000-aaaa";
const write = (
  world: Awaited<ReturnType<typeof setup>>,
  expectedVersion: number,
  tickets: unknown[] = [ticket],
  tabId?: string,
  generation: string | null = GEN,
) =>
  call(world, drafts.writeJobScanDraft, {
    warehouseId: world.warehouseId,
    expectedVersion,
    ...(tabId ? { tabId } : {}),
    ...(generation ? { generation } : {}),
    location: JSON.stringify({ text: "Dock" }),
    tickets,
  }).then(value);

describe("resumable job scan drafts", () => {
  it("stay disabled until an approved tenant retention is configured", async () => {
    const world = await setup();
    expect(await read(world)).toEqual({ enabled: false });
    expect(await write(world, 0)).toMatchObject({
      written: false,
      error: { code: "DRAFTS_DISABLED" },
    });
    await expect(
      internal(world, drafts.setJobScanDraftRetention, {
        orgId: world.orgA,
        minutes: 1,
      }),
    ).rejects.toThrow("approved bounds");
    expect(await read(world)).toEqual({ enabled: false });
  });

  it("are scoped to the actor and warehouse, versioned across tabs, expire and are cleared by the save", async () => {
    const world = await setup();
    await internal(world, drafts.setJobScanDraftRetention, {
      orgId: world.orgA,
      minutes: 60,
    });
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    expect(await write(world, 0)).toMatchObject({ written: true });
    // A second tab that read before the first write cannot overwrite it.
    expect(await write(world, 0)).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(
      await write(world, 1, [{ ...ticket, values: { factoryOrder: "FO2" } }]),
    ).toMatchObject({
      written: true,
    });
    const current = (await read(world))["draft"] as Record<string, unknown>;
    expect(current).toMatchObject({
      version: 2,
      tickets: [
        { key: "ticket-1", values: { factoryOrder: "FO2" }, needsPhoto: true },
      ],
    });
    // Text only: unknown fields (e.g. photo URLs or AI output) are refused.
    for (const bad of [
      [{ ...ticket, values: { imageUrl: "https://x" } }],
      [{ ...ticket, values: { aiRaw: "{}" } }],
      Array.from({ length: 51 }, (_, n) => ({ ...ticket, key: `k${n}` })),
    ])
      expect(await write(world, 2, bad)).toMatchObject({ written: false });
    // Warehouses outside the actor's scope are refused before any read.
    await expect(read(world, world.warehouses.bravoA)).rejects.toMatchObject({
      data: { code: "WAREHOUSE_OUT_OF_SCOPE" },
    });
    // Another actor's draft in this warehouse is never read.
    await world.t.run(async (ctx) => {
      const other = await ctx.db.insert("users", {
        clerkUserId: "user_fixture_other",
        displayName: "Other",
        status: "ACTIVE",
      });
      const row = (await ctx.db.query("jobScanDrafts").collect())[0]!;
      await ctx.db.patch(row._id, { actorUserId: other });
    });
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    await world.t.run(async (ctx) => {
      const row = (await ctx.db.query("jobScanDrafts").collect())[0]!;
      await ctx.db.patch(row._id, { actorUserId: world.userA, expiresAt: 1 });
    });
    // Expired drafts read as absent and are swept by temporary retention.
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    expect(
      await internal(world, retention.sweep, {
        orgId: world.orgA,
        table: "jobScanDrafts",
        cutoff: Date.now(),
        limit: 10,
        dryRun: false,
      }),
    ).toMatchObject({ deleted: 1 });
    expect(await write(world, 0)).toMatchObject({ written: true });
    // The save removes the draft atomically; a replay never recreates it.
    const args = {
      warehouseId: world.warehouseId,
      requestId: "save-with-draft",
      locationText: "Dock",
      items: [
        { factoryOrder: "FO1", productBarcodeText: "SKU", source: "MANUAL" },
      ],
      clearDraftVersion: 1,
      clearDraftGeneration: GEN,
    };
    expect(value(await call(world, jobScans.saveJobScans, args))).toMatchObject(
      {
        written: true,
      },
    );
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    expect(value(await call(world, jobScans.saveJobScans, args))).toMatchObject(
      {
        replayed: true,
      },
    );
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    // Disabling retention disables reads and writes again.
    await internal(world, drafts.setJobScanDraftRetention, {
      orgId: world.orgA,
    });
    expect(await read(world)).toEqual({ enabled: false });
    const org = await world.t.run((ctx) =>
      ctx.db.get(world.orgA as Id<"organizations">),
    );
    expect(org?.settings).not.toHaveProperty("jobScanDraftRetentionMinutes");
  });

  it("two tabs: a save consumes its generation; discard deletes only the revision a tab observed or wrote itself", async () => {
    const world = await setup();
    await internal(world, drafts.setJobScanDraftRetention, {
      orgId: world.orgA,
      minutes: 60,
    });
    const discard = (
      generation: string | undefined,
      expectedVersion: number,
      tabId?: string,
    ) =>
      call(world, drafts.discardJobScanDraftAt, {
        warehouseId: world.warehouseId,
        expectedVersion,
        ...(generation ? { generation } : {}),
        ...(tabId ? { tabId } : {}),
      }).then(value);
    const save = (
      requestId: string,
      fence: {
        clearDraftGeneration?: string;
        clearDraftVersion: number;
        clearDraftTab?: string;
      },
    ) =>
      call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId,
        locationText: "Dock",
        items: [
          {
            factoryOrder: requestId,
            productBarcodeText: "SKU",
            source: "MANUAL",
          },
        ],
        ...fence,
      }).then(value);
    const draft = async () =>
      (await read(world))["draft"] as Record<string, unknown> | null;
    const GEN_A = "generation-aaaa-0001";
    const GEN_B = "generation-bbbb-0002";
    // Tab A creates generation A; tab B restores it (same generation) and
    // writes v2. A's stale fences keep B's revision.
    expect(await write(world, 0, [ticket], "tab-a", GEN_A)).toMatchObject({
      written: true,
    });
    expect(
      await write(world, 1, [{ ...ticket, key: "b" }], "tab-b", GEN_A),
    ).toMatchObject({ written: true });
    expect(await discard(GEN_A, 1, "tab-a")).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(
      await save("FO-A", {
        clearDraftGeneration: GEN_A,
        clearDraftVersion: 1,
        clearDraftTab: "tab-a",
      }),
    ).toMatchObject({ written: true });
    // The save consumed generation A: B's advanced revision is retired with
    // it, B cannot continue it, and B's save of the same group is already
    // saved under A's receipt.
    expect(await draft()).toBeNull();
    expect(await write(world, 2, [ticket], "tab-b", GEN_A)).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(
      await save("FO-B", {
        clearDraftGeneration: GEN_A,
        clearDraftVersion: 2,
        clearDraftTab: "tab-b",
      }),
    ).toMatchObject({
      written: false,
      error: { code: "DRAFT_ALREADY_SAVED", requestId: "FO-A" },
    });
    expect(await draft()).toBeNull();

    // Delete and recreate: versions restart at 1 under a new generation, and
    // the old generation's version 1 (or the old tab) never clears it.
    const GEN_A2 = "generation-aaaa-0011";
    expect(await write(world, 0, [ticket], "tab-a", GEN_A2)).toMatchObject({
      written: true,
    });
    expect(await discard(GEN_A2, 1, "tab-a")).toMatchObject({ written: true });
    expect(
      await write(world, 0, [{ ...ticket, key: "new" }], "tab-b", GEN_B),
    ).toMatchObject({ written: true });
    expect(await draft()).toMatchObject({ version: 1, generation: GEN_B });
    expect(await discard(GEN_A2, 1, "tab-a")).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(await discard(GEN_A2, 1, "tab-b")).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(
      await save("FO-OLD", {
        clearDraftGeneration: GEN_A2,
        clearDraftVersion: 1,
        clearDraftTab: "tab-a",
      }),
    ).toMatchObject({ written: true });
    expect(await draft()).toMatchObject({
      version: 1,
      generation: GEN_B,
      tickets: [{ key: "new" }],
    });

    // Unfenced or older arguments fail closed: nothing is written or deleted.
    expect(await write(world, 1, [ticket], "tab-b", null)).toMatchObject({
      error: { code: "FIELD_INVALID", field: "generation" },
    });
    expect(await discard(undefined, 1, "tab-b")).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(
      await save("FO-NOGEN", { clearDraftVersion: 1, clearDraftTab: "tab-b" }),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, jobScans.saveJobScans, {
          warehouseId: world.warehouseId,
          requestId: "legacy-flag",
          locationText: "Dock",
          items: [
            {
              factoryOrder: "FO-L",
              productBarcodeText: "SKU",
              source: "MANUAL",
            },
          ],
          clearDraft: true,
        }),
      ),
    ).toMatchObject({ written: true });
    expect(
      value(
        await call(world, drafts.discardJobScanDraft, {
          warehouseId: world.warehouseId,
          expectedVersion: 1,
        }),
      ),
    ).toBeNull();
    expect(await draft()).toMatchObject({ version: 1, generation: GEN_B });

    // A tab's first write still in flight when it saves: its mutations apply
    // in order, so the save's generation + tab fence clears that first write.
    expect(await discard(GEN_B, 1)).toMatchObject({ written: true });
    expect(
      await write(world, 0, [ticket], "tab-a", "generation-cccc-0003"),
    ).toMatchObject({ written: true });
    expect(
      await save("FO-FIRST", {
        clearDraftGeneration: "generation-cccc-0003",
        clearDraftVersion: 0,
        clearDraftTab: "tab-a",
      }),
    ).toMatchObject({ written: true });
    expect(await draft()).toBeNull();
    // Discarding an absent draft is a confirmed no-op.
    expect(await discard(GEN_B, 3, "tab-a")).toMatchObject({ written: true });
  });

  it("a pinned save retry replays without duplicate rows while the draft revision moved on", async () => {
    const world = await setup();
    await internal(world, drafts.setJobScanDraftRetention, {
      orgId: world.orgA,
      minutes: 60,
    });
    const GEN = "generation-pinned-0001";
    const save = {
      warehouseId: world.warehouseId,
      requestId: "save-pinned",
      locationText: "Dock",
      items: [
        { factoryOrder: "FO-PIN", productBarcodeText: "SKU", source: "MANUAL" },
      ],
      clearDraftGeneration: GEN,
      clearDraftVersion: 0,
      clearDraftTab: "tab-a",
    };
    // First draft write and the save both commit; the save's response is lost.
    expect(await write(world, 0, [ticket], "tab-a", GEN)).toMatchObject({
      written: true,
    });
    expect(value(await call(world, jobScans.saveJobScans, save))).toMatchObject(
      { written: true },
    );
    // The same pinned command replays: no second row or receipt.
    expect(value(await call(world, jobScans.saveJobScans, save))).toMatchObject(
      { replayed: true },
    );
    // A command rebuilt from the advanced revision under the same request ID
    // is refused rather than inserting a duplicate.
    expect(
      value(
        await call(world, jobScans.saveJobScans, {
          ...save,
          clearDraftVersion: 1,
        }),
      ),
    ).toMatchObject({
      written: false,
      error: { code: "REQUEST_ARGUMENT_CONFLICT" },
    });
    const counts = await world.t.run(async (ctx) => ({
      rows: (await ctx.db.query("finishedGoodsJobScans").collect()).filter(
        (row) => row.factoryOrder === "FO-PIN",
      ).length,
      receipts: (await ctx.db.query("finishedGoodsJobScanReceipts").collect())
        .length,
    }));
    expect(counts).toEqual({ rows: 1, receipts: 1 });
    expect(await read(world)).toEqual({ enabled: true, draft: null });
  });

  it("never resurrects a discarded or saved generation, and hides legacy rows without one", async () => {
    const world = await setup();
    await internal(world, drafts.setJobScanDraftRetention, {
      orgId: world.orgA,
      minutes: 60,
    });
    const G = "generation-tomb-00001";
    expect(await write(world, 0, [ticket], "tab-a", G)).toMatchObject({
      written: true,
    });
    expect(
      value(
        await call(world, drafts.discardJobScanDraftAt, {
          warehouseId: world.warehouseId,
          generation: G,
          expectedVersion: 1,
          tabId: "tab-a",
        }),
      ),
    ).toMatchObject({ written: true });
    // A late (or replayed) initial write of the discarded group is refused.
    expect(await write(world, 0, [ticket], "tab-a", G)).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    // The tombstone keeps no ticket text.
    const tomb = await world.t.run(
      async (ctx) => (await ctx.db.query("jobScanDrafts").collect())[0]!,
    );
    expect(tomb).toMatchObject({
      retired: true,
      tickets: [],
      retiredGenerations: [G],
    });
    expect(tomb).not.toHaveProperty("location");
    // A new generation starts fresh over the tombstone and still remembers it.
    const H = "generation-tomb-00002";
    expect(await write(world, 0, [ticket], "tab-b", H)).toMatchObject({
      written: true,
    });
    expect(await write(world, 1, [ticket], "tab-b", H)).toMatchObject({
      written: true,
    });
    expect(
      (
        await world.t.run(
          async (ctx) => (await ctx.db.query("jobScanDrafts").collect())[0]!,
        )
      ).retiredGenerations,
    ).toEqual([G]);
    // A saved generation is retired the same way.
    expect(
      value(
        await call(world, jobScans.saveJobScans, {
          warehouseId: world.warehouseId,
          requestId: "save-tomb",
          locationText: "Dock",
          items: [
            {
              factoryOrder: "FO-T",
              productBarcodeText: "SKU",
              source: "MANUAL",
            },
          ],
          clearDraftGeneration: H,
          clearDraftVersion: 2,
          clearDraftTab: "tab-b",
        }),
      ),
    ).toMatchObject({ written: true });
    expect(await write(world, 0, [ticket], "tab-b", H)).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    // A legacy row without a generation is never offered or updated.
    await world.t.run(async (ctx) => {
      const row = (await ctx.db.query("jobScanDrafts").collect())[0]!;
      await ctx.db.replace(row._id, {
        orgId: row.orgId,
        warehouseId: row.warehouseId,
        actorUserId: row.actorUserId,
        version: 4,
        draftFormat: 1,
        tickets: [ticket],
        updatedAt: 1,
        expiresAt: Date.now() + 60_000,
      });
    });
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    expect(
      await write(world, 4, [ticket], "tab-b", "generation-legacy-001"),
    ).toMatchObject({ error: { code: "STALE_REVISION" } });
    expect(
      await write(world, 0, [ticket], "tab-b", "generation-fresh-0001"),
    ).toMatchObject({ written: true });
  });
});
