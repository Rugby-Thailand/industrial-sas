/**
 * The approvals inbox (`convex/hr/inbox.ts`): one list from requests, leave,
 * time corrections and access changes, with only what the reader may decide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as inbox from "../../convex/hr/inbox";
import * as leaveFlow from "../../convex/hr/leaveFlow";
import * as requestReads from "../../convex/hr/requestReads";
import * as requests from "../../convex/hr/requests";
import { hrRequestId, saved } from "../fixtures/hr-backend";
import { ids, inboxClock, inboxWorld, TODAY } from "../fixtures/hr-inbox";
import { at, dec } from "../fixtures/hr-time";
import { measured } from "../fixtures/query-read-stats";

beforeEach(inboxClock);
afterEach(() => vi.useRealTimers());

describe("one list from four sources", () => {
  it("shows a supervisor who is also HR everything once, oldest first", async () => {
    const f = await inboxWorld();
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
        role: {
          key: "ORG_ADMIN",
          name: "Organization administrator",
          seeded: true,
        },
        requestedByName: "access",
        expiresAt: at(3, 0),
        addedCodes: ["hr.payroll.read"],
        blockedBy: null,
      },
      {
        source: "REQUEST",
        kind: "OFFSITE",
        purpose: "DECISION",
        version: 1,
        standsInFor: null,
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
    const f = await inboxWorld();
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

  it("says why an access change can only be turned down", async () => {
    const f = await inboxWorld();
    const asker = await f.member("asker", "HR_ADMIN");
    const roleOf = (userId: Id<"users">) =>
      f.world.t.run(async (ctx) => {
        const member = await ctx.db
          .query("memberships")
          .filter((q) => q.eq(q.field("userId"), userId))
          .first();
        const held = await ctx.db
          .query("membershipRoles")
          .filter((q) => q.eq(q.field("membershipId"), member!._id))
          .first();
        return held!.roleId;
      });
    await f.onlyCodes(f.boss.userId, ["hr.self.access", "access.roles.manage"]);
    const changes = [
      [await f.accessChange(asker.userId, at(22, 7)), "SELF_ESCALATION"],
      [await f.accessChange(asker.userId, at(22, 8)), "REQUESTER_HOLDS_ROLE"],
    ] as const;
    const roles = [await roleOf(f.boss.userId), await roleOf(asker.userId)];
    await f.world.t.run(async (ctx) => {
      for (const [index, [id]] of changes.entries())
        await ctx.db.patch("roleChangeApprovals", id, {
          roleId: roles[index]!,
        });
    });
    expect((await f.page(f.boss.subject)).page).toMatchObject(
      changes.map(([id, blockedBy]) => ({ id, blockedBy })),
    );
  });

  it("follows each row's own rule: a flow's step, Team review, the reach", async () => {
    const f = await inboxWorld();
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
    const f = await inboxWorld();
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
    const f = await inboxWorld();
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
    const f = await inboxWorld();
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
    const f = await inboxWorld();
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
    const f = await inboxWorld();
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
    const f = await inboxWorld();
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
    const f = await inboxWorld();
    const visit = await f.request([f.boss.userId]);
    const away = await f.leaveRequest(f.staffId);
    const time = await f.correction(f.staffId);
    expect(await f.waiting(f.helper.subject)).toBe(0);
    await f.standIn(["TIME"]);
    expect(ids((await f.page(f.helper.subject)).page)).toEqual([time]);
    await f.standIn(["LEAVE", "OFFSITE"]);
    const { page } = await f.page(f.helper.subject);
    expect(ids(page)).toEqual([visit, away, time]);
    expect(page[0]).toMatchObject({
      standsInFor: { name: "boss", until: TODAY },
    });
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

  it("opens a request and its files only while the person away is active", async () => {
    const f = await inboxWorld();
    const attachmentId = await f.world.t.run((ctx) =>
      ctx.db.insert("hrAttachments", {
        orgId: f.world.orgA,
        objectKey: "missing",
        fileName: "letter.pdf",
        contentType: "application/pdf",
        size: 10,
        purpose: "REQUEST",
        uploadedByUserId: f.staff.userId,
        createdAt: 0,
      }),
    );
    const id = await f.request([f.boss.userId]);
    const opens = async () => {
      const args = { id };
      const row = await f.call(f.helper.subject, requestReads.detail, args);
      const file = await f.call(f.helper.subject, requestReads.openAttachment, {
        ...args,
        attachmentId,
      });
      // The first check names the request; a later one is about the file.
      const refused = (file as { error?: { field?: string } }).error?.field;
      return [(row as { ok: boolean }).ok, refused !== "id"];
    };
    expect(await opens()).toEqual([false, false]);
    await f.standIn(["OFFSITE"]);
    expect(await opens()).toEqual([true, true]);
    await f.suspend(f.boss.userId);
    expect(await f.waiting(f.helper.subject)).toBe(0);
    expect(await opens()).toEqual([false, false]);
  });

  it("cannot go on reading with the date of a day they stood in", async () => {
    const f = await inboxWorld();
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
    f: Awaited<ReturnType<typeof inboxWorld>>,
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
    f: Awaited<ReturnType<typeof inboxWorld>>,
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
    const f = await inboxWorld();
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

  it("counts leave for HR without Team review when a team lead's step falls to them", async () => {
    const f = await inboxWorld();
    await saveFlow(f, { type: "SUPERVISOR" });
    await f.onlyCodes(f.helper.userId, [
      "hr.self.access",
      "hr.requests.manage",
    ]);
    // Nobody is left to lead this person, so the step is HR's.
    const id = await f.leaveRequest(await f.employee("E002"), {
      steps: [{ label: "SUPERVISOR", lane: "HR", approverUserIds: [] }],
      currentStep: 0,
    });
    expect(ids((await f.page(f.helper.subject)).page)).toEqual([id]);
    expect(await f.waiting(f.helper.subject)).toBe(1);
  });

  it.each(["PENDING", "CANCELLATION_REQUESTED"] as const)(
    "gives leave (%s) to HR once everybody its step names has left",
    async (status) => {
      const f = await inboxWorld({ "hr/leaveFlow": leaveFlow });
      await saveFlow(f, { type: "USERS", userIds: [f.helper.userId] });
      const hr = await f.member("office");
      await f.onlyCodes(hr.userId, ["hr.self.access", "hr.requests.manage"]);
      const id = await f.leaveRequest(f.staffId, {
        status,
        steps: [
          {
            label: "USERS",
            lane: "USERS",
            approverUserIds: [f.helper.userId, f.boss.userId],
          },
        ],
        currentStep: 0,
        daySnapshots: [
          {
            date: dec(28),
            revision: 0,
            scheduled: true,
            plan: {
              kind: "SCHEDULED",
              startAt: at(28, 8),
              endAt: at(28, 17),
              startTime: "08:00",
              endTime: "17:00",
              endsNextDay: false,
              breakMinutes: 60,
            },
          },
        ],
      });
      await f.suspend(f.helper.userId);
      // One of the two can still act, so it stays with them.
      expect(await f.waiting(hr.subject)).toBe(0);
      await f.suspend(f.boss.userId);
      expect(ids((await f.page(hr.subject)).page)).toEqual([id]);
      expect(await f.waiting(hr.subject)).toBe(1);
      saved(
        await f.call(hr.subject, leaveFlow.decide, {
          requestId: hrRequestId(),
          leaveRequestId: id,
          expectedVersion: 1,
          ...(status === "PENDING"
            ? { decision: "APPROVE" as const }
            : { decision: "KEEP" as const, reason: "Still needed" }),
        }),
      );
      // Leave that stays is no approval of what was asked.
      const told = await f.world.t.run((ctx) =>
        ctx.db.query("hrNotifications").collect(),
      );
      expect(told.filter((row) => row.event === "LEAVE_DECIDED")).toMatchObject(
        [{ title: status === "PENDING" ? "APPROVED" : "CANCELLATION_REFUSED" }],
      );
    },
  );

  it("still lists leave for somebody who has left the post that named them", async () => {
    const f = await inboxWorld();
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
