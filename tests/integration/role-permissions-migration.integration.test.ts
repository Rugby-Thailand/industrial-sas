import { describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { DEFAULT_ROLES } from "../../convex/lib/permissions";
import {
  createConvexTenantWorld,
  recordEntitlement,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const MODULES = {
  "../convex/authorization/roles.ts": () =>
    import("../../convex/authorization/roles"),
  "../convex/authorization/migration.ts": () =>
    import("../../convex/authorization/migration"),
  "../convex/customers/writes.ts": () =>
    import("../../convex/customers/writes"),
};

const migration = internal.authorization.migration;
const BUNDLED = [
  "masterData.customer.manage",
  "masterData.storageLayout.read",
  "masterData.storageLayout.manage",
  "masterData.storageLayout.activate",
  "hr.admin.manage",
  "procurement.request.own",
];
/** What the bundled role gets, without and with the Purchasing module. */
const GRANULAR = [
  "finishedGoods.scanRecords.create",
  "finishedGoods.scanRecords.delete",
  "finishedGoods.scanRecords.read",
  "finishedGoods.scanRecords.update",
  "hr.holidays.create",
  "hr.holidays.delete",
  "hr.holidays.read",
  "hr.holidays.update",
  "masterData.customer.archive",
  "masterData.customer.create",
  "masterData.storageLayout.archive",
  "masterData.storageLayout.create",
  "masterData.storageLayout.update",
];
const PURCHASING = ["procurement.request.create", "procurement.request.update"];

async function world(options: { readonly procurement?: boolean } = {}) {
  const tenant = await createConvexTenantWorld(MODULES);
  const auth = await seedConvexAuthorization(tenant, { roleA: "SUPERVISOR" });
  if (options.procurement)
    await recordEntitlement(tenant, {
      orgId: tenant.orgA,
      key: "procurement",
      enabled: true,
    });
  const bundled = await tenant.t.run(async (ctx) => {
    const roleId = await ctx.db.insert("roles", {
      orgId: tenant.orgA,
      key: "BUNDLED",
      name: "Bundled",
      status: "ACTIVE",
      seeded: false,
    });
    for (const permissionCode of BUNDLED)
      await ctx.db.insert("rolePermissions", {
        orgId: tenant.orgA,
        roleId,
        permissionCode,
      });
    return roleId;
  });
  return { tenant, auth, bundled };
}

const codesOf = (tenant: ConvexTenantWorld, roleId: Id<"roles">) =>
  tenant.t.run(async (ctx) =>
    (
      await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q.eq("orgId", tenant.orgA).eq("roleId", roleId),
        )
        .collect()
    )
      .map((row) => row.permissionCode)
      .sort(),
  );
const grantCount = (tenant: ConvexTenantWorld) =>
  tenant.t.run(
    async (ctx) => (await ctx.db.query("rolePermissions").collect()).length,
  );
const backfill = (tenant: ConvexTenantWorld, dryRun?: boolean) =>
  tenant.t.mutation(migration.backfillGranularPermissions, {
    orgId: tenant.orgA,
    ...(dryRun === undefined ? {} : { dryRun }),
  });
const switchOn = (tenant: ConvexTenantWorld, switchKey: string) =>
  tenant.t.mutation(internal.authorization.roles.setFeatureSwitch, {
    orgId: tenant.orgA,
    switchKey,
    enabled: true,
    operatorUserId: tenant.userA,
    operatorRef: "atiz-operator-fixture",
  });
const setMode = (
  tenant: ConvexTenantWorld,
  mode: "legacy" | "shadow" | "granular",
) =>
  tenant.t.mutation(migration.setOrganizationPermissionMode, {
    orgId: tenant.orgA,
    mode,
    operatorRef: "atiz-operator-fixture",
  });

describe("backfill gives every role the cells its codes already allow (E7.1)", () => {
  it("adds the exact mapping once, and a second run writes nothing", async () => {
    const { tenant, auth, bundled } = await world();
    const orgAdmin = auth.rolesA.get("ORG_ADMIN")!;
    const adminBefore = await codesOf(tenant, orgAdmin);

    const dry = await backfill(tenant, true);
    expect(await codesOf(tenant, bundled)).toEqual([...BUNDLED].sort());

    const first = await backfill(tenant);
    expect(first.organizations[0]!.roles).toEqual(dry.organizations[0]!.roles);
    expect(await codesOf(tenant, bundled)).toEqual(
      [...BUNDLED, ...GRANULAR].sort(),
    );
    // The seeded Org admin also gets the Access page; never Purchasing here.
    const adminAfter = await codesOf(tenant, orgAdmin);
    expect(adminAfter).toEqual(
      expect.arrayContaining(["access.roles.manage", "access.roles.read"]),
    );
    expect(
      adminAfter.filter((code) => !adminBefore.includes(code)),
    ).not.toEqual(expect.arrayContaining(PURCHASING));
    const allCodes = await tenant.t.run(async (ctx) =>
      (await ctx.db.query("rolePermissions").collect()).map(
        (row) => row.permissionCode,
      ),
    );
    expect(allCodes.filter((code) => PURCHASING.includes(code))).toEqual([]);
    // A custom role gets no Access codes.
    expect(await codesOf(tenant, bundled)).not.toContain("access.roles.manage");

    const audit = await tenant.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .withIndex("by_orgId_occurredAt", (q) => q.eq("orgId", tenant.orgA))
        .collect(),
    );
    expect(
      audit.filter((row) => row.action === "access.role.backfill"),
    ).toHaveLength(first.organizations[0]!.rolesChanged);

    const count = await grantCount(tenant);
    const second = await backfill(tenant);
    expect(second.organizations[0]).toMatchObject({
      rolesChanged: 0,
      codesAdded: 0,
    });
    expect(await grantCount(tenant)).toBe(count);
  });

  it("adds the own-request cells only where the Purchasing module is on", async () => {
    const { tenant, bundled } = await world({ procurement: true });
    await backfill(tenant);
    expect(await codesOf(tenant, bundled)).toEqual(
      [...BUNDLED, ...GRANULAR, ...PURCHASING].sort(),
    );
  });
});

describe("shadow comparison and the move to granular (E7.2, E7.3)", () => {
  it("reports 0 differences for each of the 6 built-in roles once backfilled with the switches on, and the move applies (E7.2, E7.4)", async () => {
    const { tenant, auth } = await world();
    // One member per built-in role besides the fixture actor's SUPERVISOR.
    await tenant.t.run(async (ctx) => {
      for (const { key } of DEFAULT_ROLES) {
        if (key === "SUPERVISOR") continue;
        const userId = await ctx.db.insert("users", {
          clerkUserId: `user_${key}`,
          displayName: key,
          status: "ACTIVE",
        });
        const membershipId = await ctx.db.insert("memberships", {
          orgId: tenant.orgA,
          userId,
          clerkMembershipId: `orgmem_${key}`,
          status: "ACTIVE",
          scopeMode: "ORG_WIDE",
          effectiveFrom: 0,
        });
        await ctx.db.insert("membershipRoles", {
          orgId: tenant.orgA,
          membershipId,
          roleId: auth.rolesA.get(key)!,
          grantedAt: 0,
        });
      }
    });
    await backfill(tenant);

    // A rollout switch that is off still differs: Archive is legacy-only.
    const switchedOff = await tenant.t.query(migration.runShadowComparison, {
      orgId: tenant.orgA,
    });
    expect(switchedOff.differences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          featureKey: "customers",
          action: "archive",
          legacyAllowed: true,
          granularAllowed: false,
        }),
      ]),
    );

    await switchOn(tenant, "customers.archive");
    await switchOn(tenant, "finishedGoods.scanRecords");
    const report = await tenant.t.query(migration.runShadowComparison, {
      orgId: tenant.orgA,
    });
    expect(report).toMatchObject({
      members: DEFAULT_ROLES.length,
      comparisons: DEFAULT_ROLES.length * 16,
      differenceCount: 0,
      liveDifferences: 0,
      complete: true,
    });
    expect(await setMode(tenant, "shadow")).toEqual({
      ok: true,
      from: "legacy",
      to: "shadow",
    });
    expect(await setMode(tenant, "granular")).toEqual({
      ok: true,
      from: "shadow",
      to: "granular",
    });
  });

  it("refuses granular with 1 planted difference, and rolls back to legacy without touching grants", async () => {
    const { tenant, auth } = await world();
    await backfill(tenant);
    await switchOn(tenant, "customers.archive");
    await switchOn(tenant, "finishedGoods.scanRecords");
    // Planted: a role keeps Manage but loses the backfilled Create cell.
    const planted = await tenant.t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId: tenant.orgA,
        key: "PLANTED",
        name: "Planted",
        status: "ACTIVE",
        seeded: false,
      });
      for (const permissionCode of [
        "masterData.customer.read",
        "masterData.customer.manage",
        "masterData.customer.archive",
      ])
        await ctx.db.insert("rolePermissions", {
          orgId: tenant.orgA,
          roleId,
          permissionCode,
        });
      await ctx.db.patch(auth.membershipRoleA, { roleId });
      return roleId;
    });
    const refused = await setMode(tenant, "granular");
    expect(refused).toMatchObject({
      ok: false,
      code: "SHADOW_DIFFERENCES",
      report: {
        differenceCount: 1,
        differences: [
          {
            featureKey: "customers",
            action: "create",
            legacyAllowed: true,
            granularAllowed: false,
            membershipId: auth.identities.membershipA,
          },
        ],
      },
    });
    const organization = await tenant.t.run((ctx) => ctx.db.get(tenant.orgA));
    expect(organization!.permissionMode).toBeUndefined();

    // Granular is forced for the rollback check; legacy changes 0 grants.
    await tenant.t.run((ctx) =>
      ctx.db.patch(tenant.orgA, { permissionMode: "granular" }),
    );
    const before = await grantCount(tenant);
    expect(await setMode(tenant, "legacy")).toEqual({
      ok: true,
      from: "granular",
      to: "legacy",
    });
    expect(await grantCount(tenant)).toBe(before);
    expect(await codesOf(tenant, planted)).toEqual([
      "masterData.customer.archive",
      "masterData.customer.manage",
      "masterData.customer.read",
    ]);
    const rows = await tenant.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .withIndex("by_orgId_occurredAt", (q) => q.eq("orgId", tenant.orgA))
        .collect(),
    );
    expect(
      rows
        .filter((row) => row.action === "access.permissionMode.set")
        .map((row) => row.changes),
    ).toEqual([[{ field: "permissionMode", from: "granular", to: "legacy" }]]);
  });

  it("counts the live differences shadow mode audited, and refuses granular until they age out (E7.2, E7.3)", async () => {
    const { tenant, auth } = await world();
    await backfill(tenant);
    await switchOn(tenant, "customers.archive");
    await switchOn(tenant, "finishedGoods.scanRecords");
    await tenant.t.run(async (ctx) => {
      await ctx.db.patch(auth.identities.membershipA, {
        scopeMode: "ORG_WIDE",
      });
      const roleId = await ctx.db.insert("roles", {
        orgId: tenant.orgA,
        key: "MANAGE_ONLY",
        name: "Manage only",
        status: "ACTIVE",
        seeded: false,
      });
      for (const permissionCode of [
        "masterData.customer.read",
        "masterData.customer.manage",
      ])
        await ctx.db.insert("rolePermissions", {
          orgId: tenant.orgA,
          roleId,
          permissionCode,
        });
      await ctx.db.patch(auth.membershipRoleA, { roleId });
    });
    await setMode(tenant, "shadow");
    const actor = tenant.t.withIdentity({
      subject: "user_fixture_a",
      org_id: "org_fixture_a",
    });
    const created = await actor.mutation(api.customers.writes.createCustomer, {
      requestId: "shadow-create-1",
      name: "Shadow customer",
    });
    expect(created.ok).toBe(true);
    const report = await tenant.t.query(migration.runShadowComparison, {
      orgId: tenant.orgA,
    });
    expect(report.liveDifferences).toBe(1);

    // Fix the role; the audited live difference still blocks the move…
    await tenant.t.run(async (ctx) => {
      const grant = await ctx.db.get(auth.membershipRoleA);
      for (const permissionCode of [
        "masterData.customer.create",
        "masterData.customer.archive",
      ])
        await ctx.db.insert("rolePermissions", {
          orgId: tenant.orgA,
          roleId: grant!.roleId,
          permissionCode,
        });
    });
    expect(await setMode(tenant, "granular")).toMatchObject({
      ok: false,
      code: "SHADOW_DIFFERENCES",
      report: { differenceCount: 0, liveDifferences: 1 },
    });
    // …until the operator's window starts after it.
    expect(
      await tenant.t.mutation(migration.setOrganizationPermissionMode, {
        orgId: tenant.orgA,
        mode: "granular",
        operatorRef: "atiz-operator-fixture",
        liveSince: Date.now() + 1,
      }),
    ).toMatchObject({ ok: true, to: "granular" });
  });
});
