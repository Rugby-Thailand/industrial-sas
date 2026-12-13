import { expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { api, internal } from "../../convex/_generated/api";
import { seedSecondActorForOrgA } from "../fixtures/convex-tenant-world";
import {
  PUBLIC_API_ACTOR,
  PUBLIC_API_FOREIGN_ACTOR,
  createPublicApiWorld,
} from "../fixtures/public-api-examples";
const modules = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/model/**",
      "!../../convex/**/*.test.ts",
      "!../../convex/schema.ts",
      "!../../convex/auth.config.ts",
      "!../../convex/convex.config.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);
const item = {
  factoryOrder: "FO12345678",
  productBarcodeText: "SKU-1",
  source: "MANUAL" as const,
};
type World = Awaited<ReturnType<typeof createPublicApiWorld>>;

it("refuses an arbitrary URL at the registered save boundary without writing a scan", async () => {
  const w = await createPublicApiWorld(modules);
  const result = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.saveJobScans, {
      warehouseId: w.warehouses.alphaA,
      requestId: "url-injection",
      locationText: "Dock",
      items: [{ ...item, imageUrl: "https://foreign.example/f/foreign-file" }],
    });
  expect(result).toMatchObject({
    value: { written: false, error: { code: "ATTACHMENT_INVALID" } },
  });
  expect(
    await w.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toEqual([]);
});

/** What the browser's POST to the upload URL stores. */
function storeFile(
  w: World,
  { contentType = "image/webp", size = 123 } = {},
): Promise<Id<"_storage">> {
  return w.t.run(async (ctx) => {
    const id = await ctx.storage.store(new Blob([new Uint8Array(size)]));
    // convex-test does not record the upload's Content-Type header, and the
    // typed writer refuses system tables, so set it on the fake row directly.
    const writer = ctx.db as unknown as {
      patch: (id: string, fields: { contentType: string }) => Promise<void>;
    };
    await writer.patch(id, { contentType });
    return id;
  });
}
const fileExists = (w: World, id: Id<"_storage">) =>
  w.t.run(async (ctx) => (await ctx.db.system.get(id)) !== null);
async function begin(w: World, identity = PUBLIC_API_ACTOR) {
  const intent = await w.t
    .withIdentity(identity)
    .mutation(api.finishedGoods.attachments.beginUpload, {
      warehouseId: w.warehouses.alphaA,
    });
  if (!intent.ok || intent.value.status !== "pending")
    throw new Error("intent refused");
  return intent.value;
}
async function uploaded(w: World) {
  const { assetId } = await begin(w);
  const storageId = await storeFile(w);
  const finished = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.finishUpload, {
      warehouseId: w.warehouses.alphaA,
      assetId,
      storageId,
    });
  if (!finished.ok || !finished.value || "status" in finished.value)
    throw new Error("upload refused");
  return { assetId, storageId, url: finished.value.url };
}
const cleanup = (w: World) =>
  w.t.mutation(internal.finishedGoods.attachments.cleanupExpired, {
    orgId: w.orgA,
  });

it("opens an intent with a Convex upload URL and binds the stored photo idempotently", async () => {
  const w = await createPublicApiWorld(modules);
  const intent = await begin(w);
  expect(intent).toMatchObject({ method: "POST" });
  const { assetId, uploadUrl } = intent;
  expect(uploadUrl).toMatch(/^https:\/\//);
  const storageId = await storeFile(w);
  const args = { warehouseId: w.warehouses.alphaA, assetId, storageId };
  const actor = w.t.withIdentity(PUBLIC_API_ACTOR);
  const first = await actor.mutation(
    api.finishedGoods.attachments.finishUpload,
    args,
  );
  expect(first).toMatchObject({
    ok: true,
    value: { assetId, url: expect.stringMatching(/^https:\/\//) },
  });
  // A retry after a lost answer receives the same attachment.
  expect(
    await actor.mutation(api.finishedGoods.attachments.finishUpload, args),
  ).toEqual({ ...first, requestId: expect.any(String) });
  expect(await w.t.run((ctx) => ctx.db.get(assetId))).toMatchObject({
    state: "READY",
    storageId,
    size: 123,
    mimeType: "image/webp",
  });
  // A different file cannot replace the bound one.
  expect(
    await actor.mutation(api.finishedGoods.attachments.finishUpload, {
      ...args,
      storageId: await storeFile(w),
    }),
  ).toMatchObject({ ok: true, value: null });
});

it("refuses a second claim across organizations and preserves the referenced file", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId } = await begin(w);
  const foreign = w.t.withIdentity(PUBLIC_API_FOREIGN_ACTOR);
  const warehouseId = w.warehouses.alphaB;
  const second = await foreign.mutation(
    api.finishedGoods.attachments.beginUpload,
    { warehouseId },
  );
  if (!second.ok || second.value.status !== "pending")
    throw new Error("second intent refused");
  const secondId = second.value.assetId;
  const storageId = await storeFile(w);
  await expect(
    w.t
      .withIdentity(PUBLIC_API_ACTOR)
      .mutation(api.finishedGoods.attachments.finishUpload, {
        warehouseId: w.warehouses.alphaA,
        assetId,
        storageId,
      }),
  ).resolves.toMatchObject({ ok: true, value: { assetId } });
  await expect(
    foreign.mutation(api.finishedGoods.attachments.finishUpload, {
      warehouseId,
      assetId: secondId,
      storageId,
    }),
  ).resolves.toMatchObject({ ok: true, value: null });
  expect(await w.t.run((ctx) => ctx.db.get(secondId))).toMatchObject({
    state: "PENDING",
  });
  expect(await fileExists(w, storageId)).toBe(true);
});

it("binds only the uploader's own intent and only a file stored after it opened", async () => {
  const w = await createPublicApiWorld(modules);
  const earlier = await storeFile(w);
  const { assetId } = await begin(w);
  const actor = w.t.withIdentity(PUBLIC_API_ACTOR);
  const warehouseId = w.warehouses.alphaA;
  expect(
    await actor.mutation(api.finishedGoods.attachments.finishUpload, {
      warehouseId,
      assetId,
      storageId: earlier,
    }),
  ).toMatchObject({ ok: true, value: null });
  expect(await fileExists(w, earlier)).toBe(true);
  const other = await seedSecondActorForOrgA(w, "ORG_ADMIN");
  const storageId = await storeFile(w);
  expect(
    await w.t
      .withIdentity({ ...PUBLIC_API_ACTOR, subject: other.clerkUserId })
      .mutation(api.finishedGoods.attachments.finishUpload, {
        warehouseId,
        assetId,
        storageId,
      }),
  ).toMatchObject({ ok: true, value: null });
  await expect(
    w.t
      .withIdentity(PUBLIC_API_FOREIGN_ACTOR)
      .mutation(api.finishedGoods.attachments.finishUpload, {
        warehouseId: w.warehouses.alphaB,
        assetId,
        storageId,
      }),
  ).resolves.toMatchObject({ ok: true, value: null });
  expect(await w.t.run((ctx) => ctx.db.get(assetId))).toMatchObject({
    state: "PENDING",
  });
});

it.each([{ contentType: "image/svg+xml" }, { size: 16 * 1024 * 1024 + 1 }])(
  "deletes an unusable stored file %j instead of attaching it",
  async (invalid) => {
    const w = await createPublicApiWorld(modules);
    const { assetId } = await begin(w);
    const storageId = await storeFile(w, invalid);
    expect(
      await w.t
        .withIdentity(PUBLIC_API_ACTOR)
        .mutation(api.finishedGoods.attachments.finishUpload, {
          warehouseId: w.warehouses.alphaA,
          assetId,
          storageId,
        }),
    ).toMatchObject({ ok: true, value: null });
    expect(await fileExists(w, storageId)).toBe(false);
    expect(await w.t.run((ctx) => ctx.db.get(assetId))).toMatchObject({
      state: "PENDING",
    });
  },
);

it("refuses a cross-org attachment, attaches only once in its warehouse and preserves it on correction", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  const save = (
    identity: typeof PUBLIC_API_ACTOR,
    warehouseId: typeof w.warehouses.alphaA,
    requestId: string,
  ) =>
    w.t
      .withIdentity(identity)
      .mutation(api.finishedGoods.jobScans.saveJobScans, {
        warehouseId,
        requestId,
        locationText: "Dock",
        items: [{ ...item, imageAssetId: receipt.assetId }],
      });
  const foreign = await save(
    PUBLIC_API_FOREIGN_ACTOR,
    w.warehouses.alphaB,
    "foreign",
  );
  expect(foreign).toMatchObject({
    value: { written: false, error: { code: "ATTACHMENT_INVALID" } },
  });
  await w.t.run(async (ctx) => {
    const membership = await ctx.db
      .query("memberships")
      .filter((q) =>
        q.and(q.eq(q.field("orgId"), w.orgA), q.eq(q.field("userId"), w.userA)),
      )
      .unique();
    if (!membership) throw new Error("membership missing");
    await ctx.db.insert("membershipWarehouses", {
      orgId: w.orgA,
      membershipId: membership._id,
      warehouseId: w.warehouses.bravoA,
    });
  });
  expect(
    await save(PUBLIC_API_ACTOR, w.warehouses.bravoA, "other-warehouse"),
  ).toMatchObject({
    value: { written: false, error: { code: "ATTACHMENT_INVALID" } },
  });
  const saved = await save(PUBLIC_API_ACTOR, w.warehouses.alphaA, "owned");
  expect(saved).toMatchObject({ value: { written: true } });
  expect(
    await save(PUBLIC_API_ACTOR, w.warehouses.alphaA, "owned"),
  ).toMatchObject({ value: { written: true, replayed: true } });
  expect(
    await save(PUBLIC_API_ACTOR, w.warehouses.alphaA, "duplicate"),
  ).toMatchObject({
    value: { written: false, error: { code: "ATTACHMENT_INVALID" } },
  });
  const scan = await w.t.run((ctx) =>
    ctx.db.query("finishedGoodsJobScans").unique(),
  );
  expect(scan).toMatchObject({
    imageAssetId: receipt.assetId,
    imageUrl: receipt.url,
  });
  const read = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .query(api.finishedGoods.jobScans.listJobScans, {
      warehouseId: w.warehouses.alphaA,
      filter: "ALL",
    });
  expect(read).toMatchObject({
    value: {
      items: [
        expect.objectContaining({ id: scan!._id, imageUrl: receipt.url }),
      ],
    },
  });
  const foreignRead = await w.t
    .withIdentity(PUBLIC_API_FOREIGN_ACTOR)
    .query(api.finishedGoods.jobScans.listJobScans, {
      warehouseId: w.warehouses.alphaB,
      filter: "ALL",
    });
  expect(foreignRead).toMatchObject({ value: { items: [] } });
  await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.updateJobScan, {
      warehouseId: w.warehouses.alphaA,
      jobScanId: scan!._id,
      requestId: "correct",
      expectedVersion: 1,
      fields: { factoryOrder: "FO12345679", productBarcodeText: "SKU-1" },
    });
  expect(await w.t.run((ctx) => ctx.db.get(scan!._id))).toMatchObject({
    imageAssetId: receipt.assetId,
    imageUrl: receipt.url,
  });
});
it("accepts legacy UploadThing rows and hides their photo URLs", async () => {
  const w = await createPublicApiWorld(modules);
  const actor = w.t.withIdentity(PUBLIC_API_ACTOR);
  const warehouseId = w.warehouses.alphaA;
  const scanArgs = { warehouseId, locationText: "Dock" };
  await expect(
    actor.mutation(api.finishedGoods.jobScans.saveJobScans, {
      ...scanArgs,
      requestId: "legacy-scan",
      items: [item],
    }),
  ).resolves.toMatchObject({ value: { written: true } });
  const readyId = await w.t.run(async (ctx) => {
    const scan = await ctx.db.query("finishedGoodsJobScans").unique();
    if (!scan) throw new Error("scan missing");
    const legacy = {
      orgId: w.orgA,
      warehouseId,
      createdByUserId: w.userA,
      expiresAt: Date.now() + 60_000,
      fileKey: "old-uploadthing-key",
      awaitingRegistration: false,
      url: "https://example.test/legacy-photo.jpg",
    };
    const imageAssetId = await ctx.db.insert("jobTicketAssets", {
      ...legacy,
      state: "DELETING",
      jobScanId: scan._id,
    });
    await ctx.db.patch(scan._id, { imageAssetId, imageUrl: legacy.url });
    return ctx.db.insert("jobTicketAssets", { ...legacy, state: "READY" });
  });
  const result = await actor.query(api.finishedGoods.jobScans.listJobScans, {
    warehouseId,
    filter: "ALL",
  });
  expect(result).toMatchObject({
    ok: true,
    value: { items: [{ factoryOrder: item.factoryOrder }] },
  });
  if (!result.ok) throw new Error("scan list refused");
  expect(result.value.items[0]?.imageUrl).toBeUndefined();
  await expect(
    actor.mutation(api.finishedGoods.jobScans.saveJobScans, {
      ...scanArgs,
      requestId: "legacy-attach",
      items: [{ ...item, imageAssetId: readyId }],
    }),
  ).resolves.toMatchObject({
    value: { written: false, error: { code: "ATTACHMENT_INVALID" } },
  });
});

it("deletes expired unattached photos with their files and refuses them afterwards", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  const { assetId: pendingId } = await begin(w);
  await w.t.run(async (ctx) => {
    await ctx.db.patch(receipt.assetId, { expiresAt: Date.now() - 1 });
    await ctx.db.patch(pendingId, { expiresAt: Date.now() - 1 });
  });
  const refused = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.saveJobScans, {
      warehouseId: w.warehouses.alphaA,
      requestId: "expired",
      locationText: "Dock",
      items: [{ ...item, imageAssetId: receipt.assetId }],
    });
  expect(refused).toMatchObject({ value: { written: false } });
  expect(await cleanup(w)).toEqual({ deleted: 2 });
  expect(await w.t.run((ctx) => ctx.db.get(receipt.assetId))).toBeNull();
  expect(await w.t.run((ctx) => ctx.db.get(pendingId))).toBeNull();
  expect(await fileExists(w, receipt.storageId)).toBe(false);
});

it("still forgets an expired row whose file is already gone", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  await w.t.run(async (ctx) => {
    await ctx.storage.delete(receipt.storageId);
    await ctx.db.patch(receipt.assetId, { expiresAt: 1 });
  });
  expect(await cleanup(w)).toEqual({ deleted: 1 });
  expect(await w.t.run((ctx) => ctx.db.get(receipt.assetId))).toBeNull();
});

it("never sweeps attached photos and releases a deleted scan's asset after a recovery grace period", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.saveJobScans, {
      warehouseId: w.warehouses.alphaA,
      requestId: "attach",
      locationText: "Dock",
      items: [{ ...item, imageAssetId: receipt.assetId }],
    });
  const scan = await w.t.run((ctx) =>
    ctx.db.query("finishedGoodsJobScans").unique(),
  );
  await w.t.run(async (ctx) => {
    await ctx.db.patch(receipt.assetId, { expiresAt: 1 });
    // A duplicate created before the claim check must not delete the live photo.
    await ctx.db.insert("jobTicketAssets", {
      orgId: w.orgA,
      warehouseId: w.warehouses.alphaA,
      createdByUserId: w.userA,
      state: "READY",
      expiresAt: 1,
      storageId: receipt.storageId,
    });
  });
  expect(await cleanup(w)).toEqual({ deleted: 1 });
  expect(await fileExists(w, receipt.storageId)).toBe(true);
  await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.deleteJobScans, {
      warehouseId: w.warehouses.alphaA,
      requestId: "delete",
      expectedVersions: [{ id: scan!._id, version: scan!.version ?? 1 }],
      ids: [scan!._id],
    });
  const asset = await w.t.run((ctx) => ctx.db.get(receipt.assetId));
  expect(asset).toMatchObject({ state: "READY" });
  expect(asset?.jobScanId).toBeUndefined();
  expect(asset!.expiresAt).toBeGreaterThan(Date.now() + 6 * 86_400_000);
});

it("allows uploads to job-scan creators, not to read-only scan viewers", async () => {
  const beginAs = (w: World, subject = PUBLIC_API_ACTOR.subject) =>
    w.t
      .withIdentity({ ...PUBLIC_API_ACTOR, subject })
      .mutation(api.finishedGoods.attachments.beginUpload, {
        warehouseId: w.warehouses.alphaA,
      });
  const viewers = await createPublicApiWorld(modules, "SUPERVISOR");
  expect(await beginAs(viewers)).toMatchObject({ ok: false });
  const w = await createPublicApiWorld(modules);
  const manager = await seedSecondActorForOrgA(w, "WAREHOUSE_MANAGER");
  expect(await beginAs(w, manager.clerkUserId)).toMatchObject({
    ok: true,
    value: { status: "pending", method: "POST" },
  });
});

it("refuses to finish a Convex Storage intent without its storage ID", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId } = await begin(w);
  expect(
    await w.t
      .withIdentity(PUBLIC_API_ACTOR)
      .mutation(api.finishedGoods.attachments.finishUpload, {
        warehouseId: w.warehouses.alphaA,
        assetId,
      }),
  ).toMatchObject({ ok: true, value: null });
});

it("rejects foreign and inactive upload intents at their registered permission boundary", async () => {
  const w = await createPublicApiWorld(modules);
  for (const warehouseId of [w.warehouses.alphaB, w.warehouses.deltaA]) {
    await expect(
      w.t
        .withIdentity(PUBLIC_API_ACTOR)
        .mutation(api.finishedGoods.attachments.beginUpload, { warehouseId }),
    ).rejects.toThrow();
  }
  expect(
    await w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect()),
  ).toEqual([]);
});

it("does not partially attach a valid photo when another ticket in the same command is invalid", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  const result = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.saveJobScans, {
      warehouseId: w.warehouses.alphaA,
      requestId: "atomic",
      locationText: "Dock",
      items: [
        { ...item, imageAssetId: receipt.assetId },
        { ...item, imageUrl: "https://foreign.example/f/foreign-file" },
      ],
    });
  expect(result).toMatchObject({ value: { written: false } });
  expect(await w.t.run((ctx) => ctx.db.get(receipt.assetId))).toMatchObject({
    state: "READY",
  });
  expect(
    await w.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toEqual([]);
});

it("allows only one concurrent attachment command to consume a finalized asset", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  const results = await Promise.all(
    ["a", "b"].map((requestId) =>
      w.t
        .withIdentity(PUBLIC_API_ACTOR)
        .mutation(api.finishedGoods.jobScans.saveJobScans, {
          warehouseId: w.warehouses.alphaA,
          requestId,
          locationText: "Dock",
          items: [{ ...item, imageAssetId: receipt.assetId }],
        }),
    ),
  );
  expect(
    results.filter((result) => result.ok && result.value.written),
  ).toHaveLength(1);
  expect(
    await w.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toHaveLength(1);
});

it("removes old unclaimed files one page at a time and leaves referenced or recent files", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const w = await createPublicApiWorld(modules);
    const { storageId: referenced } = await uploaded(w);
    for (let i = 0; i < 49; i++) await storeFile(w);
    const lastOrphan = await storeFile(w);

    vi.setSystemTime(new Date("2026-12-02T01:00:00Z"));
    const recent = await storeFile(w);
    const sweep = () =>
      w.t.mutation(internal.finishedGoods.attachments.sweepOrphanFiles, {});
    const files = async () =>
      w.t.run(async (ctx) =>
        (await ctx.db.system.query("_storage").collect()).map((row) => row._id),
      );

    await sweep();
    expect(await files()).toEqual([referenced, lastOrphan, recent]);
    await sweep();
    expect(await files()).toEqual([referenced, recent]);
  } finally {
    vi.useRealTimers();
  }
});

it("runs the registered scheduled dispatcher and bounds each tenant expiry batch", async () => {
  const w = await createPublicApiWorld(modules);
  await w.t.run(async (ctx) => {
    for (let i = 0; i < 51; i++)
      await ctx.db.insert("jobTicketAssets", {
        orgId: w.orgA,
        warehouseId: w.warehouses.alphaA,
        createdByUserId: w.userA,
        state: "PENDING",
        expiresAt: 1,
      });
    await ctx.db.insert("jobTicketAssets", {
      orgId: w.orgB,
      warehouseId: w.warehouses.alphaB,
      createdByUserId: w.userA,
      state: "PENDING",
      expiresAt: 1,
    });
  });
  vi.useFakeTimers();
  try {
    await w.t.mutation(internal.finishedGoods.attachments.dispatchCleanup, {});
    await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const remaining = await w.t.run((ctx) =>
      ctx.db.query("jobTicketAssets").collect(),
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({ orgId: w.orgA, state: "PENDING" });
    // A subsequent hourly run resumes the finite batch without a delete cursor.
    await w.t.mutation(internal.finishedGoods.attachments.dispatchCleanup, {});
    await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(
      await w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect()),
    ).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("returns a UTC reset at the upload limit", async () => {
  const w = await createPublicApiWorld(modules);
  const actor = w.t.withIdentity(PUBLIC_API_ACTOR);
  const args = { warehouseId: w.warehouses.alphaA };
  const limit = 86400000;
  const windowStart = Math.floor(Date.now() / limit) * limit;
  await w.t.run((ctx) =>
    ctx.db.insert("actionQuotas", {
      orgId: w.orgA,
      actorUserId: w.userA,
      key: "finishedGoods.ticketUpload",
      windowStart,
      count: 99,
    }),
  );
  expect(
    await actor.mutation(api.finishedGoods.attachments.beginUpload, args),
  ).toMatchObject({ ok: true, value: { status: "pending" } });
  expect(
    await actor.mutation(api.finishedGoods.attachments.beginUpload, args),
  ).toMatchObject({
    ok: true,
    value: { status: "limited", retryAt: windowStart + limit },
  });
});
