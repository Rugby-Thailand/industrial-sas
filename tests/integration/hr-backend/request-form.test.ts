/** What the request form reads before anything is sent. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as claims from "../../../convex/hr/claims";
import * as requestForm from "../../../convex/hr/requestForm";
import * as requests from "../../../convex/hr/requests";
import * as requestSettings from "../../../convex/hr/requestSettings";
import * as roster from "../../../convex/hr/roster";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { memberChanges } from "../../fixtures/hr-members";
import { at, dec, timeWorld } from "../../fixtures/hr-time";

/** Tuesday. */
const TODAY = 22;
const DAY = { startTime: "08:00", endTime: "17:00", endsNextDay: false };
const NIGHT = { startTime: "20:00", endTime: "05:00", endsNextDay: true };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(TODAY, 10));
});
afterEach(() => vi.useRealTimers());

async function fixture(people = 4) {
  const hr = await timeWorld(
    {
      "hr/approvalFlows": approvalFlows,
      "hr/claims": claims,
      "hr/requestSettings": requestSettings,
      "hr/requestForm": requestForm,
      "hr/requests": requests,
      "hr/roster": roster,
    },
    { people },
  );
  const me = hr.person("E001");
  const shift = async (code: string, times: typeof DAY) =>
    saved(
      await hr.call(HR_USER, roster.saveShift, {
        requestId: hrRequestId(),
        warehouseId: hr.siteId,
        code,
        name: `Shift ${code}`,
        color: "sky" as const,
        ...times,
        breakMinutes: 60,
        status: "ACTIVE" as const,
        expectedVersion: 0,
      }),
    ).documentId as Id<"hrShifts">;
  /** `null` is a day off. */
  const plan = (code: string, day: number, shiftId: Id<"hrShifts"> | null) =>
    hr.world.t.run(async (ctx) => {
      const row = shiftId === null ? null : (await ctx.db.get(shiftId))!;
      await ctx.db.insert("hrRosterAssignments", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        employeeId: hr.person(code).id,
        businessDate: dec(day),
        kind: row === null ? "OFF" : "SHIFT",
        ...(row === null
          ? {}
          : {
              shift: {
                shiftId: row._id,
                code: row.code,
                name: row.name,
                color: row.color,
                version: row.version,
                startTime: row.startTime,
                endTime: row.endTime,
                endsNextDay: row.endsNextDay,
                breakMinutes: row.breakMinutes,
              },
            }),
        revision: 1,
        createdAt: 0,
        updatedAt: 0,
        updatedByUserId: hr.world.userA,
      });
    });
  const holiday = (day: string, name: string) =>
    hr.world.t.run((ctx) =>
      ctx.db.insert("hrHolidays", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        date: day,
        name,
        createdAt: 0,
        createdByUserId: hr.world.userA,
      }),
    );
  const swap = async (day: number, subject = me.subject) =>
    ready(await hr.call(subject, requestForm.swapChoices, { date: dec(day) }));
  return { ...hr, me, shift, plan, holiday, swap };
}

describe("own days", () => {
  it("shows hours, shifts, days off, holidays and what was recorded", async () => {
    const hr = await fixture(1);
    saved(await hr.clockIn("E001", at(21, 7, 55)));
    vi.setSystemTime(at(TODAY, 10));
    await hr.plan("E001", 24, await hr.shift("N", NIGHT));
    await hr.plan("E001", 25, null);
    await hr.holiday(dec(28), "Founders");
    const { items } = ready(
      await hr.call(hr.me.subject, requestForm.days, {
        from: dec(20),
        to: dec(28),
      }),
    ) as unknown as { items: Record<string, unknown>[] };
    const on = (day: number) => items.find((row) => row.date === dec(day));
    expect(on(20)).toMatchObject({ kind: "OFF", noFix: null });
    expect(on(21)).toMatchObject({
      kind: "WORK",
      startTime: "08:00",
      workedFromAt: at(21, 7, 55),
      noFix: null,
    });
    expect(on(21)).not.toHaveProperty("workedToAt");
    expect(on(24)).toMatchObject({
      kind: "WORK",
      startTime: "20:00",
      endsNextDay: true,
      shift: { name: "Shift N" },
    });
    // A day still to come takes no time fix, so it says nothing about one.
    expect(on(24)).not.toHaveProperty("noFix");
    expect(on(25)).toMatchObject({ kind: "OFF" });
    expect(on(28)).toMatchObject({ kind: "HOLIDAY", holidayName: "Founders" });
  });

  it("says why a day takes no fix", async () => {
    const hr = await fixture(1);
    await hr.world.t.run(async (ctx) => {
      const day = await ctx.db.insert("hrAttendanceDays", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        employeeId: hr.me.id,
        plan: { kind: "NONWORKING", reason: "OFF", breakMinutes: 0 } as const,
        open: false,
        revision: 1,
        createdAt: 0,
        updatedAt: at(21, 9),
        businessDate: dec(21),
      });
      const correctionId = await ctx.db.insert("hrCorrectionRequests", {
        orgId: hr.world.orgA,
        dayId: day,
        employeeId: hr.me.id,
        warehouseId: hr.siteId,
        businessDate: dec(21),
        status: "PENDING",
        proposedStartAt: at(21, 8),
        proposedEndAt: at(21, 17),
        reason: "Forgot",
        baseRevision: 0,
        submittedByUserId: hr.me.userId,
        submittedAt: 0,
        version: 1,
        history: [],
      });
      await ctx.db.patch(day, { pendingCorrectionId: correctionId });
      await ctx.db.insert("hrPeriods", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        startDate: dec(1),
        endDate: dec(20),
        status: "CLOSED",
        draftVersion: 2,
        latestClosedVersion: 1,
        createdAt: 0,
        createdByUserId: hr.world.userA,
        updatedAt: 0,
        updatedByUserId: hr.world.userA,
      });
    });
    const { items } = ready(
      await hr.call(hr.me.subject, requestForm.days, {
        from: dec(20),
        to: dec(22),
      }),
    ) as unknown as { items: { noFix: string | null }[] };
    expect(items.map((row) => row.noFix)).toEqual([
      "HR_PERIOD_CLOSED",
      "CORRECTION_ALREADY_PENDING",
      null,
    ]);
  });

  it.each([
    [dec(22), dec(21), "RANGE_INVALID"],
    ["2026-12-01", "2027-03-01", "RANGE_TOO_LARGE"],
  ])("refuses %s to %s", async (from, to, code) => {
    const hr = await fixture(1);
    expect(
      await hr.call(hr.me.subject, requestForm.days, { from, to }),
    ).toMatchObject({ ok: false, code });
  });

  it("has nothing for somebody without an employee record", async () => {
    const hr = await fixture(1);
    for (const answer of [
      await hr.call(HR_USER, requestForm.days, { from: dec(1), to: dec(2) }),
      await hr.call(HR_USER, requestForm.route, { kind: "LEAVE" }),
      await hr.call(HR_USER, requestForm.swapChoices, { date: dec(23) }),
      await hr.call(HR_USER, requestForm.shiftChoices, { date: dec(23) }),
      await hr.call(HR_USER, requestForm.holidayChoices, {}),
    ])
      expect(answer).toMatchObject({ ok: false, code: "HR_NOT_LINKED" });
  });
});

describe("who decides", () => {
  const steps = async (
    hr: Awaited<ReturnType<typeof fixture>>,
    kind: "TIME_FIX" | "OVERTIME" | "EXPENSE" | "LEAVE",
  ) =>
    (
      ready(
        await hr.call(hr.me.subject, requestForm.route, { kind }),
      ) as unknown as { steps: unknown[] }
    ).steps;

  it("names the supervisor, and HR when there is none", async () => {
    const hr = await fixture(2);
    expect(await steps(hr, "TIME_FIX")).toEqual([
      { label: "SUPERVISOR", hr: true, names: [], more: 0 },
    ]);
    const lead = await hr.member("lead", "HR_SUPERVISOR");
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.me.id, { supervisorUserId: lead.userId }),
    );
    for (const kind of ["TIME_FIX", "LEAVE", "OVERTIME"] as const)
      expect(await steps(hr, kind)).toMatchObject([
        { hr: false, names: [expect.any(String)] },
      ]);
    // Nobody decides their own request.
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.me.id, { supervisorUserId: hr.me.userId }),
    );
    expect(await steps(hr, "TIME_FIX")).toMatchObject([{ hr: true }]);
  });

  it("names HR where the supervisor may not decide", async () => {
    const hr = await fixture(2);
    const { onlySites } = memberChanges(hr.world);
    const named = async (userId: Id<"users">) => {
      await hr.world.t.run((ctx) =>
        ctx.db.patch(hr.me.id, { supervisorUserId: userId }),
      );
      const answers = [];
      for (const kind of ["TIME_FIX", "LEAVE", "OVERTIME"] as const)
        answers.push(
          ...((await steps(hr, kind)) as { hr: boolean }[]).map((step) =>
            step.hr ? "HR" : "SUPERVISOR",
          ),
        );
      return answers;
    };
    // Only staff: a flow's step is theirs by name, time and leave are not.
    expect(await named(hr.person("E002").userId)).toEqual([
      "HR",
      "HR",
      "SUPERVISOR",
    ]);
    const lead = await hr.member("lead", "HR_SUPERVISOR");
    expect(await named(lead.userId)).toEqual(Array(3).fill("SUPERVISOR"));
    // A lead of another workplace does not reach this one.
    await onlySites(lead.userId, [
      hr.world.warehouses.alphaB as Id<"warehouses">,
    ]);
    expect(await named(lead.userId)).toEqual(["HR", "HR", "SUPERVISOR"]);
  });

  it("follows the flow of the kind, with at most three names a step", async () => {
    const hr = await fixture(6);
    saved(
      await hr.call(HR_USER, approvalFlows.saveFlow, {
        requestId: hrRequestId(),
        kind: "EXPENSE",
        nodes: [
          {
            type: "USERS",
            userIds: ["E002", "E003", "E004", "E005"].map(
              (code) => hr.person(code).userId,
            ),
          },
          { type: "HR" },
        ],
        active: true,
        expectedVersion: 0,
      }),
    );
    const found = await steps(hr, "EXPENSE");
    expect(found).toMatchObject([
      { hr: false, more: 1 },
      { hr: true, names: [] },
    ]);
    expect((found[0] as { names: string[] }).names).toHaveLength(3);
  });
});

describe("who to swap with", () => {
  it("lists people on another named shift or off, by name and shift only", async () => {
    const hr = await fixture(6);
    const day = await hr.shift("D", DAY);
    const night = await hr.shift("N", NIGHT);
    await hr.plan("E001", 23, day);
    await hr.plan("E002", 23, night);
    await hr.plan("E003", 23, null);
    // E004 has the same shift, and E005 usual hours that belong to them.
    await hr.plan("E004", 23, day);
    await hr.plan("E006", 23, night);
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person("E006").id, { userId: undefined }),
    );
    const answer = await hr.swap(23);
    expect(answer).toMatchObject({
      reason: null,
      own: { shift: { name: "Shift D" } },
      more: false,
    });
    expect(answer.people).toEqual([
      {
        id: hr.person("E002").id,
        name: expect.any(String),
        shift: { name: "Shift N", color: "sky", ...NIGHT },
      },
      { id: hr.person("E003").id, name: expect.any(String), shift: null },
    ]);
  });

  it("offers somebody off every week on a Sunday", async () => {
    const hr = await fixture(2);
    await hr.plan("E001", 27, await hr.shift("D", DAY));
    expect((await hr.swap(27)).people).toMatchObject([
      { id: hr.person("E002").id, shift: null },
    ]);
  });

  it("gives the reason instead of a list when the own day cannot move", async () => {
    const hr = await fixture(2);
    const day = await hr.shift("D", DAY);
    await hr.plan("E002", 23, null);
    // Usual hours, a holiday, a day gone by, and a swap that already waits.
    expect(await hr.swap(23)).toMatchObject({
      reason: "SWAP_SHIFT_REQUIRED",
      people: [],
    });
    await hr.plan("E001", 28, day);
    await hr.holiday(dec(28), "Founders");
    expect(await hr.swap(28)).toMatchObject({
      reason: "SWAP_DATE_NOT_WORKABLE",
      people: [],
    });
    expect(await hr.swap(21)).toMatchObject({ reason: "SWAP_DATE_PAST" });
    await hr.plan("E001", 24, day);
    await hr.plan("E002", 24, null);
    expect((await hr.swap(24)).people).toHaveLength(1);
    saved(
      await hr.call(hr.me.subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "SHIFT_SWAP",
          date: dec(24),
          colleagueEmployeeId: hr.person("E002").id,
        },
        reason: "Family",
      }),
    );
    expect(await hr.swap(24)).toMatchObject({ reason: "REQUEST_OVERLAP" });
  });

  it("offers nobody the server would refuse", async () => {
    const hr = await fixture(6);
    const day = await hr.shift("D", DAY);
    await hr.plan("E001", 23, day);
    for (const code of ["E002", "E003", "E004", "E005"])
      await hr.plan(code, 23, null);
    // E006 waits for an answer to a swap of their own that day.
    await hr.plan("E006", 23, await hr.shift("N", NIGHT));
    const waiting = saved(
      await hr.call(hr.person("E006").subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "SHIFT_SWAP",
          date: dec(23),
          colleagueEmployeeId: hr.person("E005").id,
        },
        reason: "Family",
      }),
    ).documentId as Id<"hrRequests">;
    await hr.world.t.run(async (ctx) => {
      await ctx.db.patch(hr.person("E002").id, { status: "INACTIVE" });
      await ctx.db.patch(hr.person("E003").id, {
        warehouseId: hr.world.warehouses.alphaB as Id<"warehouses">,
      });
      const membership = (await ctx.db.query("memberships").collect()).find(
        (row) => row.userId === hr.person("E004").userId,
      )!;
      await ctx.db.patch(membership._id, { status: "SUSPENDED" });
    });
    const { people } = await hr.swap(23);
    expect(people.map((row: { id: string }) => row.id)).toEqual([
      hr.person("E005").id,
    ]);
    // Once theirs is taken back they can be asked again.
    await hr.world.t.run((ctx) =>
      ctx.db.patch(waiting, { status: "WITHDRAWN" }),
    );
    expect((await hr.swap(23)).people).toHaveLength(2);
    saved(
      await hr.call(hr.me.subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "SHIFT_SWAP",
          date: dec(23),
          colleagueEmployeeId: people[0]!.id,
        },
        reason: "Family",
      }),
    );
  });
});

describe("what a rule would refuse", () => {
  const setup = async (rules: object) => {
    const hr = await fixture(1);
    const allow = async (kind: "OFFSITE" | "ADVANCE", more: object = {}) =>
      (
        ready(
          await hr.call(hr.me.subject, requestForm.allowed, {
            kind,
            date: dec(TODAY),
            ...more,
          }),
        ) as unknown as { reason: string | null }
      ).reason;
    const site = (day: number, more: object = {}) =>
      hr.call(hr.me.subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "OFFSITE",
          place: "HOME",
          from: dec(day),
          to: dec(day),
          ...more,
        },
        reason: "Visit",
      } as never);
    saved(
      await hr.call(HR_USER, requestSettings.save, {
        requestId: hrRequestId(),
        key: "OFFSITE",
        enabled: true,
        reasonRequired: true,
        attachmentRequired: false,
        expectedVersion: 0,
        ...rules,
      }),
    );
    return { ...hr, allow, site };
  };

  it("says so with the code the command would answer", async () => {
    const hr = await setup({
      minAdvanceDays: 2,
      minMinutes: 120,
      maxPerMonth: 1,
    });
    expect(await hr.allow("OFFSITE", { date: dec(23) })).toBe(
      "REQUEST_NOTICE_REQUIRED",
    );
    expect(await hr.site(23)).toMatchObject({
      error: { code: "REQUEST_NOTICE_REQUIRED" },
    });
    expect(await hr.allow("OFFSITE", { date: dec(24), minutes: 60 })).toBe(
      "REQUEST_TOO_SHORT",
    );
    expect(await hr.allow("OFFSITE", { date: dec(24) })).toBeNull();
    const id = saved(await hr.site(24)).documentId;
    expect(await hr.allow("OFFSITE", { date: dec(28) })).toBe(
      "REQUEST_LIMIT_REACHED",
    );
    expect(await hr.site(28)).toMatchObject({
      error: { code: "REQUEST_LIMIT_REACHED" },
    });
    // The one that is being corrected does not count against itself.
    expect(
      await hr.allow("OFFSITE", { date: dec(28), currentRequestId: id }),
    ).toBeNull();
    expect(await hr.allow("OFFSITE", { date: "2027-01-04" })).toBeNull();
  });

  it("counts what is still owed against the limit of an advance", async () => {
    const hr = await setup({});
    saved(
      await hr.call(HR_USER, claims.saveAdvanceSettings, {
        requestId: hrRequestId(),
        enabled: true,
        maxAmountSatang: 1_000_000,
        maxInstallments: 3,
        maxMonthsAhead: 2,
        minWorkedDays: 0,
        approvalDocumentRequired: false,
        expectedVersion: 0,
      }),
    );
    expect(await hr.allow("ADVANCE", { amountSatang: 1_000_000 })).toBeNull();
    saved(
      await hr.call(hr.me.subject, requests.submit, {
        requestId: hrRequestId(),
        details: {
          kind: "ADVANCE",
          amountSatang: 600_000,
          installments: 1,
          firstPayMonth: "2027-01",
        },
        reason: "School",
      }),
    );
    expect(await hr.allow("ADVANCE", { amountSatang: 400_001 })).toBe(
      "ADVANCE_OVER_LIMIT",
    );
    expect(await hr.allow("ADVANCE", { amountSatang: 400_000 })).toBeNull();
    expect(await hr.allow("ADVANCE")).toBeNull();
  });
});

describe("shifts and holidays to choose from", () => {
  it("lists the workplace's active shifts", async () => {
    const hr = await fixture(1);
    await hr.shift("D", DAY);
    const night = await hr.shift("N", NIGHT);
    await hr.world.t.run((ctx) => ctx.db.patch(night, { status: "INACTIVE" }));
    expect(
      ready(
        await hr.call(hr.me.subject, requestForm.shiftChoices, {
          date: dec(23),
        }),
      ).items,
    ).toMatchObject([{ name: "Shift D", ...DAY }]);
  });

  it("lists coming holidays on own working days, but not one already moved", async () => {
    const hr = await fixture(1);
    await hr.holiday(dec(21), "Gone");
    await hr.holiday(dec(27), "Sunday");
    await hr.holiday(dec(28), "Founders");
    await hr.holiday("2027-01-01", "New Year");
    const list = async () =>
      ready(await hr.call(hr.me.subject, requestForm.holidayChoices, {})).items;
    expect(await list()).toEqual([
      { date: dec(28), name: "Founders" },
      { date: "2027-01-01", name: "New Year" },
    ]);
    const change = {
      kind: "HOLIDAY_CHANGE" as const,
      holidayDate: dec(28),
      substituteDate: dec(29),
    };
    const { documentId } = saved(
      await hr.call(hr.me.subject, requests.submit, {
        requestId: hrRequestId(),
        details: change,
        reason: "Trip",
      }),
    );
    const row = await hr.world.t.run((ctx) =>
      ctx.db.get(documentId as Id<"hrRequests">),
    );
    saved(
      await hr.call(HR_USER, requests.decide, {
        requestId: hrRequestId(),
        id: documentId as Id<"hrRequests">,
        outcome: "APPROVED",
        expectedVersion: row!.version,
      } as never),
    );
    expect(await list()).toEqual([{ date: "2027-01-01", name: "New Year" }]);
  });
});
