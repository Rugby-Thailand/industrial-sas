/**
 * The first tab of the Access page: who reaches salaries, private details,
 * warnings and giving access, and who left but still holds a role.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { DEFAULT_ROLES } from "../../convex/lib/permissions";
import { asAccessPage } from "../fixtures/access-page";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const { sensitiveHolders, leaversWithRoles } = api.authorization.reach;
const DAY = 86_400_000;

type Fields = Record<string, unknown>;
interface Ids {
  readonly userId: Id<"users">;
  readonly membershipId: Id<"memberships">;
}

/** The fixture actor `user_fixture_a` holds the seeded Org admin. */
async function reachWorld() {
  const world = await createConvexTenantWorld({
    "../convex/authorization/reach.ts": () =>
      import("../../convex/authorization/reach"),
    "../convex/authorization/roles.ts": () =>
      import("../../convex/authorization/roles"),
  });
  const auth = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  await world.t.run((ctx) =>
    ctx.db.patch(auth.identities.membershipA, { scopeMode: "ORG_WIDE" }),
  );
  const role = (key: string, codes: readonly string[], fields: Fields = {}) =>
    world.t.run(async (ctx) => {
      const id = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key,
        name: `Role ${key}`,
        status: "ACTIVE",
        seeded: false,
        ...fields,
      });
      for (const permissionCode of codes)
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId: id,
          permissionCode,
        });
      return id;
    });
  const member = async (
    name: string,
    roles: readonly (string | Id<"roles">)[],
    fields: Fields = {},
  ) => {
    const ids = await world.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: `user_${name}`,
        displayName: name,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: world.orgA,
        userId,
        clerkMembershipId: `orgmem_${name}`,
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
        ...fields,
      });
      for (const one of roles)
        await ctx.db.insert("membershipRoles", {
          orgId: world.orgA,
          membershipId,
          roleId: auth.rolesA.get(one) ?? (one as Id<"roles">),
          grantedAt: 0,
        });
      return { userId, membershipId };
    });
    return { ...ids, name };
  };
  const employee = (userId: Id<"users">, code: string, fields: Fields) =>
    world.t.run((ctx) =>
      ctx.db.insert("hrEmployees", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        code,
        displayName: code,
        userId,
        employmentStartDate: "2024-01-01",
        status: "ACTIVE",
        version: 1,
        createdAt: 0,
        createdByUserId: world.userA,
        updatedAt: 0,
        updatedByUserId: world.userA,
        ...fields,
      }),
    );
  const as = (name: string) =>
    asAccessPage(
      world.t.withIdentity({
        subject: name.startsWith("user_") ? name : `user_${name}`,
        org_id: "org_fixture_a",
      }),
    );
  const read = async <T>(answer: Promise<unknown>) => {
    const outcome = (await answer) as
      { ok: true; value: T } | { ok: false; denial: { code: string } };
    if (!outcome.ok) throw new Error(`DENIED:${outcome.denial.code}`);
    return outcome.value;
  };
  const answerOfLeavers = (name: string) =>
    read<
      Extract<(typeof leaversWithRoles)["_returnType"], { ok: true }>["value"]
    >(as(name).query(leaversWithRoles, {}));
  return {
    world,
    auth,
    role,
    member,
    employee,
    as,
    holders: async (name = "user_fixture_a") => {
      type Value = Extract<
        (typeof sensitiveHolders)["_returnType"],
        { ok: true }
      >["value"];
      const { areas } = await read<Value>(as(name).query(sensitiveHolders, {}));
      return Object.fromEntries(areas.map((area) => [area.area, area]));
    },
    leavers: async (name = "user_fixture_a") =>
      (await answerOfLeavers(name)).leavers,
    leaversChecked: async () =>
      (await answerOfLeavers("user_fixture_a")).checked,
  };
}
const names = (holders: readonly { displayName: string }[] | undefined) =>
  holders?.map(({ displayName }) => displayName);

describe("who reaches what matters most", () => {
  it("names the people behind each of the four areas and the roles that open it", async () => {
    const f = await reachWorld();
    await f.member("Officer", ["HR_OFFICER"]);
    await f.member("Payroll", ["PAYROLL_OFFICER"]);
    await f.member("Approver", ["PAYROLL_APPROVER", "HR_SUPERVISOR"]);
    await f.member("Staff", ["HR_EMPLOYEE"]);
    const warner = await f.role("WARNER", ["hr.warnings.manage"]);
    await f.member("Warner", [warner, "HR_EMPLOYEE"]);

    const areas = await f.holders();
    // The administrator reaches payslip files, and comes after the others.
    expect(names(areas.salaries?.holders)).toEqual([
      "Approver",
      "Payroll",
      "Fixture A",
    ]);
    expect(names(areas.private?.holders)).toContain("Officer");
    expect(names(areas.private?.holders)).toContain("Payroll");
    expect(names(areas.private?.holders)).not.toContain("Approver");
    expect(names(areas.warnings?.holders)).toContain("Warner");
    expect(names(areas.warnings?.holders)).not.toContain("Officer");
    for (const { holders, basicRolesOnly } of Object.values(areas))
      expect(names([...holders, ...basicRolesOnly])).not.toContain("Staff");

    // Only the role that opens the area is named, not all of theirs.
    expect(
      areas.salaries?.holders
        .find(({ displayName }) => displayName === "Approver")
        ?.roles.map(({ key }) => key),
    ).toEqual(["PAYROLL_APPROVER"]);
    expect(areas.access?.holders.filter(({ isSelf }) => isSelf)).toHaveLength(
      1,
    );
  });

  it("says who sees only a part, and lists nobody twice", async () => {
    const f = await reachWorld();
    const files = await f.role("FILES", ["hr.payslips.manage"]);
    const pays = await f.role("PAYS", ["hr.payroll.pay"]);
    await f.member("Files", [files]);
    await f.member("Both", [files, pays]);

    const areas = await f.holders();
    const partly = (area: string) =>
      areas[area]?.holders
        .filter(({ displayName }) => ["Files", "Both"].includes(displayName))
        .map(({ displayName, partly: reason }) => [displayName, reason]);
    expect(partly("salaries")).toEqual([
      ["Both", null],
      ["Files", "payslipFiles"],
    ]);
    // The file for the bank lists account numbers.
    expect(partly("private")).toEqual([["Both", "bankFile"]]);
  });

  it("keeps those who give only Staff and Team lead apart", async () => {
    const f = await reachWorld();
    await f.member("Officer", ["HR_OFFICER"]);
    const { access } = await f.holders();
    expect(names(access?.holders)).not.toContain("Officer");
    expect(names(access?.basicRolesOnly)).toEqual(["Officer"]);
  });

  it("counts a role from before the split, and nobody who may not sign in", async () => {
    const f = await reachWorld();
    const before = await f.role("BEFORE", ["hr.admin.manage"]);
    const off = await f.role("OFF", ["hr.payroll.read"], {
      status: "ARCHIVED",
    });
    await f.member("Before", [before]);
    await f.member("Suspended", ["PAYROLL_OFFICER"], { status: "SUSPENDED" });
    await f.member("Expired", ["PAYROLL_OFFICER"], { effectiveTo: 1 });
    await f.member("Archived", [off]);

    const areas = await f.holders();
    expect(names(areas.private?.holders)).toContain("Before");
    expect(names(areas.warnings?.holders)).toContain("Before");
    expect(names(areas.salaries?.holders)).toEqual(["Before", "Fixture A"]);
    for (const { partly } of areas.salaries?.holders ?? [])
      expect(partly).toBe("payslipFiles");
  });

  it("names nobody whom the limit to some workplaces keeps out", async () => {
    const f = await reachWorld();
    const some = async (
      name: string,
      roles: Parameters<typeof f.member>[1],
      ...sites: Id<"warehouses">[]
    ) => {
      const one = await f.member(name, roles, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
      for (const warehouseId of sites)
        await f.world.t.run((ctx) =>
          ctx.db.insert("membershipWarehouses", {
            orgId: f.world.orgA,
            membershipId: one.membershipId,
            warehouseId,
          }),
        );
    };
    const { alphaA } = f.world.warehouses;
    const files = await f.role("FILES", ["hr.payslips.manage"]);
    const bank = await f.role("BANK", ["hr.payroll.pay"]);
    const warner = await f.role("WARNER", ["hr.warnings.manage"]);
    await some("Payroll some", ["PAYROLL_OFFICER"], alphaA);
    await some("Files some", [files], alphaA);
    await some("Bank some", [bank], alphaA);
    await some("Officer some", ["HR_OFFICER", warner], alphaA);
    await some("Officer nowhere", ["HR_OFFICER", warner]);
    await some("Admin nowhere", ["ORG_ADMIN"]);
    await f.member("Payroll all", ["PAYROLL_OFFICER"]);

    const areas = await f.holders();
    // Payroll and payslip files cover every workplace and refuse the others.
    expect(names(areas.salaries?.holders)).toEqual([
      "Payroll all",
      "Fixture A",
    ]);
    // Private details and warnings are read for the own workplaces.
    expect(names(areas.private?.holders)).toEqual([
      "Fixture A",
      "Officer some",
      "Payroll all",
      "Payroll some",
    ]);
    expect(names(areas.warnings?.holders)).toEqual([
      "Fixture A",
      "Officer some",
    ]);
    // Giving access has no workplace.
    expect(names(areas.access?.holders)).toEqual([
      "Admin nowhere",
      "Fixture A",
    ]);
  });

  it("does not count what waits for a second administrator, until they agree", async () => {
    const f = await reachWorld();
    await f.member("Second", ["ORG_ADMIN"]);
    const person = await f.member("Person", ["HR_EMPLOYEE"]);
    const clerk = await f.role("CLERK", ["hr.self.access"]);
    await f.member("Clerk", [clerk]);
    const { assignMemberRoles, updateRoleCells, decideApproval } =
      api.authorization.roles;
    const write = async (answer: Promise<unknown>) => {
      const { value } = (await answer) as {
        value: { ok: boolean; status: string; approvalIds: string[] };
      };
      expect(value).toMatchObject({ ok: true });
      return value;
    };
    const asked = await write(
      f.as("user_fixture_a").mutation(assignMemberRoles, {
        requestId: "give-payroll",
        membershipId: person.membershipId,
        roleIds: [
          f.auth.rolesA.get("HR_EMPLOYEE")!,
          f.auth.rolesA.get("PAYROLL_APPROVER")!,
        ],
      }),
    );
    const edited = await write(
      f.as("user_fixture_a").mutation(updateRoleCells, {
        requestId: "open-private",
        roleId: clerk,
        permissionCodes: [
          "hr.self.access",
          "hr.people.read",
          "hr.private.read",
        ],
      }),
    );
    expect([asked.status, edited.status]).toEqual([
      "PENDING_APPROVAL",
      "PENDING_APPROVAL",
    ]);
    const before = await f.holders();
    expect(names(before.salaries?.holders)).not.toContain("Person");
    expect(names(before.private?.holders)).not.toContain("Clerk");

    for (const approvalId of [...asked.approvalIds, ...edited.approvalIds])
      await write(
        f.as("Second").mutation(decideApproval, {
          requestId: `agree-${approvalId}`,
          approvalId,
          decision: "APPROVE",
        }),
      );
    const after = await f.holders();
    expect(names(after.salaries?.holders)).toContain("Person");
    expect(names(after.private?.holders)).toContain("Clerk");
  });

  it("drops somebody the moment their membership or their account ends", async () => {
    const f = await reachWorld();
    const ways = {
      Revoked: (one: Ids) => ["memberships", one.membershipId, "REVOKED"],
      Suspended: (one: Ids) => ["memberships", one.membershipId, "SUSPENDED"],
      Deleted: (one: Ids) => ["users", one.userId, "DEACTIVATED"],
    } as const;
    for (const [name, end] of Object.entries(ways)) {
      const one = await f.member(name, ["PAYROLL_OFFICER", "ORG_ADMIN"]);
      const before = await f.holders();
      for (const area of Object.values(before))
        if (area.area !== "warnings")
          expect(names(area.holders)).toContain(name);
      const [table, id, status] = end(one);
      await f.world.t.run((ctx) =>
        ctx.db.patch(table as "users", id as Id<"users">, {
          status: status as "DEACTIVATED",
        }),
      );
      for (const { holders, basicRolesOnly } of Object.values(
        await f.holders(),
      ))
        expect(names([...holders, ...basicRolesOnly])).not.toContain(name);
    }
  });

  it("refuses everybody who may not read access", async () => {
    const f = await reachWorld();
    const refused = DEFAULT_ROLES.filter(
      ({ permissionCodes }) => !permissionCodes.includes("access.roles.read"),
    );
    expect(refused.map(({ key }) => key)).toContain("HR_ADMIN");
    for (const { key } of refused) {
      await f.member(key, [key]);
      await expect(f.holders(key)).rejects.toThrow(/DENIED|PERMISSION/u);
      await expect(f.leavers(key)).rejects.toThrow(/DENIED|PERMISSION/u);
    }
  });
});

describe("people who left and still hold a role", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 10:00 in Bangkok.
    vi.setSystemTime(new Date("2026-12-26T03:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const left = (date: string, type = "RESIGNATION") => ({
    status: "INACTIVE",
    employmentEndDate: date,
    separation: { type, lastWorkingDate: date, reason: "New job" },
  });

  it("lists them with the roles to take away, the latest first", async () => {
    const f = await reachWorld();
    const early = await f.member("Early", ["WAREHOUSE_MANAGER"]);
    const late = await f.member("Late", ["WAREHOUSE_MANAGER", "HR_EMPLOYEE"]);
    await f.employee(early.userId, "E1", left("2026-11-30"));
    await f.employee(late.userId, "E2", left("2026-12-25"));

    const leavers = await f.leavers();
    expect(names(leavers)).toEqual(["Late", "Early"]);
    expect(leavers[0]).toMatchObject({
      membershipId: late.membershipId,
      lastWorkingDate: "2026-12-25",
      isSelf: false,
      keptRoleIds: [],
    });
    expect(leavers[0]?.roles.map(({ key }) => key).sort()).toEqual([
      "HR_EMPLOYEE",
      "WAREHOUSE_MANAGER",
    ]);
  });

  it("leaves out whoever still works, came back, holds nothing or cannot sign in", async () => {
    const f = await reachWorld();
    const today = await f.member("Today", ["WAREHOUSE_MANAGER"]);
    const back = await f.member("Back", ["WAREHOUSE_MANAGER"]);
    const none = await f.member("None", []);
    const gone = await f.member("Gone", ["WAREHOUSE_MANAGER"], {
      status: "REVOKED",
    });
    const deleted = await f.member("Deleted", ["WAREHOUSE_MANAGER"]);
    await f.world.t.run((ctx) =>
      ctx.db.patch(deleted.userId, { status: "DEACTIVATED" }),
    );
    await f.employee(deleted.userId, "E6", left("2026-12-01"));
    await f.employee(today.userId, "E1", left("2026-12-26"));
    await f.employee(back.userId, "E2", left("2025-01-31"));
    await f.employee(back.userId, "E3", {});
    await f.employee(none.userId, "E4", left("2026-12-01"));
    await f.employee(gone.userId, "E5", left("2026-12-01"));
    expect(await f.leavers()).toEqual([]);

    // The day after the last one they are on the list.
    vi.setSystemTime(Date.now() + DAY);
    expect(names(await f.leavers())).toEqual(["Today"]);
  });

  it("says when no last day can be compared with today", async () => {
    const f = await reachWorld();
    const gone = await f.member("Gone", ["WAREHOUSE_MANAGER"]);
    await f.employee(gone.userId, "E1", left("2026-12-01"));
    expect(await f.leaversChecked()).toBe(true);
    await f.world.t.run(async (ctx) => {
      const { settings } = (await ctx.db.get(f.world.orgA))!;
      await ctx.db.patch(f.world.orgA, {
        settings: { ...settings, timezone: "Europe/Amsterdam" },
      });
    });
    expect(await f.leavers()).toEqual([]);
    expect(await f.leaversChecked()).toBe(false);
  });

  it("leaves the two roles HR takes away by itself to HR", async () => {
    const f = await reachWorld();
    await f.world.t.run((ctx) =>
      ctx.db.insert("hrPeoplePolicies", {
        orgId: f.world.orgA,
        probationDays: 119,
        maleRetirementAge: 60,
        femaleRetirementAge: 55,
        socialSecurityAge: 60,
        noticeDays: 30,
        leaverAccessDays: 7,
        leaverAccessFrom: "2026-12-01",
        version: 1,
        createdAt: 0,
        createdByUserId: f.world.userA,
        updatedAt: 0,
        updatedByUserId: f.world.userA,
      }),
    );
    const staff = await f.member("Staff", ["HR_EMPLOYEE"]);
    const both = await f.member("Both", ["HR_EMPLOYEE", "WAREHOUSE_MANAGER"]);
    const before = await f.member("Before", ["HR_SUPERVISOR"]);
    await f.employee(staff.userId, "E1", left("2026-12-20"));
    await f.employee(both.userId, "E2", left("2026-12-19"));
    await f.employee(before.userId, "E3", left("2026-11-30"));

    const leavers = await f.leavers();
    // Nothing removes the roles of those who left before HR started this.
    expect(names(leavers)).toEqual(["Both", "Before"]);
    expect(leavers[0]?.roles.map(({ key }) => key)).toEqual([
      "WAREHOUSE_MANAGER",
    ]);
    expect(leavers[0]?.keptRoleIds).toEqual([f.auth.rolesA.get("HR_EMPLOYEE")]);
  });
});
