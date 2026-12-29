import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as leave from "../../../convex/hr/leave";
import * as review from "../../../convex/hr/review";
import * as timeExport from "../../../convex/hr/timeExport";
import * as timeReports from "../../../convex/hr/timeReports";
import * as timeResults from "../../../convex/hr/timeResults";
import * as workRules from "../../../convex/hr/workRules";
import { csvRecords } from "../../../convex/model/hr/employeeCsv";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import {
  SHEET_GROUPS,
  type SheetGroup,
} from "../../../convex/model/hr/timeStatus";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, range, timeWorld } from "../../fixtures/hr-time";

const RULES = {
  attendance: {
    lateAfterMinutes: 5,
    veryLateAfterMinutes: 15,
    absentAfterMinutes: 30,
  },
  points: { late: 0.5, veryLate: 1, absent: 3, earlyLeave: 0.25 },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

const fixture = async (rules: object | null = RULES) => {
  const hr = await timeWorld(
    {
      "hr/review": review,
      "hr/timeResults": timeResults,
      "hr/timeReports": timeReports,
      "hr/timeExport": timeExport,
    },
    rules === null ? {} : { rules },
  );
  return {
    ...hr,
    punch: (
      code: string,
      day: number,
      start: readonly [number, number],
      end: readonly [number, number],
    ) => hr.work(code, at(day, ...start), at(day, ...end)),
  };
};
type Person = {
  code: string;
  days: {
    date: string;
    chips: string[];
    penaltyPoints: number;
    closed: boolean;
  }[];
};

describe("work rules", () => {
  it("asks for confirmation before changing past days", async () => {
    const hr = await fixture(null);
    const save = (extra: object) =>
      hr.call(HR_USER, workRules.save, {
        requestId: hrRequestId(),
        effectiveFrom: "2026-12-01",
        expectedVersion: 0,
        rules: RULES,
        ...extra,
      });
    expect(await save({})).toMatchObject({
      written: false,
      error: { code: "RETROACTIVE_CONFIRMATION_REQUIRED" },
    });
    expect(await save({ confirmRetroactive: true })).toMatchObject({
      written: true,
    });
  });

  it("refuses overtime rates below the legal minimum", async () => {
    const hr = await fixture(null);
    expect(
      await hr.call(HR_USER, workRules.save, {
        requestId: hrRequestId(),
        effectiveFrom: "2026-12-21",
        expectedVersion: 0,
        rules: {
          ...RULES,
          overtime: {
            rates: {
              workday: 14_999,
              holidayWork: 10_000,
              holidayWorkUnpaidDay: 20_000,
              holidayOvertime: 30_000,
            },
          },
        },
      }),
    ).toMatchObject({ written: false, error: { code: "WORK_RULES_INVALID" } });
  });
});

describe("daily results", () => {
  it("classifies each arrival and counts points for the team and the person", async () => {
    const hr = await fixture();
    await hr.punch("E001", 21, [8, 4], [17, 0]);
    await hr.punch("E002", 22, [8, 5], [16, 30]);
    await hr.punch("E003", 23, [8, 15], [17, 0]);
    await hr.punch("E003", 24, [8, 30], [17, 0]);
    vi.setSystemTime(at(24, 18));
    const board = await hr.all<Person>(timeResults.board, range(21, 24));
    const chips = (code: string, date: string) =>
      board
        .find((row) => row.code === code)!
        .days.find((day) => day.date === date)!;
    expect(chips("E001", "2026-12-21")).toMatchObject({
      chips: ["ON_TIME"],
      penaltyPoints: 0,
    });
    expect(chips("E002", "2026-12-22")).toMatchObject({
      chips: ["LATE", "EARLY_LEAVE"],
      lateMinutes: 5,
      earlyLeaveMinutes: 30,
      penaltyPoints: 0.75,
    });
    expect(chips("E003", "2026-12-23")).toMatchObject({
      chips: ["VERY_LATE"],
      penaltyPoints: 1,
    });
    expect(chips("E003", "2026-12-24")).toMatchObject({
      chips: ["ABSENT"],
      penaltyPoints: 3,
      workedMinutes: 450,
    });
    expect(chips("E001", "2026-12-22")).toMatchObject({
      chips: ["MISSING_RECORD"],
    });

    const mine = ready(
      await hr.call(hr.person("E003").subject, timeResults.mine, {
        ...range(21, 24),
        chips: ["VERY_LATE"],
      }),
    );
    expect(mine).toMatchObject({
      totals: { penaltyPoints: 4, chips: { VERY_LATE: 1, ABSENT: 1 } },
      days: [{ date: "2026-12-23" }],
    });

    const summary = ready(
      await hr.call(HR_USER, timeResults.summary, range(21, 24)),
    );
    expect(summary.employees).toBe(3);
    const ranking = (issue: string) =>
      summary.rankings.find((row: { issue: string }) => row.issue === issue);
    expect(ranking("LATE")).toMatchObject({
      people: 1,
      times: 1,
      minutes: 5,
      rows: [{ code: "E002", times: 1 }],
    });
    expect(ranking("MISSING_RECORD")).toMatchObject({
      people: 3,
      rows: [{ code: "E001", times: 3 }, { code: "E002" }, { code: "E003" }],
    });
  });

  it("shows today's open work live and keeps a filter to matching days", async () => {
    const hr = await fixture();
    saved(await hr.clockIn("E001", at(21, 8, 10)));
    const board = (chips: string[]) =>
      hr.all<Person>(timeResults.board, { ...range(21), chips });
    expect((await board([])).map((row) => row.days[0]!.chips)).toEqual([
      ["LATE", "WORKING"],
      ["NOT_CLOCKED_IN"],
      ["NOT_CLOCKED_IN"],
    ]);
    expect((await board(["LATE"])).map((row) => row.code)).toEqual(["E001"]);
  });

  it("lists who has a day of the kind asked for with their whole range, and counts them", async () => {
    const hr = await fixture();
    await hr.punch("E001", 21, [8, 5], [17, 0]);
    await hr.punch("E002", 21, [7, 55], [17, 0]);
    await hr.punch("E001", 22, [7, 55], [17, 0]);
    await hr.punch("E002", 22, [8, 20], [17, 0]);
    await hr.punch("E002", 23, [8, 20], [17, 0]);
    await hr.punch("E003", 22, [7, 55], [17, 0]);
    vi.setSystemTime(at(23, 18));
    const ask = async (group: SheetGroup) => {
      const rows = await hr.all<
        Person & {
          own: boolean;
          totals: { days: number; chips: Record<string, number> };
        }
      >(timeResults.board, {
        ...range(21, 23),
        chips: [...SHEET_GROUPS[group]],
      });
      return rows.map(({ code, own, days, totals }) => [
        code,
        own,
        days.map((day) => day.chips[0]),
        totals.days,
      ]);
    };
    expect(await ask("LATE")).toEqual([
      ["E001", false, ["LATE", "ON_TIME", "MISSING_RECORD"], 3],
      ["E002", false, ["ON_TIME", "VERY_LATE", "VERY_LATE"], 3],
    ]);
    expect((await ask("FIX")).map(([code]) => code)).toEqual(["E001", "E003"]);
    expect(await ask("ABSENT")).toEqual([]);
    const summary = ready(
      await hr.call(HR_USER, timeResults.summary, range(21, 23)),
    );
    // Two late days of one person are one person.
    expect(summary.groups).toEqual({ FIX: 2, LATE: 2, ABSENT: 0, LEAVE: 0 });
  });

  it("marks the row of the person who reads it", async () => {
    const hr = await fixture();
    await hr.world.t.run(async (ctx) => {
      const reader = await ctx.db
        .query("users")
        .filter((q) => q.eq(q.field("clerkUserId"), HR_USER))
        .first();
      await ctx.db.patch(hr.person("E002").id, { userId: reader!._id });
    });
    const rows = await hr.all<{ code: string; own: boolean }>(
      timeResults.board,
      range(18),
    );
    expect(rows.map(({ code, own }) => [code, own])).toEqual([
      ["E001", false],
      ["E002", true],
      ["E003", false],
    ]);
  });

  it("says only what is known when no rules were saved", async () => {
    const hr = await fixture(null);
    await hr.punch("E001", 21, [9, 0], [17, 0]);
    const mine = ready(
      await hr.call(hr.person("E001").subject, timeResults.mine, range(21)),
    );
    expect(mine.days).toMatchObject([{ chips: ["WORKED"], lateMinutes: 0 }]);
  });

  it("freezes results at close and leaves them alone when rules change", async () => {
    const hr = await fixture();
    for (const code of ["E001", "E002", "E003"])
      await hr.punch(code, 21, [8, 20], [17, 0]);
    vi.setSystemTime(at(22, 9));
    const periodId = await hr.close(21, 21);
    const rows = await hr.world.t.run((ctx) =>
      ctx.db.query("hrPeriodRows").collect(),
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]!.result).toEqual({
      classification: "VERY_LATE",
      lateMinutes: 20,
      earlyLeaveMinutes: 0,
      penaltyPoints: 1,
    });
    saved(
      await hr.call(HR_USER, workRules.save, {
        requestId: hrRequestId(),
        effectiveFrom: "2026-12-01",
        expectedVersion: 1,
        rules: { attendance: { lateAfterMinutes: 60 } },
        confirmRetroactive: true,
      }),
    );
    const board = await hr.all<Person>(timeResults.board, range(21));
    expect(board[0]!.days[0]).toMatchObject({
      chips: ["VERY_LATE"],
      closed: true,
    });
    expect(await hr.world.t.run((ctx) => ctx.db.get(periodId))).toMatchObject({
      status: "CLOSED",
    });
  });

  it("uses certified times", async () => {
    const hr = await fixture();
    saved(await hr.clockIn("E001", at(21, 9)));
    vi.setSystemTime(at(22, 12));
    saved(
      await hr.call(HR_USER, review.disposeDay, {
        requestId: hrRequestId(),
        employeeId: hr.person("E001").id,
        businessDate: "2026-12-21",
        expectedRevision: 1,
        disposition: "WORKED",
        start: { minute: 480, nextDay: false },
        end: { minute: 1020, nextDay: false },
        reason: "Gate reader was broken",
      }),
    );
    const mine = ready(
      await hr.call(hr.person("E001").subject, timeResults.mine, range(21)),
    );
    expect(mine.days).toMatchObject([
      { chips: ["ON_TIME"], clockInAt: at(21, 9), startAt: at(21, 8) },
    ]);
  });
});

describe("leave by the hour", () => {
  async function onLeave() {
    const hr = await timeWorld(
      {
        "hr/leave": leave,
        "hr/review": review,
        "hr/timeResults": timeResults,
        "hr/timeReports": timeReports,
        "hr/timeExport": timeExport,
      },
      { rules: RULES },
    );
    await hr.world.t.run((ctx) =>
      ctx.db.insert("hrPolicyVersions", {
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
      }),
    );
    const take = async (code: string, day: number, partial?: object) => {
      const { id: employeeId, subject } = hr.person(code);
      await hr.world.t.run(async (ctx) => {
        const has = await ctx.db
          .query("hrLeaveAccounts")
          .filter((q) => q.eq(q.field("employeeId"), employeeId))
          .first();
        if (has === null)
          await ctx.db.insert("hrLeaveAccounts", {
            orgId: hr.world.orgA,
            employeeId,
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
      const draft = {
        type: "ANNUAL" as const,
        from: dec(day),
        to: dec(day),
        reason: "Family matters",
        ...(partial === undefined ? {} : { partial }),
      };
      const { previewHash } = (await hr.call(
        subject,
        leave.preview,
        draft as never,
      )) as { previewHash?: string };
      expect(previewHash).toBeDefined();
      const leaveRequestId = saved(
        await hr.call(subject, leave.submit, {
          requestId: hrRequestId(),
          ...draft,
          expectedPreviewHash: previewHash!,
        } as never),
      ).documentId as Id<"hrLeaveRequests">;
      saved(
        await hr.call(HR_USER, leave.decide, {
          requestId: hrRequestId(),
          leaveRequestId,
          expectedVersion: 1,
          decision: "APPROVE",
        }),
      );
    };
    const morning = {
      startTime: "08:00",
      endTime: "12:00",
      endsNextDay: false,
    };
    // E001: one whole day and one morning. E002: a morning, and late after it.
    await take("E001", 21);
    await take("E001", 22, morning);
    await take("E002", 22, morning);
    await hr.work("E001", at(22, 11, 58), at(22, 17));
    await hr.work("E002", at(22, 12, 10), at(22, 17));
    vi.setSystemTime(at(22, 18));
    return { ...hr, take };
  }

  it("counts as leave everywhere, and leaves the day on time or late", async () => {
    const hr = await onLeave();
    const everybody = await hr.all<
      Person & { totals: { chips: Record<string, number> } }
    >(timeResults.board, range(21, 22));
    const of = (code: string) => everybody.find((row) => row.code === code)!;
    expect(of("E001").days).toMatchObject([
      { chips: ["LEAVE"] },
      { chips: ["ON_TIME"], leaveMinutes: 240 },
    ]);
    expect(of("E001").totals.chips).toMatchObject({ LEAVE: 2, ON_TIME: 1 });
    expect(of("E002").days[1]).toMatchObject({
      chips: ["LATE"],
      lateMinutes: 10,
      leaveMinutes: 240,
    });
    expect(of("E002").totals.chips).toMatchObject({ LEAVE: 1, LATE: 1 });
    const listed = await hr.all<Person>(timeResults.board, {
      ...range(22),
      chips: [...SHEET_GROUPS.LEAVE],
    });
    expect(listed.map((row) => row.code)).toEqual(["E001", "E002"]);
    expect(
      ready(await hr.call(HR_USER, timeResults.summary, range(22))),
    ).toMatchObject({ groups: { LEAVE: 2, LATE: 1 } });
    const mine = await hr.call(hr.person("E002").subject, timeResults.mine, {
      ...range(21, 22),
      chips: ["LEAVE"],
    } as never);
    expect(ready(mine as { ok: boolean })).toMatchObject({
      days: [{ date: dec(22) }],
    });
  });

  it("is told apart from whole days, the same in Summary and in Leave", async () => {
    const hr = await onLeave();
    // Leave on a paper form, which HR enters as a day without a request.
    saved(
      await hr.call(HR_USER, review.disposeDay, {
        requestId: hrRequestId(),
        employeeId: hr.person("E003").id,
        businessDate: dec(21),
        expectedRevision: 0,
        disposition: "LEAVE",
        reason: "Paper form",
      }),
    );
    // Planned for a day to come, so only the Leave file knows of it.
    await hr.take("E003", 28);
    const file = async (report: string, days = range(21, 22)) => {
      let csv = "";
      let cursor: string | null | undefined;
      while (cursor !== null) {
        const part = saved(
          await hr.call(HR_USER, timeExport.download, {
            requestId: hrRequestId(),
            report,
            unit: "HOURS",
            ...days,
            ...(cursor === undefined ? {} : { cursor }),
          } as never),
        ) as unknown as { csv: string; nextCursor: string | null };
        csv += part.csv;
        cursor = part.nextCursor;
      }
      const [columns, ...rows] = csvRecords(csv)!;
      return rows.map((row) =>
        Object.fromEntries(row.map((cell, index) => [columns![index]!, cell])),
      );
    };
    const leaveOf = (rows: Awaited<ReturnType<typeof file>>) =>
      rows
        .map((row) => [
          row.employee_code,
          row.leave_whole_days,
          row.leave_part_days,
          row.leave_part_time,
        ])
        .filter(([, whole, part]) => whole !== "0" || part !== "0");
    const expected = [
      ["E001", "1", "1", "4:00"],
      ["E002", "0", "1", "4:00"],
      ["E003", "1", "0", "0:00"],
    ];
    expect(leaveOf(await file("SUMMARY"))).toEqual(expected);
    const listed = await file("LEAVE");
    expect(leaveOf(listed)).toEqual(expected);
    expect(listed.filter((row) => row.leave_whole_days !== "0")).toMatchObject([
      { employee_code: "E001", leave_type: "ANNUAL" },
      { employee_code: "E003", leave_type: "" },
    ]);
    expect(leaveOf(await file("LEAVE", range(28)))).toEqual([
      ["E003", "1", "0", "0:00"],
    ]);
    expect(
      (await file("TIME"))
        .filter((row) => row.date === dec(22))
        .map((row) => row.status),
    ).toEqual(["ON_TIME LEAVE", "LATE LEAVE", "MISSING_RECORD"]);
  });
});

describe("reports", () => {
  it("totals departments, ranks problems and lists punches", async () => {
    const hr = await fixture();
    await hr.punch("E001", 21, [8, 10], [17, 0]);
    await hr.punch("E002", 21, [8, 12], [17, 0]);
    await hr.punch("E002", 22, [8, 6], [17, 0]);
    vi.setSystemTime(at(22, 18));
    const departments = ready(
      await hr.call(HR_USER, timeReports.departments, range(21, 22)),
    );
    expect(departments.items).toMatchObject([
      { departmentName: null, employees: 3, totals: { lateMinutes: 28 } },
    ]);
    const problems = ready(
      await hr.call(HR_USER, timeReports.problems, range(21, 22)),
    );
    expect(
      problems.issues.find((row: { issue: string }) => row.issue === "LATE"),
    ).toMatchObject({
      people: 2,
      times: 3,
      minutes: 28,
      rows: [
        { code: "E002", times: 2, minutes: 18 },
        { code: "E001", times: 1, minutes: 10 },
      ],
    });
    const history = await hr.all<{ code: string; punches: unknown[] }>(
      timeReports.history,
      range(21, 22),
    );
    expect(history.map((row) => [row.code, row.punches.length])).toEqual([
      ["E001", 2],
      ["E002", 4],
    ]);
  });

  it("downloads each report as safe CSV and refuses a supervisor", async () => {
    const hr = await fixture();
    await hr.punch("E001", 21, [8, 10], [17, 0]);
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person("E001").id, { displayName: "=2+2" }),
    );
    vi.setSystemTime(at(21, 18));
    const download = async (report: string, unit = "MINUTES") => {
      let csv = "";
      let rows = 0;
      let cursor: string | null = null;
      do {
        const part = saved(
          await hr.call(HR_USER, timeExport.download, {
            requestId: hrRequestId(),
            report,
            unit,
            ...range(21),
            ...(cursor === null ? {} : { cursor }),
          } as never),
        ) as unknown as {
          csv: string;
          rows: number;
          nextCursor: string | null;
        };
        csv += part.csv;
        rows += part.rows;
        cursor = part.nextCursor;
      } while (cursor !== null);
      return { csv, rows };
    };
    const time = await download("TIME", "HOURS");
    expect(time.rows).toBe(3);
    const [header, first] = time.csv.slice(1).split("\r\n");
    expect(header).toContain("employee_code,employee_name,date");
    expect(first).toContain("'=2+2");
    expect(first).toContain("2026-12-21 08:10");
    expect(first).toContain(",7:50,0:10,");
    const [columns, one, two] = (await download("SUMMARY", "HOURS")).csv
      .slice(1)
      .split("\r\n")
      .map((row) => row.split(","));
    const cell = (row: string[] | undefined, name: string) =>
      row![columns!.indexOf(name)];
    expect(
      ["worked_days", "worked", "late_days", "late", "to_fix_days"].map(
        (name) => [cell(one, name), cell(two, name)],
      ),
    ).toEqual([
      ["1", "0"],
      ["7:50", "0:00"],
      ["1", "0"],
      ["0:10", "0:00"],
      ["0", "1"],
    ]);
    for (const report of [
      "DEPARTMENTS",
      "PROBLEMS",
      "PROBLEMS_BY_EMPLOYEE",
      "HISTORY",
      "OVERTIME",
      "LEAVE",
    ])
      expect((await download(report)).csv.startsWith("\uFEFF")).toBe(true);
    const boss = await hr.member("boss", "HR_SUPERVISOR");
    await expect(
      hr.call(boss.subject, timeExport.download, {
        requestId: hrRequestId(),
        report: "TIME",
        unit: "MINUTES",
        ...range(21),
      }),
    ).rejects.toThrow("DENIED");
    // A supervisor without reports sees nobody.
    expect(
      ready(await hr.call(boss.subject, timeResults.summary, range(21)))
        .employees,
    ).toBe(0);
  });
});
