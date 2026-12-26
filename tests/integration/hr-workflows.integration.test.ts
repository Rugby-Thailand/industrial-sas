import type { GenericMutationCtx } from "convex/server";
import type { GenericId } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as access from "../../convex/hr/access";
import * as periodClose from "../../convex/hr/periodClose";
import * as periods from "../../convex/hr/periods";
import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import * as setup from "../../convex/hr/setup";
import * as provisioning from "../../convex/hr/provisioning";
import * as workspace from "../../convex/workspace/current";
import {
  ACCESS_PERMISSION_CODES,
  HR_ADMIN_PERMISSION_CODES,
  HR_PERMISSION_CODES,
  PLANNER_PERMISSION_CODES,
} from "../../convex/lib/permissions";
import { fromLocal } from "../../convex/model/hr/calendar";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
type Outcome = {
  ok: boolean;
  value?: Record<string, unknown> & {
    written?: boolean;
    error?: { code: string };
  };
};

const EMPLOYEE = "user_fixture_a";
const SUPERVISOR = "user_hr_supervisor";
const OTHER_SUPERVISOR = "user_hr_other_supervisor";
const HR_ADMIN = "user_hr_admin";
const MANAGER = "user_warehouse_manager";

const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return fromLocal(date, h * 60 + m, 420);
};
const setNow = (date: string, hhmm: string) => vi.setSystemTime(at(date, hhmm));

let sequence = 0;
const rid = (label: string) => `${label}-${(sequence += 1)}-req`;

async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  subject = EMPLOYEE,
  orgId = "org_fixture_a",
): Promise<Outcome> {
  return (await world.t
    .withIdentity({ subject, org_id: orgId })
    .run((ctx) =>
      (fn as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        args,
      ),
    )) as Outcome;
}

function written(outcome: Outcome) {
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  expect(outcome.value?.written, JSON.stringify(outcome.value)).toBe(true);
  return outcome.value!;
}
function refused(outcome: Outcome, code: string) {
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  expect(outcome.value, JSON.stringify(outcome.value)).toMatchObject({
    written: false,
    error: { code },
  });
}
function value(outcome: Outcome) {
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  return outcome.value as Record<string, any>;
}

async function addActor(
  world: ConvexTenantWorld,
  clerkUserId: string,
  roleKey: string,
  sites: readonly GenericId<"warehouses">[] | "ORG_WIDE",
) {
  return await world.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      clerkUserId,
      displayName: clerkUserId.replace("user_", ""),
      status: "ACTIVE",
    });
    const membershipId = await ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId,
      clerkMembershipId: `orgmem_${clerkUserId}`,
      status: "ACTIVE",
      scopeMode: sites === "ORG_WIDE" ? "ORG_WIDE" : "WAREHOUSE_SCOPED",
      effectiveFrom: 0,
    });
    if (sites !== "ORG_WIDE")
      for (const warehouseId of sites)
        await ctx.db.insert("membershipWarehouses", {
          orgId: world.orgA,
          membershipId,
          warehouseId,
        });
    const role = await ctx.db
      .query("roles")
      .withIndex("by_orgId_key", (q) =>
        q.eq("orgId", world.orgA).eq("key", roleKey),
      )
      .unique();
    await ctx.db.insert("membershipRoles", {
      orgId: world.orgA,
      membershipId,
      roleId: role!._id,
      grantedAt: 0,
    });
    return userId;
  });
}

const DAY_SHIFT = {
  workDays: [1, 2, 3, 4, 5],
  startTime: "08:30",
  endTime: "17:30",
  endsNextDay: false,
  breakMinutes: 60,
};

async function hrWorld() {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "HR_EMPLOYEE" });
  const supervisorId = await addActor(world, SUPERVISOR, "HR_SUPERVISOR", [
    world.warehouses.alphaA,
  ]);
  const otherSupervisorId = await addActor(
    world,
    OTHER_SUPERVISOR,
    "HR_SUPERVISOR",
    [world.warehouses.alphaA],
  );
  const adminId = await addActor(world, HR_ADMIN, "HR_ADMIN", "ORG_WIDE");
  await addActor(world, MANAGER, "WAREHOUSE_MANAGER", "ORG_WIDE");
  setNow("2026-10-01", "09:00");
  const employee = written(
    await call(
      world,
      setup.saveEmployee,
      {
        requestId: rid("employee"),
        warehouseId: world.warehouses.alphaA,
        code: "emp-001",
        displayName: 'สมชาย "ใจดี", Jr.',
        userId: world.userA,
        supervisorUserId: supervisorId,
        employmentStartDate: "2026-01-01",
        status: "ACTIVE",
        schedule: DAY_SHIFT,
      },
      HR_ADMIN,
    ),
  );
  const unlinked = written(
    await call(
      world,
      setup.saveEmployee,
      {
        requestId: rid("unlinked"),
        warehouseId: world.warehouses.alphaA,
        code: "EMP-002",
        displayName: "=Unlinked Worker",
        supervisorUserId: supervisorId,
        employmentStartDate: "2026-01-01",
        status: "ACTIVE",
        schedule: DAY_SHIFT,
      },
      HR_ADMIN,
    ),
  );
  return {
    world,
    supervisorId,
    otherSupervisorId,
    adminId,
    employeeId: employee.documentId as GenericId<"hrEmployees">,
    unlinkedId: unlinked.documentId as GenericId<"hrEmployees">,
  };
}

const rows = <Table extends keyof DataModel>(
  world: ConvexTenantWorld,
  table: Table,
) =>
  world.t.run(
    (ctx) =>
      ctx.db.query(table).collect() as Promise<DataModel[Table]["document"][]>,
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("certification revision consistency (HR-034)", () => {
  it("keeps an earlier certification as history without labelling a new ordinary pair certified", async () => {
    const { world, employeeId } = await hrWorld();
    setNow("2026-10-08", "10:00");
    const correction = written(
      await call(world, self.submitCorrection, {
        requestId: rid("early-correction"),
        businessDate: "2026-10-08",
        start: { minute: 510, nextDay: false },
        end: { minute: 570, nextDay: false },
        reason: "The earlier paper register pair was missing",
      }),
    );
    written(
      await call(
        world,
        review.decideCorrection,
        {
          requestId: rid("early-certification"),
          correctionId: correction.documentId,
          expectedVersion: 1,
          decision: "CERTIFY",
        },
        HR_ADMIN,
      ),
    );
    const queue = () =>
      call(
        world,
        review.queue,
        { from: "2026-10-08", to: "2026-10-08" },
        HR_ADMIN,
      );
    expect(value(await queue()).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ employeeId, certified: true, revision: 1 }),
      ]),
    );
    setNow("2026-10-08", "11:00");
    written(await call(world, self.clockIn, { requestId: rid("later-in") }));
    setNow("2026-10-08", "12:01");
    written(await call(world, self.clockOut, { requestId: rid("later-out") }));
    expect(value(await queue()).items).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ employeeId })]),
    );
    const detail = value(
      await call(
        world,
        review.dayDetail,
        { employeeId, businessDate: "2026-10-08" },
        HR_ADMIN,
      ),
    ).detail;
    expect(detail).toMatchObject({
      revision: 3,
      status: "READY",
      certification: { current: false },
      originalStartAt: at("2026-10-08", "11:00"),
      originalEndAt: at("2026-10-08", "12:01"),
      effectiveStartAt: at("2026-10-08", "11:00"),
      effectiveEndAt: at("2026-10-08", "12:01"),
    });
  });
});

describe("HR roles and the shell boundary (HR-002, A15)", () => {
  it("lets an HR-only employee reach HR without storage access, and keeps warehouse managers out of HR", async () => {
    const { world } = await hrWorld();
    expect(await call(world, workspace.readCurrent, {})).toMatchObject({
      ok: false,
    });
    expect(value(await call(world, access.display, {}))).toMatchObject({
      permissions: ["hr.self.access"],
      employee: { code: "EMP-001" },
    });
    expect(await call(world, access.display, {}, MANAGER)).toMatchObject({
      ok: false,
    });
    expect(await call(world, setup.listEmployees, {}, MANAGER)).toMatchObject({
      ok: false,
    });
    expect(
      value(await call(world, workspace.readCurrent, {}, MANAGER)),
    ).toMatchObject({ navigationPermissions: expect.any(Array) });
    expect(
      value(await call(world, access.display, {}, HR_ADMIN)).permissions,
      // The older name too, for screens that still ask for it, and the code
      // that opens the app access section of HR settings.
    ).toEqual([
      ...HR_PERMISSION_CODES,
      "hr.admin.manage",
      "access.basicRoles.assign",
    ]);
  });

  it("provisions HR for an existing organization without broadening customized roles", async () => {
    const world = await createConvexTenantWorld();
    const roleIds = await world.t.run(async (ctx) => {
      // A pre-HR Org admin: the planner cells and the Access page.
      const legacy = [...PLANNER_PERMISSION_CODES, ...ACCESS_PERMISSION_CODES];
      const make = async (
        orgId: GenericId<"organizations">,
        codes: string[],
      ) => {
        const roleId = await ctx.db.insert("roles", {
          orgId,
          key: "ORG_ADMIN",
          name: "Organization administrator",
          status: "ACTIVE",
          seeded: true,
        });
        for (const permissionCode of codes)
          await ctx.db.insert("rolePermissions", {
            orgId,
            roleId,
            permissionCode,
          });
        return roleId;
      };
      return {
        legacy: await make(world.orgA, legacy),
        custom: await make(world.orgB, legacy.slice(0, 2)),
      };
    });
    const run = (clerkOrganizationId: string) =>
      world.t.run((ctx) =>
        (
          provisioning.provisionOrganization as unknown as RuntimeFunction
        )._handler(ctx as GenericMutationCtx<DataModel>, {
          clerkOrganizationId,
        }),
      );
    expect(await run("org_fixture_a")).toMatchObject({
      orgAdmin: "UPGRADED",
      // Every HR code, with the Company holidays cells.
      hrPermissionsAdded: HR_ADMIN_PERMISSION_CODES.length,
    });
    expect(await run("org_fixture_a")).toMatchObject({ orgAdmin: "CURRENT" });
    expect(await run("org_fixture_b")).toMatchObject({
      orgAdmin: "CUSTOMIZED",
      hrPermissionsAdded: 0,
    });
    const grants = await world.t.run((ctx) =>
      ctx.db.query("rolePermissions").collect(),
    );
    expect(grants.filter((g) => g.roleId === roleIds.custom)).toHaveLength(2);
    expect(grants.filter((g) => g.roleId === roleIds.legacy)).toHaveLength(
      PLANNER_PERMISSION_CODES.length +
        ACCESS_PERMISSION_CODES.length +
        HR_ADMIN_PERMISSION_CODES.length +
        // `hr.admin.manage`, stored beside the codes it became.
        1,
    );
    const managers = await world.t.run((ctx) =>
      ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "WAREHOUSE_MANAGER"),
        )
        .unique(),
    );
    expect(
      grants
        .filter((g) => g.roleId === managers!._id)
        .map((g) => g.permissionCode)
        .some((code) => code.startsWith("hr.")),
    ).toBe(false);
  });
});

describe("employee setup (HR-010, HR-011)", () => {
  it("validates codes, account links and supervisors", async () => {
    const { world, supervisorId } = await hrWorld();
    const base = {
      warehouseId: world.warehouses.alphaA,
      displayName: "Another",
      employmentStartDate: "2026-01-01",
      status: "ACTIVE",
    };
    refused(
      await call(
        world,
        setup.saveEmployee,
        { ...base, requestId: rid("dup"), code: "EMP-001" },
        HR_ADMIN,
      ),
      "EMPLOYEE_CODE_TAKEN",
    );
    refused(
      await call(
        world,
        setup.saveEmployee,
        {
          ...base,
          requestId: rid("link"),
          code: "EMP-003",
          userId: world.userA,
        },
        HR_ADMIN,
      ),
      "MEMBER_ALREADY_LINKED",
    );
    refused(
      await call(
        world,
        setup.saveEmployee,
        {
          ...base,
          requestId: rid("self"),
          code: "EMP-004",
          userId: supervisorId,
          supervisorUserId: supervisorId,
        },
        HR_ADMIN,
      ),
      "SELF_SUPERVISOR",
    );
    refused(
      await call(
        world,
        setup.saveEmployee,
        {
          ...base,
          requestId: rid("foreign"),
          code: "EMP-005",
          warehouseId: world.warehouses.alphaB,
        },
        HR_ADMIN,
      ),
      "SITE_UNAVAILABLE",
    );
    refused(
      await call(
        world,
        setup.saveEmployee,
        {
          ...base,
          requestId: rid("shift"),
          code: "EMP-006",
          schedule: { ...DAY_SHIFT, breakMinutes: 600 },
        },
        HR_ADMIN,
      ),
      "SCHEDULE_BREAK_INVALID",
    );
    const options = value(await call(world, setup.memberOptions, {}, HR_ADMIN));
    expect(
      options.items.map((item: { displayName: string }) => item.displayName),
    ).toContain("hr_supervisor");
  });

  it("keeps another site's employee link out of a site-scoped administrator's member options (HR-001)", async () => {
    const { world, employeeId } = await hrWorld();
    const SITE_B_WORKER = "user_hr_site_b_worker";
    const SITE_A_ADMIN = "user_hr_site_a_admin";
    const siteBWorkerId = await addActor(world, SITE_B_WORKER, "HR_EMPLOYEE", [
      world.warehouses.bravoA,
    ]);
    await addActor(world, SITE_A_ADMIN, "HR_ADMIN", [world.warehouses.alphaA]);
    const siteBEmployee = written(
      await call(
        world,
        setup.saveEmployee,
        {
          requestId: rid("site-b-employee"),
          warehouseId: world.warehouses.bravoA,
          code: "EMP-SITEB-901",
          displayName: "Site B worker",
          userId: siteBWorkerId,
          employmentStartDate: "2026-01-01",
          status: "ACTIVE",
          schedule: DAY_SHIFT,
        },
        HR_ADMIN,
      ),
    );
    type Option = {
      userId: string;
      displayName: string;
      linked: boolean;
      linkedEmployeeId?: string;
      linkedEmployeeCode?: string;
    };
    const optionsFor = async (subject: string) => {
      const outcome = value(
        await call(world, setup.memberOptions, {}, subject),
      );
      expect(outcome.ok).toBe(true);
      return {
        raw: JSON.stringify(outcome),
        byUser: new Map(
          (outcome.items as Option[]).map((item) => [item.userId, item]),
        ),
      };
    };

    const scoped = await optionsFor(SITE_A_ADMIN);
    // The account name stays available, marked linked, with no employee
    // ID, code or site from outside the administrator's scope.
    const outside = scoped.byUser.get(siteBWorkerId)!;
    expect(outside).toEqual({
      userId: siteBWorkerId,
      displayName: "hr_site_b_worker",
      linked: true,
    });
    expect(scoped.raw).not.toContain(siteBEmployee.documentId as string);
    expect(scoped.raw).not.toContain("EMP-SITEB-901");
    expect(scoped.raw).not.toContain(world.warehouses.bravoA);
    // In-scope links keep their metadata; unlinked accounts are free.
    expect(scoped.byUser.get(world.userA)).toMatchObject({
      linked: true,
      linkedEmployeeId: employeeId,
      linkedEmployeeCode: "EMP-001",
    });
    expect(
      [...scoped.byUser.values()].find(
        (item) => item.displayName === "hr_supervisor",
      ),
    ).toMatchObject({ linked: false });
    expect(
      [...scoped.byUser.values()].find(
        (item) => item.displayName === "hr_supervisor",
      ),
    ).not.toHaveProperty("linkedEmployeeId");

    // The all-site administrator still sees both links.
    const all = await optionsFor(HR_ADMIN);
    expect(all.byUser.get(siteBWorkerId)).toMatchObject({
      linked: true,
      linkedEmployeeId: siteBEmployee.documentId,
      linkedEmployeeCode: "EMP-SITEB-901",
    });
    expect(all.byUser.get(world.userA)).toMatchObject({
      linkedEmployeeId: employeeId,
    });

    // The server stays authoritative: the scoped administrator cannot link
    // the account to a second employee, and nothing is written.
    const before = (await rows(world, "hrEmployees")).length;
    refused(
      await call(
        world,
        setup.saveEmployee,
        {
          requestId: rid("relink"),
          warehouseId: world.warehouses.alphaA,
          code: "EMP-SITEA-902",
          displayName: "Second link",
          userId: siteBWorkerId,
          employmentStartDate: "2026-01-01",
          status: "ACTIVE",
        },
        SITE_A_ADMIN,
      ),
      "MEMBER_ALREADY_LINKED",
    );
    expect(await rows(world, "hrEmployees")).toHaveLength(before);
  });
});

describe("attendance (HR-020 – HR-025)", () => {
  it("records a clock-in/out pair with server times, stable replay and audit (A1, A2)", async () => {
    const { world, employeeId } = await hrWorld();
    setNow("2026-10-08", "08:23");
    const today = value(await call(world, self.today, {}));
    expect(today).toMatchObject({
      state: "NOT_CLOCKED_IN",
      nextAction: "CLOCK_IN",
      businessDate: "2026-10-08",
      plan: { kind: "SCHEDULED", startTime: "08:30" },
    });
    const requestId = rid("clock-in");
    const first = written(await call(world, self.clockIn, { requestId }));
    expect(first).toMatchObject({
      replayed: false,
      businessDate: "2026-10-08",
      occurredAt: at("2026-10-08", "08:23"),
    });
    const replay = written(await call(world, self.clockIn, { requestId }));
    expect(replay).toMatchObject({
      replayed: true,
      documentId: first.documentId,
      occurredAt: first.occurredAt,
    });
    refused(
      await call(world, self.clockIn, { requestId }, SUPERVISOR),
      "REQUEST_ARGUMENT_CONFLICT",
    );
    refused(
      await call(world, self.clockIn, { requestId: rid("again") }),
      "HR_ALREADY_CLOCKED_IN",
    );
    setNow("2026-10-08", "17:40");
    written(await call(world, self.clockOut, { requestId: rid("clock-out") }));
    refused(
      await call(world, self.clockOut, { requestId: rid("clock-out") }),
      "HR_NOT_CLOCKED_IN",
    );
    expect(await rows(world, "hrAttendanceEvents")).toHaveLength(2);
    setNow("2026-10-09", "09:00");
    const history = value(
      await call(world, self.history, { from: "2026-10-06", to: "2026-10-09" }),
    );
    const day = history.rows.find(
      (row: { businessDate: string }) => row.businessDate === "2026-10-08",
    );
    expect(day).toMatchObject({
      status: "READY",
      disposition: "WORKED",
      workedMinutes: 557 - 60,
      outsideShiftMinutes: 17,
      originalStartAt: at("2026-10-08", "08:23"),
    });
    const audits = (await rows(world, "auditEvents")).filter(
      (row) =>
        row.action === "hr.attendance.clockIn" && row.outcome === "ALLOWED",
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ requestId, actorKind: "USER" });
    const detail = value(
      await call(
        world,
        review.dayDetail,
        { employeeId, businessDate: "2026-10-08" },
        SUPERVISOR,
      ),
    );
    expect(detail.detail.events).toHaveLength(2);
  });

  it("refuses clock-out without clock-in and unlinked/inactive/out-of-employment self-service (A4)", async () => {
    const { world, employeeId } = await hrWorld();
    setNow("2026-10-08", "08:00");
    refused(
      await call(world, self.clockOut, { requestId: rid("no-in") }),
      "HR_NOT_CLOCKED_IN",
    );
    refused(
      await call(
        world,
        self.clockIn,
        { requestId: rid("unlinked") },
        SUPERVISOR,
      ),
      "HR_NOT_LINKED",
    );
    expect(value(await call(world, self.today, {}, SUPERVISOR))).toMatchObject({
      state: "NOT_LINKED",
    });
    await world.t.run((ctx) =>
      ctx.db.patch(employeeId, { employmentEndDate: "2026-10-07" }),
    );
    refused(
      await call(world, self.clockIn, { requestId: rid("ended") }),
      "HR_OUTSIDE_EMPLOYMENT",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(employeeId, { status: "INACTIVE" }),
    );
    refused(
      await call(world, self.clockIn, { requestId: rid("inactive") }),
      "HR_EMPLOYEE_INACTIVE",
    );
    expect(value(await call(world, self.today, {}))).toMatchObject({
      state: "INACTIVE",
    });
    await world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", world.orgA).eq("userId", world.userA),
        )
        .unique();
      await ctx.db.patch(membership!._id, { status: "SUSPENDED" });
    });
    await expect(
      call(world, self.clockIn, { requestId: rid("suspended") }),
    ).rejects.toThrow();
    expect(await rows(world, "hrAttendanceEvents")).toHaveLength(0);
  });

  it("attaches an overnight clock-out to the shift's start business date (A5)", async () => {
    const { world, employeeId } = await hrWorld();
    await world.t.run((ctx) =>
      ctx.db.patch(employeeId, {
        schedule: {
          workDays: [1, 2, 3, 4, 5, 6, 7],
          startTime: "22:00",
          endTime: "06:00",
          endsNextDay: true,
          breakMinutes: 30,
        },
      }),
    );
    setNow("2026-10-08", "22:00");
    written(await call(world, self.clockIn, { requestId: rid("night-in") }));
    setNow("2026-10-09", "06:00");
    expect(value(await call(world, self.today, {}))).toMatchObject({
      state: "CLOCKED_IN",
      businessDate: "2026-10-08",
    });
    const out = written(
      await call(world, self.clockOut, { requestId: rid("night-out") }),
    );
    expect(out.businessDate).toBe("2026-10-08");
    setNow("2026-10-09", "12:00");
    const history = value(
      await call(world, self.history, { from: "2026-10-08", to: "2026-10-09" }),
    );
    expect(
      history.rows.find(
        (row: { businessDate: string }) => row.businessDate === "2026-10-08",
      ),
    ).toMatchObject({
      status: "READY",
      workedMinutes: 450,
      outsideShiftMinutes: 0,
    });
  });

  /** HR edits the linked employee's record through the real save command. */
  async function editEmployment(
    world: ConvexTenantWorld,
    ids: { employeeId: string; supervisorId: string },
    employment: { start: string; end?: string },
    schedule: typeof DAY_SHIFT = DAY_SHIFT,
  ) {
    const current = value(
      await call(
        world,
        setup.employee,
        { employeeId: ids.employeeId },
        HR_ADMIN,
      ),
    ).employee as { version: number };
    written(
      await call(
        world,
        setup.saveEmployee,
        {
          requestId: rid("employment"),
          employeeId: ids.employeeId,
          expectedVersion: current.version,
          warehouseId: world.warehouses.alphaA,
          code: "EMP-001",
          displayName: "Somchai",
          userId: world.userA,
          supervisorUserId: ids.supervisorId,
          employmentStartDate: employment.start,
          ...(employment.end === undefined
            ? {}
            : { employmentEndDate: employment.end }),
          status: "ACTIVE",
          schedule,
        },
        HR_ADMIN,
      ),
    );
  }

  it("refuses a clock-out once HR moves the open day outside employment, without writing (HR-021)", async () => {
    const { world, employeeId, supervisorId } = await hrWorld();
    const ids = { employeeId, supervisorId };
    setNow("2026-10-08", "08:30");
    written(await call(world, self.clockIn, { requestId: rid("open-in") }));

    // Historical data from before employee edits checked recorded shifts.
    await world.t.run(({ db }) =>
      db.patch(employeeId, { employmentEndDate: "2026-10-07" }),
    );
    setNow("2026-10-08", "17:40");
    expect(value(await call(world, self.today, {}))).toMatchObject({
      state: "OUTSIDE_EMPLOYMENT",
      businessDate: "2026-10-08",
      clockInAt: at("2026-10-08", "08:30"),
      nextAction: "NONE",
    });
    const events = (await rows(world, "hrAttendanceEvents")).length;
    const clockOutKeys = async () =>
      (await rows(world, "idempotencyRecords")).filter(
        (row) => row.operation === "hr.attendance.clockOut",
      );
    const requestId = rid("outside-out");
    refused(
      await call(world, self.clockOut, { requestId }),
      "HR_OUTSIDE_EMPLOYMENT",
    );
    // A retry of the same command is refused again, not replayed as written.
    refused(
      await call(world, self.clockOut, { requestId }),
      "HR_OUTSIDE_EMPLOYMENT",
    );
    refused(
      await call(world, self.clockIn, { requestId: rid("outside-in") }),
      "HR_OUTSIDE_EMPLOYMENT",
    );

    // Moving the start after the open date is outside employment too.
    await world.t.run(({ db }) =>
      db.patch(employeeId, {
        employmentStartDate: "2026-10-09",
        employmentEndDate: undefined,
      }),
    );
    refused(
      await call(world, self.clockOut, { requestId }),
      "HR_OUTSIDE_EMPLOYMENT",
    );
    expect(await rows(world, "hrAttendanceEvents")).toHaveLength(events);
    expect(await clockOutKeys()).toEqual([]);
    const [day] = await rows(world, "hrAttendanceDays");
    expect(day).toMatchObject({ businessDate: "2026-10-08", open: true });
    expect(day!.clockOutAt).toBeUndefined();

    // Restored employment: the same command now runs once and then replays.
    await editEmployment(world, ids, { start: "2026-01-01" });
    const out = written(await call(world, self.clockOut, { requestId }));
    expect(out).toMatchObject({
      replayed: false,
      businessDate: "2026-10-08",
      kind: "CLOCK_OUT",
    });
    expect(
      written(await call(world, self.clockOut, { requestId })),
    ).toMatchObject({ replayed: true, documentId: out.documentId });
    expect(await rows(world, "hrAttendanceEvents")).toHaveLength(events + 1);
  });

  it("still clocks out a final-day overnight shift after midnight (HR-021, A5)", async () => {
    const { world, employeeId, supervisorId } = await hrWorld();
    const night = {
      workDays: [1, 2, 3, 4, 5, 6, 7],
      startTime: "22:00",
      endTime: "06:00",
      endsNextDay: true,
      breakMinutes: 30,
    };
    await editEmployment(
      world,
      { employeeId, supervisorId },
      { start: "2026-01-01" },
      night,
    );
    setNow("2026-10-08", "22:00");
    written(await call(world, self.clockIn, { requestId: rid("last-in") }));
    // HR records the open shift's date as the last day of employment.
    await editEmployment(
      world,
      { employeeId, supervisorId },
      { start: "2026-01-01", end: "2026-10-08" },
      night,
    );
    setNow("2026-10-09", "06:00");
    expect(value(await call(world, self.today, {}))).toMatchObject({
      state: "CLOCKED_IN",
      businessDate: "2026-10-08",
      nextAction: "CLOCK_OUT",
    });
    const out = written(
      await call(world, self.clockOut, { requestId: rid("last-out") }),
    );
    expect(out).toMatchObject({
      businessDate: "2026-10-08",
      occurredAt: at("2026-10-09", "06:00"),
    });
    // The calendar date after the last day is outside employment.
    expect(value(await call(world, self.today, {}))).toMatchObject({
      state: "OUTSIDE_EMPLOYMENT",
      nextAction: "NONE",
    });
    refused(
      await call(world, self.clockIn, { requestId: rid("after-last") }),
      "HR_OUTSIDE_EMPLOYMENT",
    );
  });
});

describe("corrections and review (HR-030 – HR-034)", () => {
  async function missingEnd() {
    const context = await hrWorld();
    setNow("2026-10-08", "08:29");
    written(await call(context.world, self.clockIn, { requestId: rid("in") }));
    setNow("2026-10-09", "07:00");
    expect(value(await call(context.world, self.today, {}))).toMatchObject({
      state: "UNRESOLVED_OPEN",
      nextAction: "CLOCK_IN",
      openDay: { businessDate: "2026-10-08" },
    });
    refused(
      await call(context.world, self.clockIn, { requestId: rid("blocked") }),
      "HR_OPEN_DAY_UNRESOLVED",
    );
    const submitted = written(
      await call(context.world, self.submitCorrection, {
        requestId: rid("correction"),
        businessDate: "2026-10-08",
        end: { minute: 17 * 60 + 30, nextDay: false },
        reason: "ลืมลงเวลาออก",
      }),
    );
    refused(
      await call(context.world, self.submitCorrection, {
        requestId: rid("second"),
        businessDate: "2026-10-08",
        end: { minute: 17 * 60, nextDay: false },
        reason: "Another request",
      }),
      "CORRECTION_ALREADY_PENDING",
    );
    return { ...context, correctionId: submitted.documentId as string };
  }

  it("certifies a missing end and keeps the original event (A8)", async () => {
    const { world, employeeId, correctionId } = await missingEnd();
    const queue = value(
      await call(
        world,
        review.queue,
        { from: "2026-10-01", to: "2026-10-09" },
        SUPERVISOR,
      ),
    );
    expect(
      queue.items.find(
        (item: { employeeId: string; businessDate: string }) =>
          item.employeeId === employeeId && item.businessDate === "2026-10-08",
      ),
    ).toMatchObject({
      issue: "PENDING_CORRECTION",
      pendingCorrectionId: correctionId,
    });
    written(
      await call(
        world,
        review.decideCorrection,
        {
          requestId: rid("certify"),
          correctionId,
          expectedVersion: 1,
          decision: "CERTIFY",
        },
        SUPERVISOR,
      ),
    );
    refused(
      await call(
        world,
        review.decideCorrection,
        {
          requestId: rid("again"),
          correctionId,
          expectedVersion: 1,
          decision: "CERTIFY",
        },
        SUPERVISOR,
      ),
      "DECISION_STALE",
    );
    const detail = value(
      await call(world, self.dayDetail, { businessDate: "2026-10-08" }),
    );
    expect(detail.detail).toMatchObject({
      status: "READY",
      originalStartAt: at("2026-10-08", "08:29"),
      effectiveEndAt: at("2026-10-08", "17:30"),
      workedMinutes: 541 - 60,
      certification: {
        disposition: "WORKED",
        reason: "ลืมลงเวลาออก",
        current: true,
      },
      corrections: [{ status: "CERTIFIED" }],
    });
    expect(detail.detail.originalEndAt).toBeUndefined();
    expect(
      detail.detail.corrections[0].history.map(
        (h: { action: string }) => h.action,
      ),
    ).toEqual(["SUBMITTED", "CERTIFIED"]);
    written(await call(world, self.clockIn, { requestId: rid("next-day") }));
  });

  it("returns with a reason, rejects self, foreign and stale decisions (A9)", async () => {
    const { world, employeeId, correctionId } = await missingEnd();
    const decide = (subject: string, extra: Record<string, unknown>) =>
      call(
        world,
        review.decideCorrection,
        {
          requestId: rid("decide"),
          correctionId,
          expectedVersion: 1,
          decision: "RETURN",
          ...extra,
        },
        subject,
      );
    refused(await decide(SUPERVISOR, {}), "REASON_REQUIRED");
    refused(
      await decide(OTHER_SUPERVISOR, { reason: "Not mine" }),
      "NOT_FOUND",
    );
    refused(
      await decide(SUPERVISOR, { expectedVersion: 7, reason: "Old screen" }),
      "DECISION_STALE",
    );
    // The employee looks after nobody, so a forged review is refused before
    // anything is read. A stand-in passes the same gate (`hr/reach.ts`).
    refused(
      await decide(EMPLOYEE, { reason: "Approve myself" }),
      "REVIEW_REACH_REQUIRED",
    );
    written(
      await decide(SUPERVISOR, { reason: "Please give the real end time" }),
    );
    const detail = value(
      await call(world, self.dayDetail, { businessDate: "2026-10-08" }),
    );
    expect(detail.detail).toMatchObject({
      status: "EXCEPTION",
      issue: "MISSING_END",
      workedMinutes: 0,
      corrections: [
        { status: "RETURNED", decisionReason: "Please give the real end time" },
      ],
    });
    // Resubmission keeps the decision history.
    written(
      await call(world, self.submitCorrection, {
        requestId: rid("resubmit"),
        correctionId,
        businessDate: "2026-10-08",
        end: { minute: 17 * 60 + 35, nextDay: false },
        reason: "Left at 17:35 after handover",
      }),
    );
    const again = value(
      await call(world, self.dayDetail, { businessDate: "2026-10-08" }),
    );
    expect(
      again.detail.corrections[0].history.map(
        (h: { action: string }) => h.action,
      ),
    ).toEqual(["SUBMITTED", "RETURNED", "SUBMITTED"]);
    // An HR administrator who is also the employee cannot review themself.
    await world.t.run(async (ctx) => {
      const admin = await ctx.db
        .query("users")
        .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", HR_ADMIN))
        .unique();
      await ctx.db.patch(employeeId, { userId: admin!._id });
    });
    refused(
      await call(
        world,
        review.decideCorrection,
        {
          requestId: rid("self"),
          correctionId,
          expectedVersion: 3,
          decision: "CERTIFY",
        },
        HR_ADMIN,
      ),
      "SELF_REVIEW",
    );
  });

  it("disposes missing days, including unlinked employees, without inventing hours (A7, HR-033)", async () => {
    const { world, unlinkedId } = await hrWorld();
    setNow("2026-10-09", "09:00");
    const detail = value(
      await call(
        world,
        review.dayDetail,
        { employeeId: unlinkedId, businessDate: "2026-10-08" },
        SUPERVISOR,
      ),
    );
    expect(detail.detail).toMatchObject({
      status: "EXCEPTION",
      issue: "MISSING_RECORD",
      revision: 0,
    });
    refused(
      await call(
        world,
        review.disposeDay,
        {
          requestId: rid("future"),
          employeeId: unlinkedId,
          businessDate: "2026-10-09",
          expectedRevision: 0,
          disposition: "ABSENT",
          reason: "Not here",
        },
        SUPERVISOR,
      ),
      "DAY_NOT_EXCEPTION",
    );
    written(
      await call(
        world,
        review.disposeDay,
        {
          requestId: rid("absent"),
          employeeId: unlinkedId,
          businessDate: "2026-10-08",
          expectedRevision: 0,
          disposition: "ABSENT",
          reason: "No show, confirmed by phone",
        },
        SUPERVISOR,
      ),
    );
    refused(
      await call(
        world,
        review.disposeDay,
        {
          requestId: rid("stale"),
          employeeId: unlinkedId,
          businessDate: "2026-10-08",
          expectedRevision: 0,
          disposition: "LEAVE",
          reason: "Changed mind",
        },
        SUPERVISOR,
      ),
      "DECISION_STALE",
    );
    const after = value(
      await call(
        world,
        review.dayDetail,
        { employeeId: unlinkedId, businessDate: "2026-10-08" },
        SUPERVISOR,
      ),
    );
    expect(after.detail).toMatchObject({
      status: "READY",
      disposition: "ABSENT",
      workedMinutes: 0,
    });
  });

  it("re-certifies up to the supported history and then refuses instead of dropping history", async () => {
    const { world, unlinkedId } = await hrWorld();
    setNow("2026-10-09", "09:00");
    const dispose = (requestId: string, expectedRevision: number) =>
      call(
        world,
        review.disposeDay,
        {
          requestId: rid(requestId),
          employeeId: unlinkedId,
          businessDate: "2026-10-08",
          expectedRevision,
          disposition: "ABSENT",
          reason: `Decision ${requestId}`,
        },
        SUPERVISOR,
      );
    written(await dispose("first", 0));
    const day = async () =>
      (await world.t.run((ctx) => ctx.db.query("hrAttendanceDays").collect()))
        .filter(
          (row) =>
            row.employeeId === unlinkedId && row.businessDate === "2026-10-08",
        )
        .at(0)!;
    // One below the limit: earlier decisions already fill 49 entries.
    const certified = await day();
    await world.t.run((ctx) =>
      ctx.db.patch(certified._id, {
        certificationHistory: Array.from(
          { length: review.MAX_CERTIFICATION_HISTORY - 1 },
          () => {
            const { disposition, reason, decidedByUserId, decidedAt } =
              certified.certification!;
            return { disposition, reason, decidedByUserId, decidedAt };
          },
        ),
      }),
    );
    written(await dispose("fiftieth", certified.revision));
    const full = await day();
    expect(full.certificationHistory).toHaveLength(
      review.MAX_CERTIFICATION_HISTORY,
    );
    refused(
      await dispose("over-limit", full.revision),
      "CERTIFICATION_HISTORY_LIMIT",
    );
    const after = await day();
    expect(after.revision).toBe(full.revision);
    expect(after.certification).toEqual(full.certification);
    expect(after.certificationHistory).toEqual(full.certificationHistory);
  });
});

describe("periods and CSV export (HR-040 – HR-043)", () => {
  async function readyWeek() {
    const context = await hrWorld();
    const { world, unlinkedId } = context;
    // Site holiday on Friday 2026-10-09.
    written(
      await call(
        world,
        setup.saveHoliday,
        {
          requestId: rid("holiday"),
          warehouseId: world.warehouses.alphaA,
          date: "2026-10-09",
          name: "Site holiday",
        },
        HR_ADMIN,
      ),
    );
    for (const date of [
      "2026-10-05",
      "2026-10-06",
      "2026-10-07",
      "2026-10-08",
    ]) {
      setNow(date, "08:30");
      written(await call(world, self.clockIn, { requestId: rid("in") }));
      setNow(date, "17:30");
      written(await call(world, self.clockOut, { requestId: rid("out") }));
    }
    return { ...context, unlinkedId };
  }

  it("creates, blocks, closes, exports, locks and revises a period (A6, A7, A10–A13)", async () => {
    const { world, unlinkedId } = await readyWeek();
    setNow("2026-10-10", "10:00");
    const site = world.warehouses.alphaA;
    refused(
      await call(
        world,
        periods.create,
        {
          requestId: rid("big"),
          warehouseId: site,
          startDate: "2026-09-01",
          endDate: "2026-10-05",
        },
        HR_ADMIN,
      ),
      "PERIOD_TOO_LARGE",
    );
    refused(
      await call(
        world,
        periods.create,
        {
          requestId: rid("foreign"),
          warehouseId: world.warehouses.alphaB,
          startDate: "2026-10-05",
          endDate: "2026-10-09",
        },
        HR_ADMIN,
      ),
      "SITE_UNAVAILABLE",
    );
    const periodId = written(
      await call(
        world,
        periods.create,
        {
          requestId: rid("create"),
          warehouseId: site,
          startDate: "2026-10-05",
          endDate: "2026-10-11",
        },
        HR_ADMIN,
      ),
    ).documentId as string;
    refused(
      await call(
        world,
        periods.create,
        {
          requestId: rid("overlap"),
          warehouseId: site,
          startDate: "2026-10-11",
          endDate: "2026-10-12",
        },
        HR_ADMIN,
      ),
      "PERIOD_OVERLAP",
    );
    let preview = value(
      await call(world, periods.preview, { periodId }, HR_ADMIN),
    );
    expect(preview.view).toMatchObject({
      kind: "DRAFT",
      blocker: "PERIOD_INCLUDES_FUTURE",
    });
    const holiday = preview.view.rows.find(
      (row: { employeeCode: string; businessDate: string }) =>
        row.employeeCode === "EMP-001" && row.businessDate === "2026-10-09",
    );
    expect(holiday).toMatchObject({
      status: "READY",
      disposition: "NONWORKING",
      workedMinutes: 0,
    });
    refused(
      await call(
        world,
        periodClose.begin,
        {
          requestId: rid("future"),
          periodId,
          expectedFingerprint: preview.view.fingerprint,
        },
        HR_ADMIN,
      ),
      "PERIOD_INCLUDES_FUTURE",
    );

    setNow("2026-10-12", "10:00");
    preview = value(await call(world, periods.preview, { periodId }, HR_ADMIN));
    expect(preview.view.blocker).toBe("PERIOD_NOT_READY");
    // The unlinked employee's four missing scheduled days are exceptions.
    expect(preview.view.totals.exceptions).toBe(4);
    refused(
      await call(
        world,
        periodClose.begin,
        {
          requestId: rid("blocked"),
          periodId,
          expectedFingerprint: preview.view.fingerprint,
        },
        HR_ADMIN,
      ),
      "PERIOD_NOT_READY",
    );
    for (const date of ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"])
      written(
        await call(
          world,
          review.disposeDay,
          {
            requestId: rid("leave"),
            employeeId: unlinkedId,
            businessDate: date,
            expectedRevision: 0,
            disposition: "LEAVE",
            reason: "Leave recorded in the paper register",
          },
          HR_ADMIN,
        ),
      );
    refused(
      await call(
        world,
        periodClose.begin,
        {
          requestId: rid("stale"),
          periodId,
          expectedFingerprint: preview.view.fingerprint,
        },
        HR_ADMIN,
      ),
      "PERIOD_STALE",
    );
    preview = value(await call(world, periods.preview, { periodId }, HR_ADMIN));
    expect(preview.view.blocker).toBeNull();
    expect(preview.view.totals).toMatchObject({
      workedMinutes: 4 * 480,
      leaveDays: 4,
      nonworkingDays: 6,
    });
    const closeRequest = rid("close");
    const closed = written(
      await call(
        world,
        periodClose.begin,
        {
          requestId: closeRequest,
          periodId,
          expectedFingerprint: preview.view.fingerprint,
        },
        HR_ADMIN,
      ),
    );
    expect(closed.version).toBe(1);
    expect(
      written(
        await call(
          world,
          periodClose.begin,
          {
            requestId: closeRequest,
            periodId,
            expectedFingerprint: preview.view.fingerprint,
          },
          HR_ADMIN,
        ),
      ),
    ).toMatchObject({ replayed: true, documentId: closed.documentId });
    expect(
      (
        await call(
          world,
          periodClose.begin,
          {
            requestId: rid("close-again"),
            periodId,
            expectedFingerprint: preview.view.fingerprint,
          },
          HR_ADMIN,
        )
      ).value,
    ).toMatchObject({ error: { code: "PERIOD_ALREADY_CLOSED" } });

    const versionId = closed.documentId as string;
    const frozenRows = await world.t.run((ctx) =>
      ctx.db.query("hrPeriodRows").collect(),
    );
    const versionRows = frozenRows.filter((row) => row.versionId === versionId);
    expect(versionRows.length).toBeGreaterThan(0);
    expect(
      new Set(versionRows.map((row) => `${row.employeeId}:${row.businessDate}`))
        .size,
    ).toBe(versionRows.length);
    expect(
      await call(world, periods.exportCsv, {
        requestId: rid("emp-export"),
        versionId,
      }),
    ).toMatchObject({ ok: false });
    const exported = written(
      await call(
        world,
        periods.exportCsv,
        { requestId: rid("export"), versionId },
        HR_ADMIN,
      ),
    );
    const csv = exported.content as string;
    expect(exported.fileName).toBe(
      "attendance_ALPHA_2026-10-05_2026-10-11_v1.csv",
    );
    expect(
      csv.startsWith("\uFEFFperiod_id,period_version,site_code,employee_code"),
    ).toBe(true);
    expect(csv).toContain('"สมชาย ""ใจดี"", Jr."');
    expect(csv).toContain("'=Unlinked Worker");
    expect(csv).toContain(
      ",2026-10-05,Asia/Bangkok,2026-10-05T01:30:00Z,2026-10-05T10:30:00Z,2026-10-05T01:30:00Z,2026-10-05T10:30:00Z,480,0,WORKED,",
    );
    expect(csv).toContain(",LEAVE,Leave recorded in the paper register");
    const csvLines = csv.trim().split("\r\n");
    expect(csvLines).toHaveLength(1 + 14);
    const workedTotal = csvLines
      .slice(1)
      .map((line) => line.split(","))
      .reduce((sum, cells) => sum + Number(cells.at(-4)), 0);
    expect(workedTotal).toBe(preview.view.totals.workedMinutes);
    const exportAudits = (await rows(world, "auditEvents")).filter(
      (row) =>
        row.action === "hr.period.exportVersion" && row.outcome === "ALLOWED",
    );
    expect(exportAudits).toHaveLength(1);

    // Closed data cannot be changed by normal writes.
    setNow("2026-10-12", "11:00");
    refused(
      await call(world, self.submitCorrection, {
        requestId: rid("locked"),
        businessDate: "2026-10-08",
        end: { minute: 1080, nextDay: false },
        reason: "Left later",
      }),
      "HR_PERIOD_CLOSED",
    );
    // Revision needs a reason, keeps v1, and closes as v2.
    refused(
      await call(
        world,
        periods.startRevision,
        { requestId: rid("rev"), periodId, reason: "" },
        HR_ADMIN,
      ),
      "REASON_REQUIRED",
    );
    written(
      await call(
        world,
        periods.startRevision,
        {
          requestId: rid("rev"),
          periodId,
          reason: "Employee left later on 8 Oct",
        },
        HR_ADMIN,
      ),
    );
    const originalRevision = value(
      await call(world, periods.preview, { periodId }, HR_ADMIN),
    ).period.revisionKey;
    const discard = (key: string) =>
      call(
        world,
        periods.discardRevision,
        {
          requestId: rid("discard-revision"),
          periodId,
          revisionKey: key,
        },
        HR_ADMIN,
      );
    written(await discard(originalRevision));
    const restored = value(
      await call(world, periods.preview, { periodId }, HR_ADMIN),
    );
    expect(restored.view).toMatchObject({ kind: "CLOSED", version: 1 });
    expect(
      written(
        await call(
          world,
          periods.exportCsv,
          { requestId: rid("discard-control"), versionId },
          HR_ADMIN,
        ),
      ).content,
    ).toBe(csv);
    written(
      await call(
        world,
        periods.startRevision,
        {
          requestId: rid("reopen"),
          periodId,
          reason: "Review overtime evidence",
        },
        HR_ADMIN,
      ),
    );
    const reopened = value(
      await call(world, periods.preview, { periodId }, HR_ADMIN),
    ).period.revisionKey;
    refused(await discard(originalRevision), "PERIOD_REVISION_STALE");
    written(
      await call(world, self.submitCorrection, {
        requestId: rid("revised"),
        businessDate: "2026-10-08",
        end: { minute: 1080, nextDay: false },
        reason: "Left later after audit",
      }),
    );
    refused(await discard(reopened), "PERIOD_REVISION_PENDING");
    const pending = value(
      await call(world, self.dayDetail, { businessDate: "2026-10-08" }),
    );
    written(
      await call(
        world,
        review.decideCorrection,
        {
          requestId: rid("cert"),
          correctionId: pending.detail.pendingCorrectionId,
          expectedVersion: 1,
          decision: "CERTIFY",
        },
        SUPERVISOR,
      ),
    );
    refused(await discard(reopened), "PERIOD_REVISION_CHANGED");
    preview = value(await call(world, periods.preview, { periodId }, HR_ADMIN));
    expect(preview.view.totals.workedMinutes).toBe(4 * 480 + 30);
    const v2 = written(
      await call(
        world,
        periodClose.begin,
        {
          requestId: rid("close-v2"),
          periodId,
          expectedFingerprint: preview.view.fingerprint,
        },
        HR_ADMIN,
      ),
    );
    expect(v2.version).toBe(2);
    expect(v2.documentId).not.toBe(versionId);
    const v1Again = written(
      await call(
        world,
        periods.exportCsv,
        { requestId: rid("export-v1"), versionId },
        HR_ADMIN,
      ),
    );
    expect(v1Again.content).toBe(csv);
    const v1Preview = value(
      await call(world, periods.preview, { periodId, version: 1 }, HR_ADMIN),
    );
    expect(v1Preview.view).toMatchObject({
      kind: "CLOSED",
      version: 1,
      totals: { workedMinutes: 4 * 480 },
    });
    expect(
      v1Preview.versions.map((v: { version: number }) => v.version),
    ).toEqual([2, 1]);
  });

  it("does not leak another organization's period through a forged version ID (A3)", async () => {
    const { world } = await readyWeek();
    const foreignVersion = await world.t.run(async (ctx) => {
      const periodId = await ctx.db.insert("hrPeriods", {
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
        startDate: "2026-10-05",
        endDate: "2026-10-05",
        status: "CLOSED",
        draftVersion: 1,
        latestClosedVersion: 1,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      });
      return await ctx.db.insert("hrPeriodVersions", {
        orgId: world.orgB,
        periodId,
        warehouseId: world.warehouses.alphaB,
        version: 1,
        startDate: "2026-10-05",
        endDate: "2026-10-05",
        timezone: "Asia/Bangkok",
        siteCode: "ALPHA",
        siteName: "B",
        fingerprint: "x",
        totals: {
          employees: 0,
          days: 0,
          workedMinutes: 0,
          outsideShiftMinutes: 0,
          absentDays: 0,
          leaveDays: 0,
          nonworkingDays: 0,
        },
        closedByUserId: world.userA,
        closedAt: 1,
      });
    });
    refused(
      await call(
        world,
        periods.exportCsv,
        { requestId: rid("forged"), versionId: foreignVersion },
        HR_ADMIN,
      ),
      "NOT_FOUND",
    );
    const employeeB = await world.t.run((ctx) =>
      ctx.db.insert("hrEmployees", {
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
        code: "B-1",
        displayName: "Foreign",
        employmentStartDate: "2026-01-01",
        status: "ACTIVE",
        version: 1,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    expect(
      value(
        await call(
          world,
          review.dayDetail,
          { employeeId: employeeB, businessDate: "2026-10-05" },
          HR_ADMIN,
        ),
      ),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
    refused(
      await call(
        world,
        review.disposeDay,
        {
          requestId: rid("forged-day"),
          employeeId: employeeB,
          businessDate: "2026-10-05",
          expectedRevision: 0,
          disposition: "ABSENT",
          reason: "Forged",
        },
        HR_ADMIN,
      ),
      "NOT_FOUND",
    );
    const daysB = (await rows(world, "hrAttendanceDays")).filter(
      (row) => row.orgId === world.orgB,
    );
    expect(daysB).toHaveLength(0);
  });
});

it("uses the published Saturday in both histories and queues until a revision reopens it", async () => {
  const { world, employeeId, supervisorId } = await hrWorld();
  const date = "2026-10-17";
  setNow("2026-10-19", "09:00");
  const periodId = written(
    await call(
      world,
      periods.create,
      {
        requestId: rid("create"),
        warehouseId: world.warehouses.alphaA,
        startDate: date,
        endDate: date,
      },
      HR_ADMIN,
    ),
  ).documentId;
  const preview = value(
    await call(world, periods.preview, { periodId }, HR_ADMIN),
  );
  written(
    await call(
      world,
      periodClose.begin,
      {
        requestId: rid("close"),
        periodId,
        expectedFingerprint: preview.view.fingerprint,
      },
      HR_ADMIN,
    ),
  );
  written(
    await call(
      world,
      setup.saveEmployee,
      {
        requestId: rid("add-saturdays"),
        employeeId,
        expectedVersion: 1,
        code: "EMP-001",
        displayName: "Saturday worker",
        warehouseId: world.warehouses.alphaA,
        userId: world.userA,
        supervisorUserId: supervisorId,
        employmentStartDate: "2026-01-01",
        status: "ACTIVE",
        schedule: { ...DAY_SHIFT, workDays: [1, 2, 3, 4, 5, 6] },
      },
      HR_ADMIN,
    ),
  );
  const range = { from: date, to: date };
  const frozen = {
    status: "READY",
    disposition: "NONWORKING",
    workedMinutes: 0,
    plan: { kind: "NONWORKING" },
  };
  expect(value(await call(world, self.history, range)).rows).toMatchObject([
    frozen,
  ]);
  expect(
    value(await call(world, self.dayDetail, { businessDate: date })).detail,
  ).toMatchObject({ ...frozen, locked: true });
  expect(
    value(
      await call(
        world,
        review.dayDetail,
        { employeeId, businessDate: date },
        SUPERVISOR,
      ),
    ).detail,
  ).toMatchObject(frozen);
  expect(
    value(await call(world, review.queue, range, SUPERVISOR)).items,
  ).toEqual([]);
  expect(
    value(
      await call(
        world,
        review.queuePage,
        { ...range, tab: "OPEN", pageSize: 20 },
        SUPERVISOR,
      ),
    ).page,
  ).toEqual([]);
  const revisionKey = rid("reopen");
  written(
    await call(
      world,
      periods.startRevision,
      {
        requestId: revisionKey,
        periodId,
        reason: "Review Saturday schedule",
      },
      HR_ADMIN,
    ),
  );
  expect(value(await call(world, self.history, range)).rows).toMatchObject([
    { issue: "MISSING_RECORD" },
  ]);
  expect(
    value(
      await call(
        world,
        review.queuePage,
        { ...range, tab: "OPEN", pageSize: 20 },
        SUPERVISOR,
      ),
    ).page,
  ).toHaveLength(1);
  const discard = { requestId: rid("restore"), periodId, revisionKey };
  expect(
    await call(world, periods.discardRevision, discard, EMPLOYEE),
  ).toMatchObject({ ok: false });
  written(await call(world, periods.discardRevision, discard, HR_ADMIN));
  expect(
    written(await call(world, periods.discardRevision, discard, HR_ADMIN))
      .replayed,
  ).toBe(true);
  expect(value(await call(world, self.history, range)).rows).toMatchObject([
    frozen,
  ]);
  expect(
    value(await call(world, self.dayDetail, { businessDate: date })).detail,
  ).toMatchObject({ ...frozen, locked: true });
  expect(
    value(
      await call(
        world,
        review.queuePage,
        { ...range, tab: "OPEN", pageSize: 20 },
        SUPERVISOR,
      ),
    ).page,
  ).toEqual([]);
});

it.each([true, false])(
  "records a pre-midnight arrival against the upcoming shift (previous day worked %s)",
  async (previousWorked) => {
    const { world, employeeId, supervisorId } = await hrWorld();
    written(
      await call(
        world,
        setup.saveEmployee,
        {
          requestId: rid("midnight"),
          employeeId,
          expectedVersion: 1,
          warehouseId: world.warehouses.alphaA,
          code: "EMP-001",
          displayName: "Midnight worker",
          userId: world.userA,
          supervisorUserId: supervisorId,
          status: "ACTIVE",
          employmentStartDate: "2026-01-01",
          schedule: {
            ...DAY_SHIFT,
            workDays: previousWorked ? [1, 2] : [2],
            startTime: "00:00",
            endTime: "08:00",
          },
        },
        HR_ADMIN,
      ),
    );
    if (previousWorked) {
      setNow("2026-10-12", "00:00");
      written(await call(world, self.clockIn, { requestId: rid("first-in") }));
      setNow("2026-10-12", "08:00");
      written(
        await call(world, self.clockOut, { requestId: rid("first-out") }),
      );
    }
    // Two hours before the shift an arrival becomes early for it.
    setNow("2026-10-12", "21:59");
    expect(value(await call(world, self.today, {})).businessDate).toBe(
      "2026-10-12",
    );
    setNow("2026-10-12", "23:50");
    expect(value(await call(world, self.today, {}))).toMatchObject({
      nextAction: "CLOCK_IN",
      businessDate: "2026-10-13",
    });
    refused(
      await call(world, self.clockIn, {
        requestId: rid("stale"),
        expectedBusinessDate: "2026-10-12",
      }),
      "HR_CLOCK_DAY_CHANGED",
    );
    expect(
      written(
        await call(world, self.clockIn, {
          requestId: rid("in"),
          expectedBusinessDate: "2026-10-13",
        }),
      ),
    ).toMatchObject({
      businessDate: "2026-10-13",
      occurredAt: at("2026-10-12", "23:50"),
    });
    setNow("2026-10-13", "08:00");
    written(
      await call(world, self.clockOut, {
        requestId: rid("out"),
        expectedBusinessDate: "2026-10-13",
      }),
    );
    expect(
      value(
        await call(world, self.history, {
          from: "2026-10-13",
          to: "2026-10-13",
        }),
      ).rows,
    ).toMatchObject([
      { status: "READY", workedMinutes: 430, outsideShiftMinutes: 10 },
    ]);
  },
);

it("puts a short original punch into review and allows a same-shift correction using elapsed times", async () => {
  const { world, employeeId } = await hrWorld();
  const date = "2026-10-08";
  setNow(date, "08:30");
  written(await call(world, self.clockIn, { requestId: rid("in") }));
  vi.setSystemTime(at(date, "08:30") + 40000);
  written(await call(world, self.clockOut, { requestId: rid("out") }));
  const detail = () => call(world, self.dayDetail, { businessDate: date });
  expect(value(await detail()).detail).toMatchObject({
    status: "EXCEPTION",
    issue: "ZERO_WORKED_MINUTES",
    originalEndAt: at(date, "08:30") + 40000,
  });
  expect(
    value(await call(world, review.queue, { from: date, to: date }, SUPERVISOR))
      .items,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ employeeId, issue: "ZERO_WORKED_MINUTES" }),
    ]),
  );
  setNow(date, "10:30");
  const correction = written(
    await call(world, self.submitCorrection, {
      requestId: rid("elapsed"),
      businessDate: date,
      end: { minute: 630, nextDay: false },
      reason: "Worked until the verified departure at 10:30",
    }),
  );
  written(
    await call(
      world,
      review.decideCorrection,
      {
        requestId: rid("certify"),
        correctionId: correction.documentId,
        expectedVersion: 1,
        decision: "CERTIFY",
      },
      SUPERVISOR,
    ),
  );
  expect(value(await detail()).detail).toMatchObject({
    status: "READY",
    workedMinutes: 60,
    originalEndAt: at(date, "08:30") + 40000,
  });
});

it("records the actual next-day arrival and routes the still-open correction only to authorized reviewers", async () => {
  const { world, employeeId, unlinkedId } = await hrWorld();
  // Isolate the earlier day's close from unrelated missing attendance.
  await world.t.run((ctx) =>
    ctx.db.patch(unlinkedId, { warehouseId: world.warehouses.bravoA }),
  );
  setNow("2026-10-08", "08:30");
  written(await call(world, self.clockIn, { requestId: rid("prior") }));
  setNow("2026-10-09", "08:45");
  const request = written(
    await call(world, self.submitCorrection, {
      requestId: rid("request"),
      businessDate: "2026-10-08",
      end: { minute: 1050, nextDay: false },
      reason: "Forgot departure",
    }),
  );
  const alerts = (actor: string) =>
    call(world, review.correctionAlertsPage, { pageSize: 20 }, actor);
  expect(value(await alerts(SUPERVISOR)).page).toMatchObject([
    { employeeId, businessDate: "2026-10-08" },
  ]);
  expect(value(await alerts(OTHER_SUPERVISOR)).page).toEqual([]);
  const arrival = {
    requestId: rid("today"),
    expectedBusinessDate: "2026-10-09",
  };
  const competing = { ...arrival, requestId: rid("competing") };
  const arrivals = await Promise.all(
    [arrival, competing].map((command) => call(world, self.clockIn, command)),
  );
  expect(arrivals.filter((outcome) => value(outcome).written)).toHaveLength(1);
  const savedArrival = value(arrivals[0]!).written ? arrival : competing;
  written(await call(world, self.clockIn, savedArrival));

  expect(
    (await rows(world, "hrAttendanceDays")).find(
      (x) => x.businessDate === "2026-10-08",
    ),
  ).toMatchObject({ open: true, pendingCorrectionId: request.documentId });
  expect(
    (await rows(world, "hrAttendanceEvents")).map((x) => x.occurredAt),
  ).toEqual([at("2026-10-08", "08:30"), at("2026-10-09", "08:45")]);
  setNow("2026-10-09", "17:30");
  written(await call(world, self.clockOut, { requestId: rid("out") }));
  const periodId = written(
    await call(
      world,
      periods.create,
      {
        requestId: rid("prior-day-period"),
        warehouseId: world.warehouses.alphaA,
        startDate: "2026-10-08",
        endDate: "2026-10-08",
      },
      HR_ADMIN,
    ),
  ).documentId;
  const closePriorDay = async () => {
    const { view } = value(
      await call(world, periods.preview, { periodId }, HR_ADMIN),
    );
    return call(
      world,
      periodClose.begin,
      {
        periodId,
        requestId: rid("prior-day-close"),
        expectedFingerprint: view.fingerprint,
      },
      HR_ADMIN,
    );
  };
  refused(await closePriorDay(), "PERIOD_NOT_READY");
  written(
    await call(
      world,
      review.decideCorrection,
      {
        requestId: rid("cert"),
        correctionId: request.documentId,
        expectedVersion: 1,
        decision: "CERTIFY",
      },
      SUPERVISOR,
    ),
  );
  written(await closePriorDay());
  expect(value(await alerts(SUPERVISOR)).page).toEqual([]);
  expect(await rows(world, "hrAttendanceEvents")).toHaveLength(3);
});

it("protects a linked open punch and rejects overlapping certifications after a historical relink without disclosing the other workplace", async () => {
  const { world, employeeId, unlinkedId } = await hrWorld();
  setNow("2026-10-08", "08:30");
  written(await call(world, self.clockIn, { requestId: rid("original") }));
  const unlink = {
    requestId: rid("unlink"),
    employeeId,
    expectedVersion: 1,
    warehouseId: world.warehouses.alphaA,
    code: "EMP-001",
    displayName: "Employee",
    employmentStartDate: "2026-01-01",
    status: "ACTIVE",
    schedule: DAY_SHIFT,
  };
  refused(
    await call(world, setup.saveEmployee, unlink, HR_ADMIN),
    "HR_LINK_OPEN_PUNCH",
  );
  // Previously permitted unlink/relink already left the first original open at its original workplace.
  await world.t.run(async (ctx) => {
    await ctx.db.patch(employeeId, { userId: undefined });
    await ctx.db.patch(unlinkedId, {
      userId: world.userA,
      warehouseId: world.warehouses.bravoA,
    });
  });
  setNow("2026-10-08", "10:00");
  refused(
    await call(world, self.clockIn, { requestId: rid("parallel") }),
    "HR_LINK_OPEN_PUNCH",
  );
  // An already-recorded second-site interval from before the guard.
  const first = (await rows(world, "hrAttendanceDays"))[0]!;
  await world.t.run((ctx) =>
    ctx.db.insert("hrAttendanceDays", {
      orgId: world.orgA,
      warehouseId: world.warehouses.bravoA,
      employeeId: unlinkedId,
      businessDate: first.businessDate,
      plan: first.plan,
      clockInAt: at(first.businessDate, "10:00"),
      clockOutAt: at(first.businessDate, "17:30"),
      open: false,
      revision: 2,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  setNow("2026-10-09", "08:00");
  const disposition = (hour: number) =>
    call(
      world,
      review.disposeDay,
      {
        requestId: rid("settle"),
        employeeId,
        businessDate: first.businessDate,
        expectedRevision: first.revision,
        disposition: "WORKED",
        end: { minute: hour * 60, nextDay: false },
        reason: "Signed departure sheet",
      },
      HR_ADMIN,
    );
  const createPeriod = async (warehouseId: GenericId<"warehouses">) =>
    written(
      await call(
        world,
        periods.create,
        {
          requestId: rid("create-site-period"),
          warehouseId,
          startDate: first.businessDate,
          endDate: first.businessDate,
        },
        HR_ADMIN,
      ),
    ).documentId as string;
  const closePeriod = async (periodId: string) => {
    const { view } = value(
      await call(world, periods.preview, { periodId }, HR_ADMIN),
    );
    return call(
      world,
      periodClose.begin,
      {
        periodId,
        requestId: rid("close-site"),
        expectedFingerprint: view.fingerprint,
      },
      HR_ADMIN,
    );
  };
  const originalSite = await createPeriod(world.warehouses.alphaA);
  refused(await disposition(12), "HR_WORK_INTERVAL_OVERLAP");
  refused(await closePeriod(originalSite), "PERIOD_NOT_READY");
  written(await disposition(10));
  written(await closePeriod(originalSite));
  const newSite = await createPeriod(world.warehouses.bravoA);
  const frozen = written(await closePeriod(newSite));
  const revisionKey = rid("review-new-site");
  written(
    await call(
      world,
      periods.startRevision,
      {
        requestId: revisionKey,
        periodId: newSite,
        reason: "Review reported arrival time",
      },
      HR_ADMIN,
    ),
  );
  const request = written(
    await call(world, self.submitCorrection, {
      requestId: rid("new-site"),
      businessDate: first.businessDate,
      start: { minute: 540, nextDay: false },
      reason: "Review earlier arrival",
    }),
  );
  refused(
    await call(
      world,
      review.decideCorrection,
      {
        requestId: rid("cross-site-cert"),
        correctionId: request.documentId,
        expectedVersion: 1,
        decision: "CERTIFY",
      },
      HR_ADMIN,
    ),
    "HR_WORK_INTERVAL_OVERLAP",
  );

  const discard = () =>
    call(
      world,
      periods.discardRevision,
      {
        requestId: rid("discard-new-site"),
        periodId: newSite,
        revisionKey,
      },
      HR_ADMIN,
    );
  refused(await discard(), "PERIOD_REVISION_PENDING");
  refused(await closePeriod(newSite), "PERIOD_NOT_READY");
  written(
    await call(
      world,
      review.decideCorrection,
      {
        requestId: rid("return-conflict"),
        correctionId: request.documentId,
        expectedVersion: 1,
        decision: "RETURN",
        reason: "Earlier arrival conflicts with the signed interval",
      },
      HR_ADMIN,
    ),
  );
  written(await discard());
  expect(
    value(await call(world, periods.preview, { periodId: newSite }, HR_ADMIN))
      .view,
  ).toMatchObject({ kind: "CLOSED", versionId: frozen.documentId });

  expect(await rows(world, "hrAttendanceEvents")).toHaveLength(1);
  expect(
    (await rows(world, "hrAttendanceDays")).find((x) => x._id === first._id),
  ).toMatchObject({
    open: false,
    certification: { endAt: at(first.businessDate, "10:00") },
  });
});
