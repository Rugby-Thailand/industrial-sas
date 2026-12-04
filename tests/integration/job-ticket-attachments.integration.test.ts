import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { seedSecondActorForOrgA } from "../fixtures/convex-tenant-world";
import { signUploadReceipt } from "../../convex/lib/uploadReceipt";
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
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);
beforeEach(() =>
  vi.stubEnv(
    "UPLOADTHING_TOKEN",
    btoa(JSON.stringify({ apiKey: "synthetic-server-only-key" })),
  ),
);
afterEach(() => vi.unstubAllEnvs());
const item = {
  factoryOrder: "FO12345678",
  productBarcodeText: "SKU-1",
  source: "MANUAL" as const,
};

it("refuses an arbitrary URL at the registered save boundary without writing a scan", async () => {
  const w = await createPublicApiWorld(modules);
  const result = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.jobScans.saveJobScans, {
      warehouseId: w.warehouses.alphaA,
      requestId: "url-injection",
      locationText: "Dock",
      items: [{ ...item, imageUrl: "https://foreign.ufs.sh/f/foreign-file" }],
    });
  expect(result).toMatchObject({
    value: { written: false, error: { code: "ATTACHMENT_INVALID" } },
  });
  expect(
    await w.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect()),
  ).toEqual([]);
});

async function uploaded(
  w: Awaited<ReturnType<typeof createPublicApiWorld>>,
  fileKey = "owned-file",
) {
  const intent = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.createIntent, {
      warehouseId: w.warehouses.alphaA,
    });
  if (!intent.ok || !intent.value) throw new Error("intent refused");
  const receipt = {
    assetId: intent.value.assetId,
    fileKey,
    url: `https://fixture.ufs.sh/f/${fileKey}`,
    size: 123,
    mimeType: "image/webp",
  };
  await w.t.mutation(api.finishedGoods.attachments.finalizeUpload, {
    ...receipt,
    signature: await signUploadReceipt(receipt),
  });
  return receipt;
}
it("does not accept a forged callback even when the attacker knows the intent ID", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  await expect(
    w.t.mutation(api.finishedGoods.attachments.finalizeUpload, {
      ...receipt,
      fileKey: "foreign-file",
      signature: "a".repeat(64),
    }),
  ).rejects.toThrow("Upload receipt invalid");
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
it("claims expired detached uploads but keeps attached assets, then forgets only confirmed deletions", async () => {
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  await w.t.run((ctx) =>
    ctx.db.patch(receipt.assetId, { expiresAt: Date.now() - 1 }),
  );
  expect(
    await w.t.mutation(internal.finishedGoods.attachments.claimExpired, {
      orgId: w.orgA,
    }),
  ).toEqual([
    { assetId: receipt.assetId, fileKey: receipt.fileKey, retry: false },
  ]);
  expect(await w.t.run((ctx) => ctx.db.get(receipt.assetId))).toMatchObject({
    state: "DELETING",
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
  await w.t.mutation(internal.finishedGoods.attachments.finishDeletion, {
    assetId: receipt.assetId,
  });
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
  await w.t.run((ctx) => ctx.db.patch(receipt.assetId, { expiresAt: 1 }));
  expect(
    await w.t.mutation(internal.finishedGoods.attachments.claimExpired, {
      orgId: w.orgA,
    }),
  ).toEqual([]);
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

it("retries an unconfirmed provider deletion, including a lost callback by server-assigned custom ID", async () => {
  vi.stubEnv(
    "UPLOADTHING_TOKEN",
    btoa(
      JSON.stringify({
        apiKey: "sk_synthetic",
        appId: "fixture-app",
        regions: ["sea1"],
      }),
    ),
  );
  const w = await createPublicApiWorld(modules);
  const receipt = await uploaded(w);
  const pending = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.createIntent, {
      warehouseId: w.warehouses.alphaA,
    });
  if (!pending.ok || !pending.value) throw new Error("intent refused");
  const pendingId = pending.value.assetId;
  await w.t.run(async (ctx) => {
    await ctx.db.patch(receipt.assetId, { expiresAt: 1 });
    await ctx.db.patch(pendingId, { expiresAt: 1 });
  });
  const requests: unknown[] = [];
  const transport = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(new URL(request.url).pathname).toBe("/v6/deleteFiles");
      requests.push(await request.json());
      return Response.json({ success: false, deletedCount: 0 });
    },
  );
  vi.stubGlobal("fetch", transport);
  try {
    expect(
      await w.t.action(internal.finishedGoods.attachmentCleanup.cleanup, {
        orgId: w.orgA,
      }),
    ).toEqual({ deleted: 0, failed: 2 });
    expect(await w.t.run((ctx) => ctx.db.get(receipt.assetId))).not.toBeNull();
    expect(await w.t.run((ctx) => ctx.db.get(pendingId))).not.toBeNull();
    transport.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      requests.push(await request.json());
      return Response.json({ success: true, deletedCount: 1 });
    });
    await w.t.action(internal.finishedGoods.attachmentCleanup.cleanup, {
      orgId: w.orgA,
    });
    expect(requests).toContainEqual({ fileKeys: [receipt.fileKey] });
    expect(requests).toContainEqual({ customIds: [pendingId] });
    expect(
      await w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect()),
    ).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

type World = Awaited<ReturnType<typeof createPublicApiWorld>>;
type DeleteBody = { fileKeys?: string[]; customIds?: string[] };
const providerToken = () =>
  vi.stubEnv(
    "UPLOADTHING_TOKEN",
    btoa(
      JSON.stringify({
        apiKey: "sk_synthetic",
        appId: "fixture-app",
        regions: ["sea1"],
      }),
    ),
  );
async function pendingIntent(w: World) {
  const intent = await w.t
    .withIdentity(PUBLIC_API_ACTOR)
    .mutation(api.finishedGoods.attachments.createIntent, {
      warehouseId: w.warehouses.alphaA,
    });
  if (!intent.ok || !intent.value) throw new Error("intent refused");
  return intent.value.assetId;
}
async function expireAll(w: World) {
  await w.t.run(async (ctx) => {
    for (const row of await ctx.db.query("jobTicketAssets").collect())
      await ctx.db.patch(row._id, { expiresAt: 1 });
  });
}
/** A synthetic provider: `answer` decides each request; every body is recorded. */
function provider(answer: (body: DeleteBody) => Response | Promise<Response>) {
  const bodies: DeleteBody[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(new URL(request.url).pathname).toBe("/v6/deleteFiles");
      const body = (await request.json()) as DeleteBody;
      bodies.push(body);
      return answer(body);
    }),
  );
  return bodies;
}
const cleanup = (w: World) =>
  w.t.action(internal.finishedGoods.attachmentCleanup.cleanup, {
    orgId: w.orgA,
  });
const remaining = (w: World) =>
  w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect());
const keysIn = (body: DeleteBody) => body.fileKeys ?? body.customIds ?? [];

it("deletes new expired attachments with one confirmed provider request per key type", async () => {
  providerToken();
  const w = await createPublicApiWorld(modules);
  const files = [];
  for (const key of ["file-a", "file-b", "file-c"])
    files.push((await uploaded(w, key)).fileKey);
  const intents = [await pendingIntent(w), await pendingIntent(w)];
  await expireAll(w);
  const bodies = provider((body) =>
    Response.json({ success: true, deletedCount: keysIn(body).length }),
  );
  try {
    expect(await cleanup(w)).toEqual({ deleted: 5, failed: 0 });
    expect(bodies).toHaveLength(2);
    expect([...(bodies[0]!.fileKeys ?? [])].sort()).toEqual([...files].sort());
    expect([...(bodies[1]!.customIds ?? [])].sort()).toEqual(
      [...intents].sort(),
    );
    expect(await remaining(w)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("reconciles a short batch count per key: already-absent objects finish, an unconfirmed key stays DELETING", async () => {
  providerToken();
  const w = await createPublicApiWorld(modules);
  await uploaded(w, "present-file");
  await uploaded(w, "absent-file");
  await uploaded(w, "stuck-file");
  await expireAll(w);
  const bodies = provider((body) => {
    const keys = keysIn(body);
    // The batch reports one deletion: it cannot say which keys were absent.
    if (keys.length > 1)
      return Response.json({ success: true, deletedCount: 1 });
    if (keys[0] === "stuck-file")
      return Response.json({ success: false, deletedCount: 0 });
    return Response.json({ success: true, deletedCount: 0 });
  });
  try {
    expect(await cleanup(w)).toEqual({ deleted: 2, failed: 1 });
    expect(bodies.slice(1).map(keysIn).flat().sort()).toEqual([
      "absent-file",
      "present-file",
      "stuck-file",
    ]);
    expect(await remaining(w)).toMatchObject([
      { fileKey: "stuck-file", state: "DELETING" },
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps rows DELETING after a lost batch acknowledgement and confirms each key on the next run", async () => {
  providerToken();
  const w = await createPublicApiWorld(modules);
  await uploaded(w, "file-a");
  await uploaded(w, "file-b");
  await expireAll(w);
  const gone = new Set<string>();
  let lose = true;
  const bodies = provider((body) => {
    const keys = keysIn(body);
    const deletedCount = keys.filter((key) => !gone.has(key)).length;
    keys.forEach((key) => gone.add(key));
    // The provider deleted both objects, but the answer never arrived.
    if (lose) throw new DOMException("timed out", "TimeoutError");
    return Response.json({ success: true, deletedCount });
  });
  try {
    expect(await cleanup(w)).toEqual({ deleted: 0, failed: 2 });
    expect(bodies).toHaveLength(1);
    expect((await remaining(w)).map((row) => row.state)).toEqual([
      "DELETING",
      "DELETING",
    ]);
    lose = false;
    expect(await cleanup(w)).toEqual({ deleted: 2, failed: 0 });
    // Retried rows are confirmed alone, where already-absent is success.
    expect(bodies.slice(1)).toEqual([
      { fileKeys: ["file-a"] },
      { fileKeys: ["file-b"] },
    ]);
    expect(await remaining(w)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("sends a duplicate file key once and finishes every row that shares it", async () => {
  providerToken();
  const w = await createPublicApiWorld(modules);
  const first = await uploaded(w, "shared-file");
  const second = await uploaded(w, "other-file");
  await w.t.run((ctx) =>
    ctx.db.patch(second.assetId, {
      fileKey: first.fileKey,
      url: first.url,
    }),
  );
  await expireAll(w);
  // A successful delete for a single distinct key also confirms absence.
  const bodies = provider(() =>
    Response.json({ success: true, deletedCount: 0 }),
  );
  try {
    expect(await cleanup(w)).toEqual({ deleted: 2, failed: 0 });
    expect(bodies).toEqual([{ fileKeys: ["shared-file"] }]);
    expect(await remaining(w)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("lets overlapping cleanup runs retry the same DELETING rows without losing or duplicating a final state", async () => {
  providerToken();
  const w = await createPublicApiWorld(modules);
  await uploaded(w, "file-a");
  const intent = await pendingIntent(w);
  await expireAll(w);
  await w.t.run(async (ctx) => {
    for (const row of await ctx.db.query("jobTicketAssets").collect())
      await ctx.db.patch(row._id, { state: "DELETING" });
  });
  const bodies = provider(() =>
    Response.json({ success: true, deletedCount: 0 }),
  );
  try {
    const runs = await Promise.all([cleanup(w), cleanup(w)]);
    // Each run confirms every row it claimed; repeated completion is a no-op.
    expect(runs.map((run) => run.failed)).toEqual([0, 0]);
    expect(bodies.every((body) => keysIn(body).length === 1)).toBe(true);
    expect(bodies).toContainEqual({ customIds: [intent] });
    expect(await remaining(w)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("retries a recoverable attachment behind twenty persistent failures", async () => {
  providerToken();
  const w = await createPublicApiWorld(modules);
  const first = await uploaded(w, "blocked-0");
  await w.t.run(async (ctx) => {
    const row = await ctx.db.get(first.assetId);
    if (!row) throw new Error("Missing attachment");
    const { _id, _creationTime, ...fields } = row;
    await ctx.db.patch(row._id, { state: "DELETING", expiresAt: 1 });
    for (let i = 1; i <= 20; i++)
      await ctx.db.insert("jobTicketAssets", {
        ...fields,
        fileKey: i === 20 ? "healthy" : `blocked-${i}`,
        state: "DELETING",
        expiresAt: i + 1,
      });
  });
  const bodies = provider((body) => {
    const success = keysIn(body)[0] === "healthy";
    return Response.json({ success, deletedCount: success ? 1 : 0 });
  });
  try {
    expect(await cleanup(w)).toEqual({ deleted: 0, failed: 20 });
    expect(await cleanup(w)).toEqual({ deleted: 1, failed: 19 });
    expect(bodies.map(keysIn)).toContainEqual(["healthy"]);
    expect(await remaining(w)).toHaveLength(20);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("starts no provider request after the run budget and leaves unconfirmed rows DELETING", async () => {
  providerToken();
  const w = await createPublicApiWorld(modules);
  await uploaded(w, "file-a");
  await uploaded(w, "file-b");
  await expireAll(w);
  await w.t.run(async (ctx) => {
    for (const row of await ctx.db.query("jobTicketAssets").collect())
      await ctx.db.patch(row._id, { state: "DELETING" });
  });
  const start = Date.now();
  const now = vi.spyOn(Date, "now").mockImplementation(() => start);
  const bodies = provider(() => {
    // The first request consumes the whole budget.
    now.mockImplementation(() => start + 10 * 60_000);
    return Response.json({ success: false, deletedCount: 0 });
  });
  try {
    expect(await cleanup(w)).toEqual({ deleted: 0, failed: 2 });
    expect(bodies).toHaveLength(1);
    expect((await remaining(w)).map((row) => row.state)).toEqual([
      "DELETING",
      "DELETING",
    ]);
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("rejects foreign and inactive upload intents at their registered permission boundary", async () => {
  const w = await createPublicApiWorld(modules);
  for (const warehouseId of [w.warehouses.alphaB, w.warehouses.deltaA]) {
    await expect(
      w.t
        .withIdentity(PUBLIC_API_ACTOR)
        .mutation(api.finishedGoods.attachments.createIntent, { warehouseId }),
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
        { ...item, imageUrl: "https://foreign.ufs.sh/f/foreign-file" },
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

it.each([{ mimeType: "image/svg+xml" }, { size: 16 * 1024 * 1024 + 1 }])(
  "rejects signed but invalid upload metadata %j before finalizing",
  async (invalid) => {
    const w = await createPublicApiWorld(modules);
    const intent = await w.t
      .withIdentity(PUBLIC_API_ACTOR)
      .mutation(api.finishedGoods.attachments.createIntent, {
        warehouseId: w.warehouses.alphaA,
      });
    if (!intent.ok || !intent.value) throw new Error("intent refused");
    const receipt = {
      ...intent.value,
      fileKey: "file",
      url: "https://fixture.ufs.sh/f/file",
      size: 123,
      mimeType: "image/webp",
      ...invalid,
    };
    await expect(
      w.t.mutation(api.finishedGoods.attachments.finalizeUpload, {
        ...receipt,
        signature: await signUploadReceipt(receipt),
      }),
    ).rejects.toThrow("Upload metadata invalid");
    expect(await w.t.run((ctx) => ctx.db.get(receipt.assetId))).toMatchObject({
      state: "PENDING",
    });
  },
);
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
  vi.stubEnv(
    "UPLOADTHING_TOKEN",
    btoa(
      JSON.stringify({
        apiKey: "sk_synthetic",
        appId: "fixture-app",
        regions: ["sea1"],
      }),
    ),
  );
  const w = await createPublicApiWorld(modules);
  await w.t.run(async (ctx) => {
    for (let i = 0; i < 21; i++)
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
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ success: true, deletedCount: 1 })),
  );
  vi.useFakeTimers();
  try {
    await w.t.mutation(internal.finishedGoods.attachments.dispatchCleanup, {});
    await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const remaining = await w.t.run((ctx) =>
      ctx.db.query("jobTicketAssets").collect(),
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({ orgId: w.orgA, state: "PENDING" });
    // A subsequent hourly run resumes the finite batch without a fragile delete cursor.
    await w.t.mutation(internal.finishedGoods.attachments.dispatchCleanup, {});
    await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(
      await w.t.run((ctx) => ctx.db.query("jobTicketAssets").collect()),
    ).toEqual([]);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("returns a UTC reset at the existing upload limit while the legacy intent keeps its refusal shape", async () => {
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
  expect(
    await actor.mutation(api.finishedGoods.attachments.createIntent, args),
  ).toMatchObject({ ok: true, value: null });
});
it("recovers a finalized photo for its uploader after a lost response and admits a pending intent only once", async () => {
  const w = await createPublicApiWorld(modules);
  const actor = w.t.withIdentity(PUBLIC_API_ACTOR);
  const warehouseId = w.warehouses.alphaA;
  const receipt = await uploaded(w);
  expect(
    await actor.query(api.finishedGoods.attachments.resolveUpload, {
      warehouseId,
      assetId: receipt.assetId,
    }),
  ).toMatchObject({
    ok: true,
    value: { assetId: receipt.assetId, url: receipt.url },
  });
  const other = await seedSecondActorForOrgA(w, "ORG_ADMIN");
  const colleague = w.t.withIdentity({
    ...PUBLIC_API_ACTOR,
    subject: other.clerkUserId,
  });
  expect(
    await colleague.query(api.finishedGoods.attachments.resolveUpload, {
      warehouseId,
      assetId: receipt.assetId,
    }),
  ).toMatchObject({ ok: true, value: null });
  const pending = await actor.mutation(
    api.finishedGoods.attachments.beginUpload,
    { warehouseId },
  );
  if (!pending.ok || pending.value.status !== "pending")
    throw Error("Expected pending intent");
  const args = { warehouseId, assetId: pending.value.assetId };
  expect(
    await actor.query(api.finishedGoods.attachments.resolveUpload, args),
  ).toMatchObject({ ok: true, value: null });
  expect(
    await actor.mutation(api.finishedGoods.attachments.claimUpload, args),
  ).toMatchObject({ ok: true, value: { assetId: args.assetId } });
  expect(
    await actor.mutation(api.finishedGoods.attachments.claimUpload, args),
  ).toMatchObject({ ok: true, value: null });
  expect(
    await w.t
      .withIdentity(PUBLIC_API_FOREIGN_ACTOR)
      .query(api.finishedGoods.attachments.resolveUpload, {
        warehouseId: w.warehouses.alphaB,
        assetId: receipt.assetId,
      }),
  ).toMatchObject({ ok: true, value: null });
});
