import type { GenericMutationCtx } from "convex/server";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as bootstrap from "../../convex/onboarding/bootstrapOrganization";
import { PROCUREMENT_ROLES } from "../../convex/procurement/provision";
import schema, { type DataModel } from "../../convex/schema";
import { DEFAULT_ORGANIZATION_SETTINGS } from "../../convex/lib/organizationDefaults";
import { CUSTOMER_LINE_PERMISSION_CODES } from "../../convex/lib/permissions";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const modules = { "../convex/_generated/server.js": () => Promise.resolve({}) };
type Harness = ReturnType<typeof convexTest>;
type RuntimeFunction = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};

async function call(world: Harness, args: unknown) {
  return world.run((ctx) =>
    (
      bootstrap.grantFirstAdminAndCreateWarehouse as unknown as RuntimeFunction
    )._handler(ctx as GenericMutationCtx<DataModel>, args),
  );
}

describe("organization bootstrap", () => {
  it("grants the mirrored first member admin access and creates its warehouse once", async () => {
    const world = convexTest(schema, modules);
    const identity = await world.run(async (ctx) => {
      const organizationId = await ctx.db.insert("organizations", {
        clerkOrganizationId: "org_top_gold",
        name: "Top Gold",
        status: "ACTIVE",
        settings: DEFAULT_ORGANIZATION_SETTINGS,
      });
      const userId = await ctx.db.insert("users", {
        clerkUserId: "user_top_gold",
        displayName: "Top Gold administrator",
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: organizationId,
        userId,
        clerkMembershipId: "orgmem_top_gold",
        status: "ACTIVE",
        scopeMode: "WAREHOUSE_SCOPED",
        effectiveFrom: 1,
      });
      return { organizationId, membershipId };
    });

    const args = {
      clerkOrganizationId: "org_top_gold",
      clerkMembershipId: "orgmem_top_gold",
      requestId: "top-gold-bootstrap-v1",
      warehouse: { code: "TG-DEMO", name: "Top Gold Demo Warehouse" },
    };
    const first = await call(world, args);
    const second = await call(world, args);

    expect(first).toMatchObject({
      organizationId: identity.organizationId,
      membershipId: identity.membershipId,
      adminGranted: true,
      warehouseCreated: true,
    });
    expect(second).toMatchObject({
      organizationId: identity.organizationId,
      membershipId: identity.membershipId,
      adminGranted: false,
      warehouseCreated: false,
    });
    const rows = await world.run(async (ctx) => ({
      warehouses: await ctx.db.query("warehouses").collect(),
      grants: await ctx.db.query("membershipRoles").collect(),
      scopes: await ctx.db.query("membershipWarehouses").collect(),
      audits: await ctx.db.query("auditEvents").collect(),
    }));
    expect(rows.warehouses).toHaveLength(1);
    expect(rows.grants).toHaveLength(1);
    expect(rows.scopes).toHaveLength(1);
    expect(rows.audits).toHaveLength(1);
  });
});

describe("provisioning keeps seeded roles fixed and custom copies untouched (E2.2)", () => {
  const MODULES = {
    "../convex/authorization/roles.ts": () =>
      import("../../convex/authorization/roles"),
    "../convex/authorization/migration.ts": () =>
      import("../../convex/authorization/migration"),
    "../convex/procurement/provision.ts": () =>
      import("../../convex/procurement/provision"),
    "../convex/customerLine/provision.ts": () =>
      import("../../convex/customerLine/provision"),
  };
  const codesOf = (world: ConvexTenantWorld, roleId: Id<"roles">) =>
    world.t.run(async (ctx) =>
      (
        await ctx.db
          .query("rolePermissions")
          .withIndex("by_orgId_roleId_permissionCode", (q) =>
            q.eq("orgId", world.orgA).eq("roleId", roleId),
          )
          .collect()
      )
        .map((row) => row.permissionCode)
        .sort(),
    );

  async function backfilledWorld() {
    const world = await createConvexTenantWorld(MODULES);
    const auth = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    await world.t.run((ctx) =>
      ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" }),
    );
    await world.t.mutation(
      internal.authorization.migration.backfillGranularPermissions,
      { orgId: world.orgA },
    );
    await world.t.mutation(internal.authorization.roles.setFeatureSwitch, {
      orgId: world.orgA,
      switchKey: "access.roles",
      enabled: true,
      operatorUserId: world.userA,
      operatorRef: "atiz-operator-fixture",
    });
    return { world, auth };
  }

  it("still upgrades a backfilled seeded Org admin, and the 5 Purchasing roles refuse edits and copy exactly", async () => {
    const { world } = await backfilledWorld();
    const enabled = await world.t.mutation(
      internal.procurement.provision.enableForOrganization,
      { orgId: world.orgA },
    );
    expect(enabled).toMatchObject({ orgAdmin: "upgraded" });
    expect(enabled.customAdminRoleIds).toBeUndefined();

    const actor = world.t.withIdentity({
      subject: "user_fixture_a",
      org_id: "org_fixture_a",
    });
    const keys = Object.keys(PROCUREMENT_ROLES);
    expect(keys).toHaveLength(5);
    for (const key of keys) {
      const role = await world.t.run((ctx) =>
        ctx.db
          .query("roles")
          .withIndex("by_orgId_key", (q) =>
            q.eq("orgId", world.orgA).eq("key", key),
          )
          .unique(),
      );
      expect(role).toMatchObject({ seeded: true });
      const roleId = role!._id;
      const edit = await actor.mutation(
        api.authorization.roles.updateRoleCells,
        {
          requestId: `edit-${key}`,
          roleId,
          permissionCodes: await codesOf(world, roleId),
        },
      );
      const archive = await actor.mutation(
        api.authorization.roles.archiveRole,
        {
          requestId: `archive-${key}`,
          roleId,
        },
      );
      for (const outcome of [edit, archive])
        expect(outcome).toMatchObject({
          ok: true,
          value: { ok: false, code: "ROLE_SEEDED" },
        });
      const copy = await actor.mutation(api.authorization.roles.duplicateRole, {
        requestId: `copy-${key}`,
        sourceRoleId: roleId,
        name: `Copy of ${key}`,
      });
      if (!copy.ok || !copy.value.ok) throw new Error(`copy of ${key} failed`);
      expect(await codesOf(world, copy.value.roleId as Id<"roles">)).toEqual(
        await codesOf(world, roleId),
      );
    }
  });

  it("adds 0 grants to a custom copy of Org admin and reports it", async () => {
    const { world, auth } = await backfilledWorld();
    const orgAdmin = auth.rolesA.get("ORG_ADMIN")!;
    const copy = await world.t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key: "custom_org_admin",
        name: "Our administrators",
        status: "ACTIVE",
        seeded: false,
      });
      const source = await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q.eq("orgId", world.orgA).eq("roleId", orgAdmin),
        )
        .collect();
      for (const { permissionCode } of source)
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId,
          permissionCode,
        });
      await ctx.db.patch(auth.membershipRoleA, { roleId });
      return roleId;
    });
    const before = await codesOf(world, copy);
    const enabled = await world.t.mutation(
      internal.procurement.provision.enableForOrganization,
      { orgId: world.orgA },
    );
    expect(enabled).toMatchObject({
      orgAdmin: "upgraded",
      customAdminRoleIds: [copy],
    });
    expect(await codesOf(world, copy)).toEqual(before);
  });

  it("adds Customer LINE grants only to the backfilled seeded Org admin, never a custom copy (E7.4)", async () => {
    const { world, auth } = await backfilledWorld();
    const orgAdmin = auth.rolesA.get("ORG_ADMIN")!;
    const copy = await world.t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key: "custom_org_admin",
        name: "Our administrators",
        status: "ACTIVE",
        seeded: false,
      });
      for (const { permissionCode } of await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q.eq("orgId", world.orgA).eq("roleId", orgAdmin),
        )
        .collect())
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId,
          permissionCode,
        });
      return roleId;
    });
    const [adminBefore, copyBefore] = [
      await codesOf(world, orgAdmin),
      await codesOf(world, copy),
    ];
    expect(
      await world.t.mutation(
        internal.customerLine.provision.grantOrgAdminLineAccess,
        { orgId: world.orgA },
      ),
    ).toEqual({
      status: "upgraded",
      added: CUSTOMER_LINE_PERMISSION_CODES.length,
    });
    expect(await codesOf(world, orgAdmin)).toEqual(
      [...adminBefore, ...CUSTOMER_LINE_PERMISSION_CODES].sort(),
    );
    expect(await codesOf(world, copy)).toEqual(copyBefore);
  });
});
