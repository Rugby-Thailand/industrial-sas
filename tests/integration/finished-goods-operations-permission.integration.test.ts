/**
 * #353: daily Finished Goods work has its own permission, split from
 * Building layouts editing. Each direction is least privilege, and a role
 * saved before the split keeps its daily work until the backfill makes the
 * grant explicit.
 */
import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as workflow from "../../convex/finishedGoods/workflow";
import type { DataModel } from "../../convex/schema";
import {
  activateStorageBuilding,
  archiveStorageBuilding,
} from "../../convex/storageLayouts/writes";
import { updateStorageZone } from "../../convex/storageLayouts/zones";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { currentStorageRevision } from "../fixtures/storage-record-revision";

const READ = "masterData.storageLayout.read";
const OPERATE = "finishedGoods.operations.manage";
const LAYOUT = "masterData.storageLayout.manage";
const MODULES = {
  "../convex/authorization/operationsSplit.ts": () =>
    import("../../convex/authorization/operationsSplit"),
};

interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
): Promise<Record<string, unknown>> {
  return (await world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        args,
      ),
    )) as Record<string, unknown>;
}
function written(result: Record<string, unknown>): string {
  expect(result["ok"], JSON.stringify(result)).toBe(true);
  const body = result["value"] as Record<string, unknown>;
  expect(body["written"], JSON.stringify(body)).toBe(true);
  return body["documentId"] as string;
}
function denied(result: Record<string, unknown>) {
  expect(result).toMatchObject({
    ok: false,
    denial: { code: "AUTHORIZATION_DENIED" },
  });
}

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
  const layout = await world.t.run(async (ctx) => {
    if (saved === "split") await ctx.db.patch(roleId, { operationsSplitAt: 1 });
    const now = Date.now();
    const orgId = world.orgA;
    const stamps = {
      createdAt: now,
      createdByUserId: world.userA,
      updatedAt: now,
      updatedByUserId: world.userA,
    };
    const area = {
      widthMm: 10_000,
      depthMm: 10_000,
      grossAreaSqMm: 100_000_000,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 100_000_000,
    };
    const buildingId = await ctx.db.insert("storageBuildings", {
      orgId,
      warehouseId,
      code: "BLDG-A",
      name: "Building A",
      defaultFloorHeightMm: 3_000,
      floorCount: 1,
      totalHeightMm: 3_000,
      status: "ACTIVE",
      version: 1,
      ...area,
      ...stamps,
    });
    const floorId = await ctx.db.insert("storageFloors", {
      orgId,
      warehouseId,
      buildingId,
      floorNumber: 1,
      heightMm: 3_000,
      version: 1,
      updatedAt: now,
      updatedByUserId: world.userA,
      ...area,
    });
    const locationId = await ctx.db.insert("locations", {
      orgId,
      warehouseId,
      code: "BLDG-A-F01-Z01",
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    const zoneId = await ctx.db.insert("storageZones", {
      orgId,
      warehouseId,
      buildingId,
      floorId,
      locationId,
      code: "BLDG-A-F01-Z01",
      label: "FG-1",
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 1_000,
      yMm: 2_000,
      widthMm: 2_000,
      depthMm: 2_000,
      maxStackHeightMm: 3_000,
      status: "ACTIVE",
      ...stamps,
    });
    return { buildingId, zoneId };
  });
  return { world, roleId, warehouseId, ...layout };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Daily work: a product, a measured pallet and a reservation. */
async function storePallet({ world, warehouseId, zoneId }: Setup) {
  return call(world, workflow.saveProduct, {
    warehouseId,
    requestId: "product-1",
    sku: "FG-1",
    name: "Boxes",
    unit: "pieces",
    storageFormat: "PALLET",
    defaultQuantity: 500,
    storageCondition: "Dry",
    draft: false,
  }).then(async (product) => {
    if (product["ok"] !== true) return product;
    const productId = written(product);
    const palletId = written(
      await call(world, workflow.createPallet, {
        warehouseId,
        requestId: "pallet-1",
        productId,
      }),
    );
    written(
      await call(world, workflow.saveMeasurement, {
        expectedMeasurementUpdatedAt: (await world.t.run((ctx) =>
          ctx.db.get(palletId as Id<"finishedGoodsPallets">),
        ))!.updatedAt,
        warehouseId,
        requestId: "measure-1",
        palletId,
        quantity: 500,
        lengthMm: 1_200,
        widthMm: 1_000,
        heightMm: 1_400,
      }),
    );
    return call(world, workflow.reserve, {
      warehouseId,
      palletId,
      zoneId,
      requestId: "reserve-1",
      xMm: 0,
      yMm: 0,
      rotation: 0,
    });
  });
}

async function editZone({ world, warehouseId, zoneId }: Setup) {
  return call(world, updateStorageZone, {
    expectedRevision: await currentStorageRevision(
      world,
      "storageZones",
      zoneId as string,
    ),
    warehouseId,
    zoneId,
    requestId: "zone-edit",
    label: "FG-1",
    xMm: 2_000,
    yMm: 2_000,
    widthMm: 2_000,
    depthMm: 2_000,
    maxStackHeightMm: 3_000,
  });
}
const buildingStatus = (state: Setup, requestId: string) => ({
  warehouseId: state.warehouseId,
  buildingId: state.buildingId,
  requestId,
  expectedVersion: 1,
});

describe("Finished Goods operations without Building layouts (#353)", () => {
  it("lets floor staff store a pallet but never edit, activate or archive the layout", async () => {
    const state = await setup([READ, OPERATE], "split");

    written(await storePallet(state));

    denied(await editZone(state));
    denied(
      await call(
        state.world,
        activateStorageBuilding,
        buildingStatus(state, "activate"),
      ),
    );
    denied(
      await call(
        state.world,
        archiveStorageBuilding,
        buildingStatus(state, "archive"),
      ),
    );
  });

  it("lets a layout editor saved since the split edit spots but not store pallets", async () => {
    const state = await setup([READ, LAYOUT], "split");

    denied(await storePallet(state));

    written(await editZone(state));
  });

  it("keeps daily work for a layout role saved before the split", async () => {
    const state = await setup([READ, LAYOUT], "legacy");

    written(await storePallet(state));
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

    written(await storePallet(state));
  });
});
