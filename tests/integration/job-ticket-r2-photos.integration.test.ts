import { beforeAll, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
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
const item = {
  factoryOrder: "FO12345678",
  productBarcodeText: "SKU-1",
  source: "MANUAL" as const,
};

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeAll(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
});

const THUMBHASH = "1QcSHQRnh493V4dIh4eXh1h4kJUI";

/** An R2 photo after finishUpload: no storageId or url. */
function r2Photo(
  w: World,
  fields: {
    readonly state?: "PENDING" | "READY";
    readonly warehouseId?: Id<"warehouses">;
    readonly createdByUserId?: Id<"users">;
    readonly thumb?: boolean;
  } = {},
): Promise<Id<"jobTicketAssets">> {
  const r2Key = `org/${w.orgA}/job-tickets/${crypto.randomUUID()}`;
  return w.t.run((ctx) =>
    ctx.db.insert("jobTicketAssets", {
      orgId: w.orgA,
      warehouseId: fields.warehouseId ?? w.warehouses.alphaA,
      createdByUserId: fields.createdByUserId ?? w.userA,
      state: fields.state ?? "READY",
      expiresAt: Date.now() + 60_000,
      r2Key,
      size: 123,
      mimeType: "image/jpeg",
      ...(fields.thumb
        ? { thumbR2Key: `${r2Key}-thumb`, thumbhash: THUMBHASH }
        : {}),
    }),
  );
}

const save = (
  w: World,
  requestId: string,
  items: Record<string, unknown>[],
  identity = PUBLIC_API_ACTOR,
) =>
  w.t.withIdentity(identity).mutation(api.finishedGoods.jobScans.saveJobScans, {
    warehouseId: w.warehouses.alphaA,
    requestId,
    locationText: "Dock",
    items: items.map((fields) => ({ ...item, ...fields })),
  } as never);
const refused = {
  value: { written: false, error: { code: "ATTACHMENT_INVALID" } },
};
const list = (w: World) =>
  w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .query(api.finishedGoods.jobScans.listJobScans, {
      warehouseId: w.warehouses.alphaA,
      filter: "ALL",
    });
const scanFor = (w: World, assetId: Id<"jobTicketAssets">) =>
  w.t.run(async (ctx) =>
    (await ctx.db.query("finishedGoodsJobScans").collect()).find(
      (scan) => scan.imageAssetId === assetId,
    ),
  );
const deleteScan = (w: World, scanId: Id<"finishedGoodsJobScans">) =>
  w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.deleteJobScans, {
      warehouseId: w.warehouses.alphaA,
      requestId: `delete-${scanId}`,
      expectedVersions: [{ id: scanId, version: 1 }],
      ids: [scanId],
    });

it("attaches an R2 photo by asset id and lists it without any URL, beside an unchanged Convex photo", async () => {
  const w = await createPublicApiWorld(modules);
  const r2 = await r2Photo(w);
  const convexUrl = "https://convex.test/api/storage/photo";
  const convexStored = await w.t.run(async (ctx) =>
    ctx.db.insert("jobTicketAssets", {
      orgId: w.orgA,
      warehouseId: w.warehouses.alphaA,
      createdByUserId: w.userA,
      state: "READY",
      expiresAt: Date.now() + 60_000,
      storageId: await ctx.storage.store(new Blob([new Uint8Array(3)])),
      url: convexUrl,
    }),
  );
  expect(
    await save(w, "save", [
      { imageAssetId: r2 },
      { imageAssetId: convexStored, imageUrl: convexUrl },
    ]),
  ).toMatchObject({ value: { written: true } });

  const r2Scan = await scanFor(w, r2);
  expect(r2Scan?.imageUrl).toBeUndefined();
  expect(await w.t.run((ctx) => ctx.db.get(r2))).toMatchObject({
    state: "ATTACHED",
    jobScanId: r2Scan!._id,
  });
  expect(await scanFor(w, convexStored)).toMatchObject({ imageUrl: convexUrl });

  const result = await list(w);
  if (!result.ok) throw new Error("scan list refused");
  const rows = result.value.items as Record<string, unknown>[];
  const r2Row = rows.find((row) => row["id"] === r2Scan!._id);
  expect(r2Row).toMatchObject({ photoAssetId: r2 });
  expect(r2Row?.["imageUrl"]).toBeUndefined();
  const convexRow = rows.find((row) => row["id"] !== r2Scan!._id);
  expect(convexRow).toMatchObject({ imageUrl: convexUrl });
  expect(convexRow).not.toHaveProperty("photoAssetId");
  // The list is a cached query: never a signed link or the object key.
  const payload = JSON.stringify(result);
  expect(payload).not.toMatch(/X-Amz-|r2\.test|job-tickets\//);
});

it("refuses an R2 photo that is another user's, in another warehouse, still pending, or sent with an imageUrl", async () => {
  const w = await createPublicApiWorld(modules);
  const other = await seedSecondActorForOrgA(w, "WAREHOUSE_MANAGER");
  const othersPhoto = await r2Photo(w, { createdByUserId: other.userId });
  const elsewhere = await r2Photo(w, { warehouseId: w.warehouses.bravoA });
  const pending = await r2Photo(w, { state: "PENDING" });
  const mine = await r2Photo(w);
  for (const [requestId, fields] of [
    ["others", { imageAssetId: othersPhoto }],
    ["elsewhere", { imageAssetId: elsewhere }],
    ["pending", { imageAssetId: pending }],
    // An R2 photo has no lasting URL, so any imageUrl (such as the signed
    // link signTicketPhotoUrls returned) is refused rather than stored.
    ["signed-url", { imageAssetId: mine, imageUrl: "https://r2.test/x?sig" }],
  ] as const)
    expect(await save(w, requestId, [fields])).toMatchObject(refused);
  expect(
    await w.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toEqual([]);
  expect(await w.t.run((ctx) => ctx.db.get(mine))).toMatchObject({
    state: "READY",
  });
  expect(await save(w, "mine", [{ imageAssetId: mine }])).toMatchObject({
    value: { written: true },
  });
});

it("returns a deleted scan's R2 photo to READY with the recovery grace, but never a shipped one", async () => {
  const w = await createPublicApiWorld(modules);
  const kept = await r2Photo(w);
  const shipped = await r2Photo(w);
  await save(w, "save", [{ imageAssetId: kept }, { imageAssetId: shipped }]);
  const keptScan = (await scanFor(w, kept))!;
  const shippedScan = (await scanFor(w, shipped))!;

  expect(await deleteScan(w, keptScan._id)).toMatchObject({
    value: { written: true },
  });
  const released = await w.t.run((ctx) => ctx.db.get(kept));
  expect(released).toMatchObject({ state: "READY" });
  expect(released?.jobScanId).toBeUndefined();
  expect(released!.expiresAt).toBeGreaterThan(Date.now() + 6 * 86_400_000);
  expect(released!.r2Key).toMatch(/^org\/.+\/job-tickets\//);

  await w.t.run((ctx) =>
    ctx.db.patch(shippedScan._id, { shippedAt: Date.now() }),
  );
  expect(await deleteScan(w, shippedScan._id)).toMatchObject({
    value: { written: false, error: { code: "SHIPPED_RECORD" } },
  });
  expect(await w.t.run((ctx) => ctx.db.get(shipped))).toMatchObject({
    state: "ATTACHED",
    jobScanId: shippedScan._id,
  });
});

it("lets any warehouse reader sign a saved scan's photo, but only the uploader sign an unsaved one", async () => {
  const w = await createPublicApiWorld(modules);
  const other = await seedSecondActorForOrgA(w, "WAREHOUSE_MANAGER");
  const attached = await r2Photo(w);
  const unsaved = await r2Photo(w);
  await save(w, "save", [{ imageAssetId: attached }]);
  const sign = (subject: string) =>
    w.t
      .withIdentity({ ...PUBLIC_API_ACTOR, subject })
      .mutation(api.finishedGoods.attachments.signTicketPhotoUrls, {
        warehouseId: w.warehouses.alphaA,
        assetIds: [attached, unsaved],
      });
  const byOther = await sign(other.clerkUserId);
  if (!byOther.ok) throw new Error("signing refused");
  expect(byOther.value.map((row) => row.assetId)).toEqual([attached]);
  const byUploader = await sign(PUBLIC_API_ACTOR.subject);
  if (!byUploader.ok) throw new Error("signing refused");
  expect(byUploader.value.map((row) => row.assetId)).toEqual([
    attached,
    unsaved,
  ]);
});

it("lists an R2 photo's thumbhash and signs its thumbnail beside the photo", async () => {
  const w = await createPublicApiWorld(modules);
  const thumbed = await r2Photo(w, { thumb: true });
  const plain = await r2Photo(w);
  await save(w, "save", [{ imageAssetId: thumbed }, { imageAssetId: plain }]);
  const result = await list(w);
  if (!result.ok) throw new Error("scan list refused");
  const rows = result.value.items as Record<string, unknown>[];
  expect(rows.find((row) => row["photoAssetId"] === thumbed)).toMatchObject({
    photoThumbhash: THUMBHASH,
  });
  expect(rows.find((row) => row["photoAssetId"] === plain)).not.toHaveProperty(
    "photoThumbhash",
  );

  const signed = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.signTicketPhotoUrls, {
      warehouseId: w.warehouses.alphaA,
      assetIds: [thumbed, plain],
    });
  if (!signed.ok) throw new Error("signing refused");
  const [withThumb, withoutThumb] = signed.value;
  const key = (await w.t.run((ctx) => ctx.db.get(thumbed)))!.r2Key!;
  expect(new URL(withThumb!.url).pathname).toBe(`/${key}`);
  const thumbUrl = new URL(withThumb!.thumbUrl!);
  expect(thumbUrl.pathname).toBe(`/${key}-thumb`);
  // Signed the same way: the same hour, expiry and cache header.
  for (const param of ["X-Amz-Date", "X-Amz-Expires", "response-cache-control"])
    expect(thumbUrl.searchParams.get(param)).toBe(
      new URL(withThumb!.url).searchParams.get(param),
    );
  expect(withoutThumb).not.toHaveProperty("thumbUrl");
});
