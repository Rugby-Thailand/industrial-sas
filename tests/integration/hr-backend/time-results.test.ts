import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as review from "../../../convex/hr/review";
import * as timeExport from "../../../convex/hr/timeExport";
import * as timeReports from "../../../convex/hr/timeReports";
import * as timeResults from "../../../convex/hr/timeResults";
import * as workRules from "../../../convex/hr/workRules";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, range, timeWorld } from "../../fixtures/hr-time";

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
