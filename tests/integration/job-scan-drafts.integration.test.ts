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
const write = (
  world: Awaited<ReturnType<typeof setup>>,
  expectedVersion: number,
  tickets: unknown[] = [ticket],
  tabId?: string,
) =>
  call(world, drafts.writeJobScanDraft, {
    warehouseId: world.warehouseId,
    expectedVersion,
    ...(tabId ? { tabId } : {}),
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

  it("two tabs: deletes only the revision a tab observed or wrote itself, never another tab's", async () => {
    const world = await setup();
    await internal(world, drafts.setJobScanDraftRetention, {
      orgId: world.orgA,
      minutes: 60,
    });
    const discard = (expectedVersion: number, tabId?: string) =>
      call(world, drafts.discardJobScanDraftAt, {
        warehouseId: world.warehouseId,
        expectedVersion,
        ...(tabId ? { tabId } : {}),
      }).then(value);
    const save = (
      requestId: string,
      clearDraftVersion: number,
      clearDraftTab: string,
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
        clearDraftVersion,
        clearDraftTab,
      }).then(value);
    // Tab A writes v1; tab B restores v1 and writes v2.
    expect(await write(world, 0, [ticket], "tab-a")).toMatchObject({
      written: true,
    });
    expect(
      await write(world, 1, [{ ...ticket, key: "b" }], "tab-b"),
    ).toMatchObject({ written: true });
    // Tab A's stale discard and save-clear leave tab B's revision.
    expect(await discard(1, "tab-a")).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    expect(await save("FO-A", 1, "tab-a")).toMatchObject({ written: true });
    expect((await read(world))["draft"]).toMatchObject({
      version: 2,
      tickets: [{ key: "b" }],
    });
    // An unseen version is never deleted, even without a tab token.
    expect(await discard(5)).toMatchObject({
      error: { code: "STALE_REVISION" },
    });
    // Tab B's own revision clears with its save, at its version.
    expect(await save("FO-B", 2, "tab-b")).toMatchObject({ written: true });
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    // A tab's own pending autosave may land before its save: still cleared.
    expect(await write(world, 0, [ticket], "tab-a")).toMatchObject({
      written: true,
    });
    expect(await write(world, 1, [ticket], "tab-a")).toMatchObject({
      written: true,
    });
    expect(await save("FO-A2", 1, "tab-a")).toMatchObject({ written: true });
    expect(await read(world)).toEqual({ enabled: true, draft: null });
    // Discarding an already-absent draft is a confirmed no-op.
    expect(await discard(3, "tab-a")).toMatchObject({ written: true });
    // The superseded unfenced clearDraft flag deletes nothing.
    expect(await write(world, 0, [ticket], "tab-c")).toMatchObject({
      written: true,
    });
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
    expect((await read(world))["draft"]).toMatchObject({ version: 1 });
  });
});
