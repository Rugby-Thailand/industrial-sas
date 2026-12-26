import { describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { grantModuleToOrgAdmin } from "../../convex/lib/authorizationSeedConvex";
import { DEFAULT_ROLES } from "../../convex/lib/permissions";
import { ROLE_CHANGE_APPROVAL_TTL_MS } from "../../convex/authorization/roleChanges";
import { asAccessPage } from "../fixtures/access-page";
import {
  createConvexTenantWorld,
  recordEntitlement,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const MODULES = {
  "../convex/authorization/roles.ts": () =>
    import("../../convex/authorization/roles"),
  "../convex/customers/writes.ts": () =>
    import("../../convex/customers/writes"),
  "../convex/finishedGoods/jobScans.ts": () =>
    import("../../convex/finishedGoods/jobScans"),
  "../convex/hr/memberAccess.ts": () => import("../../convex/hr/memberAccess"),
  "../convex/hr/setup.ts": () => import("../../convex/hr/setup"),
  "../convex/lib/identityMirrorConvex.ts": () =>
    import("../../convex/lib/identityMirrorConvex"),
};

const roles = api.authorization.roles;
const customers = api.customers.writes;
const ACCESS = ["access.roles.read", "access.roles.manage"];
const CUSTOMER_READ = "masterData.customer.read";
const CUSTOMER_UPDATE = "masterData.customer.manage";

type Outcome<T> =
  { ok: true; value: T } | { ok: false; denial?: unknown; requestId?: string };
function value<T>(result: Outcome<T>): T {
  if (!result.ok) throw new Error("Expected an authorized call");
  return result.value;
}

type Actor = ReturnType<ConvexTenantWorld["t"]["withIdentity"]>;
interface Member {
  readonly actor: Actor;
  readonly userId: Id<"users">;
  readonly membershipId: Id<"memberships">;
}

let sequence = 0;
const requestId = (label: string) => `${label}-${++sequence}`;

/**
 * Tenant A. The fixture actor (`user_fixture_a`, ORG_WIDE) holds the seeded Org admin, which holds
 * Access administration: admin A.
 */
async function accessWorld(
  options: { readonly secondAdmin?: boolean; readonly roleA?: string } = {},
) {
  const world = await createConvexTenantWorld(MODULES);
  const auth = await seedConvexAuthorization(world, {
    roleA: options.roleA ?? "ORG_ADMIN",
  });
  await world.t.run((ctx) =>
    ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" }),
  );
  const roleId = (key: string) => auth.rolesA.get(key)!;
  const adminA: Member = {
    actor: asAccessPage(
      world.t.withIdentity({
        subject: "user_fixture_a",
        org_id: "org_fixture_a",
      }),
    ),
    userId: world.userA,
    membershipId: auth.identities.membershipA,
  };

  const addMember = async (
    key: string,
    roleIds: readonly Id<"roles">[],
    overrides: {
      readonly status?: "ACTIVE" | "SUSPENDED" | "REVOKED";
      readonly effectiveTo?: number;
    } = {},
  ): Promise<Member> => {
    const clerkUserId = `user_${key}`;
    const ids = await world.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId,
        displayName: `Member ${key}`,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: world.orgA,
        userId,
        clerkMembershipId: `orgmem_${key}`,
        status: overrides.status ?? "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
        ...(overrides.effectiveTo === undefined
          ? {}
          : { effectiveTo: overrides.effectiveTo }),
      });
      for (const role of roleIds)
        await ctx.db.insert("membershipRoles", {
          orgId: world.orgA,
          membershipId,
          roleId: role,
          grantedAt: 0,
        });
      return { userId, membershipId };
    });
    return {
      ...ids,
      actor: asAccessPage(
        world.t.withIdentity({
          subject: clerkUserId,
          org_id: "org_fixture_a",
        }),
      ),
    };
  };

  /** A test-only role inserted directly, as an operator fixture would. */
  const customRole = (key: string, codes: readonly string[]) =>
    world.t.run(async (ctx) => {
      const id = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key,
        name: `Fixture ${key}`,
        status: "ACTIVE",
        seeded: false,
      });
      for (const permissionCode of codes)
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId: id,
          permissionCode,
        });
      return id;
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
  const rolesHeld = (membershipId: Id<"memberships">) =>
    world.t.run(async (ctx) =>
      (
        await ctx.db
          .query("membershipRoles")
          .withIndex("by_orgId_membershipId_roleId", (q) =>
            q.eq("orgId", world.orgA).eq("membershipId", membershipId),
          )
          .collect()
      ).map((row) => row.roleId),
    );
  const audit = () =>
    world.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .withIndex("by_orgId_occurredAt", (q) => q.eq("orgId", world.orgA))
        .order("desc")
        .take(200),
    );

  const secondAdmin = options.secondAdmin
    ? await addMember("admin_b", [roleId("ORG_ADMIN")])
    : undefined;

  return {
    world,
    auth,
    adminA,
    secondAdmin,
    roleId,
    addMember,
    customRole,
    codesOf,
    rolesHeld,
    audit,
  };
}

async function createRole(
  actor: Actor,
  name: string,
  permissionCodes: readonly string[],
  extra: { confirmSingleAdmin?: boolean } = {},
) {
  return value(
    await actor.mutation(roles.createRole, {
      requestId: requestId("create"),
      name,
      permissionCodes: [...permissionCodes],
      ...extra,
    }),
  );
}

describe("administrators build their own roles (E2.1, E1.4, E6.3)", () => {
  it("keeps the previous client's Access wire fields during cutover", async () => {
    const { adminA, roleId } = await accessWorld();
    const grants = value(
      await adminA.actor.query(roles.getMyEffectiveGrants, {}),
    );
    expect(grants).toMatchObject({
      permissionMode: "granular",
      switchedOffKeys: [],
    });
    const roster = value(await adminA.actor.query(roles.listMembers, {}));
    const adminRoleId = roleId("ORG_ADMIN");
    expect(roster.members.find((member) => member.isSelf)?.roleIds).toContain(
      adminRoleId,
    );
    expect(roster.roles).toContainEqual(
      expect.objectContaining({ _id: adminRoleId }),
    );
  });

  it("tells the key of every role, so a built-in one can be named in the reader's language", async () => {
    const env = await accessWorld();
    const list = value(await env.adminA.actor.query(roles.listRoles, {})).roles;
    const roster = value(await env.adminA.actor.query(roles.listMembers, {}));
    for (const named of [list, roster.roles])
      expect(named).toEqual(
        expect.arrayContaining(
          DEFAULT_ROLES.map(({ key, name }) =>
            expect.objectContaining({ key, name, seeded: true }),
          ),
        ),
      );
  });

  it.each([
    "Pay approver",
    "  hr   MANAGER ",
    "ผู้อนุมัติเงินเดือน",
    // Full-width letters read the same.
    "ＨＲ manager",
    "พนักงาน",
    "Purchasing buyer",
  ])("refuses a custom role called %j, as a built-in role is", async (name) => {
    const { adminA } = await accessWorld();
    const taken = { ok: false, code: "ROLE_NAME_TAKEN", field: "name" };
    expect(await createRole(adminA.actor, name, [CUSTOMER_READ])).toEqual(
      taken,
    );
    const own = await createRole(adminA.actor, "Sales admin", [CUSTOMER_READ]);
    if (!own.ok) throw new Error("create failed");
    expect(
      value(
        await adminA.actor.mutation(roles.duplicateRole, {
          requestId: requestId("duplicate"),
          sourceRoleId: own.roleId as Id<"roles">,
          name,
        }),
      ),
    ).toEqual(taken);
    expect(
      value(
        await adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("rename"),
          roleId: own.roleId as Id<"roles">,
          name,
          permissionCodes: [CUSTOMER_READ],
        }),
      ),
    ).toEqual(taken);
  });

  it("lets a role that had such a name before keep it", async () => {
    const env = await accessWorld();
    const made = await createRole(env.adminA.actor, "Sales admin", [
      CUSTOMER_READ,
    ]);
    if (!made.ok) throw new Error("create failed");
    const roleId = made.roleId as Id<"roles">;
    await env.world.t.run((ctx) =>
      ctx.db.patch("roles", roleId, { name: "HR officer" }),
    );
    expect(
      value(
        await env.adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("edit"),
          roleId,
          name: "HR officer",
          permissionCodes: [CUSTOMER_READ, "masterData.customer.create"],
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED" });
  });

  it("creates, duplicates, edits and archives a custom role; names are unique ignoring case", async () => {
    const env = await accessWorld();
    const { adminA } = env;
    const sales = await createRole(adminA.actor, "Sales admin", [
      CUSTOMER_READ,
      "masterData.customer.create",
    ]);
    expect(sales).toMatchObject({ ok: true, status: "APPLIED" });
    if (!sales.ok) throw new Error("create failed");
    const salesId = sales.roleId as Id<"roles">;

    expect(
      await createRole(adminA.actor, "  SALES ADMIN ", [CUSTOMER_READ]),
    ).toEqual({ ok: false, code: "ROLE_NAME_TAKEN", field: "name" });

    const copy = value(
      await adminA.actor.mutation(roles.duplicateRole, {
        requestId: requestId("duplicate"),
        sourceRoleId: salesId,
        name: "Sales copy",
      }),
    );
    if (!copy.ok) throw new Error("duplicate failed");
    expect(await env.codesOf(copy.roleId as Id<"roles">)).toEqual(
      await env.codesOf(salesId),
    );

    expect(
      value(
        await adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("update"),
          roleId: salesId,
          permissionCodes: [CUSTOMER_READ, "masterData.customer.manage"],
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(salesId)).toEqual([
      "masterData.customer.manage",
      CUSTOMER_READ,
    ]);

    // A member holding the archived role and one other role.
    const other = await env.customRole("OTHER", ["hr.self.access"]);
    const member = await env.addMember("holder", [salesId, other]);
    const before = value(
      await member.actor.query(roles.getMyEffectiveGrants, {}),
    );
    expect(before.grantedCodes).toEqual([
      "hr.self.access",
      "masterData.customer.manage",
      CUSTOMER_READ,
    ]);
    const listed = value(await adminA.actor.query(roles.listRoles, {}));
    expect(listed.roles.find((role) => role._id === salesId)?.memberCount).toBe(
      1,
    );
    expect(
      value(
        await adminA.actor.mutation(roles.archiveRole, {
          requestId: requestId("archive"),
          roleId: salesId,
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    const after = value(
      await member.actor.query(roles.getMyEffectiveGrants, {}),
    );
    expect(after.grantedCodes).toEqual(["hr.self.access"]);

    // The role history records each change.
    const history = value(
      await adminA.actor.query(roles.listAccessHistory, {}),
    );
    expect(
      history.events
        .filter((event) => event.entityId === salesId)
        .map((event) => event.action)
        .sort(),
    ).toEqual([
      "access.role.archive",
      "access.role.create",
      "access.role.update",
    ]);
  });

  it("refuses edits and archives of the 6 seeded roles, and copies each with identical cells (E2.2)", async () => {
    const env = await accessWorld();
    for (const { key } of DEFAULT_ROLES) {
      const source = env.roleId(key);
      expect(
        value(
          await env.adminA.actor.mutation(roles.updateRoleCells, {
            requestId: requestId(`edit-${key}`),
            roleId: source,
            permissionCodes: await env.codesOf(source),
          }),
        ),
      ).toEqual({ ok: false, code: "ROLE_SEEDED", field: "roleId" });
      expect(
        value(
          await env.adminA.actor.mutation(roles.archiveRole, {
            requestId: requestId(`archive-${key}`),
            roleId: source,
          }),
        ),
      ).toEqual({ ok: false, code: "ROLE_SEEDED", field: "roleId" });
      const copy = value(
        await env.adminA.actor.mutation(roles.duplicateRole, {
          requestId: requestId(`copy-${key}`),
          sourceRoleId: source,
          name: `Copy of ${key}`,
          confirmSingleAdmin: true,
        }),
      );
      if (!copy.ok) throw new Error(`copy of ${key} failed: ${copy.code}`);
      expect([key, await env.codesOf(copy.roleId as Id<"roles">)]).toEqual([
        key,
        await env.codesOf(source),
      ]);
    }
  });

  it("refuses writes without Read, PLATFORM, unknown and unoffered cells, writing 0 rows (E1.3, E1.4, E6.3)", async () => {
    const env = await accessWorld();
    const before = await env.audit();
    for (const code of [
      "masterData.customer.create",
      "masterData.customer.manage",
      "masterData.customer.archive",
    ])
      expect(
        await createRole(env.adminA.actor, `Without read ${code}`, [code]),
      ).toMatchObject({
        ok: false,
        code: "INVALID_PERMISSION_SELECTION",
        problems: [{ code, problem: "READ_REQUIRED" }],
      });
    expect(
      await createRole(env.adminA.actor, "Platform", [
        "platform.tenant.read",
        "invented.feature.use",
      ]),
    ).toMatchObject({
      ok: false,
      problems: [
        { code: "platform.tenant.read", problem: "PLATFORM_CODE" },
        { code: "invented.feature.use", problem: "UNKNOWN_CODE" },
      ],
    });
    expect(
      await createRole(env.adminA.actor, "Request delete", [
        "procurement.request.own",
        "procurement.request.delete",
      ]),
    ).toMatchObject({
      ok: false,
      problems: [
        { code: "procurement.request.delete", problem: "UNKNOWN_CODE" },
      ],
    });
    const roleRows = await env.world.t.run((ctx) =>
      ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) => q.eq("orgId", env.world.orgA))
        .collect(),
    );
    expect(roleRows.filter((role) => !role.seeded)).toEqual([]);
    // Only the refused attempts' authorization rows; no role change rows.
    const added = (await env.audit()).slice(0, -before.length || undefined);
    expect(added.every((row) => row.changes === undefined)).toBe(true);

    // Update without Delete saves and reloads unchanged.
    const saved = await createRole(env.adminA.actor, "No delete", [
      CUSTOMER_READ,
      "masterData.customer.manage",
    ]);
    if (!saved.ok) throw new Error("save failed");
    expect(await env.codesOf(saved.roleId as Id<"roles">)).toEqual([
      "masterData.customer.manage",
      CUSTOMER_READ,
    ]);
  });

  it("lets roles add up, and refuses a 33rd role (E2.4)", async () => {
    const env = await accessWorld();
    const clerk = env.roleId("WAREHOUSE_MANAGER");
    const sales = await env.customRole("SALES", [
      CUSTOMER_READ,
      "masterData.customer.create",
      "masterData.customer.manage",
      "masterData.customer.archive",
    ]);
    const member = await env.addMember("union", [clerk, sales]);
    const grants = value(
      await member.actor.query(roles.getMyEffectiveGrants, {}),
    );
    expect(grants.grantedCodes).toEqual(
      [
        ...new Set([
          ...(await env.codesOf(clerk)),
          ...(await env.codesOf(sales)),
        ]),
      ].sort(),
    );
    const many = await Promise.all(
      Array.from({ length: 33 }, (_, index) =>
        env.customRole(`R${index}`, [CUSTOMER_READ]),
      ),
    );
    expect(
      value(
        await env.adminA.actor.mutation(roles.assignMemberRoles, {
          requestId: requestId("limit"),
          membershipId: member.membershipId,
          roleIds: many,
        }),
      ),
    ).toEqual({ ok: false, code: "MEMBERSHIP_ROLE_LIMIT", field: "roleIds" });
    expect((await env.rolesHeld(member.membershipId)).sort()).toEqual(
      [clerk, sales].sort(),
    );
  });
});

describe("Permanent Delete and Access administration need a second administrator (E6.1)", () => {
  it("holds role edits and assignments in a 2-admin org until a different admin approves", async () => {
    const env = await accessWorld({ secondAdmin: true });
    const { adminA } = env;
    const adminB = env.secondAdmin!;
    const holidays = await env.customRole("HOLIDAYS", [
      "hr.holidays.read",
      "hr.holidays.create",
    ]);
    const member = await env.addMember("member", [holidays]);

    const edit = value(
      await adminA.actor.mutation(roles.updateRoleCells, {
        requestId: requestId("add-delete"),
        roleId: holidays,
        permissionCodes: [
          "hr.holidays.read",
          "hr.holidays.create",
          "hr.holidays.delete",
        ],
      }),
    );
    expect(edit).toMatchObject({ ok: true, status: "PENDING_APPROVAL" });
    if (!edit.ok) throw new Error("edit failed");
    expect(await env.codesOf(holidays)).toEqual([
      "hr.holidays.create",
      "hr.holidays.read",
    ]);

    const accessRole = await env.customRole("ACCESS", ACCESS);
    const assignment = value(
      await adminA.actor.mutation(roles.assignMemberRoles, {
        requestId: requestId("assign-access"),
        membershipId: member.membershipId,
        roleIds: [holidays, accessRole],
      }),
    );
    expect(assignment).toMatchObject({ ok: true, status: "PENDING_APPROVAL" });
    if (!assignment.ok) throw new Error("assignment failed");
    expect(await env.rolesHeld(member.membershipId)).toEqual([holidays]);

    const pending = value(
      await adminB.actor.query(roles.listPendingApprovals, {}),
    );
    expect(pending.approvals).toHaveLength(2);
    expect(
      pending.approvals.every((row: { canApprove: boolean }) => row.canApprove),
    ).toBe(true);
    const ownView = value(
      await adminA.actor.query(roles.listPendingApprovals, {}),
    );
    expect(
      ownView.approvals.some((row: { canApprove: boolean }) => row.canApprove),
    ).toBe(false);

    for (const approvalId of [...edit.approvalIds, ...assignment.approvalIds])
      expect(
        value(
          await adminA.actor.mutation(roles.decideApproval, {
            requestId: requestId("self-approve"),
            approvalId,
            decision: "APPROVE",
          }),
        ),
      ).toEqual({ ok: false, code: "SELF_APPROVAL", field: "approvalId" });

    for (const approvalId of [...edit.approvalIds, ...assignment.approvalIds])
      expect(
        value(
          await adminB.actor.mutation(roles.decideApproval, {
            requestId: requestId("approve"),
            approvalId,
            decision: "APPROVE",
          }),
        ),
      ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(holidays)).toContain("hr.holidays.delete");
    expect((await env.rolesHeld(member.membershipId)).sort()).toEqual(
      [holidays, accessRole].sort(),
    );
    const approvals = (await env.audit()).filter(
      (row) => row.action === "access.approval.approve",
    );
    expect(approvals).toHaveLength(2);
    for (const row of approvals) {
      expect(row.actorUserId).toBe(adminB.userId);
      expect(row.changes).toEqual(
        expect.arrayContaining([
          { field: "requestedByUserId", to: adminA.userId },
          { field: "decidedByUserId", to: adminB.userId },
        ]),
      );
    }

    // Removal applies at once, with no approval.
    expect(
      value(
        await adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("remove-delete"),
          roleId: holidays,
          permissionCodes: ["hr.holidays.read", "hr.holidays.create"],
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED", approvalIds: [] });
    expect(await env.codesOf(holidays)).not.toContain("hr.holidays.delete");
  });

  it("does not approve an edit of a role that the administrator who asked holds by now", async () => {
    const env = await accessWorld({ secondAdmin: true });
    const { adminA } = env;
    const adminB = env.secondAdmin!;
    const holidays = await env.customRole("HOLIDAYS", ["hr.holidays.read"]);
    const edit = value(
      await adminA.actor.mutation(roles.updateRoleCells, {
        requestId: requestId("add-delete"),
        roleId: holidays,
        permissionCodes: ["hr.holidays.read", "hr.holidays.delete"],
      }),
    );
    if (!edit.ok) throw new Error("edit failed");
    const own = await env.rolesHeld(adminA.membershipId);
    const giveA = async (roleIds: readonly Id<"roles">[]) =>
      expect(
        value(
          await adminB.actor.mutation(roles.assignMemberRoles, {
            requestId: requestId("give-requester"),
            membershipId: adminA.membershipId,
            roleIds: [...roleIds],
          }),
        ),
      ).toMatchObject({ ok: true, status: "APPLIED" });
    const approve = async () =>
      value(
        await adminB.actor.mutation(roles.decideApproval, {
          requestId: requestId("approve"),
          approvalId: edit.approvalIds[0]!,
          decision: "APPROVE",
        }),
      );
    const waiting = async () =>
      value(await adminB.actor.query(roles.listPendingApprovals, {}))
        .approvals[0];
    expect(await waiting()).toMatchObject({
      canApprove: true,
      blockedBy: null,
    });
    // Without its sensitive code the role is an ordinary one to give.
    await giveA([...own, holidays]);
    expect(await waiting()).toMatchObject({
      canApprove: false,
      blockedBy: "REQUESTER_HOLDS_ROLE",
    });
    const refusal = {
      ok: false,
      code: "REQUESTER_HOLDS_ROLE",
      field: "approvalId",
    };
    expect(await approve()).toEqual(refusal);
    // A suspended member has the role again on their return.
    const suspend = (status: "ACTIVE" | "SUSPENDED") =>
      env.world.t.run((ctx) => ctx.db.patch(adminA.membershipId, { status }));
    await suspend("SUSPENDED");
    expect(await approve()).toEqual(refusal);
    await suspend("ACTIVE");
    expect(await env.codesOf(holidays)).toEqual(["hr.holidays.read"]);

    // The request still waits, and goes through once they no longer hold it.
    await giveA(own);
    expect(await waiting()).toMatchObject({
      canApprove: true,
      blockedBy: null,
    });
    expect(await approve()).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(holidays)).toContain("hr.holidays.delete");
  });

  it("expires a pending change after 48 hours without granting access", async () => {
    const env = await accessWorld({ secondAdmin: true });
    const role = await env.customRole("SCAN", [
      "finishedGoods.scanRecords.read",
    ]);
    const edit = value(
      await env.adminA.actor.mutation(roles.updateRoleCells, {
        requestId: requestId("scan-delete"),
        roleId: role,
        permissionCodes: [
          "finishedGoods.scanRecords.read",
          "finishedGoods.scanRecords.delete",
        ],
      }),
    );
    if (!edit.ok) throw new Error("edit failed");
    const approvalId = edit.approvalIds[0] as Id<"roleChangeApprovals">;
    const stored = await env.world.t.run((ctx) => ctx.db.get(approvalId));
    expect(stored!.expiresAt - stored!.requestedAt).toBe(
      ROLE_CHANGE_APPROVAL_TTL_MS,
    );
    expect(ROLE_CHANGE_APPROVAL_TTL_MS).toBe(48 * 60 * 60 * 1000);
    // The clock passes 48 hours; no sweep runs.
    await env.world.t.run((ctx) =>
      ctx.db.patch(approvalId, { expiresAt: Date.now() - 1 }),
    );
    // Every read treats it as expired: no longer pending anywhere.
    expect(
      value(await env.secondAdmin!.actor.query(roles.listPendingApprovals, {}))
        .approvals,
    ).toEqual([]);
    expect(
      value(await env.adminA.actor.query(roles.listRoles, {})).roles.find(
        (row) => row._id === role,
      )?.pendingAddedCodes,
    ).toEqual([]);
    // A decision on it is refused and records the expiry once.
    const decide = (label: string) =>
      env.secondAdmin!.actor.mutation(roles.decideApproval, {
        requestId: requestId(label),
        approvalId,
        decision: "APPROVE",
      });
    expect(value(await decide("late"))).toEqual({
      ok: false,
      code: "APPROVAL_EXPIRED",
      field: "approvalId",
    });
    expect(
      await env.world.t.run((ctx) => ctx.db.get(approvalId)),
    ).toMatchObject({ status: "EXPIRED" });
    expect(value(await decide("later"))).toEqual({
      ok: false,
      code: "APPROVAL_NOT_PENDING",
      field: "approvalId",
    });
    expect(
      (await env.audit()).filter(
        (row) => row.action === "access.approval.expire",
      ),
    ).toEqual([
      expect.objectContaining({
        actorKind: "SYSTEM",
        entityId: approvalId,
        changes: expect.arrayContaining([
          { field: "status", from: "PENDING", to: "EXPIRED" },
        ]),
      }),
    ]);
    expect(await env.codesOf(role)).toEqual(["finishedGoods.scanRecords.read"]);
  });

  it("applies at once in a 1-admin org after typed confirmation, recording the bypass", async () => {
    const env = await accessWorld();
    const role = await env.customRole("HOLIDAYS", ["hr.holidays.read"]);
    const cells = ["hr.holidays.read", "hr.holidays.delete"];
    expect(
      value(
        await env.adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("unconfirmed"),
          roleId: role,
          permissionCodes: cells,
        }),
      ),
    ).toEqual({
      ok: false,
      code: "SINGLE_ADMIN_CONFIRMATION_REQUIRED",
      field: "confirmSingleAdmin",
    });
    expect(
      value(
        await env.adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("confirmed"),
          roleId: role,
          permissionCodes: cells,
          confirmSingleAdmin: true,
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(role)).toEqual(cells.sort());
    const row = (await env.audit()).find(
      (event) => event.action === "access.role.update",
    );
    expect(row).toMatchObject({
      approvalBypassReason: "SINGLE_ADMIN_ORG",
      severity: "HIGH",
      entityId: role,
    });
  });
});

describe("private employee details need a second administrator too", () => {
  it("holds them on a role, and the HR administrator role for somebody, but not the basic roles", async () => {
    const env = await accessWorld({ secondAdmin: true });
    const { adminA } = env;
    const role = await env.customRole("PEOPLE", ["hr.people.read"]);
    expect(
      value(
        await adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("add-private"),
          roleId: role,
          permissionCodes: [
            "hr.people.read",
            "hr.people.manage",
            "hr.private.read",
            "hr.private.manage",
          ],
        }),
      ),
    ).toMatchObject({ ok: true, status: "PENDING_APPROVAL" });
    // The ordinary code of the same save applies at once.
    expect(await env.codesOf(role)).toEqual([
      "hr.people.manage",
      "hr.people.read",
    ]);

    const person = await env.addMember("person", []);
    const give = async (...keys: string[]) =>
      value(
        await adminA.actor.mutation(roles.assignMemberRoles, {
          requestId: requestId("give"),
          membershipId: person.membershipId,
          roleIds: keys.map(env.roleId),
        }),
      );
    expect(await give("HR_EMPLOYEE", "HR_SUPERVISOR")).toMatchObject({
      ok: true,
      status: "APPLIED",
    });
    expect(
      await give("HR_EMPLOYEE", "HR_SUPERVISOR", "HR_ADMIN"),
    ).toMatchObject({ ok: true, status: "PENDING_APPROVAL" });
    expect((await env.rolesHeld(person.membershipId)).sort()).toEqual(
      [env.roleId("HR_EMPLOYEE"), env.roleId("HR_SUPERVISOR")].sort(),
    );
  });

  it.each([
    ["a private code", ["hr.private.read"], { hrSplitAt: 1 }],
    ["the older HR administration", ["hr.admin.manage"], {}],
  ])(
    "does not give a basic role that holds %s from the HR settings",
    async (_, codes, markers) => {
      const env = await accessWorld({ secondAdmin: true });
      const { adminA } = env;
      const person = await env.addMember("person", []);
      const set = async (
        role: "HR_EMPLOYEE" | "HR_SUPERVISOR",
        granted = true,
      ) =>
        value(
          await adminA.actor.mutation(api.hr.memberAccess.setMemberAccess, {
            requestId: requestId("basic-role"),
            userId: person.userId,
            role,
            granted,
          }),
        );
      for (const key of ["HR_EMPLOYEE", "HR_SUPERVISOR"] as const) {
        const roleId = env.roleId(key);
        expect(await set(key)).toMatchObject({ written: true });
        await env.world.t.run(async (ctx) => {
          await ctx.db.patch(roleId, { hrSplitAt: undefined, ...markers });
          for (const permissionCode of codes)
            await ctx.db.insert("rolePermissions", {
              orgId: env.world.orgA,
              roleId,
              permissionCode,
            });
        });
        // Taking it away always works; giving it again does not.
        expect(await set(key, false)).toMatchObject({ written: true });
        expect(await set(key)).toMatchObject({
          written: false,
          error: { code: "ROLE_HOLDS_SENSITIVE_ACCESS", field: "role" },
        });
      }
      expect(await env.rolesHeld(person.membershipId)).toEqual([]);
    },
  );

  it("keeps the older name beside a complete set only, and never shows it", async () => {
    const env = await accessWorld({ secondAdmin: true });
    const { adminA } = env;
    const source = await env.customRole("HR_ALL", ["hr.admin.manage"]);
    const shown = async () => {
      const list = value(await adminA.actor.query(roles.listRoles, {}));
      return list.roles.find(({ _id }) => _id === source)!.permissionCodes;
    };
    const all = await shown();
    expect(all).toHaveLength(11);
    expect(all).not.toContain("hr.admin.manage");
    const save = async (permissionCodes: string[]) =>
      value(
        await adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("save"),
          roleId: source,
          permissionCodes,
        }),
      );
    // Nothing is added, so nothing waits for a second administrator.
    expect(await save(all)).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(source)).toEqual(
      [...all, "hr.admin.manage"].sort(),
    );

    const fewer = all.filter((code) => !code.startsWith("hr.private."));
    expect(await save(fewer)).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(source)).toEqual([...fewer].sort());
    expect(await shown()).toEqual(fewer);
    // Nobody can ask for the retired code itself.
    expect(await save([...fewer, "hr.admin.manage"])).toMatchObject({
      ok: false,
      code: "INVALID_PERMISSION_SELECTION",
    });
  });
});

describe("payroll needs a second administrator too", () => {
  const PAYROLL = [
    "hr.payroll.approve",
    "hr.payroll.manage",
    "hr.payroll.pay",
    "hr.payroll.read",
  ];

  it("holds payroll added to a role, and a payroll role given to somebody, in a 2-admin org", async () => {
    const env = await accessWorld({ secondAdmin: true });
    const { adminA } = env;
    const role = await env.customRole("TEAM", ["hr.team.review"]);
    const holder = await env.addMember("holder", [role]);
    for (const code of PAYROLL) {
      const edit = value(
        await adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("add-payroll"),
          roleId: role,
          permissionCodes: [
            ...new Set(["hr.team.review", "hr.payroll.read", code]),
          ],
        }),
      );
      expect(edit, code).toMatchObject({
        ok: true,
        status: "PENDING_APPROVAL",
      });
      expect(await env.codesOf(role), code).toEqual(["hr.team.review"]);
      if (!edit.ok) throw new Error("edit failed");
      value(
        await env.secondAdmin!.actor.mutation(roles.decideApproval, {
          requestId: requestId("reject-payroll"),
          approvalId: edit.approvalIds[0]!,
          decision: "REJECT",
        }),
      );
    }

    const payroll = await env.customRole("PAYROLL", PAYROLL);
    const assignment = value(
      await adminA.actor.mutation(roles.assignMemberRoles, {
        requestId: requestId("assign-payroll"),
        membershipId: holder.membershipId,
        roleIds: [role, payroll],
      }),
    );
    expect(assignment).toMatchObject({ ok: true, status: "PENDING_APPROVAL" });
    if (!assignment.ok) throw new Error("assignment failed");
    expect(await env.rolesHeld(holder.membershipId)).toEqual([role]);
    value(
      await env.secondAdmin!.actor.mutation(roles.decideApproval, {
        requestId: requestId("approve-payroll"),
        approvalId: assignment.approvalIds[0]!,
        decision: "APPROVE",
      }),
    );
    expect((await env.rolesHeld(holder.membershipId)).sort()).toEqual(
      [role, payroll].sort(),
    );
  });

  it("asks a sole administrator to confirm, and records the bypass", async () => {
    const env = await accessWorld();
    const payroll = await env.customRole("PAYROLL", PAYROLL);
    const clerk = await env.addMember("clerk", []);
    const assign = (confirmSingleAdmin?: boolean) =>
      env.adminA.actor
        .mutation(roles.assignMemberRoles, {
          requestId: requestId("assign-payroll"),
          membershipId: clerk.membershipId,
          roleIds: [payroll],
          ...(confirmSingleAdmin === undefined ? {} : { confirmSingleAdmin }),
        })
        .then(value);
    expect(await assign()).toMatchObject({
      ok: false,
      code: "SINGLE_ADMIN_CONFIRMATION_REQUIRED",
    });
    expect(await env.rolesHeld(clerk.membershipId)).toEqual([]);
    expect(await assign(true)).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.rolesHeld(clerk.membershipId)).toEqual([payroll]);
    expect(
      (await env.audit()).find(({ action }) => action.endsWith("assign")),
    ).toMatchObject({
      approvalBypassReason: "SINGLE_ADMIN_ORG",
      severity: "HIGH",
      entityId: clerk.membershipId,
    });
  });

  it("refuses payroll for oneself, with one administrator and with two", async () => {
    for (const secondAdmin of [false, true]) {
      const env = await accessWorld({ secondAdmin });
      const payroll = await env.customRole("PAYROLL", PAYROLL);
      expect(
        value(
          await env.adminA.actor.mutation(roles.assignMemberRoles, {
            requestId: requestId("self-payroll"),
            membershipId: env.adminA.membershipId,
            roleIds: [
              ...(await env.rolesHeld(env.adminA.membershipId)),
              payroll,
            ],
            confirmSingleAdmin: true,
          }),
        ),
      ).toMatchObject({ ok: false, code: "SELF_ESCALATION" });
      // Nor through a role they already hold.
      const own = await env.customRole("OWN", ["hr.self.access"]);
      await env.world.t.run((ctx) =>
        ctx.db.insert("membershipRoles", {
          orgId: env.world.orgA,
          membershipId: env.adminA.membershipId,
          roleId: own,
          grantedAt: 0,
        }),
      );
      expect(
        value(
          await env.adminA.actor.mutation(roles.updateRoleCells, {
            requestId: requestId("self-payroll-edit"),
            roleId: own,
            permissionCodes: ["hr.self.access", "hr.payroll.read"],
            confirmSingleAdmin: true,
          }),
        ),
      ).toMatchObject({ ok: false, code: "SELF_ESCALATION" });
      expect(await env.codesOf(own)).toEqual(["hr.self.access"]);
    }
  });
});

describe("the History tab reads the newest changes", () => {
  it("reads past rows without a change, orders by time and names the member", async () => {
    const env = await accessWorld();
    const clerk = await env.addMember("clerk", []);
    const base = Date.now() - 1_000_000;
    await env.world.t.run(async (ctx) => {
      const row = (
        occurredAt: number,
        extra: {
          readonly entityTable?: string;
          readonly entityId?: string;
          readonly action?: string;
          readonly changes?: { field: string; from?: string; to?: string }[];
        } = {},
      ) =>
        ctx.db.insert("auditEvents", {
          orgId: env.world.orgA,
          occurredAt,
          actorKind: "USER",
          actorUserId: env.adminA.userId,
          action: "access.role.update",
          entityTable: "roles",
          outcome: "ALLOWED",
          requestId: `history-${occurredAt}`,
          ...extra,
        });
      const change = [{ field: "name", to: "x" }];
      // The oldest rows sort last by entity: the previous index showed them.
      for (let index = 0; index < 60; index += 1)
        await row(base + index, { entityId: `z-${index}`, changes: change });
      await row(base + 1_000, { entityId: "a-newest", changes: change });
      // The authorization row of every command, all in one millisecond.
      for (let index = 0; index < 150; index += 1) await row(base + 2_000);
      await row(base + 3_000, {
        entityTable: "membershipRoles",
        entityId: "grant",
        action: "hr.access.set",
        changes: [
          { field: "targetMembershipId", to: clerk.membershipId },
          { field: "HR_EMPLOYEE", from: "false", to: "true" },
        ],
      });
    });
    const { events } = value(
      await env.adminA.actor.query(roles.listAccessHistory, {}),
    );
    expect(events).toHaveLength(50);
    expect(events[0]).toMatchObject({
      action: "hr.access.set",
      entityTable: "membershipRoles",
      memberName: "Member clerk",
    });
    expect(events[1]).toMatchObject({ entityId: "a-newest", memberName: null });
    expect(events[2]).toMatchObject({ entityId: "z-59" });
    expect(events.at(-1)).toMatchObject({ entityId: "z-12" });
  });
});

describe("nobody raises their own access, and someone can always administer (E6.2)", () => {
  it("refuses self-escalation, allows self-removal and Access-only delegation", async () => {
    const env = await accessWorld({ roleA: "SUPERVISOR" });
    const access = await env.customRole("ACCESS_ONLY", [
      ...ACCESS,
      CUSTOMER_READ,
    ]);
    await env.world.t.run((ctx) =>
      ctx.db.insert("membershipRoles", {
        orgId: env.world.orgA,
        membershipId: env.adminA.membershipId,
        roleId: access,
        grantedAt: 0,
      }),
    );
    expect(
      value(
        await env.adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("raise"),
          roleId: access,
          permissionCodes: [
            ...ACCESS,
            CUSTOMER_READ,
            "masterData.customer.manage",
          ],
        }),
      ),
    ).toEqual({ ok: false, code: "SELF_ESCALATION", field: "permissionCodes" });
    expect(
      value(
        await env.adminA.actor.mutation(roles.assignMemberRoles, {
          requestId: requestId("self-assign"),
          membershipId: env.adminA.membershipId,
          roleIds: [
            ...(await env.rolesHeld(env.adminA.membershipId)),
            env.roleId("HR_ADMIN"),
          ],
        }),
      ),
    ).toEqual({ ok: false, code: "SELF_ESCALATION", field: "roleIds" });
    expect(
      value(
        await env.adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("self-remove"),
          roleId: access,
          permissionCodes: ACCESS,
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    // An Access-only administrator delegates an HR role to another member.
    const member = await env.addMember("hr_member", []);
    const requests = await env.customRole("HR_REQUESTS", [
      "hr.requests.manage",
    ]);
    expect(
      value(
        await env.adminA.actor.mutation(roles.assignMemberRoles, {
          requestId: requestId("delegate"),
          membershipId: member.membershipId,
          roleIds: [requests],
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.rolesHeld(member.membershipId)).toEqual([requests]);
  });

  it("refuses to strip the last effective active access administrator; suspended and expired admins do not count", async () => {
    const env = await accessWorld({ roleA: "SUPERVISOR" });
    const access = await env.customRole("ACCESS_ADMIN", ACCESS);
    await env.world.t.run((ctx) =>
      ctx.db.insert("membershipRoles", {
        orgId: env.world.orgA,
        membershipId: env.adminA.membershipId,
        roleId: access,
        grantedAt: 0,
      }),
    );
    await env.addMember("suspended_admin", [access], { status: "SUSPENDED" });
    await env.addMember("expired_admin", [access], { effectiveTo: 1 });
    const grantsBefore = await env.codesOf(access);

    const attempts = [
      await env.adminA.actor.mutation(roles.updateRoleCells, {
        requestId: requestId("revoke"),
        roleId: access,
        permissionCodes: ["access.roles.read"],
      }),
      await env.adminA.actor.mutation(roles.archiveRole, {
        requestId: requestId("archive"),
        roleId: access,
      }),
      await env.adminA.actor.mutation(roles.assignMemberRoles, {
        requestId: requestId("unassign"),
        membershipId: env.adminA.membershipId,
        roleIds: [env.roleId("SUPERVISOR")],
      }),
    ].map(value);
    expect(attempts.map((attempt) => !attempt.ok && attempt.code)).toEqual([
      "LAST_ACCESS_ADMINISTRATOR",
      "LAST_ACCESS_ADMINISTRATOR",
      "LAST_ACCESS_ADMINISTRATOR",
    ]);
    expect(await env.codesOf(access)).toEqual(grantsBefore);
    expect(
      value(await env.adminA.actor.query(roles.listRoles, {})),
    ).toMatchObject({ singleAdminOrg: true });
    expect(
      value(await env.adminA.actor.query(roles.getMyEffectiveGrants, {})),
    ).not.toHaveProperty("singleAdminOrg");
  });

  it("applies a Clerk revocation of the sole admin truthfully and writes 1 recovery row", async () => {
    const env = await accessWorld({ roleA: "SUPERVISOR" });
    const access = await env.customRole("ACCESS_ADMIN", ACCESS);
    const sole = await env.addMember("sole_admin", [access]);
    await env.world.t.mutation(
      internal.lib.identityMirrorConvex.applyClerkIdentityEvent,
      {
        event: {
          eventId: "evt_sole_admin_revoked",
          eventAt: Date.now(),
          eventTimestamp: Date.now(),
          type: "membership.delete",
          data: {
            clerkOrganizationId: "org_fixture_a",
            name: "Tenant A",
            clerkUserId: "user_sole_admin",
            displayName: "Member sole_admin",
            clerkMembershipId: "orgmem_sole_admin",
          },
        },
      },
    );
    const membership = await env.world.t.run((ctx) =>
      ctx.db.get(sole.membershipId),
    );
    expect(membership!.status).toBe("REVOKED");
    const recovery = (await env.audit()).filter(
      (row) => row.action === "access.administration.orphaned",
    );
    expect(recovery).toHaveLength(1);
    expect(recovery[0]).toMatchObject({
      severity: "HIGH",
      actorKind: "SYSTEM",
      entityId: sole.membershipId,
    });
  });
});

describe("pages check their own cells (E1.2, E3.3, E4.2)", () => {
  const customer = (label: string) => ({
    requestId: requestId(label),
    name: `Customer ${label}`,
  });

  it("enforces each customer cell alone", async () => {
    const env = await accessWorld({ roleA: "SUPERVISOR" });
    const creator = await env.addMember("creator", [
      await env.customRole("CREATE", [
        CUSTOMER_READ,
        "masterData.customer.create",
      ]),
    ]);
    const archiver = await env.addMember("archiver", [
      await env.customRole("ARCHIVE", [
        CUSTOMER_READ,
        "masterData.customer.archive",
      ]),
    ]);
    const created = value(
      await creator.actor.mutation(customers.createCustomer, customer("new")),
    );
    if (!created.ok) throw new Error("create failed");
    const target = {
      customerId: created.customerId,
      expectedVersion: 1,
    };
    // Each refusal names its reason code and nothing else (E3.4).
    const refused = (reason: string) => ({
      ok: false,
      requestId: expect.any(String),
      denial: {
        kind: "AUTHORIZATION_DENIED",
        code: "AUTHORIZATION_DENIED",
        requestId: expect.any(String),
        message: expect.any(String),
        reason,
      },
    });
    expect(
      await creator.actor.mutation(customers.archiveCustomer, {
        requestId: requestId("creator-archive"),
        ...target,
      }),
    ).toEqual(refused("NO_PERMISSION"));
    expect(
      await archiver.actor.mutation(customers.createCustomer, customer("x")),
    ).toEqual(refused("NO_PERMISSION"));
    expect(
      value(
        await archiver.actor.mutation(customers.archiveCustomer, {
          requestId: requestId("archive"),
          ...target,
        }),
      ),
    ).toMatchObject({ ok: true });
    const rows = (await env.audit()).filter(
      (event) =>
        event.entityTable === "customers" && event.changes === undefined,
    );
    expect(
      rows
        .map((row) => [
          row.permissionCode,
          row.outcome,
          row.denialReason ?? null,
        ])
        .reverse(),
    ).toEqual([
      ["masterData.customer.create", "ALLOWED", null],
      ["masterData.customer.archive", "DENIED", "NO_PERMISSION"],
      ["masterData.customer.create", "DENIED", "NO_PERMISSION"],
      ["masterData.customer.archive", "ALLOWED", null],
    ]);
  });

  it("splits Company holidays: Create saves a new date, renaming needs Update, HR administration alone reads nothing (E3.3)", async () => {
    const env = await accessWorld({ roleA: "SUPERVISOR" });
    const hrAdmin = await env.addMember("hr_admin_only", [
      await env.customRole("HR_ADMIN_ONLY", ["hr.admin.manage"]),
    ]);
    const creator = await env.addMember("holiday_creator", [
      await env.customRole("HOLIDAY_CREATE", [
        "hr.holidays.read",
        "hr.holidays.create",
      ]),
    ]);
    const warehouseId = env.world.warehouses.alphaA;
    expect(
      (await hrAdmin.actor.query(api.hr.setup.listHolidays, { warehouseId }))
        .ok,
    ).toBe(false);
    const fresh = value(
      await creator.actor.mutation(api.hr.setup.saveHoliday, {
        requestId: requestId("holiday-new"),
        warehouseId,
        date: "2027-01-01",
        name: "New year",
      }),
    );
    expect(fresh).toMatchObject({ written: true });
    const rename = await creator.actor.mutation(api.hr.setup.saveHoliday, {
      requestId: requestId("holiday-rename"),
      warehouseId,
      date: "2027-01-01",
      name: "Renamed",
    });
    expect(rename.ok).toBe(false);
    const listed = value(
      await creator.actor.query(api.hr.setup.listHolidays, { warehouseId }),
    );
    expect(listed).toMatchObject({
      ok: true,
      items: [{ date: "2027-01-01", name: "New year" }],
    });
    const denied = (await env.audit()).find(
      (event) =>
        event.actorUserId === creator.userId && event.outcome === "DENIED",
    );
    expect(denied).toMatchObject({
      permissionCode: "hr.holidays.update",
      denialReason: "NO_PERMISSION",
    });
  });

  it("gives Scanned records its own Read: Buildings Read alone lists nothing", async () => {
    const env = await accessWorld({ roleA: "SUPERVISOR" });
    const reader = await env.addMember("buildings_reader", [
      await env.customRole("BUILDINGS_READ", ["masterData.storageLayout.read"]),
    ]);
    const scanReader = await env.addMember("scan_reader", [
      await env.customRole("SCAN_READ", ["finishedGoods.scanRecords.read"]),
    ]);
    const args = {
      warehouseId: env.world.warehouses.alphaA,
      filter: "ALL" as const,
    };
    expect(
      (await reader.actor.query(api.finishedGoods.jobScans.listJobScans, args))
        .ok,
    ).toBe(false);
    expect(
      (
        await scanReader.actor.query(
          api.finishedGoods.jobScans.listJobScans,
          args,
        )
      ).ok,
    ).toBe(true);
  });
});

describe("server checks (E4.1, E4.2, E4.3, E6.3)", () => {
  it("refuses direct calls the role does not grant and work outside the membership's warehouses, auditing the exact code once", async () => {
    const env = await accessWorld();
    const bangNa = env.world.warehouses.alphaA;
    const rayong = env.world.warehouses.bravoA;

    // Admin A (the seeded Org admin, organization-wide) sets the scene.
    for (const [label, warehouseId] of [
      ["bangna", bangNa],
      ["rayong", rayong],
    ] as const)
      expect(
        await env.adminA.actor.mutation(
          api.finishedGoods.jobScans.saveJobScans,
          {
            warehouseId,
            requestId: requestId(`scan-${label}`),
            locationText: `LOC-${label}`,
            items: [
              {
                factoryOrder: `FO69${label === "bangna" ? 910001 : 910002}`,
                productBarcodeText: `BAR-${label}`,
                partName: `PART-${label}`,
                customer: `CUSTOMER-${label}`,
                quantity: 10,
                source: "MANUAL" as const,
              },
            ],
          },
        ),
      ).toMatchObject({ ok: true, value: { written: true } });
    const scanIn = (warehouseId: Id<"warehouses">) =>
      env.world.t.run(async (ctx) =>
        (await ctx.db.query("finishedGoodsJobScans").collect())
          .filter((row) => row.warehouseId === warehouseId)
          .map((row) => row._id),
      );
    const [bangNaScan] = await scanIn(bangNa);
    const [rayongScan] = await scanIn(rayong);
    const created = value(
      await env.adminA.actor.mutation(customers.createCustomer, {
        requestId: requestId("customer"),
        name: "Direct-call customer",
      }),
    );
    if (!created.ok) throw new Error("customer create failed");
    const customerId = created.customerId as Id<"customers">;

    const clerk = await env.addMember("scan_clerk", [
      await env.customRole("SCAN_CLERK", [
        "finishedGoods.scanRecords.read",
        "finishedGoods.scanRecords.create",
        "finishedGoods.scanRecords.update",
      ]),
    ]);
    const lead = await env.addMember("bangna_lead", [
      await env.customRole("SCAN_LEAD", [
        CUSTOMER_READ,
        "finishedGoods.scanRecords.read",
        "finishedGoods.scanRecords.delete",
      ]),
    ]);
    await env.world.t.run(async (ctx) => {
      await ctx.db.patch(lead.membershipId, { scopeMode: "WAREHOUSE_SCOPED" });
      await ctx.db.insert("membershipWarehouses", {
        orgId: env.world.orgA,
        membershipId: lead.membershipId,
        warehouseId: bangNa,
      });
    });
    const deleteScan = (
      member: Member,
      warehouseId: Id<"warehouses">,
      id: Id<"finishedGoodsJobScans">,
    ) =>
      member.actor.mutation(api.finishedGoods.jobScans.deleteJobScans, {
        warehouseId,
        requestId: requestId("delete-scan"),
        ids: [id!],
        expectedVersions: [{ id: id!, version: 1 }],
      });

    const refused = [
      await deleteScan(clerk, bangNa, bangNaScan!),
      await lead.actor.mutation(customers.archiveCustomer, {
        requestId: requestId("lead-archive"),
        customerId,
        expectedVersion: 1,
      }),
    ];
    expect(refused.map((result) => result.ok)).toEqual([false, false]);
    // E4.3: the tenant context refuses a warehouse outside the membership
    // before any handler code runs, whatever the roles allow.
    await expect(deleteScan(lead, rayong, rayongScan!)).rejects.toThrow(
      /"code":"WAREHOUSE_OUT_OF_SCOPE"/,
    );
    // 0 rows change.
    const [scans, customer] = await env.world.t.run(async (ctx) => [
      (await ctx.db.query("finishedGoodsJobScans").collect()).map(
        (row) => row._id,
      ),
      await ctx.db.get(customerId),
    ]);
    expect([...(scans as Id<"finishedGoodsJobScans">[])].sort()).toEqual(
      [bangNaScan, rayongScan].sort(),
    );
    expect(customer).toMatchObject({ status: "ACTIVE" });

    // Exactly 1 row per role refusal, with the specific code and reason. The
    // context refusal rolls back with its transaction and leaves no row.
    const rowsOf = async (member: Member) =>
      (await env.audit())
        .filter((row) => row.actorUserId === member.userId)
        .reverse()
        .map((row) => [
          row.permissionCode,
          row.outcome,
          row.denialReason ?? null,
          row.warehouseId ?? null,
        ]);
    expect(await rowsOf(clerk)).toEqual([
      ["finishedGoods.scanRecords.delete", "DENIED", "NO_PERMISSION", bangNa],
    ]);
    expect(await rowsOf(lead)).toEqual([
      ["masterData.customer.archive", "DENIED", "NO_PERMISSION", null],
    ]);

    // The lead's own warehouse still works: the limit is the membership's.
    expect(await deleteScan(lead, bangNa, bangNaScan!)).toMatchObject({
      ok: true,
      value: { written: true },
    });
    expect(
      (await env.audit()).find(
        (row) =>
          row.actorUserId === lead.userId &&
          row.permissionCode === "finishedGoods.scanRecords.delete" &&
          row.outcome === "ALLOWED",
      ),
    ).toMatchObject({ warehouseId: bangNa });
  });

  it("refuses PLATFORM and unknown codes on update, and never grants one stored by other means", async () => {
    const env = await accessWorld();
    const role = await env.customRole("EDITABLE", [CUSTOMER_READ]);
    expect(
      value(
        await env.adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("platform-update"),
          roleId: role,
          permissionCodes: [
            CUSTOMER_READ,
            "platform.tenant.read",
            "invented.feature.use",
          ],
        }),
      ),
    ).toMatchObject({
      ok: false,
      code: "INVALID_PERMISSION_SELECTION",
      problems: [
        { code: "platform.tenant.read", problem: "PLATFORM_CODE" },
        { code: "invented.feature.use", problem: "UNKNOWN_CODE" },
      ],
    });
    expect(await env.codesOf(role)).toEqual([CUSTOMER_READ]);

    // Planted rows, as a faulty import might write them, grant nothing.
    const planted = await env.customRole("PLANTED", [
      CUSTOMER_READ,
      "platform.tenant.read",
      "invented.feature.use",
    ]);
    const member = await env.addMember("planted", [planted]);
    expect(
      value(await member.actor.query(roles.getMyEffectiveGrants, {}))
        .grantedCodes,
    ).toEqual([CUSTOMER_READ]);
  });

  it("D4: hides and never grants a code the registry no longer lists, and drops it on the next save", async () => {
    const env = await accessWorld();
    const REMOVED = "removed.feature.read";
    const role = await env.customRole("STALE", [CUSTOMER_READ, REMOVED]);
    const member = await env.addMember("stale", [role]);
    expect(
      value(await member.actor.query(roles.getMyEffectiveGrants, {}))
        .grantedCodes,
    ).toEqual([CUSTOMER_READ]);
    const listed = value(
      await env.adminA.actor.query(roles.listRoles, {}),
    ).roles.find((row) => row._id === role)!;
    expect(listed.permissionCodes).toEqual([CUSTOMER_READ]);

    // Saving what the grid shows succeeds and removes the stale row.
    expect(
      value(
        await env.adminA.actor.mutation(roles.updateRoleCells, {
          requestId: requestId("stale-save"),
          roleId: role,
          permissionCodes: [...listed.permissionCodes, CUSTOMER_UPDATE],
        }),
      ),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(role)).toEqual([CUSTOMER_UPDATE, CUSTOMER_READ]);

    // A copy of a role with a stale code saves without it.
    const copy = value(
      await env.adminA.actor.mutation(roles.duplicateRole, {
        requestId: requestId("stale-copy"),
        sourceRoleId: await env.customRole("STALE_SOURCE", [
          CUSTOMER_READ,
          REMOVED,
        ]),
        name: "Copy of stale",
      }),
    );
    if (!copy.ok) throw new Error(`copy failed: ${copy.code}`);
    expect(await env.codesOf(copy.roleId as Id<"roles">)).toEqual([
      CUSTOMER_READ,
    ]);
  });
});

describe("Staff LINE grants", () => {
  it("requires opt-in and provisions only the seeded administrator, in either module order", async () => {
    const codes = ["staffLine.read", "staffLine.manage"];
    for (const first of ["staffLine", "procurement"] as const) {
      const { world, adminA, roleId, codesOf, customRole } =
        await accessWorld();
      const list = () => adminA.actor.query(roles.listRoles, {}).then(value);
      const grant = (key: "staffLine" | "procurement") =>
        world.t.run((ctx) => grantModuleToOrgAdmin(ctx, world.orgA, key));
      const adminId = roleId("ORG_ADMIN");
      const other = await customRole("custom", ACCESS);
      expect((await list()).staffLineEnabled).toBe(false);
      expect(await codesOf(adminId)).not.toContain(codes[0]);
      expect(await createRole(adminA.actor, "Hidden", codes)).toMatchObject({
        ok: false,
        code: "ENTITLEMENT_DISABLED",
      });
      await expect(grant("staffLine")).rejects.toThrow("ENTITLEMENT_DISABLED");
      for (const key of [
        first,
        first === "staffLine" ? "procurement" : "staffLine",
      ] as const) {
        await world.t.run((ctx) =>
          ctx.db.insert("entitlements", {
            orgId: world.orgA,
            key,
            enabled: true,
          }),
        );
        expect(await grant(key)).toMatchObject({ orgAdmin: "upgraded" });
      }
      expect(await grant("staffLine")).toEqual({
        orgAdmin: "current",
        added: 0,
      });
      expect((await list()).staffLineEnabled).toBe(true);
      expect(await codesOf(adminId)).toEqual(
        expect.arrayContaining([...codes, "procurement.approval.decide"]),
      );
      expect(await codesOf(other)).toEqual([...ACCESS].sort());
      expect(await codesOf(roleId("WAREHOUSE_MANAGER"))).not.toContain(
        codes[0],
      );
    }
  });
});

describe("Chat levels on Access", () => {
  async function chatWorld() {
    const env = await accessWorld();
    const { world, adminA, roleId } = env;
    const actor = adminA.actor;
    await recordEntitlement(world, {
      orgId: world.orgA,
      key: "staffLine",
      enabled: true,
    });
    const sourceRoleId = roleId("HR_SUPERVISOR");
    const result = value(
      await actor.mutation(roles.duplicateRole, {
        requestId: requestId("duplicate"),
        sourceRoleId,
        name: "HR questions",
      }),
    );
    if (!result.ok) throw new Error(result.code);
    const copy = result.roleId as Id<"roles">;
    const list = (roleId = copy) =>
      actor.query(roles.getRoleChatLevels, { roleId }).then(value);
    const update = (level: "off" | "ask" | "askAndDo", roleId = copy) => ({
      requestId: requestId("chat"),
      roleId,
      topic: "teamLeave" as const,
      level,
    });
    const stored = () =>
      world.t.run((ctx) =>
        ctx.db
          .query("roleChatLevels")
          .withIndex("by_orgId_roleId_topic", (q) => q.eq("orgId", world.orgA))
          .take(10),
      );
    return { ...env, actor, sourceRoleId, copy, list, update, stored };
  }

  it("derives defaults, lowers and restores a duplicate once per request and shows the changes in History", async () => {
    const { actor, copy, sourceRoleId, list, update, stored } =
      await chatWorld();
    expect(await list()).toEqual(await list(sourceRoleId));
    expect(await list()).toEqual([
      { topic: "today", level: "off", max: "off" },
      { topic: "stock", level: "off", max: "off" },
      { topic: "myHr", level: "askAndDo", max: "askAndDo" },
      { topic: "teamLeave", level: "askAndDo", max: "askAndDo" },
    ]);
    expect(await stored()).toEqual([]);
    const args = update("ask");
    const send = () =>
      actor.mutation(roles.updateRoleChatLevels, args).then(value);
    expect(await send()).toMatchObject({ ok: true, replayed: false });
    expect(await send()).toMatchObject({ ok: true, replayed: true });
    expect(await list()).toContainEqual({
      topic: "teamLeave",
      level: "ask",
      max: "askAndDo",
    });
    expect(await list(sourceRoleId)).toContainEqual({
      topic: "teamLeave",
      level: "askAndDo",
      max: "askAndDo",
    });
    const events = value(await actor.query(roles.listAccessHistory, {})).events;
    expect(
      events.filter((event) => event.action === "access.role.chat"),
    ).toMatchObject([
      {
        action: "access.role.chat",
        entityTable: "roles",
        entityId: copy,
        changes: [{ field: "chat.teamLeave", from: "askAndDo", to: "ask" }],
      },
    ]);
    expect(
      value(await actor.mutation(roles.updateRoleChatLevels, update("off"))),
    ).toMatchObject({ ok: true });
    expect(await stored()).toMatchObject([
      { roleId: copy, topic: "teamLeave", level: "off" },
    ]);
    // Back at the web right, the stored reduction goes away.
    expect(
      value(
        await actor.mutation(roles.updateRoleChatLevels, update("askAndDo")),
      ),
    ).toMatchObject({ ok: true });
    expect(await stored()).toEqual([]);
    expect(
      value(await actor.mutation(roles.updateRoleChatLevels, update("off"))),
    ).toMatchObject({ ok: true });
    expect(
      value(
        await actor.mutation(roles.updateRoleCells, {
          requestId: requestId("remove-review"),
          roleId: copy,
          permissionCodes: ["hr.self.access"],
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(await stored()).toEqual([]);
  });

  it("refuses seeded roles, above-web levels, unavailable topics and non-managers", async () => {
    const {
      actor,
      sourceRoleId,
      update,
      stored,
      addMember,
      customRole,
      list,
      world,
    } = await chatWorld();
    expect(
      value(
        await actor.mutation(
          roles.updateRoleChatLevels,
          update("ask", sourceRoleId),
        ),
      ),
    ).toMatchObject({ ok: false, code: "ROLE_SEEDED" });
    expect(
      value(
        await actor.mutation(roles.updateRoleChatLevels, {
          ...update("ask"),
          topic: "stock",
        }),
      ),
    ).toMatchObject({ ok: false, code: "CHAT_LEVEL_ABOVE_WEB_RIGHT" });
    const warehouse = await customRole("buildings", [
      "masterData.storageLayout.read",
    ]);
    expect(
      value(
        await actor.mutation(roles.updateRoleChatLevels, {
          ...update("askAndDo", warehouse),
          topic: "stock",
        }),
      ),
    ).toMatchObject({ ok: false, code: "CHAT_LEVEL_ABOVE_WEB_RIGHT" });
    const buyer = await customRole("buyer", ["procurement.approval.decide"]);
    expect(
      value(
        await actor.mutation(roles.updateRoleChatLevels, {
          ...update("ask", buyer),
          topic: "purchaseApprovals",
        }),
      ),
    ).toMatchObject({ ok: false, code: "ENTITLEMENT_DISABLED" });
    await recordEntitlement(world, {
      orgId: world.orgA,
      key: "procurement",
      enabled: true,
    });
    expect(await list(buyer)).toContainEqual({
      topic: "purchaseApprovals",
      level: "askAndDo",
      max: "askAndDo",
    });
    const reader = await addMember("reader", [
      await customRole("viewer", ["access.roles.read"]),
    ]);
    expect(
      await reader.actor.mutation(roles.updateRoleChatLevels, update("ask")),
    ).toMatchObject({ ok: false, denial: { reason: "NO_PERMISSION" } });
    expect(await stored()).toEqual([]);
  });

  it("denies both endpoints without staffLine, even if another tenant has it", async () => {
    const { world, adminA, roleId } = await accessWorld();
    await recordEntitlement(world, {
      orgId: world.orgB,
      key: "staffLine",
      enabled: true,
    });
    const id = roleId("ORG_ADMIN");
    const denied = { ok: false, denial: { reason: "ENTITLEMENT_DISABLED" } };
    expect(
      await adminA.actor.query(roles.getRoleChatLevels, { roleId: id }),
    ).toMatchObject(denied);
    expect(
      await adminA.actor.mutation(roles.updateRoleChatLevels, {
        roleId: id,
        requestId: requestId("disabled"),
        topic: "today",
        level: "off",
      }),
    ).toMatchObject(denied);
  });
});

describe("Finished Goods operations on Access (#353)", () => {
  const READ = "masterData.storageLayout.read";
  const LAYOUT = "masterData.storageLayout.manage";
  const OPERATE = "finishedGoods.operations.manage";
  const WAREHOUSE = "masterData.warehouse.read";
  const grantsOf = async (member: Member) =>
    value(await member.actor.query(roles.getMyEffectiveGrants, {}))
      .grantedCodes;
  const update = (actor: Actor, roleId: Id<"roles">, codes: string[]) =>
    actor.mutation(roles.updateRoleCells, {
      requestId: requestId("ops"),
      roleId,
      permissionCodes: codes,
    });

  it("shows daily work on a layout role saved before the split, copies it, and saves exactly what the grid shows", async () => {
    const env = await accessWorld();
    const { adminA } = env;
    const legacy = await env.customRole("LAYOUT", [WAREHOUSE, READ, LAYOUT]);
    const member = await env.addMember("floor", [legacy]);
    const listed = async () =>
      value(await adminA.actor.query(roles.listRoles, {})).roles.find(
        (role) => role._id === legacy,
      )?.permissionCodes;

    expect(await listed()).toEqual([OPERATE, WAREHOUSE, READ, LAYOUT].sort());
    expect(await grantsOf(member)).toEqual(
      expect.arrayContaining([OPERATE, LAYOUT]),
    );

    const copy = value(
      await adminA.actor.mutation(roles.duplicateRole, {
        requestId: requestId("duplicate"),
        sourceRoleId: legacy,
        name: "Layout copy",
      }),
    );
    if (!copy.ok) throw new Error("duplicate failed");
    expect(await env.codesOf(copy.roleId as Id<"roles">)).toEqual(
      [OPERATE, WAREHOUSE, READ, LAYOUT].sort(),
    );

    expect(
      value(await update(adminA.actor, legacy, [WAREHOUSE, READ, LAYOUT])),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(legacy)).toEqual([WAREHOUSE, READ, LAYOUT].sort());
    expect(await listed()).toEqual([WAREHOUSE, READ, LAYOUT].sort());
    expect(await grantsOf(member)).toContain(LAYOUT);
    expect(await grantsOf(member)).not.toContain(OPERATE);
  });

  it("grants daily work without a second administrator, and daily work never raises one's own layout access", async () => {
    const env = await accessWorld({ secondAdmin: true });
    const floor = await env.customRole("FLOOR", [READ]);
    expect(
      value(await update(env.adminA.actor, floor, [READ, OPERATE])),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(floor)).toEqual([OPERATE, READ]);

    const accessRole = await env.customRole("ACCESS", ACCESS);
    const delegate = await env.addMember("delegate", [floor, accessRole]);
    expect(await grantsOf(delegate)).not.toContain(LAYOUT);
    expect(
      value(await update(delegate.actor, floor, [READ, OPERATE, LAYOUT])),
    ).toEqual({ ok: false, code: "SELF_ESCALATION", field: "permissionCodes" });

    // Saving one's own role as the grid shows it is no escalation.
    const legacy = await env.customRole("LAYOUT", [READ, LAYOUT]);
    const editor = await env.addMember("editor", [legacy, accessRole]);
    expect(
      value(await update(editor.actor, legacy, [READ, LAYOUT, OPERATE])),
    ).toMatchObject({ ok: true, status: "APPLIED" });
    expect(await env.codesOf(legacy)).toEqual([OPERATE, READ, LAYOUT].sort());
  });
});
