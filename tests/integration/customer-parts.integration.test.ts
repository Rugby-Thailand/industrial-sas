import { describe, expect, it } from "vitest";

import * as linking from "../../convex/customers/linking";
import * as records from "../../convex/customers/records";
import * as catalogue from "../../convex/finishedGoods/catalogue";
import * as workflow from "../../convex/finishedGoods/workflow";
import { PRODUCT_SUMMARY_VERSION } from "../../convex/lib/finishedGoodsSummary";
import { NAVIGATION_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import { newFilters } from "../../src/features/finishedGoods/catalogueFilters";
import { customerWorld } from "../fixtures/customer-world";
import { call, expectRefused, expectWritten } from "../fixtures/domain-results";

const PRODUCT = {
  sku: "P-1",
  name: "Bracket",
  unit: "PCS",
  storageFormat: "BOX",
  storageCondition: "ANY",
  draft: false,
};

async function parts() {
  const base = await customerWorld();
  const { world, customerId } = base;
  const warehouseId = world.warehouses.alphaA;
  let requests = 0;
  const save = (fields: object) =>
    call(world, workflow.saveProduct, {
      warehouseId,
      requestId: `product-${(requests += 1)}`,
      ...PRODUCT,
      customerLink: { action: "SET", customerId },
      ...fields,
    });
  const stored = async (sku: string) =>
    (await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsProducts").collect(),
    ))!.find((product) => product.sku === sku)!;
  const edit = async (sku: string, fields: object) => {
    const product = await stored(sku);
    return save({
      sku,
      productId: product._id,
      expectedUpdatedAt: product.updatedAt,
      customerLink: { action: "KEEP" },
      ...fields,
    });
  };
  return { ...base, warehouseId, save, stored, edit };
}

describe("a customer's products to choose from", () => {
  it("lists only their products in warehouses the reader may see", async () => {
    const { world, customerId, product, run, seeEveryWarehouse } =
      await customerWorld();
    const mine = await product("P-1");
    await product("P-2", { customerId: undefined });
    await product("P-3", { warehouseId: world.warehouses.bravoA });
    const read = () => run(records.listCustomerProductChoices, { customerId });
    expect(await read()).toEqual({
      products: [{ productId: mine, name: "Product P-1", sku: "P-1" }],
      complete: true,
    });
    await seeEveryWarehouse();
    expect(await read()).toMatchObject({
      products: [{ sku: "P-1" }, { sku: "P-3" }],
    });
  });

  it("is complete at exactly the limit, over all warehouses together", async () => {
    const { world, customerId, product, run, seeEveryWarehouse } =
      await customerWorld();
    await seeEveryWarehouse();
    for (let i = 0; i < 100; i += 1)
      await product(`P-${i}`, {
        warehouseId: world.warehouses[i < 60 ? "alphaA" : "bravoA"],
      });
    const read = () =>
      run<{ products: unknown[]; complete: boolean }>(
        records.listCustomerProductChoices,
        { customerId },
      );
    const full = await read();
    expect(full.products).toHaveLength(100);
    expect(full.complete).toBe(true);
    await product("P-100", { warehouseId: world.warehouses.charlieA });
    const over = await read();
    expect(over.products).toHaveLength(100);
    expect(over.complete).toBe(false);
  });

  it("offers nothing to someone who may only work in warehouses", async () => {
    const { customerId, product, run } = await customerWorld({
      roleA: "CUSTOMER_EDITOR",
      extraRoles: [
        {
          key: "CUSTOMER_EDITOR",
          permissionCodes: [
            "masterData.customer.read",
            NAVIGATION_PERMISSION.finishedGoodsOperations,
          ],
        },
      ],
    });
    await product("P-1");
    expect(
      await run(records.listCustomerProductChoices, { customerId }),
    ).toEqual({ products: [], complete: true });
  });
});

describe("customer part numbers on a product", () => {
  it("saves them, keeps them when omitted and clears them when emptied", async () => {
    const { save, stored, edit } = await parts();
    expectWritten(
      await save({
        customerPartNo: " ab-001 ",
        customerPartName: "Bracket, left",
        standardPackQty: 50,
      }),
    );
    expect(await stored("P-1")).toMatchObject({
      customerPartNo: "ab-001",
      customerPartKey: "AB-001",
      customerPartName: "Bracket, left",
      standardPackQty: 50,
    });
    // An older client, or staff who do not see these fields, sends none.
    expectWritten(await edit("P-1", { name: "Bracket v2" }));
    expect(await stored("P-1")).toMatchObject({
      name: "Bracket v2",
      customerPartNo: "ab-001",
      standardPackQty: 50,
    });
    expectWritten(
      await edit("P-1", { customerPartNo: "", standardPackQty: null }),
    );
    const cleared = await stored("P-1");
    expect(cleared.customerPartNo).toBeUndefined();
    expect(cleared.customerPartKey).toBeUndefined();
    expect(cleared.standardPackQty).toBeUndefined();
    expect(cleared.customerPartName).toBe("Bracket, left");
  });

  it("belongs to the linked customer: one product each, and none without a link", async () => {
    const { save, stored, edit, seed } = await parts();
    await save({ customerPartNo: "AB-001" });
    expectRefused(
      await save({ sku: "P-2", customerPartNo: "ab-0 01" }),
      "DUPLICATE_PART_NO",
    );
    const beta = await seed((_ctx, { customer }) => customer("B", "Beta"));
    expectWritten(
      await save({
        sku: "P-3",
        customerPartNo: "AB-001",
        customerLink: { action: "SET", customerId: beta },
      }),
    );
    expectRefused(
      await save({
        sku: "P-4",
        customerPartNo: "AB-9",
        customerLink: { action: "KEEP" },
      }),
      "CUSTOMER_REQUIRED",
    );
    // Moving a product to another customer does not carry the old number over.
    expectWritten(
      await edit("P-1", {
        customerLink: { action: "SET", customerId: beta },
      }),
    );
    expect((await stored("P-1")).customerPartNo).toBeUndefined();
  });

  it("finds a product by its customer part number", async () => {
    const { world, save, run, seed, warehouseId } = await parts();
    await seed((ctx) =>
      ctx.db.insert("finishedGoodsSummaryReadiness", {
        orgId: world.orgA,
        warehouseId,
        version: PRODUCT_SUMMARY_VERSION,
        ready: true,
        continuationKey: crypto.randomUUID(),
        generation: 1,
      }),
    );
    await save({ customerPartNo: "AB-001" });
    await save({ sku: "P-2", name: "Plate" });
    const found = await run<{ page: { sku: string }[] }>(catalogue.page, {
      warehouseId,
      pageSize: 20,
      tab: "products",
      locale: "en",
      filters: newFilters(),
      search: "ab-001",
    });
    expect(JSON.stringify(found)).toContain("P-1");
    expect(JSON.stringify(found)).not.toContain("P-2");
  });
});

it("suggests a customer whose part number is on the ticket, with the reason", async () => {
  const { save, run, seed, customerId } = await parts();
  await save({ customerPartNo: "AB-001" });
  await seed(async (_ctx, { scan }) => {
    await scan("FO-1", "2026-12-08", {
      customer: "ACM",
      partName: "ab 001",
      customerReviewPending: true,
    });
    await scan("FO-2", "2026-12-08", {
      customer: "ACM",
      partName: "ab-001",
      customerReviewPending: true,
    });
    await scan("FO-3", "2026-12-08", {
      customer: "Unknown Co",
      partName: "ZZ-9",
      customerReviewPending: true,
    });
  });
  const queue = await run<{
    groups: { partMatches: unknown[]; scans: { factoryOrder: string }[] }[];
  }>(linking.listUnresolvedNames, {});
  const matched = queue.groups.filter((group) => group.partMatches.length);
  expect(matched).toHaveLength(1);
  // Punctuation is part of the number, so "ab 001" is a different part.
  expect(matched[0]!.partMatches).toEqual([
    expect.objectContaining({
      customerId,
      name: "Acme Parts",
      partNo: "AB-001",
      factoryOrder: "FO-2",
    }),
  ]);
});
