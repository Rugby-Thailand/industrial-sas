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

const deleted = vi.hoisted(() => [] as string[]);
vi.mock("../../convex/lib/ticketPhotoStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof PhotoStorage>()),
  deleteTicketPhoto: async (_ctx: unknown, key: string) => {
    deleted.push(key);
  },
}));

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeEach(() => {
  vi.stubEnv("JOB_PHOTO_STORAGE", "r2");
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  deleted.length = 0;
});

const photo = { contentType: "image/jpeg", size: 2048 };
const thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI";
const withThumb = {
  ...photo,
  thumbContentType: "image/jpeg",
  thumbSize: 512,
  thumbhash,
};
const row = (w: World, id: Id<"jobTicketAssets">) =>
  w.t.run((ctx) => ctx.db.get(id));

async function begin(
  w: World,
  args: { [K in keyof typeof withThumb]?: string | number | undefined } = photo,
) {
  const intent = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.beginUpload, {
      warehouseId: w.warehouses.alphaA,
      ...(args as Partial<typeof withThumb>),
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

async function ready(w: World) {
  const intent = await begin(w);
  await finish(w, intent.assetId);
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
    mimeType: photo.contentType,
    size: photo.size,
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

it("signs a second PUT for a JPEG thumbnail beside the photo and stores its key and thumbhash", async () => {
  const w = await createPublicApiWorld(modules);
  const intent = await begin(w, withThumb);
  if (intent.method !== "PUT") throw new Error("expected an R2 intent");
  expect(intent.thumb).toMatchObject({ contentType: "image/jpeg" });
  const thumbKey = `${intent.key}-thumb`;
  const url = new URL(intent.thumb!.uploadUrl);
  expect(url.pathname).toBe(`/${thumbKey}`);
  expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
    "content-length;content-type;host",
  );
  expect(intent.thumb!.uploadUrl).not.toBe(intent.uploadUrl);
  expect(await row(w, intent.assetId)).toMatchObject({
    r2Key: intent.key,
    thumbR2Key: thumbKey,
    thumbhash,
    size: photo.size,
  });
});

it("keeps a thumbhash sent without a thumbnail, and opens no thumbnail PUT", async () => {
  const w = await createPublicApiWorld(modules);
  const intent = await begin(w, { ...photo, thumbhash });
  expect(intent).not.toHaveProperty("thumb");
  const saved = await row(w, intent.assetId);
  expect(saved).toMatchObject({ thumbhash });
  expect(saved?.thumbR2Key).toBeUndefined();
});

it("opens a plain intent for a client that sends no thumbnail fields", async () => {
  const w = await createPublicApiWorld(modules);
  const intent = await begin(w);
  expect(intent).not.toHaveProperty("thumb");
  const saved = await row(w, intent.assetId);
  expect(saved?.thumbR2Key).toBeUndefined();
  expect(saved?.thumbhash).toBeUndefined();
});

it.each([
  { thumbContentType: "image/png" },
  { thumbContentType: "image/webp" },
  { thumbSize: 0 },
  { thumbSize: 1.5 },
  { thumbSize: 200 * 1024 + 1 },
  { thumbhash: "" },
  { thumbhash: "not base64!" },
  { thumbhash: "A".repeat(65) },
  { thumbhash: "AAAA" },
  { thumbhash: "AAAAA" },
  { thumbhash: undefined },
  { thumbContentType: undefined },
  { thumbSize: undefined },
])("refuses an R2 intent with thumbnail fields %j", async (change) => {
  const w = await createPublicApiWorld(modules);
  await expect(begin(w, { ...withThumb, ...change })).rejects.toThrow();
  expect(
    await w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect()),
  ).toEqual([]);
});

it("immediately promotes the intent using its signed type and size and replays only the asset id", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId } = await begin(w, { contentType: "image/png", size: 4096 });
  vi.stubEnv("JOB_PHOTO_STORAGE", "convex");
  for (let i = 0; i < 2; i++) {
    const finished = await finish(w, assetId);
    expect(finished.ok).toBe(true);
    if (finished.ok) expect(finished.value).toEqual({ assetId });
    const saved = await row(w, assetId);
    expect(saved).toMatchObject({
      state: "READY",
      size: 4096,
      mimeType: "image/png",
    });
    expect(saved).not.toHaveProperty("verifyRequestedAt");
  }
  expect(deleted).toEqual([]);
});

it("finishes an older pending intent that was waiting for verification", async () => {
  const w = await createPublicApiWorld(modules);
  const { assetId } = await begin(w);
  await w.t.run((ctx) =>
    ctx.db.patch(assetId, {
      verifyRequestedAt: Date.now(),
      mimeType: undefined,
      size: undefined,
    }),
  );
  expect(await finish(w, assetId)).toMatchObject({
    ok: true,
    value: { assetId },
  });
  expect(await row(w, assetId)).toMatchObject({ state: "READY" });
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
  expect(new Set(deleted)).toEqual(new Set([pending.key, done.key]));
  expect(await row(w, pending.assetId)).toBeNull();
  expect(await row(w, done.assetId)).toBeNull();
  expect(await row(w, attached)).toMatchObject({ r2Key: attachedKey });
});

it("deletes an expired photo's thumbnail object with it", async () => {
  const w = await createPublicApiWorld(modules);
  const pending = await begin(w, withThumb);
  await w.t.run((ctx) => ctx.db.patch(pending.assetId, { expiresAt: 1 }));
  expect(
    await w.t.mutation(internal.finishedGoods.attachments.cleanupExpired, {
      orgId: w.orgA,
    }),
  ).toEqual({ deleted: 1 });
  expect(new Set(deleted)).toEqual(
    new Set([pending.key, `${pending.key}-thumb`]),
  );
  expect(await row(w, pending.assetId)).toBeNull();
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
  expect(deleted).toEqual([]);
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
  // Thumbnail fields are ignored on the Convex Storage path.
  const withFields = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.beginUpload, {
      warehouseId: w.warehouses.alphaA,
      ...withThumb,
    });
  expect(withFields).toMatchObject({ ok: true, value: { method: "POST" } });
  expect(withFields.ok && withFields.value).not.toHaveProperty("thumb");
  expect(await finish(w, intent.value.assetId)).toMatchObject({ value: null });
});
