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
import * as hrSplit from "../../convex/authorization/hrSplit";
import * as roles from "../../convex/authorization/roles";
import * as access from "../../convex/hr/access";
import * as announcements from "../../convex/hr/announcements";
import * as approvalFlows from "../../convex/hr/approvalFlows";
import * as employeeBulk from "../../convex/hr/employeeBulk";
import * as employeeProfile from "../../convex/hr/employeeProfile";
import * as leave from "../../convex/hr/leave";
import * as lifecycleSchedules from "../../convex/hr/lifecycleSchedules";
import * as overtime from "../../convex/hr/overtime";
import * as peoplePolicy from "../../convex/hr/peoplePolicy";
import * as peopleReports from "../../convex/hr/peopleReports";
import * as leaveChecks from "../../convex/hr/leaveChecks";
import * as recovery from "../../convex/hr/recovery";
import * as requestReads from "../../convex/hr/requestReads";
import * as requests from "../../convex/hr/requests";
import * as search from "../../convex/hr/search";
import { thailandDefaults } from "../../convex/model/hr/policy";
import type { DataModel } from "../../convex/schema";
import * as bootstrap from "../../convex/session/bootstrap";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import { hrRequestId, hrWorld, ready, saved } from "../fixtures/hr-backend";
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
  "hr/memberAccess:setMemberAccess": "hr/setup:setMemberAccess",
};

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

/**
 * Time, and leave without steps, opened to stand-ins since (`hr/reach.ts`).
 * Self access now passes their gate, and the handler refuses whoever looks
 * after nobody: for a member without Team review that is still a refusal.
 */
const refusedInside = (name: string, answer: Answer | undefined) => {
  const value = answer?.value as
    { code?: string; error?: { code: string }; items?: unknown[] } | undefined;
  return (
    (value?.code ?? value?.error?.code) === "REVIEW_REACH_REQUIRED" ||
    // A search answers nobody. With a reach, the missing text fails instead.
    (name === "hr/search:reviewEmployees" && value?.items?.length === 0)
  );
};

/**
 * What each new code opens, by module: the plan's table of all 118 functions.
 * A pick list or a report that several areas share stands under each of them.
 */
const OPENED_BY: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "hr.people.read": {
    employeeBulk: "exportEmployees",
    employeeProfile: "employeeLifecycle",
    lifecycleSchedules: "list",
    org: "branchOptions departmentOptions positionOptions levelOptions managementView",
    peoplePolicy: "due",
    roster: "shifts",
    search: "adminEmployees",
    setup:
      "listEmployees employeesPage employee employeeHistory employeeHistoryPage memberOptionsPage memberOptions",
  },
  "hr.people.manage": {
    employeeBulk: "update importPreview importEmployees",
    employeeProfile: "recordEmploymentEvent",
    lifecycleSchedules: "plan cancel",
    org: "suggestEmployeeCode",
    setup: "saveEmployee",
  },
  "hr.private.read": {
    employeeDocuments: "list expiring openFile",
    employeeProfile: "employeeProfile employeePayment",
  },
  "hr.private.manage": {
    employeeDocuments: "save remove",
    employeeProfile: "saveEmployeeProfile saveEmployeePayment",
  },
  "hr.requests.manage": {
    claims: "createExpenses",
    clockDevices: "importPunches punches",
    leave: "adjust",
    peopleReports: "report download",
    requestReads: "list",
    requests: "reassign",
  },
  "hr.schedule.manage": {
    org: "branchOptions departmentOptions positionOptions levelOptions",
    recalculate: "preview apply",
    roster: "shifts saveShift roster assignRoster",
    shiftPatterns: "list save apply",
  },
  "hr.warnings.manage": {
    peopleReports: "report download",
    warnings: "list detail penaltyPoints issue cancel openFile",
  },
  "hr.announcements.manage": {
    announcements:
      "manage saveDraft publish archive receipts setPinned schedule cancelSchedule",
  },
  "hr.payslips.manage": {
    claims: "installments createInstallments cancelInstallments",
    payslips: "imports stage discard publish",
    peopleReports: "report download",
  },
  "hr.rules.manage": {
    approvalFlows: "flows saveFlow",
    claims: "saveCategory saveAdvanceSettings",
    clockDevices: "list saveDevice enrollments enroll",
    clockPlaces: "list savePlace saveSettings qrCode",
    documentNumbers: "formats saveFormat",
    org: "getCompanyProfile getCompanyLogo saveCompanyLogo saveCompanyProfile listBranches listDepartments listPositions listLevels saveBranch saveDepartment savePosition saveLevel branchOptions departmentOptions positionOptions levelOptions",
    peoplePolicy: "get save",
    policies:
      "current saveDraft activate reconcileOpening carryoverReview confirmCarryover",
    requestEvents: "switches saveSwitch",
    requestOutbox: "channels saveChannel failures",
    requestSettings: "save",
    workRules: "list save voidVersion",
  },
  "access.basicRoles.assign": {
    memberAccess: "setMemberAccess",
    // Names from before `memberAccess` and the person page, for tabs that
    // are still open.
    setup: "accessMembers accessMembersPage setMemberAccess",
  },
};
const NEW_CODES = Object.keys(OPENED_BY);

/**
 * Functions written after the split, and the code that opens each. Any one of
 * several is enough. The recording never heard of them.
 */
const SINCE: Readonly<Record<string, readonly string[]>> = {
  "hr/announcements:audience": ["hr.announcements.manage"],
  "hr/announcements:progress": ["hr.announcements.manage"],
  "hr/employeeProfile:reveal": ["hr.private.read"],
  "hr/holidayYear:plan": ["hr.holidays.read"],
  "hr/holidayYear:save": ["hr.holidays.create"],
  "hr/holidayYear:workdays": ["hr.holidays.read"],
  "hr/leaving:preview": ["hr.people.manage"],
  // Each also asks for the right to give the basic roles.
  "hr/invitations:begin": ["hr.people.manage"],
  "hr/invitations:link": ["hr.people.manage"],
  "hr/invitations:open": ["hr.people.manage"],
  "hr/invitations:people": ["hr.people.manage"],
  "hr/invitations:settle": ["hr.people.manage"],
  "hr/timeExport:covers": ["hr.period.export"],
  "hr/inbox:count": ["hr.self.access"],
  "hr/inbox:elsewhere": ["hr.requests.manage"],
  "hr/inbox:outcome": ["hr.self.access"],
  "hr/inbox:page": ["hr.self.access"],
  "hr/myRequests:list": ["hr.self.access"],
  "hr/myRequests:one": ["hr.self.access"],
  // Whoever may read or decide that leave, also without Team review.
  "hr/leaveReview:one": ["hr.self.access"],
  "hr/periodReadiness:open": ["hr.period.close"],
  "hr/requestForm:allowed": ["hr.self.access"],
  "hr/requestForm:days": ["hr.self.access"],
  "hr/requestForm:holidayChoices": ["hr.self.access"],
  "hr/requestForm:route": ["hr.self.access"],
  "hr/requestForm:shiftChoices": ["hr.self.access"],
  "hr/requestForm:swapChoices": ["hr.self.access"],
  "hr/ownStandIns:choices": ["hr.team.review", "hr.requests.manage"],
  "hr/ownStandIns:list": ["hr.self.access"],
  "hr/leaveChecks:current": ["hr.rules.manage"],
  "hr/leaveRules:current": ["hr.rules.manage"],
  "hr/leaveRules:save": ["hr.rules.manage"],
  "hr/leaveUsed:people": ["hr.rules.manage"],
  "hr/leaveUsed:save": ["hr.rules.manage"],
  "hr/newsSwitch:current": ["hr.rules.manage"],
  "hr/newsSwitch:save": ["hr.rules.manage"],
  "hr/startList:current": [
    "hr.people.manage",
    "hr.rules.manage",
    "hr.schedule.manage",
    "hr.holidays.create",
  ],
  "hr/settingsOverview:current": ["hr.rules.manage", "hr.schedule.manage"],
  "hr/settingsOverview:money": ["hr.rules.manage"],
  "hr/settingsOverview:requestTypes": ["hr.rules.manage"],
  "hr/memberAccess:employeeAccess": ["access.basicRoles.assign"],
  "hr/standIns:active": ["hr.self.access"],
  "hr/teamToday:groups": ["hr.team.review"],
  "hr/teamToday:page": ["hr.team.review"],
  "hr/teamToday:remind": ["hr.team.review"],
  "hr/payrollBankFiles:accounts": ["hr.payroll.read"],
  "hr/payrollBankFiles:approveAccounts": ["hr.payroll.approve"],
  "hr/payrollReads:changes": ["hr.payroll.read"],
  "hr/payrollReads:month": ["hr.payroll.read"],
  "hr/payrollReads:totals": ["hr.payroll.read"],
  "hr/payrollRuns:sendBack": ["hr.payroll.approve"],
  "hr/payrollSettings:preview": ["hr.payroll.read"],
  "hr/payrollUnpaid:list": ["hr.payroll.read"],
  "hr/payrollUnpaid:settle": ["hr.payroll.manage"],
  "hr/payslipOverview:overview": ["hr.payslips.manage"],
  "hr/payslips:importAmounts": ["hr.payslips.manage"],
  "hr/payViews:list": ["access.roles.read"],
};

/** Functions that are no longer there, since nothing called them. */
const REMOVED: readonly string[] = ["hr/payrollReads:defer"];

const OPENS: Readonly<Record<string, readonly string[]>> = {
  ...recorded.opens,
  // Whoever held HR administration may do what its parts may do.
  ...Object.fromEntries(
    Object.entries(SINCE).map(([name, codes]) => [
      name,
      codes.some((code) => NEW_CODES.includes(code))
        ? [...codes, "hr.admin.manage"]
        : codes,
    ]),
  ),
};
const openedBy = (code: string) => [
  ...Object.entries(OPENED_BY[code]!).flatMap(([module, names]) =>
    names.split(" ").map((name) => `hr/${module}:${name}`),
  ),
  ...Object.keys(SINCE).filter((name) => SINCE[name]!.includes(code)),
];

const ADMIN_ONLY = ["hr.admin.manage"];
const HR_LEAD = ["hr.self.access", "hr.team.review", "hr.admin.manage"];
const REVIEWER = ["hr.self.access", "hr.team.review"];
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
  const opened = async (
    subject: string,
    functions: readonly string[] = PUBLIC_FUNCTIONS,
  ) => {
    const client = world.t.withIdentity({ subject, org_id: "org_fixture_a" });
    const names: string[] = [];
    for (const name of functions) {
      const [path, key] = name.split(":") as [string, string];
      const fn = modules[path]![key] as RuntimeFunction;
      // These two look further before they refuse: at the date, to choose
      // between Create and Update, and at the team the caller looks after.
      const args = name.endsWith(":saveHoliday")
        ? { warehouseId: world.warehouses.alphaA, date: "2026-01-01" }
        : name.startsWith("hr/review:") ||
            name === "hr/teamToday:remind" ||
            name === "hr/leave:decide"
          ? { requestId: hrRequestId() }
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
      if (
        answer?.denial?.code !== "AUTHORIZATION_DENIED" &&
        !refusedInside(name, answer)
      )
        names.push(name);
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
      await call(adminA, fn, {
        requestId: `split-${++sequence}`,
        ...(await startedFrom(fn, args)),
        ...args,
      })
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
  /** The page says which list a change started from. */
  const startedFrom = async (
    fn: unknown,
    args: { roleId?: Id<"roles">; membershipId?: Id<"memberships"> },
  ) => {
    if (fn === roles.updateRoleCells)
      return { fromCodes: await listed(args.roleId!) };
    if (fn !== roles.assignMemberRoles) return {};
    const list = (await call(adminA, roles.listMembers, {})).value as {
      members: { membershipId: string; roleIds: string[] }[];
    };
    return {
      fromRoleIds: list.members.find(
        ({ membershipId }) => membershipId === args.membershipId,
      )!.roleIds,
    };
  };
  const listed = async (roleId: Id<"roles">) => {
    const list = (await call(adminA, roles.listRoles, {})).value as {
      roles: { _id: Id<"roles">; permissionCodes: string[] }[];
    };
    return list.roles.find((role) => role._id === roleId)!.permissionCodes;
  };
  const storedCodes = (roleId: Id<"roles">) =>
    world.t.run(async (ctx) =>
      (
        await ctx.db
          .query("rolePermissions")
          .withIndex("by_orgId_roleId_permissionCode", (q) =>
            q.eq("orgId", world.orgA).eq("roleId", roleId),
          )
          .collect()
      ).map((row) => row.permissionCode),
    );
  type Page = { isDone: boolean; continueCursor: string };
  const page = <R extends Page>(fn: unknown, cursor?: string) =>
    world.t.run((ctx) =>
      (fn as RuntimeFunction)._handler(ctx as GenericMutationCtx<DataModel>, {
        ...(cursor === undefined ? {} : { cursor }),
      }),
    ) as Promise<R>;
  const pages = async <R extends Page>(fn: unknown) => {
    const all: R[] = [];
    for (let last: R | undefined; last?.isDone !== true;)
      all.push((last = await page<R>(fn, last?.continueCursor)));
    return all;
  };
  /** The backfill as an operator runs it, until it says it is done. */
  const backfill = async () => {
    const all = await pages<
      Page & { rolesGranted: number; rolesMarked: number }
    >(hrSplit.backfill);
    return {
      granted: all.reduce((sum, { rolesGranted }) => sum + rolesGranted, 0),
      marked: all.reduce((sum, { rolesMarked }) => sum + rolesMarked, 0),
      pages: all.length,
    };
  };
  const unfinished = async () =>
    (
      await pages<Page & { unfinished: { roleIds: Id<"roles">[] }[] }>(
        hrSplit.verify,
      )
    ).flatMap((one) => one.unfinished.flatMap(({ roleIds }) => roleIds));
  return {
    world,
    auth,
    storedRole,
    storedCodes,
    backfill,
    unfinished,
    member,
    call,
    opened,
    access,
    listed,
  };
}

describe("every public HR function answers as it did before the split", () => {
  it("knows every function", () => {
    expect(Object.keys(recorded.opens)).toHaveLength(280);
    expect(
      Object.keys(OPENS).filter((name) => !PUBLIC_FUNCTIONS.includes(name)),
    ).toEqual(REMOVED);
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

describe("each new code on its own", () => {
  it("covers every function that asked for HR administration, once unless shared", () => {
    const recordedOnly = (names: readonly string[]) =>
      names.filter((name) => !(name in SINCE));
    const all = recordedOnly(NEW_CODES.flatMap(openedBy));
    expect([...new Set(all)].sort()).toEqual(
      recordedOnly(openedBefore(ADMIN_ONLY)).sort(),
    );
    const shared = [
      ...new Set(all.filter((name, index) => all.indexOf(name) !== index)),
    ];
    expect(shared.sort()).toEqual([
      "hr/org:branchOptions",
      "hr/org:departmentOptions",
      "hr/org:levelOptions",
      "hr/org:positionOptions",
      "hr/peopleReports:download",
      "hr/peopleReports:report",
      "hr/roster:shifts",
    ]);
  });

  it.each(NEW_CODES)(
    "%s opens its own functions and no other",
    async (code) => {
      const t = await tenant();
      const person = await t.member("person", [
        await t.storedRole("single", [code]),
      ]);
      expect((await t.opened(person.subject)).sort()).toEqual(
        openedBy(code).sort(),
      );
    },
  );

  it("is stored once in every default role, with the older name beside a full set", async () => {
    const t = await tenant();
    const rows = await t.world.t.run((ctx) =>
      ctx.db.query("rolePermissions").collect(),
    );
    for (const [key, roleId] of t.auth.rolesA) {
      const codes = rows
        .filter((row) => row.roleId === roleId)
        .map((row) => row.permissionCode);
      expect([key, new Set(codes).size]).toEqual([key, codes.length]);
    }
  });
});

describe("what the screens are told until they ask for the new codes", () => {
  const TEN = NEW_CODES.filter((code) => code.startsWith("hr."));
  const toldBy = async (codes: readonly string[]) => {
    const t = await tenant();
    const person = await t.member("person", [
      await t.storedRole("person", ["hr.self.access", ...codes]),
    ]);
    const read = async (fn: unknown) =>
      (await t.call(person.subject, fn, {})).value as {
        permissions: string[];
        grantedCodes: string[];
      };
    const shell = (await t.call(person.subject, bootstrap.current, {}))
      .value as {
      hrAccess: { value: { permissions: string[] } };
      effectiveGrants: { value: { grantedCodes: string[] } };
    };
    return [
      (await read(access.display)).permissions,
      (await read(roles.getMyEffectiveGrants)).grantedCodes,
      shell.hrAccess.value.permissions,
      shell.effectiveGrants.value.grantedCodes,
    ];
  };

  it("says HR administration to whoever holds all ten areas", async () => {
    for (const codes of [ADMIN_ONLY, TEN])
      for (const told of await toldBy(codes)) {
        expect(told).toContain("hr.admin.manage");
        for (const code of TEN) expect(told).toContain(code);
      }
  });

  it("does not say it to somebody who lacks one", async () => {
    for (const told of await toldBy(TEN.slice(1)))
      expect(told).not.toContain("hr.admin.manage");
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

describe("the backfill", () => {
  it("changes nobody's access, and leaves every role with its explicit codes", async () => {
    const t = await tenant();
    const people = [];
    for (const [name, codes] of Object.entries({
      ...recorded.defaultRoles,
      ADMIN_ONLY,
      HR_LEAD,
      HR_ADMIN_AND_ONE_NEW: [...ADMIN_ONLY, "hr.people.read"],
    })) {
      const roleId = await t.storedRole(name, codes);
      const { subject } = await t.member(name, [roleId]);
      people.push({ name, codes, roleId, subject });
    }
    const hrRoles = people.filter(({ codes }) =>
      codes.includes("hr.admin.manage"),
    );
    expect((await t.unfinished()).sort()).toEqual(
      hrRoles.map(({ roleId }) => roleId).sort(),
    );
    const shown = await Promise.all(
      people.map(({ roleId }) => t.listed(roleId)),
    );

    expect(await t.backfill()).toMatchObject({ marked: hrRoles.length });
    expect(await t.unfinished()).toEqual([]);
    for (const [index, person] of people.entries()) {
      const { name, codes, roleId, subject } = person;
      expect([name, await t.opened(subject)]).toEqual([
        name,
        openedBefore(codes),
      ]);
      expect(await t.listed(roleId)).toEqual(shown[index]);
      expect([name, await t.storedCodes(roleId)]).toEqual([
        name,
        [
          ...new Set([
            ...codes,
            ...(hrRoles.includes(person) ? NEW_CODES : []),
          ]),
        ].sort(),
      ]);
    }

    // Again, and with every role split: nothing is left to do.
    expect(await t.backfill()).toMatchObject({ granted: 0, marked: 0 });
  });

  it("leaves a role split by hand as it was saved, and one that never had the code", async () => {
    const t = await tenant();
    const chosen = ["hr.people.read", "hr.requests.manage"];
    const roleId = await t.storedRole("custom", ADMIN_ONLY);
    await t.access(roles.updateRoleCells, { roleId, permissionCodes: chosen });
    const plain = await t.storedRole("plain", ["hr.self.access"]);
    await t.backfill();
    expect(await t.storedCodes(roleId)).toEqual(chosen);
    expect(await t.storedCodes(plain)).toEqual(["hr.self.access"]);
  });

  /** That version kept the marker and stored the older code alone. */
  const savedWhileUndone = async (codes: readonly string[]) => {
    const t = await tenant();
    const roleId = await t.storedRole("custom", codes);
    await t.world.t.run((ctx) => ctx.db.patch(roleId, { hrSplitAt: 1 }));
    return { t, roleId, holder: await t.member("holder", [roleId]) };
  };

  it("completes a role that was saved while the split was undone, which worked all along", async () => {
    const { t, roleId, holder } = await savedWhileUndone(HR_LEAD);
    expect(await t.opened(holder.subject)).toEqual(openedBefore(HR_LEAD));
    expect(await t.unfinished()).toEqual([roleId]);
    expect(await t.backfill()).toMatchObject({ granted: 11, marked: 0 });
    expect(await t.unfinished()).toEqual([]);
    expect(await t.opened(holder.subject)).toEqual(openedBefore(HR_LEAD));
  });

  it("finds nothing left to do for one that was renamed first", async () => {
    const { t, roleId, holder } = await savedWhileUndone(HR_LEAD);
    const shown = await t.listed(roleId);
    expect(shown).toEqual([...REVIEWER, ...NEW_CODES].sort());
    await t.access(roles.updateRoleCells, {
      roleId,
      name: "Renamed",
      permissionCodes: shown,
    });
    expect(await t.opened(holder.subject)).toEqual(openedBefore(HR_LEAD));
    expect(await t.storedCodes(roleId)).toEqual(
      [...HR_LEAD, ...NEW_CODES].sort(),
    );
    expect(await t.unfinished()).toEqual([]);
    expect(await t.backfill()).toMatchObject({ granted: 0, marked: 0 });
  });

  it("covers every organization, a page at a time", async () => {
    const t = await tenant();
    const roleIds = await t.world.t.run(async (ctx) => {
      const settings = (await ctx.db.get(t.world.orgA))!.settings;
      const ids: Id<"roles">[] = [];
      for (let index = 0; index < 25; index += 1) {
        const orgId = await ctx.db.insert("organizations", {
          clerkOrganizationId: `org_many_${index}`,
          name: `Many ${index}`,
          status: "ACTIVE",
          settings,
        });
        const roleId = await ctx.db.insert("roles", {
          orgId,
          key: "HR",
          name: "HR",
          status: "ACTIVE",
          seeded: false,
        });
        await ctx.db.insert("rolePermissions", {
          orgId,
          roleId,
          permissionCode: "hr.admin.manage",
        });
        ids.push(roleId);
      }
      return ids;
    });
    expect(await t.unfinished()).toHaveLength(roleIds.length);
    const { marked, pages } = await t.backfill();
    expect(marked).toBe(roleIds.length);
    expect(pages).toBeGreaterThan(1);
    expect(await t.unfinished()).toEqual([]);
  });
});

/* Checks inside handlers ------------------------------------------------- */

const TODAY = "2026-12-19";
const START = Date.UTC(2026, 11, 19, 3);
const DAY = 86_400_000;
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
  const storedRow = async (ctx: GenericMutationCtx<DataModel>, name: string) =>
    (await ctx.db
      .query("roles")
      .filter((q) => q.eq(q.field("key"), `stored_${name}`))
      .unique())!._id;
  const give = (name: string, codes: readonly string[]) =>
    world.t.run(async (ctx) => {
      const roleId = await storedRow(ctx, name);
      for (const permissionCode of codes)
        await ctx.db.insert("rolePermissions", {
          orgId: world.orgA,
          roleId,
          permissionCode,
        });
    });
  const take = (name: string, code: string) =>
    world.t.run(async (ctx) => {
      const roleId = await storedRow(ctx, name);
      for (const row of await ctx.db
        .query("rolePermissions")
        .filter((q) => q.eq(q.field("roleId"), roleId))
        .collect())
        if (row.permissionCode === code) await ctx.db.delete(row._id);
    });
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
  return {
    ...hr,
    withCodes,
    give,
    take,
    boss,
    staff,
    alone,
    staffId,
    aloneId,
    job,
  };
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
    seesHrLane: ready(await ask(me, requestReads.queue, { today: TODAY })).items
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
  "hr.lifecycleSchedule.cancel": "hr/lifecycleSchedules:cancel",
  "hr.employeeDocument.save": "hr/employeeDocuments:save",
  "hr.employeeDocument.remove": "hr/employeeDocuments:remove",
  "hr.warning.issue": "hr/warnings:issue",
  "hr.warning.cancel": "hr/warnings:cancel",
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
  "hr.leave.saveRules": "hr/leaveRules:save",
  "hr.leave.saveUsed": "hr/leaveUsed:save",
  "hr.news.saveSwitch": "hr/newsSwitch:save",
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

/** Whether the checks of leave find somebody from HR who may decide it. */
async function countsAsHrReviewer(codes: readonly string[]) {
  const f = await peopleWorld("SUPERVISOR");
  await f.withCodes("person", codes);
  const writer = await f.withCodes("writer", ["hr.admin.manage"]);
  const checks = await f.call(writer.subject, leaveChecks.current, {});
  if (!checks.ok) throw new Error(checks.code);
  // E001 has a team lead; E002 needs somebody from HR.
  expect(checks.approver.names).not.toContain("Employee E001");
  return !checks.approver.names.includes("Employee E002");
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

describe("checks inside handlers, for the new codes on their own", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  const without = (...codes: string[]) =>
    NEW_CODES.filter((code) => !codes.includes(code));

  it("reaches everybody's requests and time with hr.requests.manage only", async () => {
    expect(await reachOverOthers([...REVIEWER, "hr.requests.manage"])).toEqual(
      EVERYONE,
    );
    expect(
      await reachOverOthers([...REVIEWER, ...without("hr.requests.manage")]),
    ).toEqual(NOBODY);
  });

  it("counts hr.requests.manage with team review as an HR reviewer, nothing else", async () => {
    expect(await countsAsHrReviewer([...REVIEWER, "hr.requests.manage"])).toBe(
      true,
    );
    expect(
      await countsAsHrReviewer([...REVIEWER, ...without("hr.requests.manage")]),
    ).toBe(false);
  });

  it.each(NEW_CODES)(
    "%s settles a lost answer only for its own commands",
    async (code) => {
      const { settled, allowed } = await settles(["hr.self.access", code]);
      expect(settled).toEqual(allowed);
    },
  );

  it("settles a holiday command with that holiday's own cell", async () => {
    const t = await tenant();
    const settled = async (name: string, codes: readonly string[]) => {
      const person = await t.member(name, [
        await t.storedRole(name, ["hr.self.access", ...codes]),
      ]);
      const answers = [];
      for (const operation of ["hr.holiday.save", "hr.holiday.delete"])
        answers.push(
          (
            (
              await t.call(person.subject, recovery.reconcileRequest, {
                operation,
                requestId: hrRequestId(),
              })
            ).value as { resolved: boolean }
          ).resolved,
        );
      return answers;
    };
    expect(await settled("creator", ["hr.holidays.create"])).toEqual([
      true,
      false,
    ]);
    expect(await settled("editor", ["hr.holidays.update"])).toEqual([
      true,
      false,
    ]);
    expect(await settled("remover", ["hr.holidays.delete"])).toEqual([
      false,
      true,
    ]);
    expect(await settled("admin", NEW_CODES)).toEqual([false, false]);
  });

  it("runs planned work while the planner holds the code of that work", async () => {
    const change = { applied: true };
    const announcement = { published: true };
    const noPlanner = { applied: false, code: "SCHEDULE_PLANNER_UNAVAILABLE" };
    const noPublisher = {
      published: false,
      code: "SCHEDULE_PUBLISHER_UNAVAILABLE",
    };
    const both = ["hr.people.manage", "hr.announcements.manage"];
    expect(await plannedWorkRuns(both)).toEqual({ change, announcement });
    expect(
      await plannedWorkRuns(both, without("hr.announcements.manage")),
    ).toEqual({ change, announcement: noPublisher });
    expect(await plannedWorkRuns(both, without("hr.people.manage"))).toEqual({
      change: noPlanner,
      announcement,
    });
  });

  it("exports personal columns with hr.private.read only, a repeated request too", async () => {
    const f = await peopleWorld();
    await f.world.t.run((ctx) =>
      ctx.db.insert("hrEmployeeProfiles", {
        orgId: f.world.orgA,
        employeeId: f.staffId,
        phone: "081-234-5678",
        version: 1,
        createdAt: 0,
        createdByUserId: f.world.userA,
        updatedAt: 0,
        updatedByUserId: f.world.userA,
      }),
    );
    const reader = await f.withCodes("reader", without("hr.private.read"));
    const trusted = await f.withCodes("trusted", [
      "hr.people.read",
      "hr.private.read",
    ]);
    const ask = (
      subject: string,
      includePersonal: boolean,
      requestId = hrRequestId(),
    ) =>
      f.call(subject, employeeBulk.exportEmployees, {
        requestId,
        includePersonal,
      });
    const refused = {
      written: false,
      error: { code: "PRIVATE_ACCESS_REQUIRED", field: "includePersonal" },
    };
    const plain = saved(await ask(reader.subject, false));
    expect(plain.content).toContain("E001");
    expect(plain.content).not.toContain("phone");
    expect(await ask(reader.subject, true)).toMatchObject(refused);

    const requestId = hrRequestId();
    const full = saved(await ask(trusted.subject, true, requestId));
    expect(full.content).toContain("081-234-5678");
    await f.take("trusted", "hr.private.read");
    expect(await ask(trusted.subject, true, requestId)).toMatchObject(refused);
  });

  it("imports personal columns with hr.private.manage only, and tells nothing about them otherwise", async () => {
    const f = await peopleWorld();
    const manager = await f.withCodes("manager", without("hr.private.manage"));
    const trusted = await f.withCodes("trusted", [
      "hr.people.manage",
      "hr.private.manage",
    ]);
    const refusal = {
      row: 1,
      code: "PRIVATE_ACCESS_REQUIRED",
      field: "national_id",
    };
    // An empty column counts as well: the file is one of private details.
    for (const csv of [
      "employee_code,national_id\nE001,1234567890123",
      "employee_code,national_id\nE001,",
    ]) {
      expect(
        await f.call(manager.subject, employeeBulk.importPreview, { csv }),
      ).toEqual({ ready: false, errors: [refusal], rows: [] });
      expect(
        await f.call(manager.subject, employeeBulk.importEmployees, {
          requestId: hrRequestId(),
          csv,
          seen: [],
        }),
      ).toMatchObject({
        written: false,
        error: {
          code: "IMPORT_ROWS_INVALID",
          field: "national_id",
          reason: "1:PRIVATE_ACCESS_REQUIRED",
        },
      });
    }
    const names = "employee_code,display_name\nE001,Somchai";
    expect(
      await f.call(manager.subject, employeeBulk.importEmployees, {
        requestId: hrRequestId(),
        csv: names,
        seen: [{ code: "E001", version: 1 }],
      }),
    ).toMatchObject({ written: true, updated: 1 });
    expect(
      await f.call(trusted.subject, employeeBulk.importEmployees, {
        requestId: hrRequestId(),
        csv: "employee_code,phone\nE001,0812345678",
        seen: [{ code: "E001", version: 2, profileVersion: 0 }],
      }),
    ).toMatchObject({ written: true, updated: 1 });
  });

  it("shows why somebody left, or will leave, to those who manage people only", async () => {
    const f = await peopleWorld();
    const reader = await f.withCodes("reader", without("hr.people.manage"));
    const manager = await f.withCodes("manager", [
      "hr.people.read",
      "hr.people.manage",
    ]);
    saved(
      await f.call(manager.subject, employeeProfile.recordEmploymentEvent, {
        requestId: hrRequestId(),
        employeeId: f.staffId,
        expectedVersion: 1,
        kind: "OFFBOARD",
        separationType: "TERMINATION",
        effectiveDate: "2026-12-18",
        reason: "Theft",
      }),
    );
    saved(
      await f.call(manager.subject, lifecycleSchedules.plan, {
        requestId: hrRequestId(),
        employeeId: f.aloneId,
        change: {
          kind: "OFFBOARD",
          separationType: "RESIGNATION",
          reason: "Illness",
        },
        effectiveDate: "2026-12-30",
      }),
    );
    const seen = async (subject: string) => {
      const lifecycle = await f.call(
        subject,
        employeeProfile.employeeLifecycle,
        { employeeId: f.staffId },
      );
      const planned = await f.call(subject, lifecycleSchedules.list, {});
      expect(lifecycle.separation).toMatchObject({
        type: "TERMINATION",
        lastWorkingDate: "2026-12-18",
      });
      expect(planned.items).toHaveLength(1);
      return JSON.stringify([lifecycle, planned]);
    };
    const all = await seen(manager.subject);
    expect(all.match(/Theft/g)).toHaveLength(2);
    expect(all).toContain("Illness");
    expect(await seen(reader.subject)).not.toMatch(/Theft|Illness/);
  });

  it("opens each report with the code of its own area", async () => {
    vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
    const f = await peopleWorld();
    const range = { from: "2026-12-01", to: "2026-12-31" };
    for (const [report, code] of [
      ["EXPENSES", "hr.requests.manage"],
      ["WARNINGS", "hr.warnings.manage"],
      ["ADVANCES", "hr.payslips.manage"],
    ] as const) {
      const holder = await f.withCodes(`holder_${report}`, [code]);
      const other = await f.withCodes(`other_${report}`, without(code));
      // Advances are amounts of pay: the file asks for a recent sign-in.
      const download = (subject: string, requestId = hrRequestId()) =>
        f.freshCall(subject, peopleReports.download, {
          requestId,
          report,
          ...range,
        });
      expect(
        await f.call(holder.subject, peopleReports.report, {
          report,
          ...range,
        }),
      ).toMatchObject({ ok: true });
      expect(
        await f.call(other.subject, peopleReports.report, { report, ...range }),
      ).toEqual({ ok: false, code: "REPORT_ACCESS_REQUIRED" });
      expect(await download(other.subject)).toMatchObject({
        written: false,
        error: { code: "REPORT_ACCESS_REQUIRED" },
      });
      const requestId = hrRequestId();
      expect(await download(holder.subject, requestId)).toMatchObject({
        written: true,
      });
      // The same request again answers the file again, so it checks again.
      await f.take(`holder_${report}`, code);
      await f.give(`holder_${report}`, [
        report === "WARNINGS" ? "hr.requests.manage" : "hr.warnings.manage",
      ]);
      expect(await download(holder.subject, requestId)).toMatchObject({
        written: false,
        error: { code: "REPORT_ACCESS_REQUIRED" },
      });
    }
  });

  it("lists age milestones, which give away a birth date, with hr.private.read only", async () => {
    const f = await peopleWorld();
    const reader = await f.withCodes("reader", without("hr.private.read"));
    const trusted = await f.withCodes("trusted", [
      "hr.people.read",
      "hr.private.read",
    ]);
    const due = (
      subject: string,
      kind: "PROBATION" | "RETIREMENT" | "SOCIAL_SECURITY",
    ) => f.call(subject, peoplePolicy.due, { kind, today: TODAY });
    expect(await due(reader.subject, "PROBATION")).toMatchObject({ ok: true });
    for (const kind of ["RETIREMENT", "SOCIAL_SECURITY"] as const) {
      expect(await due(reader.subject, kind)).toEqual({
        ok: false,
        code: "PRIVATE_ACCESS_REQUIRED",
      });
      expect(await due(trusted.subject, kind)).toMatchObject({ ok: true });
    }
  });
});
