import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as clockReminders from "../../../convex/hr/clockReminders";
import * as leave from "../../../convex/hr/leave";
import * as review from "../../../convex/hr/review";
import * as teamToday from "../../../convex/hr/teamToday";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, everyPage, timeWorld } from "../../fixtures/hr-time";

const RULES = {
  attendance: {
    lateAfterMinutes: 5,
    veryLateAfterMinutes: 15,
    absentAfterMinutes: 240,
  },
  reminders: { missingClockIn: 10 },
};
/** Thursday the 24th; the week before it is Monday to Wednesday. */
const TODAY = 24;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

type Line = {
  date: string;
  group: string;
  chips: string[];
  remindedAt?: number | null;
  canRemind?: boolean;
  waiting?: { kind: string; leaveType?: string; requestId?: string };
};
type Person = {
  employeeId: string;
  code: string;
  group: string;
  own: boolean;
  days: Line[];
};

/** Everybody started on Monday the 21st, so older days are not open. */
async function fixture(people = 3) {
  const hr = await timeWorld(
    {
      "hr/approvalFlows": approvalFlows,
      "hr/teamToday": teamToday,
      "hr/review": review,
      "hr/clockReminders": clockReminders,
      "hr/leave": leave,
    },
    { rules: RULES, people },
  );
  const start = (code: string, day: number) =>
    hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person(code).id, { employmentStartDate: dec(day) }),
    );
  for (let index = 1; index <= people; index += 1)
    await start(`E00${index}`, TODAY);
  const part = (name: string, subject = HR_USER) =>
    everyPage<Person>(hr.call, subject, teamToday.page as never, {
      part: name,
    });
  const groups = async (subject = HR_USER) =>
    ready(await hr.call(subject, teamToday.groups, {}));
  const remind = (code: string, subject = HR_USER, businessDate = dec(TODAY)) =>
    hr.call(subject, teamToday.remind, {
      requestId: hrRequestId(),
      employeeId: hr.person(code).id,
      businessDate,
    });
  return { ...hr, start, part, groups, remind };
}

describe("groups", () => {
  it("counts each person once, and each list holds the people of its count", async () => {
    const hr = await fixture(4);
    saved(await hr.clockIn("E001", at(TODAY, 7, 55)));
    saved(await hr.clockIn("E002", at(TODAY, 8, 10)));
    // E003 has not come. E004 starts at 13:00.
    await hr.world.t.run(async (ctx) => {
      const row = (await ctx.db.get(hr.person("E004").id))!;
      await ctx.db.patch(row._id, {
        schedule: { ...row.schedule!, startTime: "13:00", endTime: "22:00" },
      });
    });
    vi.setSystemTime(at(TODAY, 9, 14));
    const answer = await hr.groups();
    expect(answer).toMatchObject({
      today: dec(TODAY),
      total: 4,
      groups: { FIX: 1, AWAY: 0, LATE: 1, IN: 1, LATER: 1, OFF: 0 },
    });
    for (const [name, count] of Object.entries(answer.groups))
      expect(await hr.part(name), name).toHaveLength(count as number);
    expect((await hr.part("REST")).map((row) => row.code)).toEqual([
      "E001",
      "E002",
      "E004",
    ]);
    expect((await hr.part("FIX"))[0]).toMatchObject({
      code: "E003",
      days: [{ date: dec(TODAY), chips: ["NOT_CLOCKED_IN"] }],
    });
  });

  it("stands somebody by today, with a problem from six days ago under it", async () => {
    const hr = await fixture(2);
    await hr.start("E001", 18);
    for (const day of [21, 22, 23])
      await hr.work("E001", at(day, 8), at(day, 17));
    saved(await hr.clockIn("E001", at(TODAY, 8)));
    saved(await hr.clockIn("E002", at(TODAY, 8)));
    vi.setSystemTime(at(TODAY, 9));
    expect(await hr.groups()).toMatchObject({
      total: 2,
      groups: { FIX: 0, IN: 2 },
      withEarlier: 1,
    });
    expect(await hr.part("IN")).toMatchObject([
      {
        code: "E001",
        days: [
          { date: dec(TODAY), group: "IN" },
          { date: dec(18), chips: ["MISSING_RECORD"], group: "FIX" },
        ],
      },
      { code: "E002", days: [{ date: dec(TODAY), group: "IN" }] },
    ]);

    // Fixed with the revision that was read, and refused with an older one.
    const loaded = ready(
      await hr.call(HR_USER, review.dayDetail, {
        employeeId: hr.person("E001").id,
        businessDate: dec(18),
      }),
    );
    const fix = (expectedRevision: number, reason: string) =>
      hr.call(HR_USER, review.disposeDay, {
        requestId: hrRequestId(),
        employeeId: hr.person("E001").id,
        businessDate: dec(18),
        expectedRevision,
        disposition: "WORKED" as const,
        start: { minute: 480, nextDay: false },
        end: { minute: 1020, nextDay: false },
        reason,
      });
    expect(await fix(loaded.detail.revision, "ลม")).toMatchObject({
      written: false,
      error: { code: "REASON_REQUIRED" },
    });
    expect(await fix(loaded.detail.revision + 1, "ลืมลงเวลา")).toMatchObject({
      written: false,
      error: { code: "DECISION_STALE" },
    });
    saved(await fix(loaded.detail.revision, "ลืมลงเวลา"));
    expect((await hr.part("IN"))[0]!.days).toMatchObject([
      { date: dec(TODAY) },
    ]);
    expect(await hr.groups()).toMatchObject({
      groups: { FIX: 0, IN: 2 },
      withEarlier: 0,
    });
  });

  it("shows a running night shift as the day it began", async () => {
    const hr = await fixture(1);
    await hr.start("E001", 23);
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person("E001").id, {
        schedule: {
          workDays: [1, 2, 3, 4, 5],
          startTime: "20:00",
          endTime: "05:00",
          endsNextDay: true,
          breakMinutes: 60,
        },
      }),
    );
    saved(await hr.clockIn("E001", at(23, 19, 55)));
    vi.setSystemTime(at(TODAY, 2));
    expect(await hr.part("IN")).toMatchObject([
      {
        code: "E001",
        days: [{ date: dec(23), chips: ["ON_TIME", "WORKING"] }],
      },
    ]);
    // The next shift is only later once this one is over.
    saved(await hr.clockOut("E001", at(TODAY, 5)));
    vi.setSystemTime(at(TODAY, 9));
    expect(await hr.part("LATER")).toMatchObject([
      { days: [{ date: dec(TODAY) }] },
    ]);
  });

  it("answers again when the next shift starts", async () => {
    const hr = await fixture(1);
    vi.setSystemTime(at(TODAY, 7, 57));
    expect((await hr.groups()).refreshAt).toBe(at(TODAY, 8));
    vi.setSystemTime(at(TODAY, 9));
    expect((await hr.groups()).refreshAt).toBe(at(TODAY, 9, 10));
  });

  it("refuses a group that does not exist", async () => {
    const hr = await fixture(1);
    expect(
      await hr.call(HR_USER, teamToday.page, { part: "NOBODY" }),
    ).toMatchObject({ ok: false, code: "GROUP_INVALID" });
  });
});

describe("whose team", () => {
  it("shows a team lead their own reports and nobody else", async () => {
    const hr = await fixture(2);
    const boss = await hr.member("boss", "HR_SUPERVISOR");
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person("E001").id, { supervisorUserId: boss.userId }),
    );
    vi.setSystemTime(at(TODAY, 9));
    expect(await hr.groups(boss.subject)).toMatchObject({
      total: 1,
      groups: { FIX: 1 },
    });
    expect((await hr.part("FIX", boss.subject)).map((row) => row.code)).toEqual(
      ["E001"],
    );
    expect(await hr.remind("E002", boss.subject)).toMatchObject({
      written: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("answers somebody who looks after nobody with a reason, not a list", async () => {
    const hr = await fixture(2);
    const { subject } = hr.person("E001");
    const refusal = { ok: false, code: "REVIEW_REACH_REQUIRED" };
    vi.setSystemTime(at(TODAY, 9));
    expect(await hr.call(subject, teamToday.groups, {})).toMatchObject(refusal);
    expect(
      await hr.call(subject, teamToday.page, { part: "FIX" }),
    ).toMatchObject(refusal);
    expect(await hr.remind("E002", subject)).toMatchObject({
      written: false,
      error: { code: "REVIEW_REACH_REQUIRED" },
    });
  });

  it("opens the team to somebody standing in, for the days of it only", async () => {
    const hr = await fixture(3);
    const boss = await hr.member("boss", "HR_SUPERVISOR");
    const helper = hr.person("E003");
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person("E001").id, { supervisorUserId: boss.userId }),
    );
    vi.setSystemTime(at(TODAY, 9));
    saved(
      await hr.call(boss.subject, approvalFlows.createDelegation, {
        requestId: hrRequestId(),
        delegateUserId: helper.userId,
        fromDate: dec(TODAY),
        toDate: dec(TODAY),
        reason: "Away",
        kinds: ["TIME"],
      }),
    );
    expect(await hr.groups(helper.subject)).toMatchObject({ total: 1 });
    expect(
      (await hr.part("FIX", helper.subject)).map((row) => row.code),
    ).toEqual(["E001"]);
    expect(await hr.remind("E001", helper.subject)).toMatchObject({
      written: true,
    });
    expect(await hr.remind("E002", helper.subject)).toMatchObject({
      written: false,
    });
    vi.setSystemTime(at(TODAY + 1, 9));
    expect(await hr.call(helper.subject, teamToday.groups, {})).toMatchObject({
      ok: false,
      code: "REVIEW_REACH_REQUIRED",
    });
  });

  it("opens a department to the person who manages it", async () => {
    const hr = await fixture(3);
    const manager = await hr.member("manager", "HR_SUPERVISOR");
    const managerEmployeeId = await hr.employee("M001", {
      userId: manager.userId,
    });
    await hr.world.t.run(async (ctx) => {
      const departmentId = await ctx.db.insert("hrDepartments", {
        orgId: hr.world.orgA,
        name: "Packing",
        nameKey: "packing",
        status: "ACTIVE",
        managerEmployeeId,
        version: 1,
        createdAt: 0,
        createdByUserId: hr.world.userA,
        updatedAt: 0,
        updatedByUserId: hr.world.userA,
      } as never);
      await ctx.db.patch(hr.person("E002").id, { departmentId } as never);
    });
    vi.setSystemTime(at(TODAY, 9));
    expect(
      (await hr.part("FIX", manager.subject)).map((row) => row.code),
    ).toEqual(["E002"]);
    expect(await hr.remind("E002", manager.subject)).toMatchObject({
      written: true,
    });
    expect(await hr.remind("E001", manager.subject)).toMatchObject({
      written: false,
    });
  });

  it("marks HR's own row, which HR may not decide", async () => {
    const hr = await fixture(1);
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person("E001").id, { userId: hr.world.userA }),
    );
    vi.setSystemTime(at(TODAY, 9));
    expect(await hr.part("FIX")).toMatchObject([{ own: true }]);
    expect(await hr.remind("E001")).toMatchObject({
      written: false,
      error: { code: "SELF_REVIEW" },
    });
  });

  it("names leave that waits for a decision", async () => {
    const hr = await fixture(1);
    const employeeId = hr.person("E001").id;
    await hr.world.t.run(async (ctx) => {
      await ctx.db.insert("hrPolicyVersions", {
        orgId: hr.world.orgA,
        capability: "LEAVE",
        config: thailandDefaults(),
        effectiveDate: "2026-01-01",
        version: 1,
        draftVersion: 1,
        preset: "TEST",
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: 0,
        activatedByUserId: hr.world.userA,
      });
      await ctx.db.insert("hrLeaveAccounts", {
        orgId: hr.world.orgA,
        employeeId,
        warehouseId: hr.siteId,
        type: "SICK",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        granted: 30,
        used: 0,
        reserved: 0,
        paidUsed: 0,
        paidReserved: 0,
        asOf: "2026-01-01",
        sourceReference: "Opening",
        version: 1,
        reconciledByUserId: hr.world.userA,
        reconciledAt: 0,
      });
    });
    vi.setSystemTime(at(TODAY, 7));
    const draft = {
      type: "SICK" as const,
      from: dec(TODAY),
      to: dec(TODAY),
      reason: "Fever",
    };
    const { subject } = hr.person("E001");
    const preview = await hr.call(subject, leave.preview, draft);
    const requestId = saved(
      await hr.call(subject, leave.submit, {
        requestId: hrRequestId(),
        ...draft,
        expectedPreviewHash:
          "previewHash" in preview ? String(preview.previewHash) : "x",
      }),
    ).documentId;
    vi.setSystemTime(at(TODAY, 9));
    expect(await hr.part("FIX")).toMatchObject([
      {
        days: [
          {
            chips: ["PENDING_CORRECTION"],
            waiting: { kind: "LEAVE", leaveType: "SICK", requestId },
          },
        ],
      },
    ]);
    // Leave is asked for, so there is nothing to remind them of.
    expect(await hr.remind("E001")).toMatchObject({
      written: false,
      error: { code: "REMIND_NOT_NEEDED" },
    });
  });
});

describe("remind", () => {
  const notices = (hr: Awaited<ReturnType<typeof fixture>>) =>
    hr.rows<{ event: string; eventKey: string }>("hrNotifications");

  it("tells a person once, also after the automatic reminder", async () => {
    const hr = await fixture(1);
    vi.setSystemTime(at(TODAY, 8, 15));
    await hr.world.t.mutation(
      (await import("../../../convex/_generated/api")).internal.hr
        .clockReminders.runOrg,
      { orgId: hr.world.orgA as Id<"organizations"> },
    );
    expect((await hr.part("FIX"))[0]!.days[0]).toMatchObject({
      remindedAt: at(TODAY, 8, 15),
      canRemind: true,
    });
    vi.setSystemTime(at(TODAY, 9, 14));
    expect(saved(await hr.remind("E001"))).toMatchObject({
      remindedAt: at(TODAY, 9, 14),
    });
    vi.setSystemTime(at(TODAY, 9, 20));
    expect(saved(await hr.remind("E001"))).toMatchObject({
      remindedAt: at(TODAY, 9, 14),
    });
    expect((await hr.part("FIX"))[0]!.days[0]).toMatchObject({
      remindedAt: at(TODAY, 9, 14),
      canRemind: false,
    });
    expect((await notices(hr)).map((row) => row.eventKey)).toEqual([
      `CLOCK_IN_MISSING:${dec(TODAY)}`,
      `CLOCK_IN_REMINDER:${dec(TODAY)}`,
    ]);
  });

  it("refuses before the shift, once in, on another day and without an account", async () => {
    const hr = await fixture(2);
    const refusal = (code: string) => ({ written: false, error: { code } });
    vi.setSystemTime(at(TODAY, 7));
    expect(await hr.remind("E001")).toMatchObject(refusal("REMIND_NOT_NEEDED"));
    saved(await hr.clockIn("E001", at(TODAY, 8)));
    vi.setSystemTime(at(TODAY, 9));
    expect(await hr.remind("E001")).toMatchObject(refusal("REMIND_NOT_NEEDED"));
    expect(await hr.remind("E002", HR_USER, dec(21))).toMatchObject(
      refusal("REMIND_NOT_NEEDED"),
    );
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person("E002").id, { userId: undefined }),
    );
    expect((await hr.part("FIX"))[0]!.days[0]).toMatchObject({
      canRemind: false,
    });
    expect(await hr.remind("E002")).toMatchObject(refusal("REMIND_NO_ACCOUNT"));
    expect(await notices(hr)).toEqual([]);
  });
});
