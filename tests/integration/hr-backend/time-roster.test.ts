import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as holidayCalendars from "../../../convex/hr/holidayCalendars";
import * as leave from "../../../convex/hr/leave";
import * as recalculate from "../../../convex/hr/recalculate";
import * as roster from "../../../convex/hr/roster";
import * as shiftPatterns from "../../../convex/hr/shiftPatterns";
import * as timeReports from "../../../convex/hr/timeReports";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, range, timeWorld } from "../../fixtures/hr-time";

type ShiftId = Id<"hrShifts">;
interface Day {
  _id: Id<"hrAttendanceDays">;
  employeeId: string;
  businessDate: string;
  revision: number;
  plan: {
    kind: string;
    startTime?: string;
    breakMinutes: number;
    options?: Record<string, unknown>;
    roster?: { shiftCode?: string };
  };
  clockInAt?: number;
  clockOutAt?: number;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

async function fixture(people = 1) {
  const hr = await timeWorld(
    {
      "hr/roster": roster,
      "hr/shiftPatterns": shiftPatterns,
      "hr/recalculate": recalculate,
      "hr/holidayCalendars": holidayCalendars,
      "hr/leave": leave,
      "hr/timeReports": timeReports,
    },
    { people },
  );
  const trySaveShift = (code: string, fields: object = {}) =>
    hr.call(HR_USER, roster.saveShift, {
      requestId: hrRequestId(),
      warehouseId: hr.siteId,
      code,
      name: `Shift ${code}`,
      color: "sky",
      status: "ACTIVE",
      startTime: "08:00",
      endTime: "17:00",
      endsNextDay: false,
      breakMinutes: 60,
      ...fields,
    });
  const shift = async (code: string, fields: object = {}) =>
    saved(await trySaveShift(code, fields)).documentId as ShiftId;
  const assign = async (shiftId: ShiftId, days: number[], code = "E001") =>
    await hr.call(HR_USER, roster.assignRoster, {
      requestId: hrRequestId(),
      warehouseId: hr.siteId,
      action: { kind: "SHIFT", shiftId, expectedShiftVersion: 1 },
      cells: days.map((day) => ({
        employeeId: hr.person(code).id,
        date: dec(day),
        expectedRevision: 0,
      })),
    });
  const dayOf = async (day: number, code = "E001") =>
    (await hr.rows<Day>("hrAttendanceDays")).find(
      (row) =>
        row.businessDate === dec(day) && row.employeeId === hr.person(code).id,
    );
  const assignments = async (code = "E001") =>
    Object.fromEntries(
      (
        await hr.rows<{
          employeeId: string;
          businessDate: string;
          kind: string;
          shift?: { code: string; startTime: string };
        }>("hrRosterAssignments")
      )
        .filter((row) => row.employeeId === hr.person(code).id)
        .map((row) => [
          Number(row.businessDate.slice(8)),
          row.shift?.code ?? row.kind,
        ]),
    );
  const pattern = async (slots: (ShiftId | null)[]) =>
    saved(
      await hr.call(HR_USER, shiftPatterns.save, {
        requestId: hrRequestId(),
        warehouseId: hr.siteId,
        expectedVersion: 0,
        name: "Rotation",
        status: "ACTIVE",
        slots: slots.map((shiftId) => (shiftId === null ? {} : { shiftId })),
      }),
    ).documentId as Id<"hrShiftPatterns">;
  const applyPattern = async (
    patternId: Id<"hrShiftPatterns">,
    from: number,
    to: number,
    fields: object = {},
  ) =>
    await hr.call(HR_USER, shiftPatterns.apply, {
      requestId: hrRequestId(),
      warehouseId: hr.siteId,
      patternId,
      expectedVersion: 1,
      anchorDate: dec(from),
      from: dec(from),
      to: dec(to),
      employees: [{ employeeId: hr.person().id, shiftBy: 0 }],
      locked: "REFUSE",
      ...fields,
    });
  const recalc = (
    action: object,
    from: number,
    to: number,
    fields: object = {},
  ) => ({
    warehouseId: hr.siteId,
    employeeIds: [hr.person().id],
    from: dec(from),
    to: dec(to),
    action: action as { kind: "PLAN" },
    ...fields,
  });
  const recalculated = (
    action: object,
    from: number,
    to: number,
    expectedChanged: number,
    fields: object = {},
  ) =>
    hr.call(HR_USER, recalculate.apply, {
      requestId: hrRequestId(),
      ...recalc(action, from, to),
      reason: "Wrong shift was rostered",
      confirmRetroactive: true,
      expectedChanged,
      ...fields,
    });
  const preview = async (action: object, from: number, to: number) =>
    ready(
      (await hr.call(
        HR_USER,
        recalculate.preview,
        recalc(action, from, to),
      )) as {
        ok: boolean;
      },
    ) as unknown as {
      recorded: number;
      changed: number;
      skippedItems: { date: string; code: string }[];
    };
  const policy = () =>
    hr.world.t.run(async (ctx) => {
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
        employeeId: hr.person().id,
        warehouseId: hr.siteId,
        type: "ANNUAL",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        granted: 6,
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
  const requestLeave = async (day: number) => {
    const draft = {
      type: "ANNUAL" as const,
      from: dec(day),
      to: dec(day),
      reason: "Family matter",
    };
    const prepared = (await hr.call(
      hr.person().subject,
      leave.preview,
      draft,
    )) as { previewHash?: string };
    if (prepared.previewHash === undefined)
      throw new Error(JSON.stringify(prepared));
    return saved(
      await hr.call(hr.person().subject, leave.submit, {
        requestId: hrRequestId(),
        ...draft,
        expectedPreviewHash: prepared.previewHash,
      }),
    ).documentId as Id<"hrLeaveRequests">;
  };
  const approveLeave = async (id: Id<"hrLeaveRequests">) =>
    saved(
      await hr.call(HR_USER, leave.decide, {
        requestId: hrRequestId(),
        leaveRequestId: id,
        expectedVersion: 1,
        decision: "APPROVE",
      }),
    );
  return {
    ...hr,
    trySaveShift,
    shift,
    assign,
    dayOf,
    assignments,
    pattern,
    applyPattern,
    recalculated,
    preview,
    policy,
    requestLeave,
    approveLeave,
  };
}
const codeOf = (result: unknown) =>
  (result as { error?: { code: string } }).error?.code;

describe("shift options", () => {
  it("keeps break windows equal to the break and takes only the part worked", async () => {
    const hr = await fixture();
    const windows = [
      { startTime: "12:00", endTime: "12:45" },
      { startTime: "15:00", endTime: "15:15" },
    ];
    expect(
      codeOf(
        await hr.trySaveShift("BAD", {
          breakMinutes: 30,
          options: { breaks: windows },
        }),
      ),
    ).toBe("SHIFT_BREAKS_INVALID");
    expect(
      codeOf(
        await hr.trySaveShift("BAD", {
          options: { breaks: [...windows].reverse() },
        }),
      ),
    ).toBe("SHIFT_BREAKS_INVALID");
    const id = await hr.shift("DAY", { options: { breaks: windows } });
    saved(await hr.assign(id, [21]));
    // Leaving at 14:00 skips the afternoon break.
    await hr.work("E001", at(21, 8), at(21, 14));
    expect((await hr.dayOf(21))!.plan.options).toEqual({ breaks: windows });
    const [row] = await hr.all<{ workedMinutes: number }>(
      timeReports.history,
      range(21),
    );
    expect(row).toBeDefined();
    vi.setSystemTime(at(22, 9));
    await hr.close(21, 21);
    const [frozen] = await hr.rows<{ workedMinutes?: number }>("hrPeriodRows");
    expect(frozen!.workedMinutes).toBe(6 * 60 - 45);
  });

  it("leaves options alone when an older client omits them and removes on null", async () => {
    const hr = await fixture();
    const options = { mode: "HOURS", requiredMinutes: 420 };
    const id = await hr.shift("FLEX", { options });
    const stored = async () =>
      (await hr.world.t.run((ctx) => ctx.db.get(id)))!.options;
    await hr.shift("FLEX", { shiftId: id, expectedVersion: 1, name: "Flex" });
    expect(await stored()).toEqual(options);
    await hr.shift("FLEX", { shiftId: id, expectedVersion: 2, options: null });
    expect(await stored()).toBeUndefined();
    expect(
      codeOf(await hr.trySaveShift("BAD", { options: { mode: "HOURS" } })),
    ).toBe("SHIFT_HOURS_INVALID");
  });

  it("rosters a shift only on the dates its periods name", async () => {
    const hr = await fixture();
    const period = (
      weekdays: number[],
      startTime: string,
      weeks?: number[],
    ) => ({
      weekdays,
      startTime,
      endTime: "17:00",
      endsNextDay: false,
      breakMinutes: 60,
      ...(weeks === undefined ? {} : { weeks }),
    });
    expect(
      codeOf(
        await hr.trySaveShift("BAD", {
          periods: [period([1, 2], "08:00"), period([2], "09:00")],
        }),
      ),
    ).toBe("SHIFT_PERIODS_INVALID");
    const id = await hr.shift("WEEK", {
      periods: [period([1, 2], "08:00"), period([6], "10:00", [4])],
    });
    expect(codeOf(await hr.assign(id, [21, 23]))).toBe("SHIFT_NOT_ON_DATE");
    expect(await hr.assignments()).toEqual({});
    saved(await hr.assign(id, [21, 26]));
    const starts = (
      await hr.rows<{ businessDate: string; shift: { startTime: string } }>(
        "hrRosterAssignments",
      )
    ).map((row) => [row.businessDate, row.shift.startTime]);
    expect(starts).toEqual([
      [dec(21), "08:00"],
      [dec(26), "10:00"],
    ]);
  });
});

describe("shift patterns", () => {
  it("rotates teams and gives days off from one cycle", async () => {
    const hr = await fixture(2);
    const [day, night] = [
      await hr.shift("D"),
      await hr.shift("N", {
        startTime: "20:00",
        endTime: "05:00",
        endsNextDay: true,
      }),
    ];
    const id = await hr.pattern([day, day, night, null]);
    const result = saved(
      await hr.applyPattern(id, 21, 26, {
        employees: [
          { employeeId: hr.person("E001").id, shiftBy: 0 },
          { employeeId: hr.person("E002").id, shiftBy: 2 },
        ],
      }),
    );
    expect(result).toMatchObject({ assigned: 12, skipped: 0 });
    expect(await hr.assignments("E001")).toEqual({
      21: "D",
      22: "D",
      23: "N",
      24: "OFF",
      25: "D",
      26: "D",
    });
    expect(await hr.assignments("E002")).toEqual({
      21: "N",
      22: "OFF",
      23: "D",
      24: "D",
      25: "N",
      26: "OFF",
    });
    expect(
      codeOf(await hr.applyPattern(id, 21, 26, { expectedVersion: 9 })),
    ).toBe("PATTERN_STALE");
  });

  it("refuses or skips a locked date, as asked", async () => {
    const hr = await fixture();
    await hr.policy();
    const id = await hr.pattern([await hr.shift("D"), null]);
    await hr.requestLeave(22);
    const refused = await hr.applyPattern(id, 21, 24);
    expect(codeOf(refused)).toBe("ROSTER_DAY_LEAVE_CLAIMED");
    expect(await hr.assignments()).toEqual({});
    expect(
      saved(await hr.applyPattern(id, 21, 24, { locked: "SKIP" })),
    ).toMatchObject({ assigned: 3, skipped: 1 });
    expect(await hr.assignments()).toEqual({ 21: "D", 23: "D", 24: "OFF" });
  });

  it("staggers three crews and leaves only the leave day out", async () => {
    const hr = await fixture(3);
    await hr.policy();
    const day = await hr.shift("D");
    const night = await hr.shift("N", {
      startTime: "20:00",
      endTime: "05:00",
      endsNextDay: true,
    });
    const id = await hr.pattern([day, day, night, night, null, null]);
    await hr.requestLeave(22);
    const answer = saved(
      await hr.applyPattern(id, 21, 26, {
        locked: "SKIP",
        employees: ["E001", "E002", "E003"].map((code, index) => ({
          employeeId: hr.person(code).id,
          shiftBy: index * 2,
        })),
      }),
    );
    expect(answer).toMatchObject({
      assigned: 17,
      skipped: 1,
      skippedCells: [
        {
          employeeId: hr.person().id,
          date: dec(22),
          code: "ROSTER_DAY_LEAVE_CLAIMED",
        },
      ],
    });
    const cycle = ["D", "D", "N", "N", "OFF", "OFF"];
    const crew = (shiftBy: number) =>
      Object.fromEntries(
        cycle.map((_code, index) => [21 + index, cycle[(index + shiftBy) % 6]]),
      );
    const first = crew(0);
    delete first[22];
    expect(await hr.assignments("E001")).toEqual(first);
    expect(await hr.assignments("E002")).toEqual(crew(2));
    expect(await hr.assignments("E003")).toEqual(crew(4));
  });
});

describe("a week of the roster", () => {
  const read = async (
    hr: Awaited<ReturnType<typeof fixture>>,
    dates: { month?: string; from?: string; to?: string },
  ) =>
    (await hr.call(HR_USER, roster.roster, {
      warehouseId: hr.siteId,
      ...dates,
      pageSize: 50,
    })) as {
      ok: boolean;
      code?: string;
      month?: string;
      dates: { date: string }[];
      page: {
        code: string;
        cells: {
          date: string;
          revision: number;
          assignment: { kind: string } | null;
        }[];
      }[];
    };

  it("reads one week across two months and refuses a command for both", async () => {
    const hr = await fixture();
    const shiftId = await hr.shift("D");
    const week = [
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ];
    const answer = await read(hr, { from: week[0]!, to: week[6]! });
    expect(answer.month).toBeUndefined();
    expect(answer.dates.map((day) => day.date)).toEqual(week);
    const send = (dates: readonly string[], requestId = hrRequestId()) =>
      hr.call(HR_USER, roster.assignRoster, {
        requestId,
        warehouseId: hr.siteId,
        action: { kind: "SHIFT", shiftId, expectedShiftVersion: 1 },
        cells: dates.map((date) => ({
          employeeId: hr.person().id,
          date,
          expectedRevision: 0,
        })),
      });
    expect(codeOf(await send(["2026-12-31", "2027-01-01"]))).toBe(
      "ROSTER_SELECTION_INVALID",
    );
    saved(await send(["2026-12-31"]));
    saved(await send(["2027-01-01"]));
    expect(
      (await read(hr, { from: week[0]!, to: week[6]! })).page[0]!.cells.map(
        (cell) => cell.assignment?.kind ?? null,
      ),
    ).toEqual([null, null, null, "SHIFT", "SHIFT", null, null]);
  });

  it("answers dates it cannot read with a code", async () => {
    const hr = await fixture();
    const codes = [];
    for (const dates of [
      {},
      { month: "2026-13" },
      { from: dec(21) },
      { from: dec(22), to: dec(21) },
      { from: "2026-02-30", to: dec(1) },
      { from: dec(1), to: "2027-01-01" },
      { month: "2026-12", from: dec(21), to: dec(27) },
    ])
      codes.push((await read(hr, dates)).code);
    expect(codes).toEqual([
      "MONTH_INVALID",
      "MONTH_INVALID",
      "DATE_INVALID",
      "DATE_INVALID",
      "DATE_INVALID",
      "DATE_INVALID",
      "DATE_INVALID",
    ]);
  });

  it("names each written cell with its new revision, and again on a replay", async () => {
    const hr = await fixture();
    const shiftId = await hr.shift("D");
    const requestId = hrRequestId();
    const command = {
      requestId,
      warehouseId: hr.siteId,
      action: { kind: "SHIFT" as const, shiftId, expectedShiftVersion: 1 },
      cells: [21, 22].map((day) => ({
        employeeId: hr.person().id,
        date: dec(day),
        expectedRevision: 0,
      })),
    };
    const cells = [21, 22].map((day) => ({
      employeeId: hr.person().id,
      date: dec(day),
      revision: 1,
    }));
    const first = saved(await hr.call(HR_USER, roster.assignRoster, command));
    expect(first).toMatchObject({ cells });
    expect(
      saved(await hr.call(HR_USER, roster.assignRoster, command)),
    ).toMatchObject({ cells, replayed: true });
    const row = (await read(hr, { from: dec(21), to: dec(22) })).page[0]!;
    expect(row.cells.map((cell) => cell.revision)).toEqual([1, 1]);
    // Undo uses the new revision; clearing moves it on once more.
    expect(
      saved(
        await hr.call(HR_USER, roster.assignRoster, {
          requestId: hrRequestId(),
          warehouseId: hr.siteId,
          action: { kind: "CLEAR" },
          cells: [
            { employeeId: hr.person().id, date: dec(21), expectedRevision: 1 },
          ],
        }),
      ),
    ).toMatchObject({
      cells: [{ employeeId: hr.person().id, date: dec(21), revision: 2 }],
    });
  });
});

describe("retroactive recalculation", () => {
  it("needs confirmation and the previewed number, then replaces the plan", async () => {
    const hr = await fixture();
    const late = await hr.shift("LATE", {
      startTime: "10:00",
      endTime: "19:00",
    });
    await hr.work("E001", at(21, 10), at(21, 19));
    vi.setSystemTime(at(22, 9));
    const action = { kind: "SHIFT", shiftId: late, expectedShiftVersion: 1 };
    const seen = await hr.preview(action, 21, 22);
    expect(seen).toMatchObject({
      changed: 1,
      skippedItems: [{ date: dec(22), code: "NOT_RECORDED" }],
    });
    expect(
      codeOf(
        await hr.recalculated(action, 21, 22, 1, { confirmRetroactive: false }),
      ),
    ).toBe("RETROACTIVE_CONFIRMATION_REQUIRED");
    expect(codeOf(await hr.recalculated(action, 21, 22, 2))).toBe(
      "RECALCULATION_STALE",
    );
    const before = (await hr.dayOf(21))!;
    expect(before.plan.startTime).toBe("08:00");
    expect(saved(await hr.recalculated(action, 21, 22, 1))).toMatchObject({
      changed: 1,
    });
    const after = (await hr.dayOf(21))!;
    expect(after.plan).toMatchObject({
      startTime: "10:00",
      roster: { shiftCode: "LATE" },
    });
    // The punches themselves are never rewritten.
    expect([after.clockInAt, after.clockOutAt]).toEqual([
      before.clockInAt,
      before.clockOutAt,
    ]);
    expect(after.revision).toBe(before.revision + 1);
    expect(await hr.assignments()).toEqual({ 21: "LATE" });
  });

  it("never touches a closed period, an open day or approved leave", async () => {
    const hr = await fixture();
    await hr.policy();
    const late = await hr.shift("LATE", {
      startTime: "10:00",
      endTime: "19:00",
    });
    const leaveId = await hr.requestLeave(22);
    await hr.approveLeave(leaveId);
    await hr.work("E001", at(21, 8), at(21, 17));
    vi.setSystemTime(at(22, 9));
    await hr.close(21, 21);
    saved(await hr.clockIn("E001", at(23, 8)));
    const rows = JSON.stringify(await hr.rows("hrPeriodRows"));
    const days = JSON.stringify(await hr.rows("hrAttendanceDays"));
    const action = { kind: "SHIFT", shiftId: late, expectedShiftVersion: 1 };
    const seen = await hr.preview(action, 21, 23);
    expect(seen.changed).toBe(0);
    expect(seen.skippedItems.map(({ date, code }) => [date, code])).toEqual([
      [dec(21), "HR_PERIOD_CLOSED"],
      [dec(22), "ROSTER_DAY_LEAVE_CLAIMED"],
      [dec(23), "DAY_IN_PROGRESS"],
    ]);
    expect(codeOf(await hr.recalculated(action, 21, 23, 0))).toBe(
      "RECALCULATION_NOTHING_TO_DO",
    );
    expect(JSON.stringify(await hr.rows("hrPeriodRows"))).toBe(rows);
    expect(JSON.stringify(await hr.rows("hrAttendanceDays"))).toBe(days);
  });
});

describe("leave on a rostered shift", () => {
  it("accepts leave and keeps the shift's break windows on the day", async () => {
    const hr = await fixture();
    await hr.policy();
    const options = { breaks: [{ startTime: "12:00", endTime: "13:00" }] };
    const id = await hr.shift("DAY", { options });
    saved(await hr.assign(id, [21]));
    await hr.approveLeave(await hr.requestLeave(21));
    expect((await hr.dayOf(21))!.plan).toMatchObject({
      options,
      roster: { shiftCode: "DAY" },
    });
  });

  it("reports leave used and entitled, and freezes its pay percent", async () => {
    const hr = await fixture();
    await hr.policy();
    await hr.approveLeave(await hr.requestLeave(21));
    vi.setSystemTime(at(22, 9));
    const [row] = await hr.all<{ types: Record<string, unknown>[] }>(
      timeReports.leave,
      range(21),
    );
    expect(row!.types).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "ANNUAL" })]),
    );
    await hr.close(21, 21);
    const frozen = await hr.rows<{
      employeeId: string;
      result?: { classification: string; leavePayPercent?: number };
    }>("hrPeriodRows");
    expect(
      frozen.find((item) => item.employeeId === hr.person().id)!.result,
    ).toMatchObject({ classification: "LEAVE", leavePayPercent: 100 });
  });
});

describe("holiday calendars", () => {
  const newYearEve = {
    date: dec(31),
    name: "วันสิ้นปี",
    nameEn: "New Year's Eve",
    type: "PUBLIC" as const,
    status: "ACTIVE" as const,
  };
  const off = { ...newYearEve, date: dec(25), name: "X", status: "INACTIVE" };
  async function world() {
    const hr = await fixture();
    const saveCalendar = (fields: object = {}) =>
      hr.call(HR_USER, holidayCalendars.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        name: "Head office",
        year: 2026,
        status: "ACTIVE",
        days: [newYearEve, off as typeof newYearEve],
        ...fields,
      });
    const apply = (
      calendarId: Id<"hrHolidayCalendars">,
      expectedVersion: number,
    ) =>
      hr.call(HR_USER, holidayCalendars.applyToSites, {
        requestId: hrRequestId(),
        calendarId,
        expectedVersion,
        warehouseIds: [hr.siteId],
      });
    const holidays = () =>
      hr.rows<{ _id: Id<"hrHolidays">; date: string; nameEn?: string }>(
        "hrHolidays",
      );
    return { hr, saveCalendar, apply, holidays };
  }

  it("applies only active days and removes only what it gave", async () => {
    const { hr, saveCalendar, apply, holidays } = await world();
    const id = saved(await saveCalendar())
      .documentId as Id<"hrHolidayCalendars">;
    await hr.world.t.run((ctx) =>
      ctx.db.insert("hrHolidays", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        date: dec(28),
        name: "Factory day",
        createdAt: 0,
        createdByUserId: hr.world.userA,
      }),
    );
    expect(saved(await apply(id, 1))).toMatchObject({ added: 1, removed: 0 });
    expect((await holidays()).map((row) => row.date).sort()).toEqual([
      dec(28),
      dec(31),
    ]);
    // Again changes nothing.
    expect(saved(await apply(id, 1))).toMatchObject({ added: 0, updated: 0 });
    saved(await saveCalendar({ calendarId: id, expectedVersion: 1, days: [] }));
    expect(saved(await apply(id, 2))).toMatchObject({ removed: 1 });
    expect((await holidays()).map((row) => row.date)).toEqual([dec(28)]);
  });

  it("copies to another year as a draft that cannot be applied yet", async () => {
    const { hr, saveCalendar, apply } = await world();
    const id = saved(await saveCalendar())
      .documentId as Id<"hrHolidayCalendars">;
    const copy = saved(
      await hr.call(HR_USER, holidayCalendars.copyToYear, {
        requestId: hrRequestId(),
        calendarId: id,
        year: 2027,
        name: "Head office",
      }),
    );
    expect(copy).toMatchObject({ copied: 2, dropped: 0 });
    expect(
      codeOf(await apply(copy.documentId as Id<"hrHolidayCalendars">, 1)),
    ).toBe("CALENDAR_NOT_ACTIVE");
    const listed = ready(
      (await hr.call(HR_USER, holidayCalendars.list, { year: 2027 })) as {
        ok: boolean;
      },
    ) as unknown as { items: { status: string; days: { date: string }[] }[] };
    expect(listed.items[0]).toMatchObject({ status: "DRAFT" });
    expect(listed.items[0]!.days.map((day) => day.date)).toEqual([
      "2027-12-25",
      "2027-12-31",
    ]);
  });

  it("refuses agreed rates below the legal minimum", async () => {
    const { hr, saveCalendar, apply, holidays } = await world();
    expect(
      codeOf(
        await saveCalendar({
          days: [{ ...newYearEve, overtimeBasisPoints: 29_999 }],
        }),
      ),
    ).toBe("HOLIDAY_RATE_INVALID");
    const id = saved(await saveCalendar())
      .documentId as Id<"hrHolidayCalendars">;
    saved(await apply(id, 1));
    const [holiday] = await holidays();
    const details = (fields: object) =>
      hr.call(HR_USER, holidayCalendars.saveDetails, {
        requestId: hrRequestId(),
        holidayId: holiday!._id,
        ...fields,
      });
    expect(codeOf(await details({ workBasisPoints: 9_999 }))).toBe(
      "HOLIDAY_RATE_INVALID",
    );
    saved(await details({ nameEn: "Year end", workBasisPoints: 20_000 }));
    expect((await holidays())[0]).toMatchObject({
      nameEn: "Year end",
      workBasisPoints: 20_000,
    });
  });
});
