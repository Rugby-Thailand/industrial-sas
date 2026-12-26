import type { Id } from "../../convex/_generated/dataModel";
import { v } from "convex/values";
import { describe, expect, it, vi } from "vitest";
import * as catalogue from "../../convex/finishedGoods/catalogue";
import * as workflow from "../../convex/finishedGoods/workflow";
import { queryWithOrg } from "../../convex/lib/tenantFunctions";
import * as handling from "../../convex/stock/handling";
import { readCurrent } from "../../convex/workspace/current";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import {
  expectAllowed,
  expectDenied,
  expectRefused,
  expectWritten,
} from "../fixtures/domain-results";
import { measured } from "../fixtures/query-read-stats";
import {
  call,
  createStockWorld,
  type StockWorld,
} from "../fixtures/stock-world";

const fields = {
  sku: "FILM",
  name: "Film roll",
  unit: "pcs",
  storageFormat: "PALLET",
  defaultQuantity: 100,
  storageCondition: "ANY",
  draft: false,
};

async function editOf(world: StockWorld) {
  const productId = world.products.film;
  const product = await world.get(productId);
  return {
    ...fields,
    warehouseId: world.warehouseId,
    productId,
    expectedUpdatedAt: product!.updatedAt,
  };
}
const putAway = (
  world: StockWorld,
  palletId: Id<"finishedGoodsPallets">,
  how: "PLACE" | "RESERVE",
) =>
  call(world, handling.putAway, {
    warehouseId: world.warehouseId,
    buildingId: world.buildingId,
    requestId: `put-${palletId}`,
    locationId: world.places.A01.id,
    palletIds: [palletId],
    how,
    scanned: "SCAN",
  });

describe("products and the stock that stands on them", () => {
  it("changes requirements with more than 10000 unrelated warehouse pallets", async () => {
    const world = await createConvexTenantWorld(
      {},
      { transactionLimits: true },
    );
    await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    const warehouseId = world.warehouses.alphaA;
    const save = (sku: string, args: object = {}) => ({
      ...fields,
      sku,
      warehouseId,
      requestId: `product-${sku}`,
      ...args,
    });
    const productId = expectWritten(
      await call(world, workflow.saveProduct, save("FG-1")),
    ) as Id<"finishedGoodsProducts">;
    const unrelated = expectWritten(
      await call(world, workflow.saveProduct, save("FG-2")),
    ) as Id<"finishedGoodsProducts">;
    const now = Date.now();
    for (let start = 0; start < 10_001; start += 200)
      await world.t.run(async (ctx) => {
        for (let i = start; i < Math.min(start + 200, 10_001); i++)
          await ctx.db.insert("finishedGoodsPallets", {
            orgId: world.orgA,
            warehouseId,
            productId: unrelated,
            code: `UNRELATED-${i}`,
            quantity: 500,
            status: "AWAITING_PLACEMENT",
            createdAt: now,
            createdByUserId: world.userA,
            updatedAt: now,
            updatedByUserId: world.userA,
          });
      });
    const product = await world.t.run((ctx) => ctx.db.get(productId));
    const result = await measured<{ written: boolean }>(
      world,
      workflow.saveProduct,
      save("FG-1", {
        productId,
        expectedUpdatedAt: product!.updatedAt,
        requestId: "large-warehouse-requirement",
        storageCondition: "COLD",
      }),
    );
    expect(result.value.written).toBe(true);
    expect(result.stats.ranges.finishedGoodsPallets).toBe(2);
    expect(result.stats.rangeDocs.finishedGoodsPallets ?? 0).toBe(0);
  });

  it("serializes a product requirement edit against concurrent occupancy", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet();
    const edit = await editOf(world);
    const results = await Promise.all([
      putAway(world, palletId, "RESERVE"),
      call(world, workflow.saveProduct, {
        ...edit,
        requestId: "concurrent-requirement-edit",
        storageCondition: "COLD",
      }),
    ]);
    // A place without a condition takes the pallet either way, so only the
    // edit can lose: it is refused once the pallet has its place.
    expect(expectAllowed(results[0])).toMatchObject({ written: true });
    const pallet = await world.get(palletId);
    const product = await world.get(world.products.film);
    expect(pallet).toMatchObject({ status: "RESERVED" });
    expect(product!.storageCondition).toBe(
      expectAllowed(results[1])["written"] ? "COLD" : "ANY",
    );
  });

  it("allocates distinct warehouse identities under eight concurrent writers", async () => {
    const world = await createStockWorld();
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        call(world, handling.addPallets, {
          warehouseId: world.warehouseId,
          buildingId: world.buildingId,
          requestId: `counter-load-${i}`,
          productId: world.products.film,
          pieces: 1,
          piecesPerPallet: 1,
        }),
      ),
    );
    for (const outcome of outcomes)
      expect(expectAllowed(outcome)).toMatchObject({ written: true });
    const pallets = await world.rows("finishedGoodsPallets");
    expect(pallets).toHaveLength(8);
    expect(new Set(pallets.map((row) => row.code)).size).toBe(8);
    expect(await world.rows("finishedGoodsCounters")).toHaveLength(1);
  });

  it.each(["RESERVE", "PLACE"] as const)(
    "protects the storage requirement of stock on a place (%s) but allows equivalent text and descriptive edits",
    async (how) => {
      const world = await createStockWorld();
      const palletId = await world.pallet();
      expect(expectAllowed(await putAway(world, palletId, how))).toMatchObject({
        written: true,
      });
      const edit = await editOf(world);
      expectRefused(
        await call(world, workflow.saveProduct, {
          ...edit,
          requestId: "change-requirement",
          storageCondition: "COLD",
        }),
        "LOCATION_OCCUPIED",
      );
      expectWritten(
        await call(world, workflow.saveProduct, {
          ...edit,
          requestId: "same-requirement",
          storageCondition: " any ",
          name: "Renamed film",
          notes: "Updated instructions",
        }),
      );
      expect(
        expectAllowed(
          await call(world, workflow.getProduct, {
            warehouseId: world.warehouseId,
            productId: world.products.film,
          }),
        ),
      ).toMatchObject({ name: "Renamed film", storageCondition: "any" });
      if (how === "PLACE") return;
      expect(
        expectAllowed(
          await call(world, handling.release, {
            warehouseId: world.warehouseId,
            buildingId: world.buildingId,
            requestId: "release-for-condition",
            palletIds: [palletId],
          }),
        ),
      ).toMatchObject({ written: true });
      expectWritten(
        await call(world, workflow.saveProduct, {
          ...(await editOf(world)),
          requestId: "change-after-release",
          storageCondition: "COLD",
        }),
      );
    },
  );

  it("saves incomplete drafts, resumes them and rejects invalid or duplicate products", async () => {
    const world = await createStockWorld();
    const draft = {
      warehouseId: world.warehouseId,
      requestId: "draft",
      ...fields,
      sku: "",
      name: "",
      unit: "",
      storageCondition: "",
      defaultQuantity: undefined,
      draft: true,
    };
    const productId = expectWritten(
      await call(world, workflow.saveProduct, draft),
    ) as Id<"finishedGoodsProducts">;
    expect(
      expectAllowed(await call(world, workflow.saveProduct, draft)),
    ).toMatchObject({ documentId: productId, replayed: true });
    expectRefused(
      await call(world, workflow.saveProduct, {
        ...draft,
        requestId: "invalid-active",
        draft: false,
      }),
      "FIELD_INVALID",
    );
    const activate = {
      ...fields,
      warehouseId: world.warehouseId,
      requestId: "activate",
      productId,
      sku: " fg-001 ",
      expectedUpdatedAt: (await world.get(productId))!.updatedAt,
    };
    expectWritten(await call(world, workflow.saveProduct, activate));
    expectRefused(
      await call(world, workflow.saveProduct, {
        ...fields,
        warehouseId: world.warehouseId,
        requestId: "duplicate",
        sku: "FG-001",
      }),
      "DUPLICATE_KEY",
    );
    expectRefused(
      await call(world, workflow.saveProduct, {
        ...activate,
        name: "Different",
      }),
      "REQUEST_ARGUMENT_CONFLICT",
    );
  });

  it("accepts three-decimal continuous default quantities and refuses finer precision", async () => {
    const world = await createStockWorld();
    const weighed = (sku: string, defaultQuantity: number) =>
      call(world, workflow.saveProduct, {
        ...fields,
        warehouseId: world.warehouseId,
        requestId: `product-${sku}`,
        sku,
        unit: "kg",
        defaultQuantity,
      });
    expectWritten(await weighed("KG-1", 1.125));
    expect(expectAllowed(await weighed("KG-2", 1.1234))).toMatchObject({
      written: false,
      error: { code: "FIELD_INVALID", field: "defaultQuantity" },
    });
  });

  it("denies unauthenticated, read-only, cross-tenant and mismatched-warehouse operations", async () => {
    const world = await createStockWorld();
    const palletId = await world.pallet();
    const edit = {
      ...(await editOf(world)),
      requestId: "wrong-warehouse-condition",
      storageCondition: "COLD",
    };
    const summary = catalogue.summary as unknown as {
      _handler: (ctx: unknown, args: unknown) => Promise<unknown>;
    };
    await expect(
      world.t.run((ctx) =>
        summary._handler(ctx, { warehouseId: world.warehouseId }),
      ),
    ).rejects.toThrow("ANONYMOUS");
    await expect(
      call(world, catalogue.summary, { warehouseId: world.warehouses.alphaB }),
    ).rejects.toThrow();
    await world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", world.userA),
        )
        .unique();
      await ctx.db.patch(membership!._id, { scopeMode: "ORG_WIDE" });
    });
    expect(
      await call(world, workflow.getPallet, {
        warehouseId: world.warehouses.bravoA,
        palletId,
      }),
    ).toMatchObject({ ok: true, value: null });
    expectRefused(
      await call(world, workflow.saveProduct, {
        ...edit,
        warehouseId: world.warehouses.bravoA,
      }),
      "NOT_FOUND",
    );
    await expect(
      call(world, workflow.saveProduct, {
        ...edit,
        warehouseId: world.warehouses.alphaB,
      }),
    ).rejects.toThrow("WAREHOUSE_UNKNOWN");
    const foreignProductId = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...product } = (await ctx.db.get(
        world.products.film,
      ))!;
      void _id;
      void _creationTime;
      return ctx.db.insert("finishedGoodsProducts", {
        ...product,
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
      });
    });
    expectRefused(
      await call(world, workflow.saveProduct, {
        ...edit,
        productId: foreignProductId,
        requestId: "foreign-product-condition",
      }),
      "NOT_FOUND",
    );
    const readOnly = await createStockWorld({ role: "SUPERVISOR" });
    expectDenied(
      await call(readOnly, workflow.saveProduct, {
        ...fields,
        warehouseId: readOnly.warehouseId,
        requestId: "denied",
      }),
    );
    expect(
      expectAllowed(
        await call(readOnly, catalogue.summary, {
          warehouseId: readOnly.warehouseId,
        }),
      ),
    ).toHaveProperty("status");
  });

  it("fails a complete tenant batch explicitly when its configured bound is exceeded", async () => {
    const world = await createStockWorld();
    const bounded = queryWithOrg({
      args: { warehouseId: v.id("warehouses") },
      returns: v.any(),
      permissionCode: "masterData.storageLayout.read",
      target: { table: "finishedGoodsProducts" },
      warehouseId: (a) => a.warehouseId,
      handler: async (ctx, args) =>
        ctx.tenantDb
          .byIndex("finishedGoodsProducts", "by_orgId_warehouseId_sku", [
            { field: "warehouseId", value: args.warehouseId },
          ])
          .all(1),
    });
    await expect(
      call(world, bounded, { warehouseId: world.warehouseId }),
    ).rejects.toThrow("CAPACITY_DATA_LIMIT");
  });

  it("exposes actual manage grants for UI affordances without granting supervisor writes", async () => {
    const permissions = async (role: string) =>
      expectAllowed(
        await call(await createStockWorld({ role }), readCurrent, {}),
      )["navigationPermissions"];
    expect(await permissions("ORG_ADMIN")).toContain(
      "masterData.storageLayout.manage",
    );
    const supervisor = await permissions("SUPERVISOR");
    expect(supervisor).not.toContain("masterData.storageLayout.manage");
    expect(supervisor).toContain("masterData.storageLayout.read");
  });

  it("requires product edit versions and rejects stale writes even within one frozen millisecond", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1760000000000);
    try {
      const world = await createStockWorld();
      const args = await editOf(world);
      const first = { ...args, name: "First editor", requestId: "editor-one" };
      expectWritten(await call(world, workflow.saveProduct, first));
      expectRefused(
        await call(world, workflow.saveProduct, {
          ...args,
          notes: "Second editor",
          requestId: "editor-two",
        }),
        "VERSION_CONFLICT",
      );
      expectRefused(
        await call(world, workflow.saveProduct, {
          ...args,
          expectedUpdatedAt: undefined,
          requestId: "old-client",
        }),
        "VERSION_CONFLICT",
      );
      expect(
        expectAllowed(await call(world, workflow.saveProduct, first)),
      ).toMatchObject({ replayed: true });
      expect(await world.get(world.products.film)).toMatchObject({
        updatedAt: args.expectedUpdatedAt + 1,
        name: "First editor",
      });
    } finally {
      clock.mockRestore();
    }
  });
});
