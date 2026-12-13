import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { api, internal } from "../../convex/_generated/api";
import { seedSecondActorForOrgA } from "../fixtures/convex-tenant-world";
import {
  PUBLIC_API_ACTOR,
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
const migration = internal.finishedGoods.legacyPhotos.run;
const source = "https://test.ufs.sh/f/";
const bytes = new Uint8Array([255, 216, 255, 217]);
const bucket = new Map<string, Uint8Array>();
const http = vi.fn(async (url: string, init: RequestInit) => {
  const { hostname, pathname } = new URL(url);
  if (hostname === "test.ufs.sh" && init.method === "GET")
    return new Response(bytes, {
      headers: { "Content-Type": "image/jpeg; charset=binary" },
    });
  if (hostname !== "photos-test.account.r2.test")
    throw new Error("unexpected host");
  if (init.method === "PUT") {
    bucket.set(pathname, init.body as Uint8Array);
    return new Response(null);
  }
  if (init.method === "HEAD" && bucket.has(pathname))
    return new Response(null, {
      headers: { "Content-Length": String(bucket.get(pathname)!.byteLength) },
    });
  throw new Error("unexpected request");
});

beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  vi.stubGlobal("fetch", http);
  bucket.clear();
  http.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function seed(w: World, file: string, attached = false) {
  return w.t.run(async (ctx) => {
    const owner = {
      orgId: w.orgA,
      warehouseId: w.warehouses.alphaA,
      createdByUserId: w.userA,
    };
    const imageUrl = source + file;
    const scanId = await ctx.db.insert("finishedGoodsJobScans", {
      ...owner,
      imageUrl,
      factoryOrder: "FO12345678",
      productBarcodeText: "SKU-1",
      source: "MANUAL",
      locationText: "Dock",
      mapped: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      updatedByUserId: w.userA,
    });
    let assetId: Id<"jobTicketAssets"> | undefined;
    if (attached) {
      assetId = await ctx.db.insert("jobTicketAssets", {
        ...owner,
        state: "ATTACHED",
        jobScanId: scanId,
        url: imageUrl,
        fileKey: file,
        awaitingRegistration: true,
        expiresAt: 123,
      });
      await ctx.db.patch(scanId, { imageAssetId: assetId });
    }
    return { scanId, assetId };
  });
}

const snapshot = (w: World) =>
  w.t.run(async (ctx) => ({
    scans: await ctx.db.query("finishedGoodsJobScans").collect(),
    assets: await ctx.db.query("jobTicketAssets").collect(),
  }));

it("checks signed PUTs with HEAD, keeps existing IDs, and lists and signs both photos for a warehouse reader", async () => {
  const w = await createPublicApiWorld(modules);
  const other = await seedSecondActorForOrgA(w, "WAREHOUSE_MANAGER");
  const attached = await seed(w, "attached", true);
  const bare = await seed(w, "bare");
  const result = await w.t.action(migration, { dryRun: false });
  expect(result).toMatchObject({ copied: 2, failed: 0, totalBytes: 8 });
  const after = await snapshot(w);
  expect(after.assets).toHaveLength(2);
  const keys = [
    `org/${w.orgA}/job-tickets/legacy-${attached.assetId}`,
    `org/${w.orgA}/job-tickets/legacy-scan-${bare.scanId}`,
  ];
  expect(after.scans[0]!.imageAssetId).toBe(attached.assetId);
  const reader = w.t.withIdentity({
    ...PUBLIC_API_ACTOR,
    subject: other.clerkUserId,
  });
  const warehouseId = w.warehouses.alphaA;
  const list = await reader.query(api.finishedGoods.jobScans.listJobScans, {
    warehouseId,
    filter: "ALL",
  });
  if (!list.ok) throw new Error("list refused");
  const rows = list.value.items as Record<string, unknown>[];
  for (const [i, scan] of after.scans.entries()) {
    const asset = after.assets.find((a) => a._id === scan.imageAssetId);
    expect(asset).toMatchObject({
      state: "ATTACHED",
      orgId: w.orgA,
      warehouseId,
      createdByUserId: w.userA,
      jobScanId: scan._id,
      r2Key: keys[i],
      mimeType: "image/jpeg",
      size: bytes.length,
    });
    for (const field of ["fileKey", "awaitingRegistration", "url"])
      expect(asset).not.toHaveProperty(field);
    expect(scan).not.toHaveProperty("imageUrl");
    const row = rows.find((r) => r["id"] === scan._id);
    expect(row).toMatchObject({ photoAssetId: asset!._id });
    expect(row?.["imageUrl"]).toBeUndefined();
    expect(bucket.get("/" + keys[i])).toEqual(bytes);
  }
  const assetIds = after.scans.map((scan) => scan.imageAssetId!);
  const signed = await reader.mutation(
    api.finishedGoods.attachments.signTicketPhotoUrls,
    { warehouseId, assetIds },
  );
  if (!signed.ok) throw new Error("signing refused");
  expect(signed.value.map((link) => link.assetId)).toEqual(assetIds);
  expect(signed.value.map((link) => new URL(link.url).pathname)).toEqual(
    keys.map((key) => "/" + key),
  );
  expect(http.mock.calls.map(([, init]) => init.method)).toEqual([
    "GET",
    "PUT",
    "HEAD",
    "GET",
    "PUT",
    "HEAD",
  ]);
  for (const [url, init] of http.mock.calls) {
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeDefined();
    if (init.method === "GET") continue;
    const params = new URL(url).searchParams;
    expect(params.get("X-Amz-Signature")).toBeTruthy();
    if (init.method === "PUT") {
      expect(params.get("X-Amz-SignedHeaders")).toBe(
        "cache-control;content-length;content-type;host",
      );
      const headers = new Headers(init.headers);
      expect(headers.get("cache-control")).toBe(
        "private, max-age=31536000, immutable",
      );
      expect(headers.get("content-type")).toBe("image/jpeg");
    }
  }
  http.mockClear();
  expect(await w.t.action(migration, { dryRun: false })).toMatchObject({
    copied: 0,
    skipped: 2,
    failed: 0,
  });
  expect(http).not.toHaveBeenCalled();
  expect(await snapshot(w)).toEqual(after);
});

it("dry-runs multiple pages with cumulative bytes and no PUTs or row changes", async () => {
  const w = await createPublicApiWorld(modules);
  for (let i = 0; i < 12; i++) await seed(w, String(i), i % 2 === 0);
  const before = await snapshot(w);
  vi.useFakeTimers();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await w.t.action(migration, { dryRun: true });
  await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
  expect(log).toHaveBeenCalledWith(
    "Legacy photos dry run complete",
    expect.objectContaining({
      copied: 0,
      wouldCopy: 12,
      failed: 0,
      totalBytes: 48,
    }),
  );
  expect(http.mock.calls.map(([, init]) => init.method)).toEqual(
    Array(12).fill("GET"),
  );
  expect(await snapshot(w)).toEqual(before);
});

it("counts failures once, keeps legacy rows on failed PUT or wrong HEAD size and continues", async () => {
  const w = await createPublicApiWorld(modules);
  for (let i = 0; i < 6; i++) await seed(w, String(i), i % 2 === 0);
  const before = await snapshot(w);
  const image = () =>
    new Response(bytes, { headers: { "Content-Type": "image/jpeg" } });
  http
    .mockRejectedValueOnce(new Error("timeout"))
    .mockResolvedValueOnce(new Response("not an image"))
    .mockResolvedValueOnce(
      new Response(null, {
        headers: {
          "Content-Type": "image/jpeg",
          "Content-Length": String(16 * 1024 * 1024 + 1),
        },
      }),
    )
    .mockResolvedValueOnce(image())
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(image())
    .mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(
      new Response(null, { headers: { "Content-Length": "99" } }),
    );
  expect(await w.t.action(migration, { dryRun: false })).toMatchObject({
    copied: 1,
    failed: 5,
    totalBytes: 4,
    reasons: { fetch: 1, notImage: 1, invalidSize: 1, uploadOrVerify: 2 },
  });
  const after = await snapshot(w);
  expect(after.scans.slice(0, 5)).toEqual(before.scans.slice(0, 5));
  expect(after.assets.slice(0, 3)).toEqual(before.assets);
});

it("copies and repoints an asset whose recorded size and type match the download", async () => {
  const w = await createPublicApiWorld(modules);
  const { scanId, assetId } = await seed(w, "recorded", true);
  await w.t.run((ctx) =>
    ctx.db.patch(assetId!, { size: bytes.byteLength, mimeType: "image/jpeg" }),
  );
  expect(await w.t.action(migration, { dryRun: false })).toMatchObject({
    copied: 1,
    failed: 0,
  });
  const { scans, assets } = await snapshot(w);
  expect(scans.find((scan) => scan._id === scanId)?.imageUrl).toBeUndefined();
  expect(assets.find((asset) => asset._id === assetId)).toMatchObject({
    r2Key: expect.stringContaining(`legacy-${assetId}`),
    size: bytes.byteLength,
    mimeType: "image/jpeg",
  });
});

it("refuses SVG and downloads that differ from the recorded size or type", async () => {
  const w = await createPublicApiWorld(modules);
  await seed(w, "svg");
  const sized = await seed(w, "sized", true);
  const typed = await seed(w, "typed", true);
  await w.t.run(async (ctx) => {
    await ctx.db.patch(sized.assetId!, { size: 999, mimeType: "image/jpeg" });
    await ctx.db.patch(typed.assetId!, { size: 4, mimeType: "image/webp" });
  });
  const before = await snapshot(w);
  http.mockResolvedValueOnce(
    new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }),
  );
  expect(await w.t.action(migration, { dryRun: false })).toMatchObject({
    copied: 0,
    failed: 3,
    reasons: { notImage: 2, invalidSize: 1 },
  });
  expect(bucket.size).toBe(0);
  expect(await snapshot(w)).toEqual(before);
});

it("refuses a real run before downloading anything when R2 is not configured", async () => {
  const w = await createPublicApiWorld(modules);
  await seed(w, "photo", true);
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "");
  await expect(w.t.action(migration, { dryRun: false })).rejects.toThrow(
    "R2 is not configured",
  );
  expect(http).not.toHaveBeenCalled();
});

it("skips R2, Convex Storage, mismatched warehouse and non-UploadThing rows before GET", async () => {
  const w = await createPublicApiWorld(modules);
  const r2 = await seed(w, "r2", true);
  const stored = await seed(w, "stored", true);
  const elsewhere = await seed(w, "elsewhere", true);
  const fake = await seed(w, "fake");
  await w.t.run(async (ctx) => {
    await ctx.db.patch(r2.assetId!, { r2Key: "existing" });
    await ctx.db.patch(stored.assetId!, {
      storageId: await ctx.storage.store(new Blob([bytes])),
    });
    await ctx.db.patch(elsewhere.assetId!, {
      warehouseId: w.warehouses.bravoA,
    });
    await ctx.db.patch(fake.scanId, {
      imageUrl: "https://test.ufs.sh.example.org/f/photo",
    });
  });
  const before = await snapshot(w);
  expect(await w.t.action(migration, { dryRun: false })).toMatchObject({
    copied: 0,
    skipped: 3,
    // Its legacy URL has no R2 or Convex Storage copy: blocks UploadThing deletion.
    ineligible: 1,
  });
  expect(http).not.toHaveBeenCalled();
  expect(await snapshot(w)).toEqual(before);
});

it("rechecks both URLs and the backing store before changing either row", async () => {
  const w = await createPublicApiWorld(modules);
  const bare = await seed(w, "bare");
  const attached = await seed(w, "attached", true);
  const moved = await seed(w, "moved", true);
  const rows = internal.finishedGoods.legacyPhotoRows;
  const { photos } = await w.t.query(rows.page, {
    paginationOpts: { cursor: null, numItems: 10 },
  });
  expect(photos).toHaveLength(3);
  await w.t.run(async (ctx) => {
    await ctx.db.patch(bare.scanId, { imageUrl: source + "different" });
    await ctx.db.patch(attached.assetId!, { url: source + "different" });
    await ctx.db.patch(moved.assetId!, { r2Key: "already-moved" });
  });
  const before = await snapshot(w);
  for (const photo of photos)
    expect(
      await w.t.mutation(rows.repoint, {
        ...photo,
        size: 4,
        mimeType: "image/jpeg",
      }),
    ).toBe(false);
  expect(await snapshot(w)).toEqual(before);
});
