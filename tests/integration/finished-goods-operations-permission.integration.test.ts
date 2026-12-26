/**
 * #353: daily Finished Goods work has its own permission, split from
 * Building layouts editing. Each direction is least privilege, and a role
 * saved before the split keeps its daily work until the backfill makes the
 * grant explicit.
 */
import { describe, expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as batches from "../../convex/finishedGoods/batches";
import * as workflow from "../../convex/finishedGoods/workflow";
import { apply } from "../../convex/storageLayouts/plans";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import {
  call,
  expectAllowed,
  expectDenied,
  expectWritten,
} from "../fixtures/domain-results";

const READ = "masterData.storageLayout.read";
const OPERATE = "finishedGoods.operations.manage";
const LAYOUT = "masterData.storageLayout.manage";
const MODULES = {
  "../convex/authorization/operationsSplit.ts": () =>
    import("../../convex/authorization/operationsSplit"),
};

/**
 * Org A's caller holds one custom role with `codes`. A role saved since
 * the split carries `operationsSplitAt`; one saved before does not.
 */
async function setup(codes: readonly string[], saved: "split" | "legacy") {
  const world = await createConvexTenantWorld(MODULES);
  const auth = await seedConvexAuthorization(world, {
    roleA: "FLOOR",
    extraRoles: [{ key: "FLOOR", permissionCodes: codes }],
  });
  const roleId = auth.rolesA.get("FLOOR")!;
  const warehouseId = world.warehouses.alphaA;
  if (saved === "split")
    await world.t.run((ctx) => ctx.db.patch(roleId, { operationsSplitAt: 1 }));
  return { world, roleId, warehouseId };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Daily work: a product and two packed pallets of it. */
async function packGoods({ world, warehouseId }: Setup) {
  const product = await call(world, workflow.saveProduct, {
    warehouseId,
    requestId: "product-1",
    sku: "FG-1",
    name: "Boxes",
    unit: "pieces",
    storageFormat: "PALLET",
    defaultQuantity: 500,
    storageCondition: "Dry",
    draft: false,
  });
  if (!(product as { ok: boolean }).ok) return product;
  const row = {
    quantity: 500,
    lengthMm: 1_200,
    widthMm: 1_000,
    heightMm: 1_400,
    dimensionsChecked: true,
  };
  return call(world, batches.commitBatch, {
    warehouseId,
    requestId: "batch-1",
    productId: expectWritten(product),
    totalQuantity: 1_000,
    storageFormat: "PALLET",
    packages: [row, row],
  });
}
async function expectPacked(state: Setup) {
  expect(expectAllowed(await packGoods(state))).toMatchObject({
    written: true,
    palletIds: [expect.any(String), expect.any(String)],
  });
}

const applyLayout = ({ world, warehouseId }: Setup) =>
  call(world, apply, { warehouseId, key: "FG1" });

describe("Finished Goods operations without Building layouts (#353)", () => {
  it("lets floor staff pack goods but never change the layout", async () => {
    const state = await setup([READ, OPERATE], "split");

    await expectPacked(state);

    expectDenied(await applyLayout(state));
  });

  it("lets a layout role saved since the split apply layouts but not pack goods", async () => {
    const state = await setup([READ, LAYOUT], "split");

    expectDenied(await packGoods(state));

    expect(await applyLayout(state)).toMatchObject({ ok: true });
  });

  it("keeps daily work for a layout role saved before the split", async () => {
    const state = await setup([READ, LAYOUT], "legacy");

    await expectPacked(state);
  });
});

describe("Finished Goods operations backfill (#353)", () => {
  it("grants the code to each legacy layout role once and leaves the rest alone", async () => {
    const state = await setup([READ, LAYOUT], "legacy");
    const { world, roleId } = state;
    const others = await world.t.run(async (ctx) => {
      const insertRole = (key: string, splitAt?: number) =>
        ctx.db.insert("roles", {
          orgId: world.orgA,
          key,
          name: key,
          description: "Test-only role.",
          status: "ACTIVE",
          seeded: false,
          ...(splitAt === undefined ? {} : { operationsSplitAt: splitAt }),
        });
      const editor = await insertRole("EDITOR", 7);
      const reader = await insertRole("READER");
      for (const [role, code] of [
        [editor, READ],
        [editor, LAYOUT],
        [reader, READ],
      ] as const)
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId: role,
          permissionCode: code,
        });
      return { editor, reader };
    });
    const codesOf = (role: Id<"roles">) =>
      world.t.run(async (ctx) =>
        (
          await ctx.db
            .query("rolePermissions")
            .withIndex("by_orgId_roleId_permissionCode", (q) =>
              q.eq("orgId", world.orgA).eq("roleId", role),
            )
            .collect()
        )
          .map((row) => row.permissionCode)
          .sort(),
      );

    expect(
      await world.t.query(internal.authorization.operationsSplit.verify, {}),
    ).toMatchObject({
      isDone: true,
      bridged: expect.arrayContaining([
        { orgId: world.orgA, roleIds: [roleId] },
      ]),
    });

    const first = await world.t.mutation(
      internal.authorization.operationsSplit.backfill,
      {},
    );
    expect(first).toMatchObject({ isDone: true, incompleteOrgIds: [] });
    expect(first.rolesGranted).toBeGreaterThanOrEqual(1);
    expect(await codesOf(roleId)).toEqual([OPERATE, READ, LAYOUT].sort());
    expect(await world.t.run((ctx) => ctx.db.get(roleId))).toMatchObject({
      operationsSplitAt: expect.any(Number),
    });
    expect(await codesOf(others.editor)).toEqual([READ, LAYOUT].sort());
    expect(await codesOf(others.reader)).toEqual([READ]);

    expect(
      await world.t.mutation(
        internal.authorization.operationsSplit.backfill,
        {},
      ),
    ).toMatchObject({ rolesGranted: 0, rolesMarked: 0, isDone: true });
    expect(await codesOf(roleId)).toEqual([OPERATE, READ, LAYOUT].sort());
    expect(
      await world.t.query(internal.authorization.operationsSplit.verify, {}),
    ).toEqual({
      isDone: true,
      continueCursor: expect.any(String),
      bridged: [],
    });

    await expectPacked(state);
  });
});
