/** What Today reads: the end of the day, stand-ins, month end, own requests. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as corrections from "../../../convex/hr/corrections";
import * as leave from "../../../convex/hr/leave";
import * as myRequests from "../../../convex/hr/myRequests";
import * as periodReadiness from "../../../convex/hr/periodReadiness";
import * as periods from "../../../convex/hr/periods";
import * as requests from "../../../convex/hr/requests";
import * as self from "../../../convex/hr/self";
import * as standIns from "../../../convex/hr/standIns";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(21, 7));
});
afterEach(() => vi.useRealTimers());

const NIGHT = {
  workDays: [1, 2, 3, 4, 5, 6, 7],
  startTime: "20:00",
  endTime: "05:00",
  endsNextDay: true,
  breakMinutes: 60,
};
const interval = (startTime: string, endTime: string, endsNextDay = false) => ({
  startTime,
  endTime,
  endsNextDay,
});

async function fixture(people = 3) {
  const f = await timeWorld(
    {
      "hr/approvalFlows": approvalFlows,
      "hr/corrections": corrections,
      "hr/leave": leave,
      "hr/myRequests": myRequests,
      "hr/periodReadiness": periodReadiness,
      "hr/requests": requests,
      "hr/standIns": standIns,
    },
    { people },
  );
  const today = async (code = "E001") =>
    (await f.call(f.person(code).subject, self.today, {})) as {
      state: string;
      expectedClockOutAt?: number;
    };
  const patch = (code: string, fields: object) =>
    f.world.t.run((ctx) => ctx.db.patch(f.person(code).id, fields as never));
  const overtime = async (
    day: number,
    intervals: ReturnType<typeof interval>[],
    approve = true,
  ) => {
    const id = saved(
      await f.call(f.person().subject, requests.submit, {
        requestId: hrRequestId(),
        details: { kind: "OVERTIME", date: dec(day), intervals },
        reason: "Stock count",
      }),
    ).documentId as Id<"hrRequests">;
    if (approve)
      saved(
        await f.call(HR_USER, requests.decide, {
          requestId: hrRequestId(),
          id,
          outcome: "APPROVED",
          expectedVersion: 1,
        }),
      );
    return id;
  };
  const list = async (
    args: { limit?: number; before?: number } = {},
    code = "E001",
  ) =>
    ready(await f.call(f.person(code).subject, myRequests.list, args)) as {
      complete: boolean;
      items: Record<string, unknown>[];
    };
  return { ...f, today, patch, overtime, list };
}

describe("when the day is expected to end", () => {
  it("is the planned end of a day shift, before and after clocking in", async () => {
    const f = await fixture();
    expect(await f.today()).toMatchObject({ expectedClockOutAt: at(21, 17) });
    saved(await f.clockIn("E001", at(21, 8)));
    vi.setSystemTime(at(21, 15));
    expect(await f.today()).toMatchObject({
      state: "CLOCKED_IN",
      expectedClockOutAt: at(21, 17),
    });
  });

  it("is the next morning for a night shift, also after midnight", async () => {
    const f = await fixture();
    await f.patch("E001", { schedule: NIGHT });
    saved(await f.clockIn("E001", at(21, 20)));
    vi.setSystemTime(at(22, 1));
    expect(await f.today()).toMatchObject({
      state: "CLOCKED_IN",
      businessDate: dec(21),
      expectedClockOutAt: at(22, 5),
    });
  });

  it("is the end of approved overtime that day, and only once approved", async () => {
    const f = await fixture();
    await f.overtime(21, [interval("17:30", "20:30")], false);
    await f.overtime(22, [interval("17:30", "22:00")]);
    expect(await f.today()).toMatchObject({ expectedClockOutAt: at(21, 17) });
    vi.setSystemTime(at(22, 7));
    expect(await f.today()).toMatchObject({ expectedClockOutAt: at(22, 22) });
  });

  it("stays at the shift when overtime comes before it, and is unknown on a day off", async () => {
    const f = await fixture();
    await f.overtime(21, [interval("06:00", "08:00")]);
    expect(await f.today()).toMatchObject({ expectedClockOutAt: at(21, 17) });
    vi.setSystemTime(at(27, 9));
    expect((await f.today()).expectedClockOutAt).toBeUndefined();
  });
});

describe("standing in for somebody", () => {
  it("names who and until when, only for stand-ins that count today", async () => {
    const f = await fixture();
    const lead = f.person("E002");
    const other = f.person("E003");
    const delegate = async (
      from: number,
      to: number,
      delegator: { subject: string } = lead,
    ) =>
      saved(
        await f.call(delegator.subject, approvalFlows.createDelegation, {
          requestId: hrRequestId(),
          delegateUserId: f.person().userId,
          fromDate: dec(from),
          toDate: dec(to),
          reason: "Away",
        }),
      ).documentId as Id<"hrApprovalDelegations">;
    const active = async (subject = f.person().subject) =>
      ready(await f.call(subject, standIns.active, {})) as {
        items: { name: string; toDate: string }[];
      };
    expect((await active()).items).toEqual([]);
    await delegate(21, 24);
    await delegate(26, 28);
    const stopped = await delegate(21, 30, other);
    expect((await active()).items).toMatchObject([
      { name: "E002", toDate: dec(24) },
      { name: "E003", toDate: dec(30) },
    ]);
    // Nobody else is told about it.
    expect((await active(lead.subject)).items).toEqual([]);

    saved(
      await f.call(other.subject, approvalFlows.revokeDelegation, {
        requestId: hrRequestId(),
        delegationId: stopped,
      }),
    );
    expect((await active()).items).toMatchObject([{ name: "E002" }]);

    // The day after the last one it is over, and the next one has not begun.
    vi.setSystemTime(at(25, 8));
    expect((await active()).items).toEqual([]);

    vi.setSystemTime(at(26, 8));
    expect((await active()).items).toMatchObject([{ toDate: dec(28) }]);
    // It ends with the membership of the person it stands in for.
    await f.world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), lead.userId))
        .unique();
      await ctx.db.patch(membership!._id, { status: "REVOKED" } as never);
    });
    expect((await active()).items).toEqual([]);
  });
});

describe("month end", () => {
  const create = (
    f: Awaited<ReturnType<typeof fixture>>,
    from: number,
    to: number,
  ) =>
    f.call(HR_USER, periods.create, {
      requestId: hrRequestId(),
      warehouseId: f.siteId,
      startDate: dec(from),
      endDate: dec(to),
    });

  it("counts finished people of the oldest period that is not closed", async () => {
    const f = await fixture();
    for (const code of ["E001", "E002", "E003"])
      await f.patch(code, { employmentStartDate: dec(21) });
    saved(await create(f, 21, 22));
    saved(await create(f, 23, 24));
    const open = async () =>
      ready(await f.call(HR_USER, periodReadiness.open, {})) as {
        items: Record<string, unknown>[];
      };
    await f.work("E001", at(21, 8), at(21, 17));
    saved(await f.clockIn("E002", at(21, 8)));
    vi.setSystemTime(at(22, 12));
    // While it runs, a day still to come holds nobody up; an open day does.
    expect((await open()).items).toMatchObject([
      { startDate: dec(21), ended: false, total: 3, done: 1 },
    ]);
    await f.work("E001", at(22, 8), at(22, 17));
    vi.setSystemTime(at(24, 9));
    expect((await open()).items).toMatchObject([
      { endDate: dec(22), ended: true, total: 3, done: 1 },
    ]);
  });

  it("belongs to whoever closes the month", async () => {
    const f = await fixture(1);
    await expect(
      f.call(f.person().subject, periodReadiness.open, {}),
    ).rejects.toThrow();
  });
});

describe("a day of approved leave", () => {
  it("offers no clock-in, which the command would refuse", async () => {
    const f = await fixture();
    const own = async () =>
      (await f.call(f.person().subject, self.today, {})) as object;
    vi.setSystemTime(at(21, 7, 30));
    expect(await own()).toMatchObject({ nextAction: "CLOCK_IN" });
    expect(await own()).not.toHaveProperty("onLeave");
    // The day as an approved leave request leaves it.
    saved(await f.clockIn("E001", at(21, 7, 30)));
    await f.world.t.run(async (ctx) => {
      const day = (await ctx.db.query("hrAttendanceDays").first())!;
      const config = thailandDefaults();
      const policyVersionId = await ctx.db.insert("hrPolicyVersions", {
        orgId: f.world.orgA,
        capability: "LEAVE",
        config,
        effectiveDate: "2026-01-01",
        version: 1,
        draftVersion: 1,
        preset: "TEST",
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: 0,
        activatedByUserId: f.person().userId,
      });
      const leave = await ctx.db.insert("hrLeaveRequests", {
        orgId: f.world.orgA,
        employeeId: f.person().id,
        warehouseId: f.siteId,
        type: "PERSONAL",
        from: dec(21),
        to: dec(21),
        dates: [dec(21)],
        days: 1,
        paidDays: 1,
        payPercent: 100,
        reason: "Home",
        policyVersionId,
        policyConfig: config,
        daySnapshots: [],
        status: "APPROVED",
        version: 1,
        history: [],
        submittedAt: at(20, 9),
        updatedAt: at(20, 9),
      });
      await ctx.db.patch(day._id, {
        clockInAt: undefined,
        open: false,
        approvedLeaveRequestId: leave,
      });
    });
    expect(await own()).toMatchObject({ nextAction: "NONE", onLeave: true });
    expect(await f.clockIn("E001", at(21, 7, 45))).toMatchObject({
      error: { code: "HR_DAY_ON_APPROVED_LEAVE" },
    });
  });
});

describe("own requests", () => {
  it("puts fixes, leave and requests in one list, the last sent first", async () => {
    const f = await fixture(2);
    await f.world.t.run(async (ctx) => {
      const policyConfig = thailandDefaults();
      const policyVersionId = await ctx.db.insert("hrPolicyVersions", {
        orgId: f.world.orgA,
        capability: "LEAVE",
        config: policyConfig,
        effectiveDate: "2026-01-01",
        version: 1,
        draftVersion: 1,
        preset: "TEST",
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: 0,
        activatedByUserId: f.person().userId,
      });
      await ctx.db.insert("hrLeaveRequests", {
        orgId: f.world.orgA,
        employeeId: f.person().id,
        warehouseId: f.siteId,
        type: "ANNUAL",
        from: dec(28),
        to: dec(29),
        dates: [dec(28), dec(29)],
        days: 2,
        paidDays: 2,
        payPercent: 100,
        reason: "Home",
        policyVersionId,
        policyConfig,
        daySnapshots: [],
        status: "APPROVED",
        version: 1,
        history: [],
        submittedAt: at(20, 9),
        updatedAt: at(20, 9),
      });
    });
    saved(await f.clockIn("E001", at(21, 8)));
    vi.setSystemTime(at(22, 9));
    saved(
      await f.call(f.person().subject, self.submitCorrection, {
        requestId: hrRequestId(),
        businessDate: dec(21),
        end: { minute: 17 * 60, nextDay: false },
        reason: "Forgot to clock out",
      }),
    );
    vi.setSystemTime(at(22, 10));
    const refused = await f.overtime(23, [interval("17:30", "19:30")], false);
    vi.setSystemTime(at(22, 11));
    await f.overtime(24, [interval("17:30", "20:30")], false);
    saved(
      await f.call(HR_USER, requests.decide, {
        requestId: hrRequestId(),
        id: refused,
        outcome: "REJECTED",
        reason: "No stock that evening",
        expectedVersion: 1,
      }),
    );
    // Somebody else's request is never in the list.
    saved(
      await f.call(f.person("E002").subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "OVERTIME",
          date: dec(24),
          intervals: [interval("17:30", "18:30")],
        },
        reason: "Mine",
      }),
    );
    const { items, complete } = await f.list();
    expect(complete).toBe(true);
    expect(items).toMatchObject([
      {
        source: "REQUEST",
        kind: "OVERTIME",
        status: "PENDING",
        from: dec(24),
        waitingFor: { hr: true, names: [] },
      },
      { kind: "OVERTIME", status: "REJECTED", note: "No stock that evening" },
      {
        source: "CORRECTION",
        kind: "TIME_FIX",
        status: "PENDING",
        from: dec(21),
        endAt: at(21, 17),
      },
      {
        source: "LEAVE",
        kind: "LEAVE",
        leaveType: "ANNUAL",
        status: "APPROVED",
        days: 2,
      },
    ]);
    expect(await f.list({ limit: 1 })).toMatchObject({
      complete: false,
      items: [{ from: dec(24) }],
    });
    // More than one answer can hold is the most it gives, never an error.
    expect((await f.list({ limit: 500 })).items).toHaveLength(items.length);
  });

  it("gives a request that was sent back its files, to send it again", async () => {
    const f = await fixture(1);
    const id = await f.overtime(23, [interval("17:30", "19:30")], false);
    const fileId = await f.world.t.run((ctx) =>
      ctx.db.insert("hrAttachments", {
        orgId: f.world.orgA,
        objectKey: "k",
        fileName: "order.pdf",
        contentType: "application/pdf",
        size: 10,
        purpose: "REQUEST",
        uploadedByUserId: f.person("E001").userId,
        ownerId: id,
        createdAt: Date.now(),
      }),
    );
    await f.world.t.run((ctx) => ctx.db.patch(id, { attachmentIds: [fileId] }));
    expect((await f.list()).items[0]).not.toHaveProperty("files");
    saved(
      await f.call(HR_USER, requests.decide, {
        requestId: hrRequestId(),
        id,
        expectedVersion: 1,
        outcome: "RETURNED",
        reason: "Which order?",
      }),
    );
    expect((await f.list()).items[0]).toMatchObject({
      status: "RETURNED",
      note: "Which order?",
      files: [{ id: fileId, name: "order.pdf" }],
    });
  });

  it("calls a time fix its sender took back cancelled, not sent back", async () => {
    const f = await fixture(1);
    saved(await f.clockIn("E001", at(21, 8)));
    vi.setSystemTime(at(22, 9));
    const sent = async (reason: string) =>
      saved(
        await f.call(f.person().subject, self.submitCorrection, {
          requestId: hrRequestId(),
          businessDate: dec(21),
          end: { minute: 17 * 60, nextDay: false },
          reason,
        }),
      );
    await sent("Forgot");
    const [first] = (await f.list()).items;
    saved(
      await f.call(f.person().subject, corrections.withdraw, {
        requestId: hrRequestId(),
        correctionId: String(first!.id),
        expectedVersion: Number(first!.version),
      }),
    );
    const [taken] = (await f.list()).items;
    expect(taken).toMatchObject({ kind: "TIME_FIX", status: "WITHDRAWN" });
    expect(taken).not.toHaveProperty("note");
  });

  it("names who decides a time fix and plain leave: the lead, or else HR", async () => {
    const f = await fixture(2);
    vi.setSystemTime(at(22, 9));
    saved(
      await f.call(f.person().subject, self.submitCorrection, {
        requestId: hrRequestId(),
        businessDate: dec(21),
        start: { minute: 480, nextDay: false },
        end: { minute: 1020, nextDay: false },
        reason: "Forgot",
      }),
    );
    const waits = async () => {
      const [first] = (await f.list()).items;
      return first!.waitingFor;
    };
    expect(await waits()).toEqual({ hr: true, names: [] });
    // Named as the supervisor, but without the Team lead role.
    await f.patch("E001", { supervisorUserId: f.person("E002").userId });
    expect(await waits()).toEqual({ hr: true, names: [] });
    const lead = await f.member("lead", "HR_SUPERVISOR");
    await f.patch("E001", { supervisorUserId: lead.userId });
    expect(await waits()).toEqual({ hr: false, names: ["lead"] });
  });

  it("goes on before the last one of a page, and opens a fix with its day", async () => {
    const f = await fixture(2);
    saved(await f.clockIn("E001", at(21, 8)));
    vi.setSystemTime(at(22, 9));
    const fix = saved(
      await f.call(f.person().subject, self.submitCorrection, {
        requestId: hrRequestId(),
        businessDate: dec(21),
        end: { minute: 17 * 60, nextDay: false },
        reason: "Forgot to clock out",
      }),
    ).documentId;
    for (const [hour, day] of [
      [10, 23],
      [11, 24],
    ] as const) {
      vi.setSystemTime(at(22, hour));
      await f.overtime(day, [interval("17:30", "19:30")], false);
    }
    const first = await f.list({ limit: 1 });
    expect(first).toMatchObject({
      complete: false,
      items: [{ from: dec(24), submittedAt: at(22, 11) }],
    });
    // The last one comes again, so that nothing sent with it is missed.
    const rest = await f.list({ limit: 3, before: at(22, 11) });
    expect(rest.complete).toBe(true);
    expect(rest.items.map(({ from }) => from)).toEqual([
      dec(24),
      dec(23),
      dec(21),
    ]);
    expect(await f.list({ before: at(22, 9) })).toMatchObject({
      complete: true,
      items: [{ id: fix }],
    });

    const one = await f.call(f.person().subject, myRequests.one, {
      id: String(fix),
    });
    expect(one).toMatchObject({
      ok: true,
      item: { source: "CORRECTION", status: "PENDING" },
      day: {
        clocked: { startAt: at(21, 8), endAt: null },
        planned: { startAt: at(21, 8), endAt: at(21, 17) },
      },
      changedSince: false,
      history: [{ action: "SUBMITTED", reason: "Forgot to clock out" }],
    });
    expect(
      await f.call(f.person("E002").subject, myRequests.one, {
        id: String(fix),
      }),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("names the approver who has it now", async () => {
    const f = await fixture(2);
    await f.patch("E001", { supervisorUserId: f.person("E002").userId });
    await f.overtime(23, [interval("17:30", "19:30")], false);
    expect((await f.list()).items).toMatchObject([
      { waitingFor: { hr: false, names: ["E002"] } },
    ]);
  });
});

describe("my job", () => {
  it("names the position and department HR has set, and is empty before that", async () => {
    const f = await fixture();
    const job = async () =>
      (await f.call(f.person().subject, self.profile, {})) as {
        employee: Record<string, unknown>;
      };
    expect((await job()).employee).toMatchObject({
      position: null,
      department: null,
    });
    const { positionId, departmentId } = await f.world.t.run(async (ctx) => {
      const me = (await ctx.db.get(f.person().id))!;
      const base = {
        orgId: me.orgId,
        status: "ACTIVE" as const,
        version: 1,
        createdAt: 1,
        createdByUserId: me.createdByUserId,
        updatedAt: 1,
        updatedByUserId: me.updatedByUserId,
      };
      return {
        positionId: await ctx.db.insert("hrPositions", {
          ...base,
          name: "พนักงานคลัง",
          nameEn: "Warehouse worker",
          nameKey: "warehouse",
        }),
        departmentId: await ctx.db.insert("hrDepartments", {
          ...base,
          name: "คลังสินค้า",
          nameKey: "store",
        }),
      };
    });
    await f.patch("E001", { positionId, departmentId });
    expect((await job()).employee).toMatchObject({
      position: { name: "พนักงานคลัง", nameEn: "Warehouse worker" },
      department: { name: "คลังสินค้า" },
    });
  });
});
