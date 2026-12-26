import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as documentNumbers from "../../../convex/hr/documentNumbers";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as overtime from "../../../convex/hr/overtime";
import * as requests from "../../../convex/hr/requests";
import * as review from "../../../convex/hr/review";
import * as timeReports from "../../../convex/hr/timeReports";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { at, dec, range, timeWorld } from "../../fixtures/hr-time";

interface Entry {
  _id: Id<"hrOvertimeEntries">;
  businessDate: string;
  rateClass: string;
  multiplierBasisPoints: number;
  unpaidDayMultiplierBasisPoints?: number;
  requestedMinutes: number;
  actualMinutes: number;
  payableMinutes: number;
  source: string;
  status: string;
}
type Interval = {
  startTime: string;
  endTime: string;
  startsNextDay?: boolean;
  endsNextDay: boolean;
};
const interval = (
  startTime: string,
  endTime: string,
  endsNextDay = false,
): Interval => ({ startTime, endTime, endsNextDay });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(19, 10));
});
afterEach(() => vi.useRealTimers());

async function fixture(rules?: object) {
  const hr = await timeWorld(
    {
      "hr/requests": requests,
      "hr/approvalFlows": approvalFlows,
      "hr/documentNumbers": documentNumbers,
      "hr/overtime": overtime,
      "hr/review": review,
      "hr/timeReports": timeReports,
    },
    rules === undefined ? {} : { rules },
  );
  const ask = (day: number, intervals: Interval[], code = "E001") =>
    hr.call(hr.person(code).subject, requests.submit, {
      requestId: hrRequestId(),
      details: { kind: "OVERTIME", date: dec(day), intervals },
      reason: "Month end stock count",
    });
  const version = async (id: Id<"hrRequests">) =>
    (await hr.world.t.run((ctx) => ctx.db.get(id)))!.version;
  const approve = async (id: Id<"hrRequests">) =>
    await hr.call(HR_USER, requests.decide, {
      requestId: hrRequestId(),
      id,
      outcome: "APPROVED",
      expectedVersion: await version(id),
    });
  const approved = async (
    day: number,
    intervals: Interval[],
    code = "E001",
  ) => {
    const id = saved(await ask(day, intervals, code))
      .documentId as Id<"hrRequests">;
    saved(await approve(id));
    return id;
  };
  const entries = async () =>
    (await hr.rows<Entry>("hrOvertimeEntries")).filter(
      (entry) => entry.status !== "VOID",
    );
  const payAs = (code: string, payType: "MONTHLY" | "DAILY") =>
    hr.world.t.run((ctx) =>
      ctx.db.insert("hrSalaries", {
        orgId: hr.world.orgA,
        employeeId: hr.person(code).id,
        effectiveDate: "2024-01-01",
        payType,
        amountSatang: 1_500_000,
        reason: "Hired",
        version: 1,
        createdAt: 0,
        createdByUserId: hr.world.userA,
        updatedAt: 0,
        updatedByUserId: hr.world.userA,
      } as never),
    );
  const cancel = async (id: Id<"hrRequests">) =>
    saved(
      await hr.call(hr.person().subject, requests.cancel, {
        requestId: hrRequestId(),
        id,
        reason: "Not needed",
        expectedVersion: await version(id),
      }),
    );
  const confirmCancel = async (id: Id<"hrRequests">) =>
    await hr.call(HR_USER, requests.decideCancellation, {
      requestId: hrRequestId(),
      id,
      confirm: true,
      expectedVersion: await version(id),
    });
  return {
    ...hr,
    cancel,
    confirmCancel,
    ask,
    approve,
    approved,
    entries,
    payAs,
    version,
  };
}

describe("overtime requests", () => {
  it("checks the intervals, the shift, earlier requests and eligibility", async () => {
    const hr = await fixture();
    const code = async (day: number, intervals: Interval[]) =>
      ((await hr.ask(day, intervals)) as { error?: { code: string } }).error
        ?.code;
    expect(await code(21, [])).toBe("OT_INTERVALS_INVALID");
    expect(
      await code(21, [interval("18:00", "20:00"), interval("19:00", "21:00")]),
    ).toBe("OT_INTERVALS_OVERLAP");
    expect(await code(21, [interval("16:00", "19:00")])).toBe(
      "OT_INSIDE_SHIFT",
    );
    expect(
      await code(21, [interval("06:00", "07:30"), interval("18:00", "20:00")]),
    ).toBeUndefined();
    expect(await code(21, [interval("19:30", "21:00")])).toBe(
      "REQUEST_OVERLAP",
    );
    expect(await code(21, [interval("20:00", "21:00")])).toBeUndefined();
  });

  it("refuses staff on probation when the rules say so", async () => {
    const hr = await fixture({
      attendance: { lateAfterMinutes: 0 },
      probationDays: 119,
      overtime: { eligibility: { requirePassedProbation: true } },
    });
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person().id, { employmentStartDate: "2026-12-01" }),
    );
    expect(await hr.ask(21, [interval("18:00", "20:00")])).toMatchObject({
      written: false,
      error: { code: "OT_PROBATION" },
    });
  });

  it("warns above 36 hours in a week without refusing", async () => {
    const hr = await fixture();
    for (const day of [21, 22, 23, 24])
      saved(await hr.ask(day, [interval("17:00", "01:00", true)]));
    const check = ready(
      await hr.call(hr.person().subject, overtime.check, {
        date: dec(25),
        intervals: [interval("17:00", "22:00")],
      }),
    );
    expect(check).toMatchObject({
      requestedMinutes: 300,
      weeklyMinutes: 37 * 60,
      exceedsWeeklyLimit: true,
    });
    saved(await hr.ask(25, [interval("17:00", "22:00")]));
  });
});

describe("overtime after a shift that ends on the next day", () => {
  const shifts = async (startTime: string, endTime: string, rules?: object) => {
    const hr = await fixture(rules);
    await hr.world.t.run((ctx) =>
      ctx.db.patch(hr.person().id, {
        schedule: {
          workDays: [1, 2, 3, 4, 5],
          startTime,
          endTime,
          endsNextDay: true,
          breakMinutes: 60,
        },
      }),
    );
    return hr;
  };
  const next = (startTime: string, endTime: string): Interval => ({
    startTime,
    endTime,
    startsNextDay: true,
    endsNextDay: true,
  });

  it.each([
    ["20:00", "05:00", "05:00", "07:00", at(21, 20), at(22, 7)],
    ["16:00", "00:00", "00:00", "02:00", at(21, 16), at(22, 2)],
  ])(
    "pays the hours after %s–%s",
    async (from, to, start, end, cameAt, leftAt) => {
      const hr = await shifts(from, to);
      await hr.approved(21, [next(start, end)]);
      await hr.work("E001", cameAt, leftAt);
      expect(await hr.entries()).toMatchObject([
        { businessDate: dec(21), requestedMinutes: 120, payableMinutes: 120 },
      ]);
    },
  );

  it("refuses times that can never pay, and says why", async () => {
    const hr = await shifts("20:00", "05:00", {
      attendance: { lateAfterMinutes: 0 },
      overtime: {
        minimumMinutes: 30,
        rounding: { direction: "DOWN", intervalMinutes: 15 },
      },
    });
    const code = async (rows: Interval[]) =>
      ((await hr.ask(21, rows)) as { error?: { code: string } }).error?.code;
    // Fifteen hours before the shift: the morning after the day before.
    expect(await code([interval("05:00", "07:00")])).toBe("OT_AWAY_FROM_SHIFT");
    expect(await code([next("04:00", "07:00")])).toBe("OT_INSIDE_SHIFT");
    expect(await code([next("05:00", "05:20")])).toBe("OT_TOO_SHORT");
    expect(
      await code([{ ...next("05:00", "07:00"), endsNextDay: false }]),
    ).toBe("OT_INTERVALS_INVALID");
    expect(await code([interval("18:00", "20:00")])).toBeUndefined();
    expect(await code([next("05:00", "05:30")])).toBeUndefined();
  });
});

describe("overtime entries", () => {
  it("pays only approved time that was worked, whichever came first", async () => {
    const hr = await fixture();
    // Approved first, then worked one of the two hours.
    await hr.approved(21, [interval("18:00", "20:00")]);
    expect(await hr.entries()).toEqual([]);
    await hr.work("E001", at(21, 8), at(21, 19));
    // Worked first, approved afterwards.
    await hr.work("E001", at(22, 8), at(22, 20));
    expect(await hr.entries()).toHaveLength(1);
    await hr.approved(22, [interval("18:00", "20:00")]);
    expect(await hr.entries()).toMatchObject([
      {
        businessDate: dec(21),
        rateClass: "WORKDAY_OT",
        multiplierBasisPoints: 15_000,
        requestedMinutes: 120,
        actualMinutes: 60,
        payableMinutes: 60,
        status: "READY",
      },
      { businessDate: dec(22), payableMinutes: 120 },
    ]);
    // 21 December also had an hour nobody asked for: it is not payable.
    const report = await hr.all<{ rows: object[]; totals: object }>(
      timeReports.overtime,
      { ...range(21, 22), mismatchOnly: true },
    );
    expect(report).toMatchObject([
      {
        rows: [
          {
            date: dec(21),
            requestedMinutes: 120,
            actualMinutes: 60,
            payableMinutes: 60,
            mismatch: true,
            paid: false,
          },
        ],
      },
    ]);
  });

  it("applies the minimum, maximum and rounding", async () => {
    const hr = await fixture({
      attendance: { lateAfterMinutes: 0 },
      overtime: {
        minimumMinutes: 30,
        maximumOutsideShiftMinutes: 120,
        rounding: { direction: "DOWN", intervalMinutes: 30 },
      },
    });
    await hr.approved(21, [interval("17:00", "21:00")]);
    await hr.approved(22, [interval("17:00", "21:00")]);
    await hr.approved(23, [interval("17:00", "21:00")]);
    await hr.work("E001", at(21, 8), at(21, 17, 29));
    await hr.work("E001", at(22, 8), at(22, 18, 20));
    await hr.work("E001", at(23, 8), at(23, 20));
    expect(
      (await hr.entries()).map((entry) => [
        entry.businessDate,
        entry.payableMinutes,
      ]),
    ).toEqual([
      [dec(22), 60],
      [dec(23), 120],
    ]);
    // The short day still shows why it paid nothing.
    const [row] = await hr.all<{
      rows: { date: string; actualMinutes: number; payableMinutes: number }[];
    }>(timeReports.overtime, range(21));
    expect(row!.rows[0]).toMatchObject({
      actualMinutes: 29,
      payableMinutes: 0,
      mismatch: true,
    });
  });

  it("uses the legal rates for a day off and a public holiday by pay type", async () => {
    const hr = await fixture();
    await hr.payAs("E001", "MONTHLY");
    await hr.payAs("E002", "DAILY");
    await hr.world.t.run((ctx) =>
      ctx.db.insert("hrHolidays", {
        orgId: hr.world.orgA,
        warehouseId: hr.siteId,
        date: dec(22),
        name: "Company holiday",
        createdAt: 0,
        createdByUserId: hr.world.userA,
      }),
    );
    // Sunday the 20th is the weekly day off.
    for (const code of ["E001", "E002", "E003"]) {
      await hr.approved(20, [interval("08:00", "19:00")], code);
      vi.setSystemTime(at(19, 11));
    }
    await hr.approved(22, [interval("08:00", "12:00")], "E002");
    for (const code of ["E001", "E002", "E003"])
      await hr.work(code, at(20, 8), at(20, 19));
    await hr.work("E002", at(22, 8), at(22, 12));
    const of = async (code: string) =>
      ((await hr.entries()) as (Entry & { employeeId: string })[])
        .filter((entry) => entry.employeeId === hr.person(code).id)
        .map((entry) => [
          entry.rateClass,
          entry.multiplierBasisPoints,
          entry.unpaidDayMultiplierBasisPoints,
          entry.payableMinutes,
        ]);
    // Eleven hours less a one-hour break: eight at the day rate, two at 3×.
    // A weekly day off keeps the unpaid-day rate too, should the pay type
    // change later with a back-dated salary.
    expect(await of("E001")).toEqual([
      ["HOLIDAY_WORK", 10_000, 20_000, 480],
      ["HOLIDAY_OT", 30_000, undefined, 120],
    ]);
    expect(await of("E002")).toEqual([
      ["HOLIDAY_WORK", 20_000, 20_000, 480],
      ["HOLIDAY_OT", 30_000, undefined, 120],
      ["HOLIDAY_WORK", 10_000, undefined, 240],
    ]);
    // No salary on file yet: both possible rates are kept.
    expect(await of("E003")).toEqual([
      ["HOLIDAY_WORK", 10_000, 20_000, 480],
      ["HOLIDAY_OT", 30_000, undefined, 120],
    ]);
  });

  it("follows a later certification and drops entries of a cancelled request", async () => {
    const hr = await fixture();
    const id = await hr.approved(21, [interval("17:00", "20:00")]);
    saved(await hr.clockIn("E001", at(21, 8)));
    vi.setSystemTime(at(22, 12));
    expect(await hr.entries()).toEqual([]);
    saved(
      await hr.call(HR_USER, review.disposeDay, {
        requestId: hrRequestId(),
        employeeId: hr.person().id,
        businessDate: dec(21),
        expectedRevision: 1,
        disposition: "WORKED",
        end: { minute: 19 * 60, nextDay: false },
        reason: "Forgot to clock out",
      }),
    );
    expect(await hr.entries()).toMatchObject([{ payableMinutes: 120 }]);
    await hr.cancel(id);
    saved(await hr.confirmCancel(id));
    expect(await hr.entries()).toEqual([]);
  });

  it("never changes overtime a payroll run already paid", async () => {
    const hr = await fixture();
    const id = await hr.approved(21, [interval("17:00", "20:00")]);
    await hr.work("E001", at(21, 8), at(21, 20));
    const [entry] = await hr.entries();
    await hr.world.t.run((ctx) =>
      ctx.db.patch(entry!._id, { status: "CONSUMED" }),
    );
    await hr.cancel(id);
    const decided = await hr.confirmCancel(id);
    expect(decided).toMatchObject({
      written: false,
      error: { code: "OVERTIME_ALREADY_PAID" },
    });
    expect(await hr.entries()).toMatchObject([
      { status: "CONSUMED", payableMinutes: 180 },
    ]);
  });

  it("creates automatic overtime only when the rules turn it on", async () => {
    const off = await fixture({ attendance: { lateAfterMinutes: 0 } });
    await off.work("E001", at(21, 8), at(21, 19));
    expect(await off.entries()).toEqual([]);
    vi.setSystemTime(at(19, 10));
    const on = await fixture({
      attendance: { lateAfterMinutes: 0 },
      overtime: { automaticCalculation: true, afterShiftEndMinutes: 30 },
    });
    await on.work("E001", at(21, 7), at(21, 19));
    expect(await on.entries()).toMatchObject([
      { source: "AUTOMATIC", requestedMinutes: 0, payableMinutes: 90 },
    ]);
  });
});
