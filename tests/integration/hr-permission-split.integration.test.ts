/**
 * `hr.admin.manage` becomes ten HR codes and one for basic roles. Nobody may
 * gain or lose anything by that, so this file asks every public HR function
 * for an answer instead of reading its gate.
 *
 * `hr-gates-before-split.json` holds, for each of the 280 functions, the
 * codes that opened it before the split. It was recorded by calling each
 * function as a member holding one single code. It is history: never record
 * it again from later code.
 */
import { makeFunctionReference, type GenericMutationCtx } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as roles from "../../convex/authorization/roles";
import * as announcements from "../../convex/hr/announcements";
import * as approvalFlows from "../../convex/hr/approvalFlows";
import * as leave from "../../convex/hr/leave";
import * as lifecycleSchedules from "../../convex/hr/lifecycleSchedules";
import * as overtime from "../../convex/hr/overtime";
import * as policies from "../../convex/hr/policies";
import * as recovery from "../../convex/hr/recovery";
import * as requestReads from "../../convex/hr/requestReads";
import * as requests from "../../convex/hr/requests";
import * as search from "../../convex/hr/search";
import { thailandDefaults } from "../../convex/model/hr/policy";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import { hrRequestId, hrWorld, saved } from "../fixtures/hr-backend";
import recorded from "../fixtures/hr-gates-before-split.json";
import { snapshotOf } from "../fixtures/public-contract";

const loaded = import.meta.glob("../../convex/hr/*.ts", {
  eager: true,
}) as Record<string, Record<string, unknown>>;
const modules = Object.fromEntries(
  Object.entries(loaded).map(([path, module]) => [
    path.replace("../../convex/", "").replace(/\.ts$/, ""),
    module,
  ]),
);
const PUBLIC_FUNCTIONS = Object.entries(snapshotOf(modules))
  .filter(([, contract]) => contract.visibility === "public")
  .map(([name]) => name);
/** Functions that got another name since, and the name they had. */
const RENAMED: Readonly<Record<string, string>> = {
  "hr/memberAccess:accessMembers": "hr/setup:accessMembers",
  "hr/memberAccess:accessMembersPage": "hr/setup:accessMembersPage",
  "hr/memberAccess:setMemberAccess": "hr/setup:setMemberAccess",
};

const OPENS: Readonly<Record<string, readonly string[]>> = recorded.opens;
/** What a member holding these codes could open before the split. */
const openedBefore = (codes: readonly string[]) =>
  PUBLIC_FUNCTIONS.filter((name) =>
    OPENS[RENAMED[name] ?? name]!.some((code) => codes.includes(code)),
  );

interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
type Answer = { ok: boolean; value?: unknown; denial?: { code: string } };

const ADMIN_ONLY = ["hr.admin.manage"];
const HR_LEAD = ["hr.self.access", "hr.team.review", "hr.admin.manage"];
const ACCESS = ["access.roles.read", "access.roles.manage"];

/**
 * Two access administrators, and members who hold one role each. A role is
 * stored the way the split finds it: codes from before, and no marker.
 */
async function tenant() {
  const world = await createConvexTenantWorld();
  const auth = await seedConvexAuthorization(world, {
    roleA: "ACCESS",
    extraRoles: [{ key: "ACCESS", permissionCodes: ACCESS }],
  });
  const storedRole = (key: string, codes: readonly string[]) =>
    world.t.run(async (ctx) => {
      const id = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key: `stored_${key}`,
        name: `Stored ${key}`,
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
  const member = async (name: string, roleIds: readonly Id<"roles">[]) => {
    const clerkUserId = `user_${name}`;
    const membershipId = await world.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId,
        displayName: name,
        status: "ACTIVE",
      });
      const id = await ctx.db.insert("memberships", {
        orgId: world.orgA,
        userId,
        clerkMembershipId: `orgmem_${name}`,
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
      });
      for (const roleId of roleIds)
        await ctx.db.insert("membershipRoles", {
          orgId: world.orgA,
          membershipId: id,
          roleId,
          grantedAt: 0,
        });
      return id;
    });
    return { subject: clerkUserId, membershipId };
  };
  const call = async (subject: string, fn: unknown, args: unknown) =>
    (await world.t
      .withIdentity({ subject, org_id: "org_fixture_a" })
      .run((ctx) =>
        (fn as RuntimeFunction)._handler(
          ctx as GenericMutationCtx<DataModel>,
          args,
        ),
      )) as Answer;

  /**
   * The public HR functions that let this member in. A handler that fails
   * after its gate still let them in. Nothing it writes stays.
   */
  const opened = async (subject: string) => {
    const client = world.t.withIdentity({ subject, org_id: "org_fixture_a" });
    const names: string[] = [];
    for (const name of PUBLIC_FUNCTIONS) {
      const [path, key] = name.split(":") as [string, string];
      const fn = modules[path]![key] as RuntimeFunction;
      // This one looks at the date to choose between Create and Update.
      const args = name.endsWith(":saveHoliday")
        ? { warehouseId: world.warehouses.alphaA, date: "2026-01-01" }
        : {};
      let answer: Answer | undefined;
      const rolledBack = new Error("roll back");
      await client
        .run(async (ctx) => {
          answer = (await fn
            ._handler(ctx as GenericMutationCtx<DataModel>, args)
            .catch(() => ({ ok: true }))) as Answer;
          throw rolledBack;
        })
        .catch((error: unknown) => {
          if (error !== rolledBack) throw error;
        });
      if (answer?.denial?.code !== "AUTHORIZATION_DENIED") names.push(name);
    }
    return names;
  };

  const adminA = "user_fixture_a";
  const adminB = (await member("admin_b", [auth.rolesA.get("ACCESS")!]))
    .subject;
  /** Run an Access page command; a second administrator approves it. */
  let sequence = 0;
  const access = async (fn: unknown, args: object) => {
    const outcome = (
      await call(adminA, fn, { requestId: `split-${++sequence}`, ...args })
    ).value as {
      ok: boolean;
      code?: string;
      roleId?: Id<"roles">;
      approvalIds: string[];
    };
    expect(outcome, JSON.stringify(outcome)).toMatchObject({ ok: true });
    for (const approvalId of outcome.approvalIds)
      expect(
        (
          await call(adminB, roles.decideApproval, {
            requestId: `split-${++sequence}`,
            approvalId,
            decision: "APPROVE",
          })
        ).value,
      ).toMatchObject({ ok: true });
    return outcome.roleId;
  };
  const listed = async (roleId: Id<"roles">) => {
    const list = (await call(adminA, roles.listRoles, {})).value as {
      roles: { _id: Id<"roles">; permissionCodes: string[] }[];
    };
    return list.roles.find((role) => role._id === roleId)!.permissionCodes;
  };
  return { world, auth, storedRole, member, call, opened, access, listed };
}

describe("every public HR function answers as it did before the split", () => {
  it("knows every function", () => {
    expect(Object.keys(OPENS)).toHaveLength(280);
    expect(
      Object.keys(OPENS).filter((name) => !PUBLIC_FUNCTIONS.includes(name)),
    ).toEqual([]);
    expect(
      PUBLIC_FUNCTIONS.filter((name) => !((RENAMED[name] ?? name) in OPENS)),
    ).toEqual([]);
  });

  it("refuses a member who holds nothing everywhere", async () => {
    const t = await tenant();
    const nobody = await t.member("nobody", []);
    expect(await t.opened(nobody.subject)).toEqual([]);
  });

  const before: Readonly<Record<string, readonly string[]>> =
    recorded.defaultRoles;
  it.each(Object.entries(before))(
    "for the default role %s, as seeded now and as stored before",
    async (key, codes) => {
      const t = await tenant();
      const expected = openedBefore(codes);
      const seeded = await t.member("seeded", [t.auth.rolesA.get(key)!]);
      expect(await t.opened(seeded.subject)).toEqual(expected);
      const stored = await t.member("stored", [await t.storedRole(key, codes)]);
      expect(await t.opened(stored.subject)).toEqual(expected);
    },
  );

  it.each([
    ["only HR administration", ADMIN_ONLY],
    ["HR administration and team review", HR_LEAD],
  ])("for a custom role with %s", async (_, codes) => {
    const t = await tenant();
    const person = await t.member("person", [
      await t.storedRole("custom", codes),
    ]);
    expect(await t.opened(person.subject)).toEqual(openedBefore(codes));
  });
});

describe("the Access page and a role from before the split", () => {
  it.each([
    ["only HR administration", ADMIN_ONLY],
    ["HR administration and team review", HR_LEAD],
  ])("lists, copies, edits and assigns a role with %s", async (_, codes) => {
    const t = await tenant();
    const roleId = await t.storedRole("custom", codes);
    const holder = await t.member("holder", [roleId]);
    const expected = openedBefore(codes);

    const shown = await t.listed(roleId);
    expect(shown.length).toBeGreaterThanOrEqual(codes.length);

    const copy = await t.access(roles.duplicateRole, {
      sourceRoleId: roleId,
      name: "Copy",
    });
    const copied = await t.member("copied", [copy!]);
    expect(await t.opened(copied.subject)).toEqual(expected);

    // Assigning asks for approval when the role holds a sensitive code.
    const colleague = await t.member("colleague", []);
    await t.access(roles.assignMemberRoles, {
      membershipId: colleague.membershipId,
      roleIds: [roleId],
    });
    expect(await t.opened(colleague.subject)).toEqual(expected);

    // The page sends back the cells it was shown.
    await t.access(roles.updateRoleCells, {
      roleId,
      name: "Renamed",
      permissionCodes: shown,
    });
    expect(await t.listed(roleId)).toEqual(shown);
    expect(await t.opened(holder.subject)).toEqual(expected);
  });

  it("keeps the rest of the role when an administrator approves one more code", async () => {
    const t = await tenant();
    const roleId = await t.storedRole("custom", HR_LEAD);
    const holder = await t.member("holder", [roleId]);
    // Permanent deletion always waits for a second administrator.
    await t.access(roles.updateRoleCells, {
      roleId,
      permissionCodes: [
        ...(await t.listed(roleId)),
        "hr.holidays.read",
        "hr.holidays.delete",
      ],
    });
    expect(await t.opened(holder.subject)).toEqual(
      openedBefore([...HR_LEAD, "hr.holidays.read", "hr.holidays.delete"]),
    );
  });
});

/* Checks inside handlers ------------------------------------------------- */

const TODAY = "2026-12-19";
const START = Date.UTC(2026, 11, 19, 3);
const DAY = 86_400_000;
const REVIEWER = ["hr.self.access", "hr.team.review"];
const ACTIVE_POLICY = {
  config: thailandDefaults(),
  effectiveDate: "2020-01-01",
  version: 1,
  draftVersion: 1,
  preset: "TH_TEST",
  coverageConfirmed: true,
  existingBenefitsReviewed: true,
  activatedAt: 1,
};

/**
 * E001 reports to a team lead, E002 to nobody, so E002's requests wait for
 * HR. `person` holds one stored role and leads nobody.
 */
async function peopleWorld(roleA = "ORG_ADMIN") {
  vi.setSystemTime(START);
  const hr = await hrWorld(modules, roleA);
  const { world } = hr;
  const withCodes = async (name: string, codes: readonly string[]) => {
    const person = await hr.member(name);
    await world.t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId: world.orgA,
        key: `stored_${name}`,
        name: `Stored ${name}`,
        status: "ACTIVE",
        seeded: false,
      });
      for (const permissionCode of codes)
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId,
          permissionCode,
        });
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), person.userId))
        .unique();
      const grant = await ctx.db
        .query("membershipRoles")
        .filter((q) => q.eq(q.field("membershipId"), membership!._id))
        .unique();
      await ctx.db.patch(grant!._id, { roleId });
    });
    return person;
  };
  const boss = await hr.member("boss", "HR_SUPERVISOR");
  const staff = await hr.member("staff");
  const alone = await hr.member("alone");
  const staffId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  const aloneId = await hr.employee("E002", { userId: alone.userId });
  const job = (name: string, args: object) =>
    world.t.mutation(makeFunctionReference<"mutation">(name), args as never);
  return { ...hr, withCodes, boss, staff, alone, staffId, aloneId, job };
}

/** What a reviewer may do about people who do not report to them. */
async function reachOverOthers(codes: readonly string[]) {
  const f = await peopleWorld();
  const person = await f.withCodes("person", codes);
  const offsite = {
    details: {
      kind: "OFFSITE" as const,
      place: "HOME" as const,
      from: "2026-12-21",
      to: "2026-12-21",
    },
    reason: "Visit",
  };
  const submitted = async (subject: string) =>
    saved(
      await f.call(subject, requests.submit, {
        requestId: hrRequestId(),
        ...offsite,
      }),
    ).documentId as Id<"hrRequests">;
  const ofStaff = await submitted(f.staff.subject);
  const forHr = await submitted(f.alone.subject);
  const leaveId = await f.world.t.run(async (ctx) => {
    const policyVersionId = await ctx.db.insert("hrPolicyVersions", {
      orgId: f.world.orgA,
      capability: "LEAVE",
      ...ACTIVE_POLICY,
      activatedByUserId: f.world.userA,
    });
    return await ctx.db.insert("hrLeaveRequests", {
      orgId: f.world.orgA,
      employeeId: f.staffId,
      warehouseId: f.world.warehouses.alphaA,
      type: "PERSONAL",
      from: "2026-12-22",
      to: "2026-12-22",
      dates: ["2026-12-22"],
      days: 1,
      paidDays: 1,
      payPercent: 100,
      reason: "Family",
      status: "APPROVED",
      version: 1,
      daySnapshots: [],
      history: [],
      submittedAt: START,
      updatedAt: START,
      policyVersionId,
      policyConfig: ACTIVE_POLICY.config,
    });
  });
  const standIn = {
    delegatorUserId: f.boss.userId,
    delegateUserId: f.staff.userId,
    fromDate: TODAY,
    toDate: TODAY,
    reason: "Away",
  };
  const byBoss = saved(
    await f.call(f.boss.subject, approvalFlows.createDelegation, {
      requestId: hrRequestId(),
      ...standIn,
    }),
  ).documentId as Id<"hrApprovalDelegations">;

  const ask: typeof f.call = (_, fn, args) => f.call(person.subject, fn, args);
  const me = person.subject;
  const detail = await ask(me, leave.detail, { leaveRequestId: leaveId });
  return {
    findsThem: (
      await ask(me, search.reviewEmployees, { text: "", codes: ["E001"] })
    ).items.length,
    readsTheirRequest: (await ask(me, requestReads.detail, { id: ofStaff })).ok,
    seesHrLane: (await ask(me, requestReads.queue, { today: TODAY })).items
      .length,
    decidesInHrLane: (
      await ask(me, requests.decide, {
        requestId: hrRequestId(),
        id: forHr,
        outcome: "APPROVED",
        expectedVersion: 1,
      })
    ).written,
    submitsForThem: (
      await ask(me, requests.submit, {
        requestId: hrRequestId(),
        employeeId: f.staffId,
        ...offsite,
        details: { ...offsite.details, from: "2026-12-23", to: "2026-12-23" },
      })
    ).written,
    checksTheirOvertime: (
      await ask(me, overtime.check, {
        employeeId: f.staffId,
        date: "2026-12-21",
        intervals: [
          { startTime: "18:00", endTime: "19:00", endsNextDay: false },
        ],
      })
    ).ok,
    readsStandIns: (
      await ask(me, approvalFlows.delegations, { userId: f.boss.userId })
    ).given.length,
    setsUpStandIn: (
      await ask(me, approvalFlows.createDelegation, {
        requestId: hrRequestId(),
        ...standIn,
      })
    ).written,
    endsStandIn: (
      await ask(me, approvalFlows.revokeDelegation, {
        requestId: hrRequestId(),
        delegationId: byBoss,
      })
    ).written,
    readsTheirLeave: detail.ok,
    mayAdjustTheirLeave: detail.ok && detail.canAdjust,
  };
}
const EVERYONE = {
  findsThem: 1,
  readsTheirRequest: true,
  seesHrLane: 1,
  decidesInHrLane: true,
  submitsForThem: true,
  checksTheirOvertime: true,
  readsStandIns: 1,
  setsUpStandIn: true,
  endsStandIn: true,
  readsTheirLeave: true,
  mayAdjustTheirLeave: true,
};
const NOBODY = {
  findsThem: 0,
  readsTheirRequest: false,
  seesHrLane: 0,
  decidesInHrLane: false,
  submitsForThem: false,
  checksTheirOvertime: false,
  readsStandIns: 0,
  setsUpStandIn: false,
  endsStandIn: false,
  readsTheirLeave: false,
  mayAdjustTheirLeave: false,
};

/** Commands a screen may have to settle after a lost answer, by function. */
const COMMANDS: Readonly<Record<string, string>> = {
  "hr.employee.save": "hr/setup:saveEmployee",
  "hr.employee.profile.save": "hr/employeeProfile:saveEmployeeProfile",
  "hr.employee.payment.save": "hr/employeeProfile:saveEmployeePayment",
  "hr.employee.lifecycle": "hr/employeeProfile:recordEmploymentEvent",
  "hr.org.company.save": "hr/org:saveCompanyProfile",
  "hr.org.logo.save": "hr/org:saveCompanyLogo",
  "hr.org.branch.save": "hr/org:saveBranch",
  "hr.org.hrDepartments.save": "hr/org:saveDepartment",
  "hr.org.hrPositions.save": "hr/org:savePosition",
  "hr.org.hrPositionLevels.save": "hr/org:saveLevel",
  "hr.shift.save": "hr/roster:saveShift",
  "hr.roster.assign": "hr/roster:assignRoster",
  "hr.access.set": "hr/memberAccess:setMemberAccess",
  "hr.leave.adjust": "hr/leave:adjust",
  "hr.leave.confirmCarryover": "hr/policies:confirmCarryover",
  "hr.leave.reconcileOpening": "hr/policies:reconcileOpening",
  "hr.payslip.stage": "hr/payslips:stage",
  "hr.payslip.discard": "hr/payslips:discard",
  "hr.payslip.publish": "hr/payslips:publish",
  "hr.policy.saveDraft": "hr/policies:saveDraft",
  "hr.policy.activate": "hr/policies:activate",
  "hr.announcements.saveDraft": "hr/announcements:saveDraft",
  "hr.announcements.publish": "hr/announcements:publish",
  "hr.announcements.archive": "hr/announcements:archive",
  "hr.announcements.setPinned": "hr/announcements:setPinned",
  "hr.announcements.schedule": "hr/announcements:schedule",
  "hr.announcements.cancelSchedule": "hr/announcements:cancelSchedule",
};
/** The commands this member may settle, and those they may give at all. */
async function settles(codes: readonly string[]) {
  const t = await tenant();
  const person = await t.member("person", [
    await t.storedRole("person", codes),
  ]);
  const opened = await t.opened(person.subject);
  const settled: string[] = [];
  for (const operation of Object.keys(COMMANDS)) {
    const { value } = await t.call(person.subject, recovery.reconcileRequest, {
      operation,
      requestId: hrRequestId(),
    });
    if ((value as { resolved: boolean }).resolved) settled.push(operation);
  }
  return {
    settled,
    allowed: Object.keys(COMMANDS).filter((operation) =>
      opened.includes(COMMANDS[operation]!),
    ),
  };
}

/** Whether a leave policy written by somebody else finds an HR reviewer. */
async function countsAsHrReviewer(codes: readonly string[]) {
  const f = await peopleWorld("SUPERVISOR");
  await f.withCodes("person", codes);
  const writer = await f.withCodes("writer", ["hr.admin.manage"]);
  const policy = await f.call(writer.subject, policies.current, {
    capability: "LEAVE",
  });
  if (!policy.ok) throw new Error(policy.code);
  // E001 has a team lead; E002 needs somebody from HR.
  expect(policy.blockers).not.toContain("REVIEWER_REQUIRED:E001");
  return !policy.blockers.includes("REVIEWER_REQUIRED:E002");
}

/** Whether work planned by this person still runs when its day comes. */
async function plannedWorkRuns(
  codes: readonly string[],
  replaceWith?: readonly string[],
) {
  const f = await peopleWorld();
  const planner = await f.withCodes("person", codes);
  const { orgA, userA } = f.world;
  const departmentId = await f.world.t.run(async (ctx) => {
    await ctx.db.insert("hrPolicyVersions", {
      orgId: orgA,
      capability: "ANNOUNCEMENTS",
      ...ACTIVE_POLICY,
      activatedByUserId: userA,
    });
    return await ctx.db.insert("hrDepartments", {
      orgId: orgA,
      name: "Packing",
      nameKey: "packing",
      status: "ACTIVE",
      version: 1,
      createdAt: 0,
      createdByUserId: userA,
      updatedAt: 0,
      updatedByUserId: userA,
    });
  });
  const change = saved(
    await f.call(planner.subject, lifecycleSchedules.plan, {
      requestId: hrRequestId(),
      employeeId: f.staffId,
      change: { kind: "ASSIGNMENT", departmentId },
      effectiveDate: "2026-12-20",
    }),
  );
  const draft = saved(
    await f.call(planner.subject, announcements.saveDraft, {
      requestId: hrRequestId(),
      expectedVersion: 0,
      title: "Stock count",
      body: "The count is on Saturday.",
      audience: { mode: "ORGANIZATION", warehouseIds: [] },
      acknowledgmentRequired: false,
    }),
  );
  const scheduled = saved(
    await f.call(planner.subject, announcements.schedule, {
      requestId: hrRequestId(),
      announcementId: draft.documentId,
      expectedVersion: 1,
      publishDate: "2026-12-20",
      publishTime: "08:00",
    }),
  );
  if (replaceWith !== undefined)
    await f.world.t.run(async (ctx) => {
      const role = await ctx.db
        .query("roles")
        .filter((q) => q.eq(q.field("key"), "stored_person"))
        .unique();
      for (const row of await ctx.db
        .query("rolePermissions")
        .filter((q) => q.eq(q.field("roleId"), role!._id))
        .collect())
        await ctx.db.delete(row._id);
      for (const permissionCode of replaceWith)
        await ctx.db.insert("rolePermissions", {
          orgId: orgA,
          roleId: role!._id,
          permissionCode,
        });
    });
  vi.setSystemTime(Date.now() + DAY);
  return {
    change: await f.job("hr/peopleJobs:applyChange", { id: change.documentId }),
    announcement: await f.job("hr/announcementSchedule:publishDue", {
      announcementId: draft.documentId,
      expectedVersion: scheduled.version,
    }),
  };
}

describe("checks inside handlers, for a role from before the split", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("lets HR administration reach everybody, and team review only its team", async () => {
    expect(await reachOverOthers(HR_LEAD)).toEqual(EVERYONE);
    expect(await reachOverOthers(REVIEWER)).toEqual(NOBODY);
  });

  it("settles a lost answer only for commands the member may give", async () => {
    const lead = await settles(HR_LEAD);
    expect(lead.settled).toEqual(Object.keys(COMMANDS));
    expect(lead.settled).toEqual(lead.allowed);
    expect((await settles(REVIEWER)).settled).toEqual([]);
  });

  it("counts HR administration with team review as an HR reviewer", async () => {
    expect(await countsAsHrReviewer(HR_LEAD)).toBe(true);
    expect(await countsAsHrReviewer(REVIEWER)).toBe(false);
  });

  it("runs planned work for a planner who still has HR administration, and for nobody else", async () => {
    expect(await plannedWorkRuns(HR_LEAD)).toEqual({
      change: { applied: true },
      announcement: { published: true },
    });
    expect(await plannedWorkRuns(HR_LEAD, REVIEWER)).toEqual({
      change: { applied: false, code: "SCHEDULE_PLANNER_UNAVAILABLE" },
      announcement: {
        published: false,
        code: "SCHEDULE_PUBLISHER_UNAVAILABLE",
      },
    });
  });
});
