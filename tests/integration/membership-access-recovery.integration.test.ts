import { expect, it } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const modules = {
  "../convex/onboarding/bootstrapOrganization.ts": () =>
    import("../../convex/onboarding/bootstrapOrganization"),
  "../convex/workspace/current.ts": () =>
    import("../../convex/workspace/current"),
  "../convex/hr/policies.ts": () => import("../../convex/hr/policies"),
};
it("restores only separately assigned access on a fresh membership, including the last site and People scope", async () => {
  const world = await createConvexTenantWorld(modules);
  const seeded = await seedConvexAuthorization(world, {
    roleA: "WAREHOUSE_MANAGER",
  });
  const actor = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const workspace = () => actor.query(api.workspace.current.readCurrent, {});
  expect(await workspace()).toMatchObject({
    ok: true,
    value: { warehouses: [{ code: "ALPHA" }] },
  });
  const member = await world.t.run(async (ctx) => {
    await ctx.db.patch("memberships", seeded.identities.membershipA, {
      status: "REVOKED",
    });
    return ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId: world.userA,
      clerkMembershipId: "returning-member",
      status: "ACTIVE",
      scopeMode: "WAREHOUSE_SCOPED",
      effectiveFrom: 0,
    });
  });
  expect(await workspace()).toMatchObject({ ok: false });
  const command = internal.onboarding.bootstrapOrganization.setMemberAccess;
  const target = { orgId: world.orgA, membershipId: member };
  const role = {
    ...target,
    requestId: "restore-role",
    change: {
      kind: "role" as const,
      role: "WAREHOUSE_MANAGER" as const,
      granted: true,
    },
  };
  const site = {
    ...target,
    requestId: "restore-site",
    change: {
      kind: "warehouse" as const,
      warehouseId: world.warehouses.alphaA,
      granted: true,
    },
  };
  await world.t.mutation(command, role);
  expect(await workspace()).toMatchObject({
    ok: true,
    value: { warehouses: [] },
  });
  await world.t.mutation(command, site);
  expect(await workspace()).toMatchObject({
    ok: true,
    value: { warehouses: [{ code: "ALPHA" }] },
  });
  await world.t.mutation(command, {
    ...site,
    requestId: "remove-site",
    change: { ...site.change, granted: false },
  });
  expect(await workspace()).toMatchObject({
    ok: true,
    value: { warehouses: [] },
  });
  expect(await world.t.mutation(command, site)).toMatchObject({
    replayed: true,
  });
  expect(await workspace()).toMatchObject({
    ok: true,
    value: { warehouses: [] },
  });
  await expect(
    world.t.mutation(command, {
      ...site,
      change: { ...site.change, granted: false },
    }),
  ).rejects.toThrow("REQUEST_CONFLICT");
  await expect(
    world.t.mutation(command, {
      ...site,
      requestId: "foreign",
      change: { ...site.change, warehouseId: world.warehouses.alphaB },
    }),
  ).rejects.toThrow("WAREHOUSE_UNAVAILABLE");
  await expect(
    world.t.mutation(command, {
      ...role,
      requestId: "old",
      membershipId: seeded.identities.membershipA,
    }),
  ).rejects.toThrow("MEMBER_UNAVAILABLE");
  await world.t.mutation(command, {
    ...role,
    requestId: "remove-role",
    change: { ...role.change, granted: false },
  });
  expect(await workspace()).toMatchObject({ ok: false });
  await world.t.mutation(command, {
    ...role,
    requestId: "people-role",
    change: { ...role.change, role: "HR_ADMIN" },
  });
  const policies = () =>
    actor.query(api.hr.policies.current, { capability: "LEAVE" });
  expect(await policies()).toMatchObject({
    ok: true,
    value: { ok: false, code: "POLICY_ORG_SCOPE_REQUIRED" },
  });
  await world.t.mutation(command, {
    ...target,
    requestId: "org-scope",
    change: { kind: "scope", scopeMode: "ORG_WIDE" },
  });
  expect(await policies()).toMatchObject({ ok: true, value: { ok: true } });
  await world.t.mutation(command, {
    ...target,
    requestId: "site-scope",
    change: { kind: "scope", scopeMode: "WAREHOUSE_SCOPED" },
  });
  expect(await policies()).toMatchObject({
    ok: true,
    value: { ok: false, code: "POLICY_ORG_SCOPE_REQUIRED" },
  });
  const audits = await world.t.run((ctx) =>
    ctx.db
      .query("auditEvents")
      .withIndex("by_orgId_requestId", (q) =>
        q.eq("orgId", world.orgA).eq("requestId", "restore-site"),
      )
      .collect(),
  );
  expect(audits).toMatchObject([
    {
      entityId: member,
      actorKind: "SYSTEM",
      changes: [{ from: "false", to: "true" }],
    },
  ]);
});

it("refuses a customized grant and records no assignment", async () => {
  const world = await createConvexTenantWorld(modules);
  const seed = await seedConvexAuthorization(world, { roleA: "SUPERVISOR" });
  const role = seed.rolesA.get("WAREHOUSE_MANAGER")!;
  await world.t.run((ctx) =>
    ctx.db.insert("rolePermissions", {
      orgId: world.orgA,
      roleId: role,
      permissionCode: "aiUsage.read",
    }),
  );
  const args = {
    orgId: world.orgA,
    membershipId: seed.identities.membershipA,
    requestId: "custom-role",
    change: {
      kind: "role" as const,
      role: "WAREHOUSE_MANAGER" as const,
      granted: true,
    },
  };
  await expect(
    world.t.mutation(
      internal.onboarding.bootstrapOrganization.setMemberAccess,
      args,
    ),
  ).rejects.toThrow("ROLE_CUSTOMIZED");
  expect(
    await world.t.run((ctx) =>
      ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("membershipId", args.membershipId)
            .eq("roleId", role),
        )
        .unique(),
    ),
  ).toBeNull();
});
