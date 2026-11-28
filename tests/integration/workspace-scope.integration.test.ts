import { describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as tenantDb from "../../convex/lib/tenantDb";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTestModuleMap,
} from "../fixtures/convex-tenant-world";

// Synthetic tenants only: the fixture world plus generated warehouses.
const MODULES: ConvexTestModuleMap = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/**/*.test.ts",
    ]) as Record<string, () => Promise<unknown>>,
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);

/** Membership A is WAREHOUSE_SCOPED (ALPHA only); membership B is ORG_WIDE. */
const A = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const B = { subject: "user_fixture_a", org_id: "org_fixture_b" };
const NO_ACCESS = { ok: true, value: { warehouse: null } };

async function world() {
  const created = await createConvexTenantWorld(MODULES);
  const authorization = await seedConvexAuthorization(created);
  return { ...created, ...authorization };
}

type World = Awaited<ReturnType<typeof world>>;

const lookup = (t: World, identity: typeof A, warehouseId: string) =>
  t.t
    .withIdentity(identity)
    .query(api.workspace.current.readWarehouseScope, { warehouseId });

const current = async (t: World, identity: typeof A) =>
  (await t.t
    .withIdentity(identity)
    .query(api.workspace.current.readCurrent, {})) as {
    ok: true;
    value: { warehouses: { id: Id<"warehouses"> }[]; complete: boolean };
  };

/** 101 more active warehouses, so the bounded list cannot hold them all. */
async function manyWarehouses(
  t: World,
  orgId: Id<"organizations">,
  assignTo?: Id<"memberships">,
): Promise<Id<"warehouses">[]> {
  return await t.t.run(async (ctx) => {
    const ids: Id<"warehouses">[] = [];
    for (let index = 0; index < 101; index += 1) {
      const code = `SYN-${String(index).padStart(3, "0")}`;
      const id = await ctx.db.insert("warehouses", {
        orgId,
        code,
        name: `Synthetic ${code}`,
        status: "ACTIVE",
      });
      ids.push(id);
      if (assignTo)
        await ctx.db.insert("membershipWarehouses", {
          orgId,
          membershipId: assignTo,
          warehouseId: id,
        });
    }
    return ids;
  });
}

describe("linked warehouse lookup", () => {
  it("returns an assigned active warehouse with its label", async () => {
    const t = await world();
    expect(await lookup(t, A, t.warehouses.alphaA)).toMatchObject({
      ok: true,
      value: {
        warehouse: {
          id: t.warehouses.alphaA,
          code: "ALPHA",
          name: "Warehouse ALPHA",
        },
      },
    });
  });

  it("answers malformed, unknown, inactive, unassigned and other-tenant links identically", async () => {
    const t = await world();
    const refused = [
      "",
      "not a warehouse id",
      "x".repeat(65),
      t.userA, // a valid ID of another table
      t.vanishedWarehouse,
      t.warehouses.deltaA, // inactive
      t.warehouses.bravoA, // same organization, not assigned to A
      t.warehouses.alphaB, // another tenant's warehouse
    ];
    for (const id of refused) {
      const outcome = await lookup(t, A, id);
      expect({ ...outcome, requestId: undefined }).toEqual({
        ...NO_ACCESS,
        requestId: undefined,
      });
    }
    // The organization-wide tenant cannot see tenant A's warehouse either.
    const foreign = await lookup(t, B, t.warehouses.alphaA);
    expect({ ...foreign, requestId: undefined }).toEqual({
      ...NO_ACCESS,
      requestId: undefined,
    });
  });

  it("authorizes a scoped member's warehouse beyond the first 100 listed", async () => {
    const t = await world();
    const ids = await manyWarehouses(t, t.orgA, t.identities.membershipA);
    const listed = await current(t, A);
    expect(listed.value.complete).toBe(false);
    const unlisted = ids.find(
      (id) => !listed.value.warehouses.some((row) => row.id === id),
    );
    expect(unlisted).toBeDefined();
    expect(await lookup(t, A, unlisted!)).toMatchObject({
      value: { warehouse: { id: unlisted } },
    });

    // Revoking the assignment refuses the same link with the same answer.
    await t.t.run(async (ctx) => {
      const row = await ctx.db
        .query("membershipWarehouses")
        .withIndex("by_orgId_membershipId_warehouseId", (q) =>
          q
            .eq("orgId", t.orgA)
            .eq("membershipId", t.identities.membershipA)
            .eq("warehouseId", unlisted!),
        )
        .unique();
      await ctx.db.delete("membershipWarehouses", row!._id);
    });
    expect(await lookup(t, A, unlisted!)).toMatchObject(NO_ACCESS);
  });

  it("authorizes an organization-wide member's warehouse beyond the first 100 listed", async () => {
    const t = await world();
    const ids = await manyWarehouses(t, t.orgB);
    const listed = await current(t, B);
    expect(listed.value.complete).toBe(false);
    const unlisted = ids.find(
      (id) => !listed.value.warehouses.some((row) => row.id === id),
    );
    expect(unlisted).toBeDefined();
    expect(await lookup(t, B, unlisted!)).toMatchObject({
      value: { warehouse: { id: unlisted } },
    });
    // Deactivating it refuses the link.
    await t.t.run(async (ctx) => {
      await ctx.db.patch("warehouses", unlisted!, { status: "INACTIVE" });
    });
    expect(await lookup(t, B, unlisted!)).toMatchObject(NO_ACCESS);
  });

  it("still authorizes a linked warehouse when the bounded assignment list has no active warehouses", async () => {
    const t = await world();
    const ids = await manyWarehouses(t, t.orgA, t.identities.membershipA);
    const listed = await current(t, A);
    expect(listed.value.warehouses).toHaveLength(100);
    const unlisted = ids.find(
      (id) => !listed.value.warehouses.some((row) => row.id === id),
    )!;
    await t.t.run(async ({ db }) => {
      for (const { id } of listed.value.warehouses)
        await db.patch("warehouses", id, { status: "INACTIVE" });
    });
    expect((await current(t, A)).value).toMatchObject({
      warehouses: [],
      complete: false,
    });
    expect(await lookup(t, A, unlisted)).toMatchObject({
      value: { warehouse: { id: unlisted } },
    });
  });

  it("reads an authorized linked warehouse beyond the bounded list exactly once", async () => {
    const t = await world();
    const ids = await manyWarehouses(t, t.orgA, t.identities.membershipA);
    const listed = await current(t, A);
    const unlisted = ids.find(
      (id) => !listed.value.warehouses.some((row) => row.id === id),
    )!;
    const createAccess = tenantDb.createTenantDocumentAccess;
    const warehouseReads: string[] = [];
    const spy = vi
      .spyOn(tenantDb, "createTenantDocumentAccess")
      .mockImplementation((scope, port) =>
        createAccess(scope, {
          ...port,
          get(table, id) {
            if (table === "warehouses") warehouseReads.push(id);
            return port.get(table, id);
          },
        }),
      );
    try {
      expect(await lookup(t, A, unlisted)).toMatchObject({
        value: { warehouse: { id: unlisted } },
      });
      expect(warehouseReads).toEqual([unlisted]);
    } finally {
      spy.mockRestore();
    }
  });
});
