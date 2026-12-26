/**
 * A permission that was split into several codes: who reads a role that was
 * saved before the split, and who compares a role with today's defaults.
 */
import type { GenericQueryCtx } from "convex/server";
import { describe, expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  permissionHolders,
  rawAccessAdministratorReader,
} from "../../convex/lib/accessAdministrators";
import {
  grantModuleToOrgAdmin,
  provisionHrForOrganization,
} from "../../convex/lib/authorizationSeedConvex";
import { roleGrants } from "../../convex/lib/navigationGrants";
import { tenantWriter } from "../../convex/lib/staffLineBindings";
import {
  HR_SPLIT_CODES,
  RETIRED_CODES,
  ROLE_SPLITS,
  missingMarkers,
} from "../../convex/model/authorization/roleSplits";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  recordEntitlement,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const MODULES = {
  "../convex/aiUsage/provision.ts": () =>
    import("../../convex/aiUsage/provision"),
  "../convex/customers/provision.ts": () =>
    import("../../convex/customers/provision"),
  "../convex/onboarding/bootstrapOrganization.ts": () =>
    import("../../convex/onboarding/bootstrapOrganization"),
};

async function splitWorld() {
  const world = await createConvexTenantWorld(MODULES);
  const auth = await seedConvexAuthorization(world, { roleA: "HR_EMPLOYEE" });
  const store = (roleId: Id<"roles">, codes: readonly string[]) =>
    world.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q.eq("orgId", world.orgA).eq("roleId", roleId),
        )
        .collect();
      const held = new Set(rows.map((row) => row.permissionCode));
      for (const permissionCode of codes)
        if (!held.has(permissionCode))
          await ctx.db.insert("rolePermissions", {
            orgId: world.orgA,
            roleId,
            permissionCode,
          });
    });
  return { world, auth, store };
}

describe("a role compared with its defaults", () => {
  /** What each upgrade makes of the seeded roles; `extra` is stored on top. */
  async function outcomes(extra: readonly string[]) {
    const { world, auth, store } = await splitWorld();
    await recordEntitlement(world, {
      orgId: world.orgA,
      key: "staffLine",
      enabled: true,
    });
    for (const key of ["ORG_ADMIN", "HR_ADMIN"]) {
      const roleId = auth.rolesA.get(key)!;
      await store(roleId, extra);
      await world.t.run((ctx) =>
        ctx.db.patch(roleId, { ...missingMarkers(1), hrSplitAt: 1 }),
      );
    }
    const onboarding = await world.t
      .mutation(internal.onboarding.bootstrapOrganization.setMemberAccess, {
        orgId: world.orgA,
        membershipId: auth.identities.membershipA,
        requestId: "give-hr-admin",
        change: { kind: "role", role: "HR_ADMIN", granted: true },
      })
      .then(
        ({ changed }) => (changed ? "given" : "unchanged"),
        (error: Error) => error.message,
      );
    const customers = await world.t.query(
      internal.customers.provision.verifyOrgAdminGrants,
      {},
    );
    return {
      onboarding,
      customers: customers.page.find(({ orgId }) => orgId === world.orgA)!
        .status,
      hr: (
        await world.t.run((ctx) => provisionHrForOrganization(ctx, world.orgA))
      ).orgAdmin,
      aiUsage: await world.t.mutation(internal.aiUsage.provision.organization, {
        orgId: world.orgA,
      }),
      module: (
        await world.t.run((ctx) =>
          grantModuleToOrgAdmin(ctx, world.orgA, "staffLine"),
        )
      ).orgAdmin,
    };
  }

  const UNTOUCHED = {
    onboarding: "given",
    customers: "current",
    hr: "CURRENT",
    aiUsage: "CURRENT",
    module: "upgraded",
  };
  const CUSTOMIZED = {
    onboarding: "ROLE_CUSTOMIZED",
    customers: "customized",
    hr: "CUSTOMIZED",
    aiUsage: "CUSTOMIZED",
    module: "customized",
  };

  it("recognizes a default role as it is seeded", async () => {
    expect(await outcomes([])).toEqual(UNTOUCHED);
  });

  it("recognizes one that also stores the split and retired HR codes, whichever this version lists", async () => {
    expect(await outcomes([...HR_SPLIT_CODES, ...RETIRED_CODES])).toEqual(
      UNTOUCHED,
    );
  });

  it("still sees one code too many behind them", async () => {
    // The last code in index order: a bounded read must reach it.
    expect(
      await outcomes([...HR_SPLIT_CODES, ...RETIRED_CODES, "zz.unknown"]),
    ).toEqual(CUSTOMIZED);
  });
});

describe("a role saved before a split", () => {
  it("grants the targets to every reader of single grants, until it is split", async () => {
    const { world, auth, store } = await splitWorld();
    for (const [index, split] of ROLE_SPLITS.entries()) {
      const target = split.targets.at(-1)!;
      const roleId = await world.t.run(async (ctx) => {
        const id = await ctx.db.insert("roles", {
          orgId: world.orgA,
          key: `before-${index}`,
          name: `Before ${index}`,
          status: "ACTIVE",
          seeded: false,
        });
        await ctx.db.insert("membershipRoles", {
          orgId: world.orgA,
          membershipId: auth.identities.membershipA,
          roleId: id,
          grantedAt: 0,
        });
        return id;
      });
      const reads = () =>
        world.t.run(async (ctx) => ({
          grants: await roleGrants(
            tenantWriter(ctx.db, world.orgA),
            (await ctx.db.get(roleId))!,
            target,
          ),
          holds: (
            await permissionHolders(
              rawAccessAdministratorReader(
                (ctx as unknown as GenericQueryCtx<DataModel>).db,
                world.orgA,
              ),
              target,
              Date.now(),
            )
          ).has(auth.identities.membershipA),
        }));
      expect(await reads()).toEqual({ grants: false, holds: false });
      await store(roleId, [split.source]);
      expect(await reads()).toEqual({ grants: true, holds: true });
      await world.t.run((ctx) => ctx.db.patch(roleId, { status: "ARCHIVED" }));
      expect(await reads()).toEqual({ grants: false, holds: false });
      await world.t.run((ctx) =>
        ctx.db.patch(roleId, { status: "ACTIVE", [split.marker]: 1 }),
      );
      expect(await reads()).toEqual({ grants: false, holds: false });
      await store(roleId, [target]);
      expect(await reads()).toEqual({ grants: true, holds: true });
    }
  });
});
