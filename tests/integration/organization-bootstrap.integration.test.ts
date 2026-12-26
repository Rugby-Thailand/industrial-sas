import type { GenericMutationCtx } from "convex/server";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as bootstrap from "../../convex/onboarding/bootstrapOrganization";
import { PROCUREMENT_ROLES } from "../../convex/procurement/provision";
import schema, { type DataModel } from "../../convex/schema";
import { DEFAULT_ORGANIZATION_SETTINGS } from "../../convex/lib/organizationDefaults";
import { seedAuthorizationForOrganization } from "../../convex/lib/authorizationSeedConvex";
import {
  CUSTOMER_LINE_PERMISSION_CODES,
  DEFAULT_ROLES,
  STOCK_PERMISSION_CODES,
} from "../../convex/lib/permissions";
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
        clerkOrganizationId: "org_demo_factory",
        name: "Demo Factory",
        status: "ACTIVE",
        settings: DEFAULT_ORGANIZATION_SETTINGS,
      });
      const userId = await ctx.db.insert("users", {
        clerkUserId: "user_demo_factory",
        displayName: "Demo Factory administrator",
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: organizationId,
        userId,
        clerkMembershipId: "orgmem_demo_factory",
        status: "ACTIVE",
        scopeMode: "WAREHOUSE_SCOPED",
        effectiveFrom: 1,
      });
      return { organizationId, membershipId };
    });

    const args = {
      clerkOrganizationId: "org_demo_factory",
      clerkMembershipId: "orgmem_demo_factory",
      requestId: "demo-factory-bootstrap-v1",
      warehouse: { code: "WH-DEMO", name: "Demo Warehouse" },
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

describe("built-in roles list their own cells (E2.1)", () => {
  const MODULES = {
    "../convex/onboarding/bootstrapOrganization.ts": () =>
      import("../../convex/onboarding/bootstrapOrganization"),
  };
  const grantsByRole = (world: ConvexTenantWorld, orgId: Id<"organizations">) =>
    world.t.run(async (ctx) => {
      const grants: Record<string, string[]> = {};
      for (const role of await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId))
        .collect())
        grants[role.key] = (
          await ctx.db
            .query("rolePermissions")
            .withIndex("by_orgId_roleId_permissionCode", (q) =>
              q.eq("orgId", orgId).eq("roleId", role._id),
            )
            .collect()
        )
          .map((row) => row.permissionCode)
          .sort();
      return grants;
    });

  it("gives an organization from before them the new HR and payroll roles, and changes no role it has", async () => {
    const world = await createConvexTenantWorld({
      "../convex/authorization/builtinRoles.ts": () =>
        import("../../convex/authorization/builtinRoles"),
    });
    const NEW = ["HR_OFFICER", "PAYROLL_OFFICER", "PAYROLL_APPROVER"];
    await seedConvexAuthorization(world);
    // The organization as it was: without the three, and with roles somebody
    // edited, archived and gave to people.
    await world.t.run(async (ctx) => {
      for (const role of await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) => q.eq("orgId", world.orgA))
        .collect()) {
        const grants = await ctx.db
          .query("rolePermissions")
          .withIndex("by_orgId_roleId_permissionCode", (q) =>
            q.eq("orgId", world.orgA).eq("roleId", role._id),
          )
          .collect();
        if (NEW.includes(role.key)) {
          for (const { _id } of grants) await ctx.db.delete(_id);
          await ctx.db.delete(role._id);
        }
        if (role.key === "HR_SUPERVISOR")
          for (const { _id } of grants) await ctx.db.delete(_id);
        if (role.key === "HR_EMPLOYEE")
          await ctx.db.patch(role._id, { status: "ARCHIVED" });
      }
    });
    const stored = () =>
      world.t.run(async (ctx) => ({
        roles: await ctx.db.query("roles").collect(),
        given: await ctx.db.query("membershipRoles").collect(),
      }));
    const before = await stored();
    const cellsBefore = await grantsByRole(world, world.orgA);

    const run = (args: { cursor?: string }) =>
      world.t.mutation(internal.authorization.builtinRoles.seed, args);
    expect(await run({})).toMatchObject({
      organizations: before.roles.length === 0 ? 0 : 2,
      rolesInserted: 3,
      isDone: true,
    });

    const after = await stored();
    const known = new Set(before.roles.map(({ _id }) => _id));
    expect(after.roles.filter(({ _id }) => known.has(_id))).toEqual(
      before.roles,
    );
    expect(
      after.roles
        .filter(({ _id }) => !known.has(_id))
        .map(({ key, orgId, seeded, status }) => ({
          key,
          orgId,
          seeded,
          status,
        })),
    ).toEqual(
      NEW.map((key) => ({
        key,
        orgId: world.orgA,
        seeded: true,
        status: "ACTIVE",
      })),
    );
    // Nobody was given anything.
    expect(after.given).toEqual(before.given);
    const cells = await grantsByRole(world, world.orgA);
    expect(cells).toMatchObject(cellsBefore);
    for (const key of NEW)
      expect(cells[key]).toEqual(
        [
          ...DEFAULT_ROLES.find((role) => role.key === key)!.permissionCodes,
        ].sort(),
      );
    expect(await run({})).toMatchObject({ rolesInserted: 0 });
  });

  it("gives the first admin Access administration and every seeded role the same cells as an existing organization", async () => {
    const world = await createConvexTenantWorld(MODULES);
    // An existing organization seeded directly.
    await world.t.run((ctx) =>
      seedAuthorizationForOrganization(ctx, world.orgA),
    );
    // A new organization through onboarding.
    const fresh = await world.t.run(async (ctx) => {
      const orgId = await ctx.db.insert("organizations", {
        clerkOrganizationId: "org_new_tenant",
        name: "New tenant",
        status: "ACTIVE",
        settings: DEFAULT_ORGANIZATION_SETTINGS,
      });
      await ctx.db.insert("memberships", {
        orgId,
        userId: world.userA,
        clerkMembershipId: "orgmem_new_tenant",
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 1,
      });
      return orgId;
    });
    await world.t.mutation(
      internal.onboarding.bootstrapOrganization
        .grantFirstAdminAndCreateWarehouse,
      {
        clerkOrganizationId: "org_new_tenant",
        clerkMembershipId: "orgmem_new_tenant",
        requestId: "new-tenant-bootstrap",
        warehouse: { code: "NEW", name: "New warehouse" },
      },
    );

    const existing = await grantsByRole(world, world.orgA);
    const created = await grantsByRole(world, fresh);
    expect(created).toEqual(existing);
    // Each role holds exactly what a new organization held before the
    // grid cells moved into DEFAULT_ROLES: its codes plus the backfill's,
    // with Finished Goods operations beside layout editing (#353).
    const planner = [
      "masterData.warehouse.read",
      "masterData.storageLayout.read",
      "masterData.storageLayout.manage",
      "finishedGoods.operations.manage",
      "masterData.storageLayout.activate",
      "masterData.storageLayout.create",
      "masterData.storageLayout.update",
      "masterData.storageLayout.archive",
      "finishedGoods.scanRecords.read",
      "finishedGoods.scanRecords.create",
      "finishedGoods.scanRecords.update",
      "finishedGoods.scanRecords.delete",
      "finishedGoods.dashboard.read",
      "finishedGoods.dashboard.configure",
    ];
    const stock = [
      "stock.pallets.move",
      "stock.goods.handle",
      "stock.count",
      "stock.plan",
      "stock.approve",
      "stock.places",
      "stock.costs",
    ];
    const hrAdmin = [
      "hr.self.access",
      "hr.team.review",
      "hr.people.read",
      "hr.people.manage",
      "hr.private.read",
      "hr.private.manage",
      "hr.requests.manage",
      "hr.schedule.manage",
      "hr.warnings.manage",
      "hr.announcements.manage",
      "hr.payslips.manage",
      "hr.rules.manage",
      "hr.period.close",
      "hr.period.export",
      "hr.holidays.read",
      "hr.holidays.create",
      "hr.holidays.update",
      "hr.holidays.delete",
      "access.basicRoles.assign",
      // Stored beside all of the above, so undoing the split keeps access.
      "hr.admin.manage",
    ];
    const expected: Record<string, string[]> = {
      ORG_ADMIN: [
        ...planner,
        ...stock,
        ...hrAdmin,
        "aiUsage.read",
        "aiUsage.configure",
        "masterData.customer.read",
        "masterData.customer.manage",
        "masterData.customer.create",
        "masterData.customer.archive",
        "access.roles.read",
        "access.roles.manage",
      ],
      WAREHOUSE_MANAGER: [...planner, ...stock],
      HR_EMPLOYEE: ["hr.self.access"],
      HR_SUPERVISOR: ["hr.self.access", "hr.team.review"],
      HR_ADMIN: hrAdmin,
      SUPERVISOR: [
        "masterData.warehouse.read",
        "masterData.storageLayout.read",
        "finishedGoods.scanRecords.read",
        "finishedGoods.dashboard.read",
      ],
    };
    expect(Object.keys(created).sort()).toEqual(
      DEFAULT_ROLES.map(({ key }) => key).sort(),
    );
    for (const [key, codes] of Object.entries(expected))
      expect([key, created[key]]).toEqual([key, [...codes].sort()]);

    // Onboarding still assigns a seeded role that carries its cells.
    const membershipId = await world.t.run(
      async (ctx) =>
        (await ctx.db
          .query("memberships")
          .withIndex("by_orgId_clerkMembershipId", (q) =>
            q.eq("orgId", fresh).eq("clerkMembershipId", "orgmem_new_tenant"),
          )
          .unique())!._id,
    );
    expect(
      await world.t.mutation(
        internal.onboarding.bootstrapOrganization.setMemberAccess,
        {
          orgId: fresh,
          membershipId,
          requestId: "new-tenant-manager",
          change: { kind: "role", role: "WAREHOUSE_MANAGER", granted: true },
        },
      ),
    ).toEqual({ changed: true, replayed: false });
  });

  it("takes a role that still waits for its stock rights, but not one with a few of them", async () => {
    const world = await createConvexTenantWorld(MODULES);
    const { rolesA, identities } = await seedConvexAuthorization(world, {
      roleA: "ORG_ADMIN",
    });
    const managers = rolesA.get("WAREHOUSE_MANAGER")!;
    const drop = (codes: readonly string[]) =>
      world.t.run(async (ctx) => {
        for (const grant of await ctx.db.query("rolePermissions").collect())
          if (grant.roleId === managers && codes.includes(grant.permissionCode))
            await ctx.db.delete("rolePermissions", grant._id);
      });
    const assign = (requestId: string, granted: boolean) =>
      world.t.mutation(
        internal.onboarding.bootstrapOrganization.setMemberAccess,
        {
          orgId: world.orgA,
          membershipId: identities.membershipA,
          requestId,
          change: { kind: "role", role: "WAREHOUSE_MANAGER", granted },
        },
      );
    await drop(["stock.costs"]);
    await expect(assign("some-stock-rights", true)).rejects.toThrow(
      "ROLE_CUSTOMIZED",
    );
    await drop(STOCK_PERMISSION_CODES);
    expect(await assign("no-stock-rights", true)).toMatchObject({
      changed: true,
    });
  });
});

describe("provisioning keeps seeded roles fixed and custom copies untouched (E2.2)", () => {
  const MODULES = {
    "../convex/authorization/roles.ts": () =>
      import("../../convex/authorization/roles"),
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

  async function seededWorld() {
    const world = await createConvexTenantWorld(MODULES);
    const auth = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    await world.t.run((ctx) =>
      ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" }),
    );
    return { world, auth };
  }

  it("still upgrades a seeded Org admin, and the 5 Purchasing roles refuse edits and copy exactly", async () => {
    const { world } = await seededWorld();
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
    const { world, auth } = await seededWorld();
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

  it("adds Customer LINE grants only to the seeded Org admin, never a custom copy (E7.4)", async () => {
    const { world, auth } = await seededWorld();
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
