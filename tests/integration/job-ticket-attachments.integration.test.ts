import { beforeEach, expect, it, vi } from "vitest";
import type * as PhotoStorage from "../../convex/lib/ticketPhotoStorage";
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

const photo = { contentType: "image/jpeg", size: 123 };

vi.mock("../../convex/lib/ticketPhotoStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof PhotoStorage>()),
  deleteTicketPhoto: vi.fn(),
}));

beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
});

async function begin(w: World) {
  const intent = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.beginUpload, {
      ...photo,
      warehouseId: w.warehouses.alphaA,
    });
  if (!intent.ok || intent.value.status !== "pending")
    throw new Error("intent refused");
  return intent.value;
}
async function uploaded(w: World) {
  const { assetId } = await begin(w);
  const finished = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.finishUpload, {
      warehouseId: w.warehouses.alphaA,
      assetId,
    });
  if (!finished.ok || !finished.value) throw new Error("upload refused");
  return finished.value;
}
const cleanup = (w: World) =>
  w.t.mutation(internal.finishedGoods.attachments.cleanupExpired, {
    orgId: w.orgA,
  });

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
        expect.objectContaining({
          id: scan!._id,
          photoAssetId: receipt.assetId,
        }),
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
  });
});
it("refuses expired photos and removes their pending and ready rows", async () => {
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
});

it("allows uploads to job-scan creators, not to read-only scan viewers", async () => {
  const beginAs = (w: World, subject = PUBLIC_API_ACTOR.subject) =>
    w.t
      .withIdentity({ ...PUBLIC_API_ACTOR, subject })
      .mutation(api.finishedGoods.attachments.beginUpload, {
        ...photo,
        warehouseId: w.warehouses.alphaA,
      });
  const viewers = await createPublicApiWorld(modules, "SUPERVISOR");
  expect(await beginAs(viewers)).toMatchObject({ ok: false });
  const w = await createPublicApiWorld(modules);
  const manager = await seedSecondActorForOrgA(w, "WAREHOUSE_MANAGER");
  expect(await beginAs(w, manager.clerkUserId)).toMatchObject({
    ok: true,
    value: { status: "pending", method: "PUT" },
  });
});

it("rejects foreign and inactive upload intents at their registered permission boundary", async () => {
  const w = await createPublicApiWorld(modules);
  for (const warehouseId of [w.warehouses.alphaB, w.warehouses.deltaA]) {
    await expect(
      w.t
        .withIdentity(PUBLIC_API_ACTOR)
        .mutation(api.finishedGoods.attachments.beginUpload, {
          warehouseId,
          ...photo,
        }),
    ).rejects.toThrow();
  }
  expect(
    await w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect()),
  ).toEqual([]);
});

it("does not partially attach a valid photo when another ticket in the same command repeats it", async () => {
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
        { ...item, imageAssetId: receipt.assetId },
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
        mimeType: photo.contentType,
        size: photo.size,
        r2Key: `org/${w.orgA}/job-tickets/${i}`,
      });
    await ctx.db.insert("jobTicketAssets", {
      orgId: w.orgB,
      warehouseId: w.warehouses.alphaB,
      createdByUserId: w.userA,
      state: "PENDING",
      expiresAt: 1,
      mimeType: photo.contentType,
      size: photo.size,
      r2Key: `org/${w.orgB}/job-tickets/test`,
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

it("schedules cleanup only for orgs with an expired unattached photo", async () => {
  const w = await createPublicApiWorld(modules);
  const scheduledCleanups = () =>
    w.t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect())
        .filter((job) => job.name.endsWith("attachments:cleanupExpired"))
        .map((job) => job.args[0] as { orgId: string }),
    );
  // A photo still inside its upload window is not expired.
  await begin(w);
  await w.t.mutation(internal.finishedGoods.attachments.dispatchCleanup, {});
  expect(await scheduledCleanups()).toEqual([]);

  await w.t.run((ctx) =>
    ctx.db.insert("jobTicketAssets", {
      orgId: w.orgB,
      warehouseId: w.warehouses.alphaB,
      createdByUserId: w.userA,
      state: "READY",
      expiresAt: 1,
      mimeType: photo.contentType,
      size: photo.size,
      r2Key: `org/${w.orgB}/job-tickets/ready`,
    }),
  );
  await w.t.mutation(internal.finishedGoods.attachments.dispatchCleanup, {});
  expect(await scheduledCleanups()).toEqual([{ orgId: w.orgB }]);
});

it("returns a UTC reset at the upload limit", async () => {
  const w = await createPublicApiWorld(modules);
  const actor = w.t.withIdentity(PUBLIC_API_ACTOR);
  const args = { warehouseId: w.warehouses.alphaA, ...photo };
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
