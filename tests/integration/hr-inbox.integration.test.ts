/**
 * The approvals inbox (`convex/hr/inbox.ts`): one list from requests, leave,
 * time corrections and access changes, with only what the reader may decide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as approvalFlows from "../../convex/hr/approvalFlows";
import * as inbox from "../../convex/hr/inbox";
import * as leave from "../../convex/hr/leave";
import * as requestReads from "../../convex/hr/requestReads";
import * as requests from "../../convex/hr/requests";
import { thailandDefaults } from "../../convex/model/hr/policy";
import { hrRequestId, hrWorld, ready, saved } from "../fixtures/hr-backend";
import { memberChanges } from "../fixtures/hr-members";
import { at, dec } from "../fixtures/hr-time";
import { measured } from "../fixtures/query-read-stats";

type Row = {
  source: "REQUEST" | "LEAVE" | "CORRECTION" | "ACCESS";
  id: string;
  submittedAt: number;
};
type Answer = {
  ok: true;
  status: "ready" | "scanning" | "reset";
  page: Row[];
  isDone: boolean;
  continueCursor: string;
  scanCursor?: string;
};
const TODAY = dec(22);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(22, 10));
});
afterEach(() => vi.useRealTimers());

async function fixture() {
  const hr = await hrWorld({
    "hr/approvalFlows": approvalFlows,
    "hr/inbox": inbox,
    "hr/leave": leave,
    "hr/requestReads": requestReads,
    "hr/requests": requests,
  });
  const { world, call } = hr;
  const boss = await hr.member("boss", "HR_SUPERVISOR");
  const helper = await hr.member("helper");
  const staff = await hr.member("staff");
  await hr.employee("B001", { userId: boss.userId });
  await hr.employee("H001", { userId: helper.userId });
  const staffId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  const siteA = world.warehouses.alphaA as Id<"warehouses">;
  const siteB = world.warehouses.alphaB as Id<"warehouses">;
  const orgId = world.orgA;
  let clock = 0;
  /** Later rows were asked for later, whatever their kind. */
  const asked = () => at(1, 8) + ++clock * 60_000;

  const policyVersionId = await world.t.run((ctx) =>
    ctx.db.insert("hrPolicyVersions", {
      orgId,
      capability: "LEAVE",
      config: thailandDefaults(),
      effectiveDate: "2026-01-01",
      version: 1,
      draftVersion: 1,
      preset: "TEST",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 0,
      activatedByUserId: world.userA,
    }),
  );

  /** A waiting request with one step, for these people or for HR. */
  const request = (
    approvers: readonly Id<"users">[] | "HR",
    fields: {
      employeeId?: Id<"hrEmployees">;
      warehouseId?: Id<"warehouses">;
    } = {},
  ) =>
    world.t.run(async (ctx) => {
      const submittedAt = asked();
      const warehouseId = fields.warehouseId ?? siteA;
      const requestId = await ctx.db.insert("hrRequests", {
        orgId,
        number: `OF-202612-${String(clock).padStart(4, "0")}`,
        kind: "OFFSITE",
        employeeId: fields.employeeId ?? staffId,
        warehouseId,
        submittedByUserId: staff.userId,
        status: "PENDING",
        fromDate: dec(28),
        toDate: dec(28),
        reason: "Visit",
        details: { kind: "OFFSITE", place: "HOME", from: dec(28), to: dec(28) },
        attachmentIds: [],
        steps: [
          {
            label: approvers === "HR" ? "HR" : "USERS",
            lane: approvers === "HR" ? "HR" : "USERS",
            approverUserIds: approvers === "HR" ? [] : [...approvers],
          },
        ],
        currentStep: 0,
        revision: 1,
        version: 1,
        history: [],
        submittedAt,
        updatedAt: submittedAt,
      });
      for (const approverKey of approvers === "HR" ? ["HR"] : approvers)
        await ctx.db.insert("hrRequestAssignments", {
          orgId,
          requestId,
          kind: "OFFSITE",
          approverKey,
          purpose: "DECISION",
          submittedAt,
          warehouseId,
        });
      return requestId;
    });
  const leaveRequest = (
    employeeId: Id<"hrEmployees">,
    fields: object = {},
  ): Promise<Id<"hrLeaveRequests">> =>
    world.t.run((ctx) => {
      const submittedAt = asked();
      return ctx.db.insert("hrLeaveRequests", {
        orgId,
        employeeId,
        warehouseId: siteA,
        type: "SICK",
        from: dec(28),
        to: dec(28),
        dates: [dec(28)],
        days: 1,
        paidDays: 1,
        payPercent: 100,
        reason: "Operation",
        policyVersionId,
        policyConfig: thailandDefaults(),
        status: "PENDING",
        version: 1,
        history: [],
        daySnapshots: [],
        submittedAt,
        updatedAt: submittedAt,
        ...fields,
      });
    });
  const correction = (employeeId: Id<"hrEmployees">) =>
    world.t.run(async (ctx) => {
      const submittedAt = asked();
      const dayId = await ctx.db.insert("hrAttendanceDays", {
        orgId,
        employeeId,
        warehouseId: siteA,
        businessDate: dec(21),
        plan: {
          kind: "SCHEDULED",
          startAt: at(21, 8),
          endAt: at(21, 17),
          breakMinutes: 60,
        },
        clockInAt: at(21, 8, 2),
        open: false,
        revision: 1,
        createdAt: 0,
        updatedAt: 0,
      });
      return await ctx.db.insert("hrCorrectionRequests", {
        orgId,
        dayId,
        employeeId,
        warehouseId: siteA,
        businessDate: dec(21),
        status: "PENDING",
        proposedStartAt: at(21, 8, 2),
        proposedEndAt: at(21, 17, 30),
        reason: "Forgot",
        baseRevision: 1,
        version: 1,
        submittedByUserId: staff.userId,
        submittedAt,
        history: [],
      });
    });
  const accessChange = (
    requestedByUserId: Id<"users">,
    requestedAt = at(22, 9),
  ) =>
    world.t.run(async (ctx) => {
      const role = await ctx.db.query("roles").first();
      return await ctx.db.insert("roleChangeApprovals", {
        orgId,
        kind: "ROLE_EDIT",
        roleId: role!._id,
        requestedByUserId,
        requestedAt,
        expiresAt: requestedAt + 48 * 3_600_000,
        status: "PENDING",
        addedCodes: ["hr.payroll.read"],
      });
    });

  const page = async (subject: string, args: object = {}) =>
    ready(
      (await call(subject, inbox.page, { today: TODAY, ...args })) as Answer,
    );
  return {
    ...hr,
    ...memberChanges(world),
    boss,
    helper,
    staff,
    staffId,
    siteA,
    siteB,
    request,
    leaveRequest,
    correction,
    accessChange,
    page,
    /** Every row, how many requests it took, and how many found nothing yet. */
    all: async (subject: string, first: object = {}) => {
      const rows: Row[] = [];
      let next: object = first;
      let looking = 0;
      for (let asks = 1; asks < 60; asks += 1) {
        const answer = await page(subject, next);
        expect(answer.status).not.toBe("reset");
        rows.push(...answer.page);
        if (answer.isDone) return { rows, looking, asks };
        if (answer.status === "scanning") {
          // Nothing yet is never shown as an empty list.
          expect(answer.page).toEqual([]);
          looking += 1;
          next = { ...next, scanCursor: answer.scanCursor };
        } else next = { ...first, cursor: answer.continueCursor };
      }
      throw new Error("the inbox did not end");
    },
    waiting: async (subject: string) =>
      (
        ready(
          (await call(subject, inbox.count, { today: TODAY })) as {
            ok: true;
            waiting: unknown;
          },
        ) as { waiting: unknown }
      ).waiting,
    standIn: async (
      kinds?: ("TIME" | "LEAVE" | "OFFSITE" | "OVERTIME")[],
      toDate = TODAY,
    ) =>
      saved(
        await call(boss.subject, approvalFlows.createDelegation, {
          requestId: hrRequestId(),
          delegateUserId: helper.userId,
          fromDate: TODAY,
          toDate,
          reason: "Away",
          ...(kinds ? { kinds } : {}),
        }),
      ),
  };
}
const ids = (rows: readonly Row[]) => rows.map((row) => row.id);

describe("one list from four sources", () => {
  it("shows a supervisor who is also HR everything once, oldest first", async () => {
    const f = await fixture();
    const outsider = await f.employee("X001");
    const access = await f.member("access", "HR_ADMIN");
    const change = await f.accessChange(access.userId, at(1, 0));
    vi.setSystemTime(at(2, 10));
    const today = dec(2);
    const expected = [
      change,
      await f.request([f.boss.userId]),
      await f.leaveRequest(f.staffId),
      await f.correction(f.staffId),
      await f.request("HR", { employeeId: outsider }),
      await f.leaveRequest(outsider, { status: "CANCELLATION_REQUESTED" }),
      await f.correction(outsider),
    ];
    // Not theirs: a step for somebody else, and what they asked for.
    await f.request([f.helper.userId]);
    await f.accessChange(f.boss.userId, at(1, 1));
    await f.onlyCodes(f.boss.userId, [
      "hr.self.access",
      "hr.team.review",
      "hr.requests.manage",
      "access.roles.manage",
    ]);
    const answer = await f.page(f.boss.subject, { today });
    expect(answer).toMatchObject({ status: "ready", isDone: true });
    expect(ids(answer.page)).toEqual(expected);
    expect(answer.page).toMatchObject([
      {
        source: "ACCESS",
        requestedByName: "access",
        expiresAt: at(3, 0),
        addedCodes: ["hr.payroll.read"],
      },
      {
        source: "REQUEST",
        kind: "OFFSITE",
        purpose: "DECISION",
        version: 1,
        onBehalfOf: null,
        employee: { code: "E001" },
        details: { place: "HOME" },
      },
      {
        source: "LEAVE",
        type: "SICK",
        purpose: "DECISION",
        hasSteps: false,
        reason: "Operation",
      },
      {
        source: "CORRECTION",
        businessDate: dec(21),
        clocked: { startAt: at(21, 8, 2), endAt: null },
        proposed: { endAt: at(21, 17, 30) },
        planned: { startAt: at(21, 8), endAt: at(21, 17) },
      },
      { source: "REQUEST", employee: { code: "X001" } },
      { source: "LEAVE", purpose: "CANCELLATION" },
      { source: "CORRECTION", employee: { code: "X001" } },
    ]);
    expect(await f.call(f.boss.subject, inbox.count, { today })).toEqual({
      ok: true,
      waiting: 7,
    });
    // Two days on, the access change has run out.
    vi.setSystemTime(at(3, 0));
    expect(ids((await f.page(f.boss.subject, { today: dec(3) })).page)).toEqual(
      expected.slice(1),
    );
  });

  it("offers nobody their own requests, leave, time or access change", async () => {
    const f = await fixture();
    await f.onlyCodes(f.staff.userId, [
      "hr.self.access",
      "hr.team.review",
      "hr.requests.manage",
      "access.roles.manage",
    ]);
    await f.request("HR");
    await f.request([f.staff.userId]);
    await f.leaveRequest(f.staffId);
    await f.correction(f.staffId);
    await f.accessChange(f.staff.userId);
    expect(await f.page(f.staff.subject)).toMatchObject({
      status: "ready",
      page: [],
      isDone: true,
    });
    expect(await f.waiting(f.staff.subject)).toBe(0);
  });

  it("follows each row's own rule: a flow's step, Team review, the reach", async () => {
    const f = await fixture();
    const steps = (lane: "HR" | "USERS", users: Id<"users">[] = []) => ({
      steps: [{ label: lane, lane, approverUserIds: users }],
      currentStep: 0,
    });
    const outsider = await f.employee("X001");
    const mine = await f.leaveRequest(
      outsider,
      steps("USERS", [f.boss.userId]),
    );
    await f.leaveRequest(f.staffId, steps("USERS", [f.helper.userId]));
    await f.leaveRequest(f.staffId, steps("HR"));
    await f.leaveRequest(outsider);
    await f.correction(outsider);
    const answer = await f.page(f.boss.subject);
    expect(ids(answer.page)).toEqual([mine]);
    expect(answer.page).toMatchObject([{ hasSteps: true, stepCount: 1 }]);
    // Without Team lead the supervisor's name on the record opens nothing.
    await f.leaveRequest(f.staffId);
    await f.correction(f.staffId);
    expect(await f.waiting(f.boss.subject)).toBe(3);
    await f.onlyCodes(f.boss.userId, ["hr.self.access"]);
    expect(await f.waiting(f.boss.subject)).toBe(0);
  });
});

describe("paging", () => {
  it("lists more than 100 waiting requests once each, in order", async () => {
    const f = await fixture();
    const expected: string[] = [];
    for (let index = 0; index < 120; index += 1)
      expected.push(
        await f.request(
          // The helper stands in for the boss, and approves some themselves.
          index % 3 === 0 ? [f.boss.userId, f.helper.userId] : [f.boss.userId],
        ),
      );
    expect(ids((await f.all(f.boss.subject)).rows)).toEqual(expected);
    expect(await f.waiting(f.boss.subject)).toBe("MANY");
    await f.standIn();
    for (const pageSize of [20, 50] as const) {
      const { rows } = await f.all(f.helper.subject, { pageSize });
      expect(ids(rows)).toEqual(expected);
    }
  });

  it("keeps rows asked for at the same moment apart", async () => {
    const f = await fixture();
    for (let index = 0; index < 45; index += 1)
      await f.request([f.boss.userId]);
    await f.world.t.run(async (ctx) => {
      for (const table of ["hrRequests", "hrRequestAssignments"] as const)
        for (const row of await ctx.db.query(table).collect())
          await ctx.db.patch(table, row._id, { submittedAt: at(1, 8) });
    });
    const { rows } = await f.all(f.boss.subject);
    expect(rows).toHaveLength(45);
    expect(new Set(ids(rows)).size).toBe(45);
    expect(await f.waiting(f.boss.subject)).toBe(45);
  });

  it("goes on looking through 200 rows of others before one of theirs", async () => {
    const f = await fixture();
    const outsider = await f.employee("X001");
    for (let index = 0; index < 200; index += 1) await f.correction(outsider);
    const mine = await f.correction(f.staffId);
    expect(await f.page(f.boss.subject)).toMatchObject({
      status: "scanning",
      page: [],
      isDone: false,
    });
    // Unknown, not zero: the menu may not say that nothing waits.
    expect(await f.waiting(f.boss.subject)).toBe("UNKNOWN");
    const { rows, looking } = await f.all(f.boss.subject);
    expect(ids(rows)).toEqual([mine]);
    expect(looking).toBe(4);
    // Some found before the limit: more than the number would say.
    await f.world.t.run(async (ctx) => {
      const first = await ctx.db.query("hrCorrectionRequests").first();
      await ctx.db.patch("hrCorrectionRequests", first!._id, {
        employeeId: f.staffId,
      });
    });
    expect(await f.waiting(f.boss.subject)).toBe("MANY");
  });

  it("skips nothing and repeats nothing when somebody else decides between pages", async () => {
    const f = await fixture();
    const other = await f.member("other");
    const expected: Id<"hrRequests">[] = [];
    for (let index = 0; index < 30; index += 1)
      expected.push(await f.request([f.boss.userId, other.userId]));
    const first = await f.page(f.boss.subject);
    expect(ids(first.page)).toEqual(expected.slice(0, 20));
    // One already shown and one still to come.
    for (const index of [3, 24])
      saved(
        await f.call(other.subject, requests.decide, {
          requestId: hrRequestId(),
          id: expected[index]!,
          outcome: "APPROVED",
          expectedVersion: 1,
        }),
      );
    const second = await f.page(f.boss.subject, {
      cursor: first.continueCursor,
    });
    expect(second.isDone).toBe(true);
    expect(ids(second.page)).toEqual(
      expected.slice(20).filter((id) => id !== expected[24]),
    );
  });

  it("starts again when a workplace is lost between pages", async () => {
    const f = await fixture();
    await f.onlyCodes(f.boss.userId, ["hr.self.access", "hr.requests.manage"]);
    await f.onlySites(f.boss.userId, [f.siteA, f.siteB]);
    const elsewhere = await f.employee("X001", { warehouseId: f.siteB });
    const here: string[] = [];
    for (let index = 0; index < 15; index += 1) {
      here.push(await f.request("HR"));
      await f.request("HR", { employeeId: elsewhere, warehouseId: f.siteB });
    }
    const first = await f.page(f.boss.subject);
    expect(first.page).toHaveLength(20);
    await f.onlySites(f.boss.userId, [f.siteA]);
    expect(
      await f.page(f.boss.subject, { cursor: first.continueCursor }),
    ).toMatchObject({ status: "reset", page: [], isDone: false });
    expect(ids((await f.all(f.boss.subject)).rows)).toEqual(here);
  });

  it("takes a cursor only from the same person, and only an intact one", async () => {
    const f = await fixture();
    for (let index = 0; index < 25; index += 1)
      await f.request([f.boss.userId, f.helper.userId]);
    const { continueCursor } = await f.page(f.boss.subject);
    for (const [subject, cursor] of [
      [f.helper.subject, continueCursor],
      [f.boss.subject, "{"],
      [f.boss.subject, continueCursor.replace(/"at":.*/, '"at":{"x":[1,2]}}')],
      [f.boss.subject, continueCursor.replace(/\[\d+,/, '["1",')],
    ] as const)
      expect(await f.page(subject, { cursor })).toMatchObject({
        status: "reset",
        page: [],
      });
    expect(
      await f.call(f.boss.subject, inbox.page, { today: TODAY, pageSize: 7 }),
    ).toEqual({ ok: false, code: "PAGE_SIZE_INVALID" });
  });
});

describe("a stand-in", () => {
  it("sees what they decide for the person away, by kind, and says for whom", async () => {
    const f = await fixture();
    const visit = await f.request([f.boss.userId]);
    const away = await f.leaveRequest(f.staffId);
    const time = await f.correction(f.staffId);
    expect(await f.waiting(f.helper.subject)).toBe(0);
    await f.standIn(["TIME"]);
    expect(ids((await f.page(f.helper.subject)).page)).toEqual([time]);
    await f.standIn(["LEAVE", "OFFSITE"]);
    const { page } = await f.page(f.helper.subject);
    expect(ids(page)).toEqual([visit, away, time]);
    expect(page[0]).toMatchObject({ onBehalfOf: "boss" });
    expect(await f.waiting(f.helper.subject)).toBe(3);
    // Overtime alone would not have covered the visit.
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("hrApprovalDelegations").collect())
        await ctx.db.patch("hrApprovalDelegations", row._id, {
          kinds: ["OVERTIME"],
        });
    });
    expect(await f.waiting(f.helper.subject)).toBe(0);
  });

  it("cannot go on reading with the date of a day they stood in", async () => {
    const f = await fixture();
    await f.request([f.boss.userId]);
    await f.standIn();
    const read = (today: string) =>
      Promise.all([
        f.call(f.helper.subject, inbox.page, { today }),
        f.call(f.helper.subject, inbox.count, { today }),
        f.call(f.helper.subject, requestReads.queue, { today }),
      ]);
    expect(await read(TODAY)).toMatchObject([
      { page: [{ source: "REQUEST" }] },
      { waiting: 1 },
      { total: 1 },
    ]);
    vi.setSystemTime(at(23, 0, 1));
    const refused = { ok: false, code: "BUSINESS_DATE_CHANGED" };
    expect(await read(TODAY)).toEqual([refused, refused, refused]);
    expect(await read(dec(23))).toMatchObject([
      { status: "ready", page: [] },
      { waiting: 0 },
      { total: 0 },
    ]);
  });
});

describe("what the count reads", () => {
  /** Read as the fixture's own user, who gets exactly these codes. */
  const tables = async (
    f: Awaited<ReturnType<typeof fixture>>,
    codes: readonly string[],
  ) => {
    await f.onlyCodes(f.world.userA, codes);
    const { stats } = await measured(f.world, inbox.count, { today: TODAY });
    return [
      "hrLeaveRequests",
      "hrCorrectionRequests",
      "roleChangeApprovals",
    ].filter((table) => (stats.ranges[table] ?? 0) > 0);
  };
  const saveFlow = async (
    f: Awaited<ReturnType<typeof fixture>>,
    node: { type: "SUPERVISOR" } | { type: "USERS"; userIds: Id<"users">[] },
  ) => {
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("hrApprovalFlows").collect())
        await ctx.db.delete("hrApprovalFlows", row._id);
      await ctx.db.insert("hrApprovalFlows", {
        orgId: f.world.orgA,
        kind: "LEAVE",
        departmentKey: "*",
        nodes: [node],
        active: false,
        version: 1,
        updatedAt: 0,
        updatedByUserId: f.world.userA,
      });
    });
  };

  it("leaves leave, time and access alone for ordinary staff", async () => {
    const f = await fixture();
    const staff = ["hr.self.access"];
    expect(await tables(f, staff)).toEqual([]);
    await saveFlow(f, { type: "SUPERVISOR" });
    expect(await tables(f, staff)).toEqual([]);
    // Somebody a step can name is asked about leave, and about nothing else.
    await saveFlow(f, { type: "USERS", userIds: [f.world.userA] });
    expect(await tables(f, staff)).toEqual(["hrLeaveRequests"]);
    expect(await tables(f, [...staff, "hr.team.review"])).toEqual([
      "hrLeaveRequests",
      "hrCorrectionRequests",
    ]);
    expect(await tables(f, [...staff, "access.roles.manage"])).toEqual([
      "hrLeaveRequests",
      "roleChangeApprovals",
    ]);
  });

  it("still lists leave for somebody who has left the post that named them", async () => {
    const f = await fixture();
    await saveFlow(f, { type: "SUPERVISOR" });
    const id = await f.leaveRequest(f.staffId, {
      steps: [
        {
          label: "SUPERVISOR",
          lane: "USERS",
          approverUserIds: [f.helper.userId],
        },
      ],
      currentStep: 0,
    });
    expect(ids((await f.page(f.helper.subject)).page)).toEqual([id]);
  });
});
