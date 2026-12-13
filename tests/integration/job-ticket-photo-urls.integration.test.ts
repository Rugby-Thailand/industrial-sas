import { beforeAll, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import * as storage from "../../convex/lib/ticketPhotoStorage";
import { MAX_SIGNED_PHOTOS } from "../../convex/finishedGoods/attachments";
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

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeAll(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
});

async function asset(
  w: World,
  fields: {
    readonly orgId?: Id<"organizations">;
    readonly warehouseId?: Id<"warehouses">;
    readonly state?: "PENDING" | "READY" | "ATTACHED";
    readonly r2?: boolean;
  } = {},
): Promise<Id<"jobTicketAssets">> {
  const orgId = fields.orgId ?? w.orgA;
  return w.t.run((ctx) =>
    ctx.db.insert("jobTicketAssets", {
      orgId,
      warehouseId: fields.warehouseId ?? w.warehouses.alphaA,
      createdByUserId: w.userA,
      state: fields.state ?? "READY",
      expiresAt: Date.now() + 60_000,
      ...(fields.r2 === false
        ? {}
        : { r2Key: `org/${orgId}/job-tickets/${crypto.randomUUID()}` }),
    }),
  );
}

const sign = (
  w: World,
  assetIds: Id<"jobTicketAssets">[],
  identity = PUBLIC_API_ACTOR,
  warehouseId = w.warehouses.alphaA,
) =>
  w.t
    .withIdentity(identity)
    .mutation(api.finishedGoods.attachments.signTicketPhotoUrls, {
      warehouseId,
      assetIds,
    });

it("signs short-lived links for uploaded R2 photos in the warehouse, in request order", async () => {
  const w = await createPublicApiWorld(modules);
  const ready = await asset(w);
  const attached = await asset(w, { state: "ATTACHED" });
  const before = Date.now();
  const result = await sign(w, [attached, ready, attached]);
  if (!result.ok) throw new Error("signing refused");
  expect(result.value.map((row) => row.assetId)).toEqual([attached, ready]);
  const key = await w.t.run(async (ctx) => (await ctx.db.get(ready))!.r2Key!);
  const link = new URL(result.value[1]!.url);
  expect(link.host).toBe("photos-test.account.r2.test");
  expect(link.pathname).toBe(`/${key}`);
  expect(link.searchParams.get("X-Amz-Expires")).toBe("7200");
  expect(link.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  expect(result.value[1]!.expiresAt).toBeGreaterThanOrEqual(before + 3_600_000);
  expect(result.value[1]!.expiresAt).toBeLessThanOrEqual(
    Date.now() + 7_200_000,
  );
});

it("signs distinct keys concurrently and preserves input order when the first finishes last", async () => {
  const w = await createPublicApiWorld(modules);
  const first = await asset(w);
  const second = await asset(w);
  const pending = await asset(w, { state: "PENDING" });
  const firstKey = (await w.t.run((ctx) => ctx.db.get(first)))!.r2Key!;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const signer = vi
    .spyOn(storage, "signTicketPhotoView")
    .mockImplementation(async (key) => {
      if (key === firstKey) await blocked;
      return { url: key === firstKey ? "first" : "second", expiresAt: 123 };
    });
  try {
    const result = sign(w, [first, pending, second, first]);
    try {
      await vi.waitFor(() => expect(signer).toHaveBeenCalledTimes(2));
    } finally {
      release();
    }
    expect(await result).toMatchObject({
      ok: true,
      value: [
        { assetId: first, url: "first" },
        { assetId: second, url: "second" },
      ],
    });
    expect(signer).toHaveBeenCalledTimes(2);
  } finally {
    signer.mockRestore();
  }
});

it("omits assets without an R2 key, still pending, or in another warehouse", async () => {
  const w = await createPublicApiWorld(modules);
  const convexStored = await asset(w, { r2: false });
  const pending = await asset(w, { state: "PENDING" });
  const otherWarehouse = await asset(w, { warehouseId: w.warehouses.bravoA });
  const result = await sign(w, [convexStored, pending, otherWarehouse]);
  expect(result).toMatchObject({ ok: true, value: [] });
});

it("never signs another organization's photo", async () => {
  const w = await createPublicApiWorld(modules);
  const orgAPhoto = await asset(w);
  const orgBPhoto = await asset(w, {
    orgId: w.orgB,
    warehouseId: w.warehouses.alphaB,
  });
  // Org A's actor names org B's asset in its own warehouse.
  expect(await sign(w, [orgBPhoto])).toMatchObject({ ok: true, value: [] });
  // Org B's actor names org A's asset from its own warehouse.
  expect(
    await sign(w, [orgAPhoto], PUBLIC_API_FOREIGN_ACTOR, w.warehouses.alphaB),
  ).toMatchObject({ ok: true, value: [] });
  // And cannot name org A's warehouse at all.
  await expect(
    sign(w, [orgAPhoto], PUBLIC_API_FOREIGN_ACTOR, w.warehouses.alphaA),
  ).rejects.toThrow();
});

it("requires the scan-records read permission", async () => {
  const w = await createPublicApiWorld(modules);
  const photo = await asset(w);
  const other = await seedSecondActorForOrgA(w, "HR_EMPLOYEE");
  const result = await sign(w, [photo], {
    ...PUBLIC_API_ACTOR,
    subject: other.clerkUserId,
  });
  expect(result).toMatchObject({ ok: false });
});

it(`refuses more than ${MAX_SIGNED_PHOTOS} assets in one call`, async () => {
  const w = await createPublicApiWorld(modules);
  const photo = await asset(w);
  await expect(
    sign(
      w,
      Array.from({ length: MAX_SIGNED_PHOTOS + 1 }, () => photo),
    ),
  ).rejects.toThrow();
  const result = await sign(
    w,
    Array.from({ length: MAX_SIGNED_PHOTOS }, () => photo),
  );
  expect(result).toMatchObject({ ok: true, value: [{ assetId: photo }] });
});
