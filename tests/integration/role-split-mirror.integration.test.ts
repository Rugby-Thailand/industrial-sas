/**
 * A stored `hr.admin.manage` grants all eleven codes it became, even to a role
 * that is already split: only the version before the split stores it without
 * them, and there it was the full grant. That is safe while every writer here
 * stores it beside all eleven and never leaves it behind.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  grantModuleToOrgAdmin,
  provisionHrForOrganization,
  seedAuthorizationForOrganization,
  splitRoleGrants,
} from "../../convex/lib/authorizationSeedConvex";
import {
  ACCESS_PERMISSION_CODES,
  AI_USAGE_PERMISSION_CODES,
  CUSTOMER_PERMISSION_CODES,
  PLANNER_PERMISSION_CODES,
  STOCK_PERMISSION_CODES,
} from "../../convex/lib/permissions";
import {
  HR_SPLIT,
  ROLE_SPLITS,
  missingMarkers,
} from "../../convex/model/authorization/roleSplits";
import { asAccessPage } from "../fixtures/access-page";
import {
  createConvexTenantWorld,
  recordEntitlement,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const MODULES = {
  "../convex/aiUsage/provision.ts": () =>
    import("../../convex/aiUsage/provision"),
  "../convex/authorization/roles.ts": () =>
    import("../../convex/authorization/roles"),
  "../convex/authorization/stockRights.ts": () =>
    import("../../convex/authorization/stockRights"),
  "../convex/customerLine/provision.ts": () =>
    import("../../convex/customerLine/provision"),
  "../convex/customers/provision.ts": () =>
    import("../../convex/customers/provision"),
  "../convex/procurement/provision.ts": () =>
    import("../../convex/procurement/provision"),
};
const { source, targets } = HR_SPLIT;
const accessPage = api.authorization.roles;

type RoleId = Id<"roles">;
const person = (subject: string) => ({ subject, org_id: "org_fixture_a" });

async function mirrorWorld() {
  const world = await createConvexTenantWorld(MODULES);
  const auth = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const orgId = world.orgA;
  const orgAdmin = auth.rolesA.get("ORG_ADMIN")! as RoleId;
  await world.t.run(async (ctx) => {
    await ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" });
    const userId = await ctx.db.insert("users", {
      clerkUserId: "user_admin_b",
      displayName: "Admin B",
      status: "ACTIVE",
    });
    const membershipId = await ctx.db.insert("memberships", {
      orgId,
      userId,
      clerkMembershipId: "orgmem_admin_b",
      status: "ACTIVE",
      scopeMode: "ORG_WIDE",
      effectiveFrom: 0,
    });
    await ctx.db.insert("membershipRoles", {
      orgId,
      membershipId,
      roleId: orgAdmin,
      grantedAt: 0,
    });
  });
  /** Every role's stored codes, by role. */
  const stored = async () => {
    const [roles, rows] = await world.t.run(async (ctx) => [
      await ctx.db.query("roles").collect(),
      await ctx.db.query("rolePermissions").collect(),
    ]);
    const codes = new Map<RoleId, string[]>();
    for (const row of roles!)
      if (row.orgId === orgId) codes.set(row._id as RoleId, []);
    for (const row of rows as Doc<"rolePermissions">[])
      codes.get(row.roleId)?.push(row.permissionCode);
    return codes;
  };
  /** Stores exactly these codes, whatever the role held. */
  const store = (roleId: RoleId, codes: readonly string[]) =>
    world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (row.roleId === roleId) await ctx.db.delete(row._id);
      for (const permissionCode of codes)
        await ctx.db.insert("rolePermissions", {
          orgId,
          roleId,
          permissionCode,
        });
    });
  let count = 0;
  /** A custom role; split unless `markers` says otherwise. */
  const role = async (
    codes: readonly string[],
    markers: object = missingMarkers(1),
  ) => {
    const roleId = await world.t.run((ctx) =>
      ctx.db.insert("roles", {
        orgId,
        key: `custom_${++count}`,
        name: `Custom ${count}`,
        status: "ACTIVE",
        seeded: false,
        ...markers,
      }),
    );
    await store(roleId, codes);
    return roleId;
  };
  /** Takes codes away from ORG_ADMIN, so a tool has something to give back. */
  const without = async (gone: readonly string[]) =>
    await store(
      orgAdmin,
      (await stored()).get(orgAdmin)!.filter((code) => !gone.includes(code)),
    );
  type Command =
    typeof accessPage.createRole | typeof accessPage.updateRoleCells;
  /** An Access page command by one administrator, approved by the other. */
  const access = async (command: Command, args: object) => {
    const outcome = await asAccessPage(
      world.t.withIdentity(person("user_fixture_a")),
    ).mutation(command, { requestId: `mirror-${++count}`, ...args } as never);
    if (!outcome.ok || !outcome.value.ok)
      throw new Error(JSON.stringify(outcome));
    for (const approvalId of outcome.value.approvalIds)
      expect(
        await world.t
          .withIdentity(person("user_admin_b"))
          .mutation(accessPage.decideApproval, {
            requestId: `mirror-${++count}`,
            approvalId,
            decision: "APPROVE",
          }),
      ).toMatchObject({ ok: true, value: { ok: true } });
  };
  return { world, orgId, orgAdmin, stored, store, role, without, access };
}
type World = Awaited<ReturnType<typeof mirrorWorld>>;
/** Prepares the roles and returns the write, so only the write is judged. */
type Writer = (state: World) => Promise<() => Promise<unknown>>;

/** Everything that writes the codes of a role, by source file. */
const WRITERS: Readonly<Record<string, Readonly<Record<string, Writer>>>> = {
  "authorization/roleChanges.ts": {
    "creating a role":
      async ({ access }) =>
      async () =>
        await access(accessPage.createRole, {
          name: "All of HR",
          permissionCodes: [...targets],
        }),
    "copying a role": async ({ access, role }) => {
      const sourceRoleId = await role([...targets, source]);
      return async () =>
        await access(accessPage.duplicateRole as never, {
          name: "Copy",
          sourceRoleId,
        });
    },
    "taking one code away": async ({ access, role }) => {
      const full = await Promise.all(
        targets.map(() => role([...targets, source])),
      );
      return async () => {
        for (const [index, roleId] of full.entries()) {
          const gone = targets[index]!;
          // Without Read, Manage goes too.
          const kept = targets.filter(
            (code) =>
              code !== gone && code !== gone.replace(/\.read$/, ".manage"),
          );
          await access(accessPage.updateRoleCells, {
            roleId,
            permissionCodes: kept,
          });
        }
      };
    },
    "giving the last code": async ({ access, role }) => {
      const roleId = await role(targets.slice(0, -1));
      return async () =>
        await access(accessPage.updateRoleCells, {
          roleId,
          permissionCodes: [...targets],
        });
    },
    "renaming a role saved while the split was undone": async ({
      access,
      role,
    }) => {
      const roleId = await role([source]);
      return async () =>
        await access(accessPage.updateRoleCells, {
          roleId,
          name: "Renamed",
          permissionCodes: [...targets],
        });
    },
  },
  "lib/authorizationSeedConvex.ts": {
    "seeding a missing default role": async ({ world, orgId }) => {
      await world.t.run(async (ctx) => {
        for (const role of await ctx.db.query("roles").collect())
          if (role.orgId === orgId && role.key.startsWith("HR_"))
            await ctx.db.delete(role._id);
      });
      return () =>
        world.t.run((ctx) => seedAuthorizationForOrganization(ctx, orgId));
    },
    "adding HR to an older administrator": async ({
      world,
      orgId,
      orgAdmin,
      store,
    }) => {
      await store(orgAdmin, [
        ...PLANNER_PERMISSION_CODES,
        ...ACCESS_PERMISSION_CODES,
      ]);
      return () => world.t.run((ctx) => provisionHrForOrganization(ctx, orgId));
    },
    "adding a module": async ({ world, orgId }) => {
      await recordEntitlement(world, {
        orgId,
        key: "staffLine",
        enabled: true,
      });
      return () =>
        world.t.run((ctx) => grantModuleToOrgAdmin(ctx, orgId, "staffLine"));
    },
    "splitting older and undone roles": async ({ world, orgId, role }) => {
      await role([source], {});
      await role([source]);
      await role([source, targets[0]!]);
      return () => world.t.run((ctx) => splitRoleGrants(ctx, orgId));
    },
  },
  "aiUsage/provision.ts": {
    "adding AI usage": async ({ world, orgId, without }) => {
      await without([
        ...AI_USAGE_PERMISSION_CODES,
        ...CUSTOMER_PERMISSION_CODES,
      ]);
      return () =>
        world.t.mutation(internal.aiUsage.provision.organization, { orgId });
    },
  },
  "authorization/stockRights.ts": {
    "giving stock rights": async ({ world, without }) => {
      await without(STOCK_PERMISSION_CODES);
      return () =>
        world.t.mutation(internal.authorization.stockRights.grant, {});
    },
  },
  "customerLine/provision.ts": {
    "giving LINE access":
      async ({ world, orgId }) =>
      () =>
        world.t.mutation(
          internal.customerLine.provision.grantOrgAdminLineAccess,
          { orgId },
        ),
    "taking LINE access back": async ({ world, orgId }) => {
      const { provision } = internal.customerLine;
      await world.t.mutation(provision.grantOrgAdminLineAccess, { orgId });
      return () =>
        world.t.mutation(provision.revokeOrgAdminLineAccess, { orgId });
    },
  },
  "customers/provision.ts": {
    "giving Customers": async ({ world, without }) => {
      await without(CUSTOMER_PERMISSION_CODES);
      return () =>
        world.t.mutation(internal.customers.provision.upgradeOrgAdminRoles, {});
    },
    "taking Customers back":
      async ({ world }) =>
      () =>
        world.t.mutation(internal.customers.provision.revokeOrgAdminGrants, {}),
  },
  "procurement/provision.ts": {
    "turning Purchasing on":
      async ({ world, orgId }) =>
      () =>
        world.t.mutation(internal.procurement.provision.enableForOrganization, {
          orgId,
        }),
  },
};

const CONVEX = join(process.cwd(), "convex");
const sourceFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      return entry.name === "_generated" ? [] : sourceFiles(path);
    return /(?<!\.test|\.d)\.ts$/.test(entry.name) ? [path] : [];
  });

describe("a code that left the registry and stays stored for a while", () => {
  it("belongs to the HR split only", () => {
    expect(ROLE_SPLITS.filter(({ mirrored }) => mirrored)).toEqual([HR_SPLIT]);
  });

  it("is checked below for every file that writes a role's codes", () => {
    const writes =
      /\b(?:insert|patch|replace|delete)(?:<[^>]*>)?\(\s*"rolePermissions"/;
    expect(
      sourceFiles(CONVEX)
        .filter((path) => writes.test(readFileSync(path, "utf8")))
        .map((path) => relative(CONVEX, path).split(sep).join("/"))
        .sort(),
    ).toEqual(Object.keys(WRITERS).sort());
  });

  it.each(
    Object.entries(WRITERS).flatMap(([file, writers]) =>
      Object.entries(writers).map(
        ([name, writer]) => [name, file, writer] as const,
      ),
    ),
  )(
    "is stored beside all eleven or not at all after %s (%s)",
    async (...row) => {
      const state = await mirrorWorld();
      // A role with only some of the codes: no tool may add the older one.
      const some = await state.role(targets.slice(0, 3));
      const write = await row[2](state);
      const before = await state.stored();
      await write();
      const after = await state.stored();
      const changed = [...after].filter(
        ([roleId, codes]) =>
          JSON.stringify([...codes].sort()) !==
          JSON.stringify([...(before.get(roleId) ?? [])].sort()),
      );
      expect(changed).not.toEqual([]);
      for (const [, codes] of changed)
        expect(codes.includes(source)).toBe(
          targets.every((code) => codes.includes(code)),
        );
      expect(after.get(some)).toEqual(before.get(some));
    },
  );
});
