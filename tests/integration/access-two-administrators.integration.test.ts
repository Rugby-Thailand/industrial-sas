/**
 * Two administrators in one role, or in one person's roles, at once: a save
 * made from an older list never puts back what the other took away.
 */
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  createConvexTenantWorld,
  recordEntitlement,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import { shownCodes, shownRoleIds } from "../fixtures/access-page";

const roles = api.authorization.roles;
const CHANGED = { ok: false, code: "ACCESS_CHANGED" };
const READ = "masterData.customer.read";
const MANAGE = "masterData.customer.manage";
const PEOPLE = "hr.people.read";

/** `a` and `b` both hold the seeded Org admin. */
async function twoAdministrators() {
  const world = await createConvexTenantWorld({
    "../convex/authorization/roles.ts": () =>
      import("../../convex/authorization/roles"),
  });
  const auth = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const { t, orgA: orgId } = world;
  await t.run((ctx) =>
    ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" }),
  );
  const member = (name: string, roleIds: readonly Id<"roles">[]) =>
    t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: `user_${name}`,
        displayName: name,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId,
        userId,
        clerkMembershipId: `orgmem_${name}`,
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
      });
      for (const roleId of roleIds)
        await ctx.db.insert("membershipRoles", {
          orgId,
          membershipId,
          roleId,
          grantedAt: 0,
        });
      return membershipId;
    });
  const role = (key: string, codes: readonly string[]) =>
    t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId,
        key,
        name: key,
        status: "ACTIVE",
        seeded: false,
      });
      for (const permissionCode of codes)
        await ctx.db.insert("rolePermissions", {
          orgId,
          roleId,
          permissionCode,
        });
      return roleId;
    });
  const as = (subject: string) =>
    t.withIdentity({ subject, org_id: "org_fixture_a" });
  await member("b", [auth.rolesA.get("ORG_ADMIN")!]);
  let count = 0;
  type Caller = ReturnType<typeof as>;
  const answer = <T>(outcome: { ok: true; value: T } | { ok: false }) => {
    if (!outcome.ok) throw new Error("Expected an authorized call");
    return outcome.value;
  };
  const a = as("user_fixture_a");
  return {
    world,
    seeded: (key: string) => auth.rolesA.get(key)!,
    member,
    role,
    a,
    b: as("user_b"),
    codes: (roleId: Id<"roles">) => shownCodes(a, roleId),
    held: (membershipId: Id<"memberships">) => shownRoleIds(a, membershipId),
    saveRole: async (
      who: Caller,
      roleId: Id<"roles">,
      permissionCodes: string[],
      fromCodes?: string[],
      requestId = `role-${++count}`,
    ) =>
      answer(
        await who.mutation(roles.updateRoleCells, {
          requestId,
          roleId,
          permissionCodes,
          ...(fromCodes && { fromCodes }),
        }),
      ),
    saveMember: async (
      who: Caller,
      membershipId: Id<"memberships">,
      roleIds: string[],
      fromRoleIds?: string[],
    ) =>
      answer(
        await who.mutation(roles.assignMemberRoles, {
          requestId: `member-${++count}`,
          membershipId,
          roleIds,
          ...(fromRoleIds && { fromRoleIds }),
        }),
      ),
    /** What the history says was changed; a refused save adds nothing. */
    changes: () =>
      t.run(
        async (ctx) =>
          (await ctx.db.query("auditEvents").collect()).filter(
            ({ action, changes }) =>
              /^access\.(role|member)\./u.test(action) && changes !== undefined,
          ).length,
      ),
  };
}

describe("two administrators in one role", () => {
  it("does not put back what the other took away", async () => {
    const f = await twoAdministrators();
    const roleId = await f.role("clerk", [READ, MANAGE]);
    const opened = [READ, MANAGE];
    // B takes Manage away while A, who still sees it, adds People.
    expect(await f.saveRole(f.b, roleId, [READ], opened)).toMatchObject({
      ok: true,
    });
    const before = await f.changes();
    expect(
      await f.saveRole(f.a, roleId, [...opened, PEOPLE], opened),
    ).toMatchObject(CHANGED);
    expect(await f.codes(roleId)).toEqual([READ]);
    expect(await f.changes()).toBe(before);

    // From what is there now, A's own change goes through.
    expect(await f.saveRole(f.a, roleId, [READ, PEOPLE], [READ])).toMatchObject(
      { ok: true, status: "APPLIED" },
    );
    expect(await f.codes(roleId)).toEqual([PEOPLE, READ].sort());
  });

  it("does not take away what the other just gave", async () => {
    const f = await twoAdministrators();
    const roleId = await f.role("clerk", [READ]);
    await f.saveRole(f.b, roleId, [READ, PEOPLE], [READ]);
    expect(await f.saveRole(f.a, roleId, [READ, MANAGE], [READ])).toMatchObject(
      CHANGED,
    );
    expect(await f.codes(roleId)).toEqual([PEOPLE, READ].sort());
  });

  it("refuses a save that does not say what it started from, as a tab from before does", async () => {
    const f = await twoAdministrators();
    const roleId = await f.role("clerk", [READ]);
    expect(await f.saveRole(f.a, roleId, [READ, MANAGE])).toMatchObject(
      CHANGED,
    );
    expect(await f.codes(roleId)).toEqual([READ]);
  });

  it("answers a repeated request as the first time, also when the role has moved on", async () => {
    const f = await twoAdministrators();
    const roleId = await f.role("clerk", [READ]);
    const save = () =>
      f.saveRole(f.a, roleId, [READ, MANAGE], [READ], "the-same");
    expect(await save()).toMatchObject({ ok: true, replayed: false });
    expect(await save()).toMatchObject({ ok: true, replayed: true });
  });

  it("does not count codes the page hides, and keeps them", async () => {
    const f = await twoAdministrators();
    const hidden = "staffLine.manage";
    const roleId = await f.role("clerk", [READ, "staffLine.read", hidden]);
    const shown = (await f.codes(roleId))!;
    expect(shown).toEqual([READ]);
    expect(await f.saveRole(f.a, roleId, [READ, MANAGE], shown)).toMatchObject({
      ok: true,
    });
    await recordEntitlement(f.world, {
      orgId: f.world.orgA,
      key: "staffLine",
      enabled: true,
    });
    expect(await f.codes(roleId)).toContain(hidden);
  });
});

describe("two administrators in one person's roles", () => {
  it("does not put back the role the other took away, nor take away one they gave", async () => {
    const f = await twoAdministrators();
    const [one, two, three] = [
      f.seeded("HR_EMPLOYEE"),
      f.seeded("WAREHOUSE_MANAGER"),
      f.seeded("HR_SUPERVISOR"),
    ];
    const person = await f.member("person", [one, two]);
    const opened = [one, two];
    expect(await f.saveMember(f.b, person, [one, three], opened)).toMatchObject(
      { ok: true },
    );
    const before = await f.changes();
    expect(await f.saveMember(f.a, person, [two], opened)).toMatchObject(
      CHANGED,
    );
    expect([...(await f.held(person))!].sort()).toEqual([one, three].sort());
    expect(await f.changes()).toBe(before);
    expect(
      await f.saveMember(f.a, person, [three], [three, one]),
    ).toMatchObject({ ok: true });
    expect(await f.held(person)).toEqual([three]);
  });

  it("refuses a save that does not say what it started from", async () => {
    const f = await twoAdministrators();
    const person = await f.member("person", []);
    expect(
      await f.saveMember(f.a, person, [f.seeded("HR_EMPLOYEE")]),
    ).toMatchObject(CHANGED);
    expect(await f.held(person)).toEqual([]);
  });

  it("does not count a role that was archived, which the page does not show", async () => {
    const f = await twoAdministrators();
    const gone = await f.role("gone", [READ]);
    const person = await f.member("person", [gone, f.seeded("HR_EMPLOYEE")]);
    await f.world.t.run((ctx) => ctx.db.patch(gone, { status: "ARCHIVED" }));
    const shown = (await f.held(person))!;
    expect(shown).toEqual([f.seeded("HR_EMPLOYEE")]);
    expect(
      await f.saveMember(
        f.a,
        person,
        [...shown, f.seeded("HR_SUPERVISOR")],
        shown,
      ),
    ).toMatchObject({ ok: true });
  });
});
