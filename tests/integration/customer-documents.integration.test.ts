import { beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as documents from "../../convex/customers/documents";
import * as places from "../../convex/customers/places";
import * as requirements from "../../convex/customers/requirements";
import * as jobRequirements from "../../convex/finishedGoods/jobRequirements";
import { isCustomerFileLink } from "../../convex/lib/ticketPhotoStorage";
import type * as PhotoStorage from "../../convex/lib/ticketPhotoStorage";
import { NAVIGATION_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import { customerWorld } from "../fixtures/customer-world";

const deleted = vi.hoisted(() => [] as string[]);
vi.mock("../../convex/lib/ticketPhotoStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof PhotoStorage>()),
  deleteTicketPhoto: async (_ctx: unknown, key: string) => {
    deleted.push(key);
  },
}));

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  deleted.length = 0;
});

type Started = {
  status: string;
  documentId?: string;
  uploadUrl?: string;
  code?: string;
  field?: string;
};
type Listed = {
  documentId: string;
  title: string;
  superseded: boolean;
  version: number;
  productName?: string;
}[];
const PDF = {
  kind: "PACKAGING_STANDARD",
  title: "Packing manual",
  contentType: "application/pdf",
  size: 2_048,
};

const MODULES = {
  "../convex/customers/documents.ts": () =>
    import("../../convex/customers/documents"),
};

async function library(options?: Parameters<typeof customerWorld>[0]) {
  const base = await customerWorld(options, MODULES);
  const { customerId, run, save } = base;
  const start = (fields: object = {}) =>
    run<Started>(documents.startCustomerDocument, {
      customerId,
      ...PDF,
      ...fields,
    });
  const finish = (documentId: string | undefined) =>
    save(documents.finishCustomerDocument, { documentId });
  const add = async (fields: object = {}) => {
    const { documentId } = await start(fields);
    expect(await finish(documentId)).toMatchObject({ ok: true });
    return documentId!;
  };
  const list = () =>
    run<Listed>(documents.listCustomerDocuments, { customerId });
  /** Rows as an earlier upload left them, without one call each. */
  const file = (count: number, fields: Partial<Doc<"customerDocuments">>) =>
    base.seed(async (ctx, { stamps }) => {
      const ids: Id<"customerDocuments">[] = [];
      for (let i = 0; i < count; i += 1)
        ids.push(
          await ctx.db.insert("customerDocuments", {
            orgId: base.world.orgA,
            customerId,
            kind: "OTHER",
            title: `File ${i}`,
            r2Key: `key-${i}`,
            mimeType: "application/pdf",
            size: 1,
            state: "CURRENT",
            version: 1,
            ...stamps,
            ...fields,
          }),
        );
      return ids;
    });
  const stored = (id: string | undefined) =>
    base.world.t.run((ctx) => ctx.db.get(id as Id<"customerDocuments">));
  return { ...base, start, finish, add, list, file, stored };
}

describe("customer documents", () => {
  it("lists a file only after its upload is finished", async () => {
    const { world, start, finish, list } = await library();
    const started = await start({ revision: " Rev 4 " });
    const url = new URL(started.uploadUrl!);
    expect(url.pathname).toContain(`org/${world.orgA}/customer-documents/`);
    expect(await list()).toEqual([]);
    expect(await finish(started.documentId)).toMatchObject({ ok: true });
    expect(await list()).toMatchObject([
      { title: "Packing manual", revision: "Rev 4", superseded: false },
    ]);
    // Finishing twice is not a second document.
    expect(await finish(started.documentId)).toMatchObject({
      ok: false,
      code: "VERSION_CONFLICT",
    });
  });

  it("refuses a wrong type, an empty title and a photo kind for a PDF", async () => {
    const { start } = await library();
    for (const [field, fields] of [
      ["file", { contentType: "text/html" }],
      ["file", { size: 16 * 1024 * 1024 }],
      ["title", { title: " " }],
      ["kind", { kind: "REFERENCE_PHOTO" }],
    ] as const)
      expect(await start(fields)).toMatchObject({
        status: "refused",
        code: "FIELD_INVALID",
        field,
      });
  });

  it("marks the version it replaces, and brings it back when removed", async () => {
    const { customerId, run, save, start, finish, add, list } = await library();
    const old = await add({ revision: "Rev 4" });
    await save(requirements.saveCustomerRequirements, {
      expectedVersion: 0,
      palletType: "WOOD",
      rules: [],
      sourceDocumentId: old,
    });
    // Two people upload a replacement at the same time; the first one wins.
    const first = await start({ revision: "Rev 5", replacesId: old });
    const second = await start({ revision: "Rev 5b", replacesId: old });
    expect(await finish(first.documentId)).toMatchObject({ ok: true });
    expect(await finish(second.documentId)).toMatchObject({
      code: "VERSION_CONFLICT",
    });
    const state = async () =>
      Object.fromEntries(
        (await list()).map(({ documentId, superseded, version }) => [
          documentId,
          { superseded, version },
        ]),
      );
    expect(await state()).toEqual({
      [first.documentId!]: { superseded: false, version: 1 },
      [old]: { superseded: true, version: 2 },
    });
    expect(
      await run(requirements.getCustomerRequirements, { customerId }),
    ).toMatchObject({
      source: { revision: "Rev 4", replacement: { revision: "Rev 5" } },
    });
    expect(
      await save(documents.removeCustomerDocument, {
        documentId: first.documentId,
        expectedVersion: 1,
      }),
    ).toMatchObject({ ok: true });
    expect(await state()).toEqual({ [old]: { superseded: false, version: 3 } });
  });

  it("signs links only for this customer's finished files", async () => {
    const { world, customerId, run, seed, start, add } = await library();
    const mine = await add();
    const pending = await start();
    const other = await seed((_ctx, { customer }) => customer("B", "Beta"));
    const sign = (owner: string) =>
      run<{ documentId: string; url: string }[]>(
        documents.signCustomerDocuments,
        { customerId: owner, documentIds: [mine, pending.documentId] },
      );
    const links = await sign(customerId);
    expect(links.map(({ documentId }) => documentId)).toEqual([mine]);
    expect(await sign(other)).toEqual([]);

    // The AI setup sends a provider only to such a link.
    const { url } = links[0]!;
    expect(isCustomerFileLink(world.orgA, url)).toBe(true);
    expect(isCustomerFileLink(world.orgB, url)).toBe(false);
    for (const link of [
      url.replace("photos-test.", "photos-test.evil."),
      url.replace("https:", "http:"),
      url.split("?")[0]!,
      url.replace("customer-documents", "job-tickets"),
      url.replace(".r2.test", ".r2.test:8443"),
      url.replace("https://", "https://user:secret@"),
      url.replace("?", "/more?"),
      url.replace("?", "%2f..%2fx?"),
      url.replace("/customer-documents/", "/customer-documents/%2e%2e/hr/"),
      url.replace(/customer-documents\/[^?]+/, "customer-documents/"),
      url.replace(/customer-documents\/[^?]+/, "customer-documents/manual"),
      "not a link",
    ])
      expect(isCustomerFileLink(world.orgA, link)).toBe(false);
  });

  it("shows a product's packing photos where it is packed", async () => {
    const { world, run, add, product } = await library();
    const productId = await product("P-1");
    const photo = await add({
      kind: "REFERENCE_PHOTO",
      title: "Full pallet",
      contentType: "image/jpeg",
      productId,
    });
    await add({ kind: "OTHER", title: "Drawing", productId });
    const args = { warehouseId: world.warehouses.alphaA, productId };
    expect(await run(jobRequirements.forProduct, args)).toMatchObject({
      customer: { name: "Acme Parts", requirements: null },
      photos: [{ documentId: photo, title: "Full pallet" }],
    });
    expect(await run(jobRequirements.signProductPhotos, args)).toMatchObject([
      { documentId: photo, url: expect.stringContaining("X-Amz-Signature") },
    ]);
    const loose = await product("P-2", { customerId: undefined });
    expect(
      await run(jobRequirements.forProduct, { ...args, productId: loose }),
    ).toBeNull();
  });

  it("holds the limit when several uploads started below it", async () => {
    const { start, finish, file, list } = await library();
    await file(99, {});
    const [first, second] = [await start(), await start()];
    expect(await finish(first.documentId)).toMatchObject({ ok: true });
    expect(await finish(second.documentId)).toMatchObject({
      ok: false,
      code: "TOO_MANY_DOCUMENTS",
    });
    // A new version takes the place of the old one, so it still fits.
    const next = await start({ replacesId: first.documentId });
    expect(await finish(next.documentId)).toMatchObject({ ok: true });
    expect((await list()).filter(({ superseded }) => !superseded)).toHaveLength(
      100,
    );
  });

  it("links only an open site, and keeps a link it already had", async () => {
    const { world, save, seed, product, start, add, stored } = await library();
    const site = async (label: string) =>
      (
        await save(places.saveCustomerSite, {
          expectedVersion: 0,
          label,
          isDefault: false,
        })
      ).documentId!;
    await site("Plant 1");
    const [siteId, closed] = [await site("Plant 2"), await site("Plant 3")];
    const productId = await product("P-1");
    const documentId = await add({ siteId, productId });
    for (const id of [siteId, closed])
      await save(places.removeCustomerSite, { siteId: id, expectedVersion: 1 });
    expect(await start({ siteId: closed })).toMatchObject({ field: "siteId" });

    // The product has moved to a warehouse this editor cannot see.
    const hidden = { warehouseId: world.warehouses.bravoA };
    await seed((ctx) => ctx.db.patch(productId, hidden));
    const edit = (fields: object) =>
      save(documents.updateCustomerDocument, {
        documentId,
        expectedVersion: 1,
        kind: "OTHER",
        title: "Renamed",
        siteId,
        productId,
        ...fields,
      });
    expect(await edit({ siteId: closed })).toMatchObject({ field: "siteId" });
    expect(
      await edit({ productId: await product("P-2", hidden) }),
    ).toMatchObject({ field: "productId" });
    expect(await edit({})).toMatchObject({ ok: true });
    expect(await stored(documentId)).toMatchObject({
      title: "Renamed",
      siteId,
      productId,
    });
  });

  it("neither names nor links a product without Buildings read", async () => {
    const { product, start, file, list } = await library({
      roleA: "CUSTOMER_EDITOR",
      extraRoles: [
        {
          key: "CUSTOMER_EDITOR",
          permissionCodes: [
            NAVIGATION_PERMISSION.customers,
            NAVIGATION_PERMISSION.customerManage,
          ],
        },
      ],
    });
    const productId = await product("P-1");
    await file(1, { productId });
    const [listed] = await list();
    expect(listed).toMatchObject({ title: "File 0" });
    expect(listed!.productName).toBeUndefined();
    expect(await start({ productId })).toMatchObject({
      code: "FIELD_INVALID",
      field: "productId",
    });
  });

  it("says who replaced a version and who brought it back", async () => {
    const { world, save, start, finish, file, stored } = await library();
    const other = await world.t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: "user_earlier",
        displayName: "Earlier",
        status: "ACTIVE",
      }),
    );
    const [old] = await file(1, { updatedByUserId: other });
    const next = await start({ replacesId: old });
    await finish(next.documentId);
    const replaced = await stored(old);
    expect(replaced).toMatchObject({
      state: "SUPERSEDED",
      updatedByUserId: world.userA,
    });
    expect(replaced!.updatedAt).toBe(
      (await stored(next.documentId))!.updatedAt,
    );
    await world.t.run((ctx) =>
      ctx.db.patch(old!, { updatedByUserId: other, updatedAt: 1 }),
    );
    await save(documents.removeCustomerDocument, {
      documentId: next.documentId,
      expectedVersion: 1,
    });
    const restored = await stored(old);
    expect(restored).toMatchObject({
      state: "CURRENT",
      updatedByUserId: world.userA,
    });
    expect(restored!.updatedAt).toBe(
      (await stored(next.documentId))!.updatedAt,
    );
  });

  it("names a source on file, and the current version of it", async () => {
    const { world, customerId, run, save, start, add, file } = await library();
    const source = async () =>
      (
        await run<{ source?: { title: string; replacement?: object } }>(
          requirements.getCustomerRequirements,
          { customerId },
        )
      ).source;
    let expectedVersion = 0;
    const link = async (sourceDocumentId: string | undefined) => {
      const outcome = await save(requirements.saveCustomerRequirements, {
        expectedVersion,
        rules: [],
        sourceDocumentId,
      });
      if (outcome.ok) expectedVersion += 1;
      return outcome;
    };
    const refused = { code: "FIELD_INVALID", field: "sourceDocumentId" };
    expect(await link((await start()).documentId)).toMatchObject(refused);
    const [removed] = await file(1, { state: "ARCHIVED" });
    expect(await link(removed)).toMatchObject(refused);

    const first = await add({ title: "Rev 1" });
    const second = await add({ title: "Rev 2", replacesId: first });
    const third = await add({ title: "Rev 3", replacesId: second });
    expect(await link(first)).toMatchObject({ ok: true });
    const latest = { documentId: third, title: "Rev 3" };
    expect(await source()).toMatchObject({
      title: "Rev 1",
      replacement: latest,
    });
    // A version in between that was removed does not break the chain.
    const patch = (id: string, fields: Partial<Doc<"customerDocuments">>) =>
      world.t.run((ctx) => ctx.db.patch(id as Id<"customerDocuments">, fields));
    await patch(second, { state: "ARCHIVED" });
    expect(await source()).toMatchObject({ replacement: latest });
    await patch(third, { state: "ARCHIVED" });
    expect(await source()).not.toHaveProperty("replacement");
    await patch(third, { supersededById: first as Id<"customerDocuments"> });
    expect(await source()).not.toHaveProperty("replacement");
    await patch(first, { state: "ARCHIVED" });
    expect(await source()).toBeUndefined();
  });

  it("removes uploads nobody finished, a batch at a time, and only those", async () => {
    const { world, start, add, file, list } = await library();
    await add();
    await start();
    // An upload without a time to finish by is never an expired one.
    await file(1, { state: "PENDING" });
    await file(60, { state: "PENDING", expiresAt: 1 });
    await file(1, { state: "PENDING", expiresAt: 1, orgId: world.orgB });
    const jobs = () =>
      world.t.run(async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).map(
          ({ name, args }) => [name.split(":")[1], args[0]],
        ),
      );
    vi.useFakeTimers();
    try {
      const { dispatchCleanup, cleanupExpired } = internal.customers.documents;
      await world.t.mutation(dispatchCleanup, {});
      // Finding the organizations removes nothing itself.
      expect(deleted).toEqual([]);
      expect(await jobs()).toEqual([
        ["cleanupExpired", { orgId: world.orgA }],
        ["cleanupExpired", { orgId: world.orgB }],
      ]);
      expect(
        await world.t.mutation(cleanupExpired, { orgId: world.orgA }),
      ).toEqual({ deleted: 50 });
      await world.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    } finally {
      vi.useRealTimers();
    }
    expect(deleted).toHaveLength(61);
    expect(await list()).toHaveLength(1);
    expect(
      await world.t.run((ctx) => ctx.db.query("customerDocuments").collect()),
    ).toHaveLength(3);

    // Nothing expired is left, so no organization gets a job.
    const before = await jobs();
    await world.t.mutation(internal.customers.documents.dispatchCleanup, {});
    expect(await jobs()).toEqual(before);
  });
});
