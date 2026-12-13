import type { FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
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
type World = Awaited<ReturnType<typeof createPublicApiWorld>>;
type Metadata = { size?: number; contentType?: string };

/** The R2 component's synced metadata, its sync requests and its deletes. */
const bucket = vi.hoisted(() => ({
  metadata: new Map<string, Metadata>(),
  syncs: [] as { key: string; onComplete?: string }[],
  deleted: [] as string[],
}));
vi.mock("../../convex/lib/ticketPhotoStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof PhotoStorage>()),
  ticketPhotoMetadata: async (_ctx: unknown, key: string) =>
    bucket.metadata.get(key) ?? null,
  syncTicketPhotoMetadata: async (
    _ctx: unknown,
    key: string,
    onComplete?: string,
  ) => {
    bucket.syncs.push({ key, ...(onComplete ? { onComplete } : {}) });
  },
  deleteTicketPhoto: async (_ctx: unknown, key: string) => {
    bucket.deleted.push(key);
    bucket.metadata.delete(key);
  },
}));

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeEach(() => {
  vi.stubEnv("JOB_PHOTO_STORAGE", "r2");
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  bucket.metadata.clear();
  bucket.syncs.length = 0;
  bucket.deleted.length = 0;
});

const photo = { contentType: "image/jpeg", size: 2048 };
const row = (w: World, id: Id<"jobTicketAssets">) =>
  w.t.run((ctx) => ctx.db.get(id));

async function begin(w: World, args: Partial<typeof photo> = photo) {
  const intent = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.beginUpload, {
      warehouseId: w.warehouses.alphaA,
      ...args,
    });
  if (!intent.ok || intent.value.status !== "pending")
    throw new Error("intent refused");
  const key = (await row(w, intent.value.assetId))!.r2Key!;
  return { ...intent.value, key };
}

const finish = (
  w: World,
  assetId: Id<"jobTicketAssets">,
  identity = PUBLIC_API_ACTOR,
  warehouseId = w.warehouses.alphaA,
) =>
  w.t
    .withIdentity(identity)
    .mutation(api.finishedGoods.attachments.finishUpload, {
      warehouseId,
      assetId,
    });

/** Run the sync's `onComplete` as the component does after its HEAD. */
async function completeSync(w: World, key: string, metadata?: Metadata) {
  if (metadata) bucket.metadata.set(key, metadata);
  const handle = bucket.syncs.find((sync) => sync.key === key)?.onComplete;
  if (!handle) throw new Error("no sync requested");
  await w.t.mutation(
    handle as unknown as FunctionReference<"mutation", "internal">,
    { key, bucket: "photos-test", isNew: true },
  );
}

async function ready(w: World) {
  const intent = await begin(w);
  await finish(w, intent.assetId);
  await completeSync(w, intent.key, photo);
  return intent;
}

it("opens an R2 intent with an org-scoped key and a PUT signed for the type and size", async () => {
  const w = await createPublicApiWorld(modules);
  const intent = await begin(w);
  expect(intent).toMatchObject({
    status: "pending",
    method: "PUT",
    contentType: "image/jpeg",
  });
  expect(intent.key).toMatch(
    new RegExp(`^org/${w.orgA}/job-tickets/[0-9a-f-]{36}$`),
  );
  const url = new URL(intent.uploadUrl);
  expect(url.pathname).toContain(intent.key);
  expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
    "content-length;content-type;host",
  );
  expect(await row(w, intent.assetId)).toMatchObject({
    state: "PENDING",
    r2Key: intent.key,
  });
});

it.each([
  {},
  { size: 2048 },
  { contentType: "image/jpeg" },
  { contentType: "image/svg+xml", size: 2048 },
  { contentType: "image/png", size: 0 },
  { contentType: "image/png", size: 1.5 },
  { contentType: "image/webp", size: 16 * 1024 * 1024 + 1 },
])("refuses an R2 intent for %j without opening a row", async (args) => {
  const w = await createPublicApiWorld(modules);
  await expect(begin(w, args)).rejects.toThrow();
  expect(
    await w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect()),
  ).toEqual([]);
});

it("verifies once, promotes on sync completion and then answers the same photo on every retry", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId, key } = await begin(w);
  expect(await finish(w, assetId)).toMatchObject({
    ok: true,
    value: { status: "verifying" },
  });
  // Polling before the sync finishes does not queue another HEAD.
  expect(await finish(w, assetId)).toMatchObject({
    value: { status: "verifying" },
  });
  expect(bucket.syncs).toEqual([{ key, onComplete: expect.any(String) }]);

  await completeSync(w, key, { contentType: "image/png", size: 4096 });
  expect(await row(w, assetId)).toMatchObject({
    state: "READY",
    size: 4096,
    mimeType: "image/png",
  });
  for (let i = 0; i < 2; i++) {
    // No signed link: the client keeps the asset id and signs it to show it.
    const finished = await finish(w, assetId);
    expect(finished).toMatchObject({ ok: true });
    if (finished.ok) expect(finished.value).toEqual({ assetId });
  }
  expect(bucket.syncs).toHaveLength(1);
  expect(bucket.deleted).toEqual([]);
});

it("promotes inline when the metadata arrived first and asks again for a missing object after a pause", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId, key } = await begin(w);
  bucket.metadata.set(key, photo);
  expect(await finish(w, assetId)).toMatchObject({ value: { assetId } });
  expect(bucket.syncs).toEqual([]);

  const missing = await begin(w);
  await finish(w, missing.assetId);
  await completeSync(w, missing.key);
  expect(await row(w, missing.assetId)).toMatchObject({ state: "PENDING" });
  await w.t.run((ctx) =>
    ctx.db.patch(missing.assetId, { verifyRequestedAt: Date.now() - 10_001 }),
  );
  expect(await finish(w, missing.assetId)).toMatchObject({
    value: { status: "verifying" },
  });
  expect(bucket.syncs.filter((sync) => sync.key === missing.key)).toHaveLength(
    2,
  );
});

it.each([
  { contentType: "image/svg+xml", size: 2048 },
  { contentType: "image/jpeg", size: 16 * 1024 * 1024 + 1 },
  { contentType: "image/jpeg" },
])("deletes an unusable R2 object %j and its intent", async (metadata) => {
  const w = await createPublicApiWorld(modules);
  const synced = await begin(w);
  await finish(w, synced.assetId);
  await completeSync(w, synced.key, metadata);
  expect(bucket.deleted).toEqual([synced.key]);
  expect(await row(w, synced.assetId)).toBeNull();
  expect(await finish(w, synced.assetId)).toMatchObject({ value: null });

  const inline = await begin(w);
  bucket.metadata.set(inline.key, metadata);
  expect(await finish(w, inline.assetId)).toMatchObject({ value: null });
  expect(bucket.deleted).toEqual([synced.key, inline.key]);
  expect(await row(w, inline.assetId)).toBeNull();
});

it("deletes an object whose intent is already gone when its sync completes", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId, key } = await begin(w);
  await finish(w, assetId);
  await w.t.run((ctx) => ctx.db.delete(assetId));
  await completeSync(w, key, photo);
  expect(bucket.deleted).toEqual([key]);
});

it("answers null to another user, another warehouse and an expired intent without asking R2", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId } = await begin(w);
  const other = await seedSecondActorForOrgA(w, "ORG_ADMIN");
  expect(
    await finish(w, assetId, {
      ...PUBLIC_API_ACTOR,
      subject: other.clerkUserId,
    }),
  ).toMatchObject({ ok: true, value: null });
  expect(
    await finish(w, assetId, PUBLIC_API_FOREIGN_ACTOR, w.warehouses.alphaB),
  ).toMatchObject({ ok: true, value: null });
  await w.t.run((ctx) => ctx.db.patch(assetId, { expiresAt: Date.now() - 1 }));
  expect(await finish(w, assetId)).toMatchObject({ ok: true, value: null });
  expect(bucket.syncs).toEqual([]);
  expect(await row(w, assetId)).toMatchObject({ state: "PENDING" });
});

it("deletes expired R2 objects with their rows and never touches attached photos", async () => {
  const w = await createPublicApiWorld(modules);
  const pending = await begin(w);
  const done = await ready(w);
  const attachedKey = `org/${w.orgA}/job-tickets/${crypto.randomUUID()}`;
  const attached = await w.t.run(async (ctx) => {
    for (const id of [pending.assetId, done.assetId])
      await ctx.db.patch(id, { expiresAt: 1 });
    return ctx.db.insert("jobTicketAssets", {
      orgId: w.orgA,
      warehouseId: w.warehouses.alphaA,
      createdByUserId: w.userA,
      state: "ATTACHED",
      expiresAt: 1,
      r2Key: attachedKey,
    });
  });
  expect(
    await w.t.mutation(internal.finishedGoods.attachments.cleanupExpired, {
      orgId: w.orgA,
    }),
  ).toEqual({ deleted: 2 });
  expect(new Set(bucket.deleted)).toEqual(new Set([pending.key, done.key]));
  expect(await row(w, pending.assetId)).toBeNull();
  expect(await row(w, done.assetId)).toBeNull();
  expect(await row(w, attached)).toMatchObject({ r2Key: attachedKey });
});

it("keeps expired R2 rows while R2 credentials are missing", async () => {
  const w = await createPublicApiWorld(modules);
  const done = await ready(w);
  const convexRow = await w.t.run(async (ctx) => {
    await ctx.db.patch(done.assetId, { expiresAt: 1 });
    // A full batch of older R2 rows must not hide the Convex Storage row.
    for (let i = 0; i < 50; i++)
      await ctx.db.insert("jobTicketAssets", {
        orgId: w.orgA,
        warehouseId: w.warehouses.alphaA,
        createdByUserId: w.userA,
        state: "PENDING",
        expiresAt: 0,
        r2Key: `org/${w.orgA}/job-tickets/old-${i}`,
      });
    return ctx.db.insert("jobTicketAssets", {
      orgId: w.orgA,
      warehouseId: w.warehouses.alphaA,
      createdByUserId: w.userA,
      state: "PENDING",
      expiresAt: 1,
    });
  });
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "");
  expect(
    await w.t.mutation(internal.finishedGoods.attachments.cleanupExpired, {
      orgId: w.orgA,
    }),
  ).toEqual({ deleted: 1 });
  expect(bucket.deleted).toEqual([]);
  expect(await row(w, done.assetId)).toMatchObject({ r2Key: done.key });
  expect(await row(w, convexRow)).toBeNull();
});

it("keeps Convex Storage uploads unchanged when the flag is not r2", async () => {
  vi.stubEnv("JOB_PHOTO_STORAGE", "convex");
  const w = await createPublicApiWorld(modules);
  const intent = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.beginUpload, {
      warehouseId: w.warehouses.alphaA,
      ...photo,
    });
  expect(intent).toMatchObject({ ok: true, value: { method: "POST" } });
  if (!intent.ok || intent.value.status !== "pending")
    throw new Error("intent refused");
  expect((await row(w, intent.value.assetId))?.r2Key).toBeUndefined();
  expect(await finish(w, intent.value.assetId)).toMatchObject({ value: null });
  expect(bucket.syncs).toEqual([]);
});
