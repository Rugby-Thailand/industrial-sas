/** Balances that began before leave was on, or that ran on through a gap. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as leave from "../../../convex/hr/leave";
import * as leaveChecks from "../../../convex/hr/leaveChecks";
import * as leaveRules from "../../../convex/hr/leaveRules";
import * as leaveSettlements from "../../../convex/hr/leaveSettlements";
import * as leaveUsed from "../../../convex/hr/leaveUsed";
import * as policies from "../../../convex/hr/policies";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import {
  ledgerAddsUp,
  LEAVE_LAW,
  leaveWorld,
  setLeaveDay,
} from "../../fixtures/hr-leave";
import { PAY_SETTINGS } from "../../fixtures/hr-payroll";

const START = "2026-12-22";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  setLeaveDay(START);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const fixture = () =>
  leaveWorld({
    "hr/leave": leave,
    "hr/leaveChecks": leaveChecks,
    "hr/leaveRules": leaveRules,
    "hr/leaveSettlements": leaveSettlements,
    "hr/leaveUsed": leaveUsed,
    "hr/policies": policies,
  });
const LONG = { employmentStartDate: "2023-06-15" };

describe("balances typed before leave was on", () => {
  it("opens the year leave starts in, although the year before has a typed row", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    for (const [type, granted, used] of [
      ["SICK", 30, 2],
      ["PERSONAL", 3, 1],
    ] as const)
      saved(await f.typed(worker.id, type, START, granted, used));
    saved(await f.turnOn({ from: "2027-01-05" }));
    setLeaveDay("2027-01-05");
    expect((await f.own(worker.subject)).gate).toBeNull();
    expect(await f.balance(worker.subject, "PERSONAL")).toMatchObject({
      periodStart: "2027-01-01",
      available: 3,
      uncountedBefore: "2027-01-05",
    });
    saved(await f.ask(worker.subject, "2027-01-07", { type: "PERSONAL" }));
    saved(await f.ask(worker.subject, "2027-01-08", { type: "SICK" }));
    // The next year follows as well.
    setLeaveDay("2028-01-04");
    await f.renew(worker.subject);
    saved(await f.ask(worker.subject, "2028-01-06", { type: "PERSONAL" }));
    await ledgerAddsUp(f);
  });

  it("carries typed annual days into the year leave starts in, once", async () => {
    const f = await fixture();
    // The leave year turns on 1 January, between typing and the start.
    const worker = await f.staff("W001", { employmentStartDate: "2023-01-01" });
    saved(await f.typed(worker.id, "ANNUAL", START, 9, 2, { baseGrant: 9 }));
    saved(await f.turnOn({ from: "2027-01-05" }));
    setLeaveDay("2027-01-05");
    // Seven left, and nine a year stays nine a year.
    expect(await f.balance(worker.subject)).toMatchObject({ available: 16 });
    // HR sees the seven, and may say how many there really were.
    expect((await f.person(worker.id))?.brought).toBe(7);
    saved(await f.ask(worker.subject, "2027-01-07"));
    expect(await f.balance(worker.subject)).toMatchObject({ available: 15 });
    expect((await f.person(worker.id))?.brought).toBe(7);
    saved(await f.count(worker.id, { ANNUAL: 1 }, { brought: 5 }));
    expect(await f.balance(worker.subject)).toMatchObject({
      available: 12,
      uncountedBefore: null,
    });
    const rows = await f.rows("hrLeaveAccounts");
    expect(rows.map((row) => [row.periodStart, row.granted])).toEqual([
      ["2026-01-01", 2],
      ["2027-01-01", 14],
    ]);
    await ledgerAddsUp(f);
  });

  it("says a balance typed weeks before the start is not complete, and lets HR finish it", async () => {
    setLeaveDay("2026-10-01");
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.typed(worker.id, "ANNUAL", "2026-10-01", 6, 1));
    saved(await f.typed(worker.id, "PERSONAL", "2026-10-01", 3, 0));
    saved(await f.typed(worker.id, "SICK", "2026-10-01", 30, 4));
    saved(await f.turnOn({ from: START }));
    setLeaveDay(START);
    expect(await f.balance(worker.subject)).toMatchObject({
      available: 5,
      uncountedBefore: START,
    });
    expect(await f.person(worker.id)).toMatchObject({
      ANNUAL: { value: null, typed: 1, most: 6 },
      SICK: { value: null, typed: 4 },
      PERSONAL: { value: null, typed: 0, most: 3 },
    });
    const first = saved(await f.ask(worker.subject, "2026-12-24"));
    await f.approve(first.documentId);
    expect(await f.count(worker.id, { ANNUAL: 5.5 })).toMatchObject({
      error: { code: "LEAVE_USED_OVER", reason: "Employee W001: 5" },
    });
    // Three in all before the start, one of them typed already.
    saved(await f.count(worker.id, { ANNUAL: 3, SICK: 6 }));
    expect(await f.balance(worker.subject)).toMatchObject({
      granted: 6,
      used: 4,
      available: 2,
      uncountedBefore: null,
    });
    expect(await f.balance(worker.subject, "SICK")).toMatchObject({
      used: 6,
      paidUsed: 6,
    });
    saved(await f.count(worker.id, { ANNUAL: 0 }));
    expect(await f.balance(worker.subject)).toMatchObject({ used: 1 });
    await ledgerAddsUp(f);
  });

  it("leaves a balance alone that was typed on the last day before the start", async () => {
    setLeaveDay("2026-12-21");
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.typed(worker.id, "ANNUAL", "2026-12-21", 6, 1));
    saved(await f.turnOn({ from: START }));
    setLeaveDay(START);
    expect(await f.balance(worker.subject)).toMatchObject({
      uncountedBefore: null,
    });
    expect((await f.person(worker.id))?.ANNUAL).toEqual({ value: 1, most: 6 });
    saved(await f.count(worker.id, { ANNUAL: 2 }));
    expect(await f.balance(worker.subject)).toMatchObject({ available: 4 });
    await ledgerAddsUp(f);
  });

  it("does not wait forever for days booked in the old system", async () => {
    setLeaveDay("2026-12-01");
    const f = await fixture();
    const worker = await f.staff("W001", { employmentStartDate: "2023-01-01" });
    const booked = { reserved: 2, paidReserved: 2 };
    saved(await f.typed(worker.id, "ANNUAL", "2026-12-01", 6, 1, booked));
    saved(await f.turnOn({ from: START }));
    setLeaveDay("2027-01-04");
    await f.renew(worker.subject);
    // Six of this year and three of the last: the booked two are gone.
    expect(await f.balance(worker.subject)).toMatchObject({
      available: 9,
      uncountedBefore: START,
    });
    // HR counts the booked days with the others, not a second time.
    expect((await f.person(worker.id))?.ANNUAL).toMatchObject({ typed: 3 });
    saved(await f.count(worker.id, { ANNUAL: 4 }));
    expect(await f.balance(worker.subject)).toMatchObject({ available: 8 });
    await ledgerAddsUp(f);
  });
});

describe("somebody who left and came back", () => {
  const BACK = {
    ...LONG,
    employmentIntervals: [
      { startDate: "2023-06-15", endDate: "2027-01-31" },
      { startDate: "2029-08-01" },
    ],
  };
  it("gets no annual days for years without work, before a row exists or after", async () => {
    const f = await fixture();
    const untouched = await f.staff("W001", BACK);
    const before = await f.staff("W002", LONG);
    saved(await f.turnOn());
    const asked = saved(await f.ask(before.subject, "2026-12-24"));
    await f.approve(asked.documentId);
    await f.hr.world.t.run((ctx) => ctx.db.patch(before.id, BACK));
    setLeaveDay("2029-08-06");
    expect(await f.balance(untouched.subject)).toMatchObject({
      periodStart: "2029-06-15",
      available: 12,
    });
    await f.renew(before.subject);
    expect(await f.balance(before.subject)).toMatchObject({ available: 11 });
    await ledgerAddsUp(f);
  });

  it("keeps what was left when the person went, also in years opened later", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.turnOn());
    const request = saved(await f.ask(worker.subject, "2026-12-24"));
    await f.approve(request.documentId);
    // Next year was opened ahead before the person left.
    await f.renew(worker.subject, "2027-06-16");
    await f.hr.world.t.run((ctx) => ctx.db.patch(worker.id, BACK));
    setLeaveDay("2029-08-06");
    await f.renew(worker.subject);
    // Five of six left in 2027, and six for the year of the return.
    expect(await f.balance(worker.subject)).toMatchObject({ available: 11 });
    await ledgerAddsUp(f);
  });

  it("gives a year that was partly worked in full", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", {
      ...LONG,
      employmentIntervals: [
        { startDate: "2023-06-15", endDate: "2026-06-15" },
        { startDate: "2027-06-14" },
      ],
    });
    saved(await f.turnOn());
    setLeaveDay("2027-06-14");
    // One day of work at the very start and one at the end of the year.
    expect(await f.balance(worker.subject)).toMatchObject({ available: 6 });
  });
});

describe("years that follow", () => {
  it("still say so when nobody counted the first one", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.turnOn());
    const first = saved(await f.ask(worker.subject, "2026-12-24"));
    await f.approve(first.documentId);
    setLeaveDay("2027-06-16");
    await f.renew(worker.subject);
    expect(await f.balance(worker.subject)).toMatchObject({
      periodStart: "2027-06-15",
      available: 11,
      uncountedBefore: START,
    });
    saved(await f.count(worker.id, { ANNUAL: 2 }));
    expect(await f.balance(worker.subject)).toMatchObject({
      available: 9,
      uncountedBefore: null,
    });
    await ledgerAddsUp(f);
  });

  it("take the days used before from the first year of personal leave", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.turnOn());
    saved(await f.ask(worker.subject, "2026-12-24", { type: "PERSONAL" }));
    await f.renew(worker.subject, "2027-01-06");
    saved(
      await f.ask(worker.subject, "2027-01-04", {
        type: "PERSONAL",
        to: "2027-01-06",
      }),
    );
    // January is used up, which says nothing about December.
    expect((await f.person(worker.id))?.PERSONAL?.most).toBe(2);
    expect(await f.count(worker.id, { PERSONAL: 2.5 })).toMatchObject({
      error: { code: "LEAVE_USED_OVER" },
    });
    saved(await f.count(worker.id, { PERSONAL: 1 }));
    await ledgerAddsUp(f);
  });

  it("get higher days that began while nobody asked for leave", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.turnOn());
    const first = saved(await f.ask(worker.subject, "2026-12-24"));
    await f.approve(first.documentId);
    setLeaveDay("2027-02-01");
    saved(
      await f.turnOn({
        from: "2027-02-01",
        days: { ...LEAVE_LAW, annualDays: 10 },
      }),
    );
    // The person comes back to the app two leave years later.
    setLeaveDay("2028-07-03");
    await f.renew(worker.subject);
    expect(await f.balance(worker.subject)).toMatchObject({ available: 29 });
    await ledgerAddsUp(f);
  });

  it("keep the days of a year that was opened ahead and then skipped", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.turnOn());
    saved(await f.ask(worker.subject, "2026-12-24", { type: "PERSONAL" }));
    await f.renew(worker.subject, "2027-06-16");
    setLeaveDay("2028-07-03");
    await f.renew(worker.subject);
    expect(await f.balance(worker.subject)).toMatchObject({ available: 18 });
    await ledgerAddsUp(f);
  });
});

describe("moving the first day", () => {
  it("does not take days counted for another date off the new year", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", LONG);
    saved(await f.turnOn());
    saved(await f.count(worker.id, { PERSONAL: 2 }, { brought: 3 }));
    saved(await f.turnOn({ from: "2027-01-04" }));
    setLeaveDay("2027-01-04");
    expect(await f.balance(worker.subject, "PERSONAL")).toMatchObject({
      available: 3,
      used: 0,
      uncountedBefore: "2027-01-04",
    });
    expect((await f.person(worker.id))?.PERSONAL).toEqual({
      value: null,
      most: 3,
    });
    // Days from earlier years are still there on a later first day.
    expect(await f.balance(worker.subject)).toMatchObject({ available: 9 });
    saved(await f.count(worker.id, { PERSONAL: 1 }));
    saved(await f.ask(worker.subject, "2027-01-06", { type: "PERSONAL" }));
    expect(await f.balance(worker.subject, "PERSONAL")).toMatchObject({
      available: 1,
      used: 1,
      reserved: 1,
    });
    await ledgerAddsUp(f);
  });
});

describe("two annual years typed by hand", () => {
  it.each([
    // The second year without the days of the first: they come on top.
    ["apart", 6, 6, 14],
    // Four of the ten are already days of the first year.
    ["together", 10, 6, 14],
    // Nobody can tell, so the person gets them.
    ["unknown", 10, undefined, 14],
  ])(
    "settle by themselves when annual days go up (%s)",
    async (_name, granted, baseGrant, expected) => {
      const f = await fixture();
      const worker = await f.staff("W001", {
        employmentStartDate: "2023-01-01",
      });
      setLeaveDay("2027-03-01");
      saved(await f.typed(worker.id, "ANNUAL", "2026-12-31", 6, 2));
      saved(
        await f.typed(worker.id, "ANNUAL", "2027-03-01", granted, 0, {
          ...(baseGrant === undefined ? {} : { baseGrant }),
        }),
      );
      saved(await f.turnOn({ from: "2027-03-01" }));
      setLeaveDay("2027-04-01");
      saved(
        await f.turnOn({
          from: "2027-04-01",
          days: { ...LEAVE_LAW, annualDays: 10 },
        }),
      );
      await f.renew(worker.subject);
      expect((await f.own(worker.subject)).gate).toBeNull();
      expect(await f.balance(worker.subject)).toMatchObject({
        available: expected,
      });
      // A second pass gives nothing more.
      await f.renew(worker.subject);
      saved(await f.ask(worker.subject, "2027-04-05"));
      expect(await f.balance(worker.subject)).toMatchObject({
        available: expected - 1,
      });
      await ledgerAddsUp(f);
    },
  );
});

describe("somebody who left", () => {
  it("has annual days to pay out without ever having asked for leave", async () => {
    const f = await fixture();
    const approver = await f.hr.member("approver", "ORG_ADMIN");
    const id = await f.hr.employee("W001", LONG);
    saved(await f.turnOn());
    const { orgA: orgId, userA } = f.hr.world;
    const who = {
      orgId,
      version: 1,
      createdAt: 0,
      createdByUserId: userA,
      updatedAt: 0,
      updatedByUserId: userA,
    };
    setLeaveDay("2027-01-20");
    await f.hr.world.t.run(async (ctx) => {
      await ctx.db.patch(id, {
        status: "INACTIVE",
        employmentEndDate: "2027-01-15",
        separation: {
          type: "RESIGNATION",
          lastWorkingDate: "2027-01-15",
          reason: "Moved away",
        },
      });
      await ctx.db.insert("hrSalaries", {
        ...who,
        employeeId: id,
        effectiveDate: "2024-01-01",
        payType: "MONTHLY",
        amountSatang: 3_000_000,
        reason: "Hired",
      } as never);
      await ctx.db.insert("hrPayrollSettings", {
        ...PAY_SETTINGS,
        ...who,
      } as never);
    });
    const shown = await f.hr.look(HR_USER, leaveSettlements.preview, {
      employeeId: id,
    });
    expect(shown).toMatchObject({ remainingDays: 6, reservedDays: 0 });
    // Looking writes nothing.
    expect(await f.rows("hrLeaveAccounts")).toEqual([]);
    const propose = (days: number) =>
      f.hr.call(HR_USER, leaveSettlements.propose, {
        requestId: hrRequestId(),
        employeeId: id,
        days,
        payMonth: "2027-01",
      });
    expect(await propose(7)).toMatchObject({
      error: { code: "LEAVE_INSUFFICIENT" },
    });
    expect(await f.rows("hrLeaveAccounts")).toEqual([]);
    const { documentId } = saved(await propose(6));
    saved(
      await f.hr.call(approver.subject, leaveSettlements.approve, {
        requestId: hrRequestId(),
        settlementId: documentId as Id<"hrLeaveSettlements">,
        expectedVersion: 1,
      }),
    );
    expect(await f.rows("hrLeaveAccounts")).toMatchObject([
      { type: "ANNUAL", granted: 6, used: 6, paidUsed: 6 },
    ]);
    await ledgerAddsUp(f);
  });
});

it("checks the first 500 people of a larger company and says so", async () => {
  const f = await fixture();
  for (let index = 0; index < 501; index += 1)
    await f.hr.employee(`P${String(index).padStart(3, "0")}`, {
      schedule: undefined,
    });
  saved(await f.turnOn());
  expect(
    ready(await f.hr.call(HR_USER, leaveChecks.current, {})),
  ).toMatchObject({ people: 500, complete: false, week: { count: 500 } });
});
