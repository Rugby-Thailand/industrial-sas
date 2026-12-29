import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as inbox from "../../../convex/hr/inbox";
import * as announcements from "../../../convex/hr/announcements";
import * as leave from "../../../convex/hr/leave";
import * as leaveRules from "../../../convex/hr/leaveRules";
import * as leaveUsed from "../../../convex/hr/leaveUsed";
import * as newsSwitch from "../../../convex/hr/newsSwitch";
import * as startList from "../../../convex/hr/startList";
import * as timeReports from "../../../convex/hr/timeReports";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";

/** Tuesday; the fixture's people work Monday to Friday. */
const START = "2026-12-22";
const at = (date: string) => vi.setSystemTime(Date.parse(`${date}T03:00:00Z`));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(START);
});
afterEach(() => vi.useRealTimers());

const LAW = {
  annualDays: 6,
  firstYearAnnualDays: 0,
  sickPaidDays: 30,
  personalDays: 3,
  maternityDays: 120,
  maternityPaidDays: 60,
  spouseDays: 15,
  newbornCareDays: 15,
  newbornCarePayPercent: 50,
  militaryPaidDays: 60,
};

async function fixture() {
  const hr = await hrWorld({
    "hr/announcements": announcements,
    "hr/inbox": inbox,
    "hr/leave": leave,
    "hr/leaveRules": leaveRules,
    "hr/leaveUsed": leaveUsed,
    "hr/newsSwitch": newsSwitch,
    "hr/startList": startList,
    "hr/timeReports": timeReports,
  });
  const staff = async (code: string, fields: object = {}) => {
    const person = await hr.member(code.toLowerCase());
    const id = await hr.employee(code, { userId: person.userId, ...fields });
    return { ...person, id };
  };
  const rules = async () =>
    ready(await hr.call(HR_USER, leaveRules.current, {}));
  const turnOn = async (fields: object = {}, requestId = hrRequestId()) => {
    const now = await rules();
    return await hr.call(HR_USER, leaveRules.save, {
      requestId,
      expectedVersion: now.version,
      from: START,
      days: LAW,
      ...fields,
    });
  };
  const own = async (subject: string) =>
    ready(await hr.call(subject, leave.self, {}));
  const balance = async (subject: string, type = "ANNUAL") =>
    (await own(subject)).accounts.find(
      (account: { type: string }) => account.type === type,
    )!;
  const ask = async (subject: string, from: string, fields: object = {}) => {
    const args = {
      type: "ANNUAL" as const,
      from,
      to: from,
      reason: "Family matter",
      ...fields,
    };
    const shown = await hr.call(subject, leave.preview, args);
    return await hr.call(subject, leave.submit, {
      requestId: hrRequestId(),
      ...args,
      expectedPreviewHash: ("previewHash" in shown && shown.previewHash) || "x",
    });
  };
  const approve = async (id: string) =>
    saved(
      await hr.call(HR_USER, leave.decide, {
        requestId: hrRequestId(),
        leaveRequestId: id as Id<"hrLeaveRequests">,
        expectedVersion: 1,
        decision: "APPROVE" as const,
      }),
    );
  const people = async (args: object = {}) =>
    ready(await hr.call(HR_USER, leaveUsed.people, { pageSize: 50, ...args }));
  const count = async (
    id: Id<"hrEmployees">,
    used: object,
    fields: object = {},
  ) => {
    const row = (await people()).page.find(
      (person: { id: string }) => person.id === id,
    );
    return await hr.call(HR_USER, leaveUsed.save, {
      requestId: hrRequestId(),
      rows: [
        { employeeId: id, expectedVersion: row?.version ?? 0, used, ...fields },
      ],
    });
  };
  const rows = <Name extends "hrLeaveAccounts" | "hrLeaveLedger">(
    table: Name,
  ) => hr.world.t.run((ctx) => ctx.db.query(table).collect());
  return {
    hr,
    staff,
    rules,
    turnOn,
    own,
    balance,
    ask,
    approve,
    people,
    count,
    rows,
  };
}
/** The ledger must add up to every account, whatever wrote to it. */
async function addsUp(f: Awaited<ReturnType<typeof fixture>>) {
  const ledger = await f.rows("hrLeaveLedger");
  for (const account of await f.rows("hrLeaveAccounts")) {
    const own = ledger.filter((entry) => entry.accountId === account._id);
    const sum = (field: "grantedDelta" | "usedDelta" | "reservedDelta") =>
      own.reduce((total, entry) => total + entry[field], 0);
    expect([
      sum("grantedDelta"),
      sum("usedDelta"),
      sum("reservedDelta"),
    ]).toEqual([account.granted, account.used, account.reserved]);
    expect(account.granted - account.used - account.reserved).toBeGreaterThan(
      -1,
    );
  }
}

describe("switching leave on", () => {
  it("works the same day for 160 people without a balance typed for anybody", async () => {
    const f = await fixture();
    const worker = await f.staff("W001");
    for (let index = 0; index < 160; index += 1)
      await f.hr.employee(`P${String(index).padStart(3, "0")}`);
    expect((await f.own(worker.subject)).gate).toBe("POLICY_NOT_ACTIVE");
    expect(await f.rules()).toMatchObject({ start: null, days: LAW });
    saved(await f.turnOn());
    // Nothing is written about people.
    expect(await f.rows("hrLeaveAccounts")).toEqual([]);
    const own = await f.own(worker.subject);
    expect(own.gate).toBeNull();
    expect(
      Object.fromEntries(
        own.accounts.map((row: { type: string; available: number }) => [
          row.type,
          row.available,
        ]),
      ),
    ).toEqual({ ANNUAL: 6, SICK: 30, PERSONAL: 3, MILITARY: 60 });

    const request = saved(await f.ask(worker.subject, "2026-12-24"));
    await f.approve(request.documentId);
    expect(await f.balance(worker.subject)).toMatchObject({
      used: 1,
      available: 5,
    });
    await addsUp(f);
    // The table reaches everybody, a page at a time.
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 5; page += 1) {
      let answer = await f.people(cursor ? { cursor } : {});
      while (answer.status === "scanning")
        answer = await f.people({
          ...(cursor ? { cursor } : {}),
          scanCursor: answer.scanCursor,
        });
      for (const person of answer.page) seen.add(person.id);
      if (answer.isDone) break;
      cursor = answer.continueCursor;
    }
    expect(seen.size).toBe(161);
  });

  it("can be sent twice, by a retry or a second tap, and stays one rule", async () => {
    const f = await fixture();
    const requestId = hrRequestId();
    const first = saved(await f.turnOn({}, requestId));
    expect(
      saved(await f.turnOn({ expectedVersion: 0 }, requestId)),
    ).toMatchObject({ replayed: true, documentId: first.documentId });
    expect(saved(await f.turnOn({ expectedVersion: 0 }))).toMatchObject({
      documentId: first.documentId,
    });
    expect(
      await f.hr.world.t.run((ctx) =>
        ctx.db.query("hrPolicyVersions").collect(),
      ),
    ).toHaveLength(1);
    // Two people with different numbers: the second one sees the first.
    expect(
      await f.turnOn({ expectedVersion: 0, days: { ...LAW, annualDays: 9 } }),
    ).toMatchObject({ written: false, error: { code: "POLICY_STALE" } });
  });

  it("lets a slip be put right until somebody used the rules, then only upwards", async () => {
    const f = await fixture();
    const worker = await f.staff("W001");
    saved(await f.turnOn({ days: { ...LAW, annualDays: 60 } }));
    expect(await f.balance(worker.subject)).toMatchObject({ available: 60 });
    saved(await f.turnOn({ days: { ...LAW, annualDays: 6 } }));
    expect(await f.balance(worker.subject)).toMatchObject({ available: 6 });
    expect(await f.turnOn({ days: { ...LAW, annualDays: 5 } })).toMatchObject({
      error: { code: "POLICY_INVALID", field: "annualDays" },
    });

    saved(await f.ask(worker.subject, "2026-12-24"));
    saved(await f.turnOn({ days: { ...LAW, annualDays: 10 } }));
    expect(await f.turnOn({ days: { ...LAW, annualDays: 8 } })).toMatchObject({
      error: { code: "LEAVE_RULE_LOWER" },
    });
    // The year is open already, so the person's form lifts it by itself.
    expect((await f.own(worker.subject)).gate).toBe("OPENING_BALANCE_REQUIRED");
    saved(
      await f.hr.call(worker.subject, leave.renewEntitlements, {
        requestId: hrRequestId(),
      }),
    );
    expect(await f.balance(worker.subject)).toMatchObject({
      available: 9,
      reserved: 1,
    });
    await addsUp(f);
  });

  it("starts on a later day, and not before today", async () => {
    const f = await fixture();
    const worker = await f.staff("W001");
    expect(await f.turnOn({ from: "2026-12-21" })).toMatchObject({
      error: { code: "POLICY_EFFECTIVE_DATE_INVALID" },
    });
    saved(await f.turnOn({ from: "2027-01-01" }));
    expect((await f.own(worker.subject)).gate).toBe("POLICY_NOT_ACTIVE");
    at("2027-01-01");
    expect((await f.own(worker.subject)).gate).toBeNull();
  });

  it("is for whoever keeps the rules of the whole company", async () => {
    const f = await fixture();
    const lead = await f.hr.member("lead", "HR_SUPERVISOR");
    const { version } = await f.rules();
    const args = {
      requestId: hrRequestId(),
      expectedVersion: version,
      from: START,
      days: LAW,
    };
    await expect(
      f.hr.call(lead.subject, leaveRules.save, args),
    ).rejects.toThrow("DENIED");
    await expect(
      f.hr.call(lead.subject, leaveUsed.people, { pageSize: 50 }),
    ).rejects.toThrow("DENIED");
    await expect(
      f.hr.call(lead.subject, newsSwitch.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        on: true,
        audience: "ORGANIZATION",
        confirm: false,
      }),
    ).rejects.toThrow("DENIED");
    await expect(
      f.hr.call(lead.subject, startList.current, { today: START }),
    ).rejects.toThrow("DENIED");
    await f.hr.world.t.run(async (ctx) => {
      const [membership] = (await ctx.db.query("memberships").collect()).filter(
        (row) => row.userId === f.hr.world.userA,
      );
      await ctx.db.patch(membership!._id, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
    });
    expect(await f.hr.call(HR_USER, leaveRules.save, args)).toMatchObject({
      error: { code: "POLICY_ORG_SCOPE_REQUIRED" },
    });
  });
});

describe("balances from the start date", () => {
  it("gives a person who started mid-year their own year, and annual leave after one year", async () => {
    const f = await fixture();
    const settled = await f.staff("OLD", { employmentStartDate: "2023-06-15" });
    const recent = await f.staff("NEW", { employmentStartDate: "2026-06-15" });
    saved(await f.turnOn());
    expect(await f.balance(settled.subject)).toMatchObject({
      periodStart: "2026-06-15",
      periodEnd: "2027-06-14",
      available: 6,
      uncountedBefore: START,
    });
    // No annual days in the first year, so none of them can be uncounted.
    expect(await f.balance(recent.subject)).toMatchObject({
      periodStart: "2026-06-15",
      available: 0,
      uncountedBefore: null,
    });
    expect((await f.people()).page).toMatchObject([
      {
        name: "Employee NEW",
        ANNUAL: null,
        PERSONAL: { value: null, most: 3 },
      },
      { name: "Employee OLD", ANNUAL: { value: null, most: 6 } },
    ]);
    expect(await f.ask(recent.subject, "2026-12-24")).toMatchObject({
      error: { code: "LEAVE_INSUFFICIENT_BALANCE" },
    });
    at("2027-06-15");
    expect(await f.balance(recent.subject)).toMatchObject({
      periodStart: "2027-06-15",
      available: 6,
    });
  });

  it("covers somebody added later, with nothing left to count", async () => {
    const f = await fixture();
    saved(await f.turnOn());
    at("2027-02-01");
    const later = await f.staff("LATE", { employmentStartDate: "2027-02-01" });
    const own = await f.own(later.subject);
    expect(own.gate).toBeNull();
    expect(
      own.accounts.map(
        (row: { uncountedBefore: unknown }) => row.uncountedBefore,
      ),
    ).toEqual([null, null, null, null]);
    saved(await f.ask(later.subject, "2027-02-03", { type: "PERSONAL" }));
    expect((await f.people()).page).toEqual([]);
  });

  it("carries unused annual days on when nobody asked for leave for two years", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", { employmentStartDate: "2023-06-15" });
    saved(await f.turnOn());
    at("2028-07-03");
    expect(await f.balance(worker.subject)).toMatchObject({ available: 18 });
    saved(await f.ask(worker.subject, "2028-07-05"));
    expect(await f.balance(worker.subject)).toMatchObject({
      available: 17,
      uncountedBefore: null,
    });
    await addsUp(f);

    // Later years follow the ledger, also when some of them were skipped.
    const [request] = await f.hr.world.t.run((ctx) =>
      ctx.db.query("hrLeaveRequests").collect(),
    );
    await f.approve(request!._id);
    at("2030-07-01");
    expect((await f.own(worker.subject)).gate).toBe("OPENING_BALANCE_REQUIRED");
    saved(
      await f.hr.call(worker.subject, leave.renewEntitlements, {
        requestId: hrRequestId(),
      }),
    );
    expect(await f.balance(worker.subject)).toMatchObject({ available: 29 });
    await addsUp(f);
  });
});

describe("days used before the app counted", () => {
  it("says a balance is not counted until HR has looked, and 0 is an answer", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", { employmentStartDate: "2023-06-15" });
    saved(await f.turnOn());
    expect((await f.people()).page).toMatchObject([
      {
        name: "Employee W001",
        ANNUAL: { value: null, most: 6 },
        SICK: { value: null },
        PERSONAL: { value: null, most: 3 },
      },
    ]);
    saved(await f.count(worker.id, { ANNUAL: 2.5, SICK: 0 }));
    expect(await f.balance(worker.subject)).toMatchObject({
      available: 3.5,
      used: 2.5,
      uncountedBefore: null,
    });
    expect(await f.balance(worker.subject, "SICK")).toMatchObject({
      uncountedBefore: null,
    });
    expect(await f.balance(worker.subject, "PERSONAL")).toMatchObject({
      available: 3,
      uncountedBefore: START,
    });
    // Only half days, never more than the year has, and never over a colleague.
    expect(await f.count(worker.id, { ANNUAL: 7 })).toMatchObject({
      error: { code: "LEAVE_USED_OVER", reason: "Employee W001: 6" },
    });
    expect(await f.count(worker.id, { ANNUAL: 1.3 })).toMatchObject({
      error: { code: "LEAVE_USED_INVALID" },
    });
    expect(
      await f.hr.call(HR_USER, leaveUsed.save, {
        requestId: hrRequestId(),
        rows: [
          { employeeId: worker.id, expectedVersion: 0, used: { SICK: 1 } },
        ],
      }),
    ).toMatchObject({ error: { code: "LEAVE_USED_STALE" } });
    expect((await f.people({ search: "nobody" })).page).toEqual([]);
  });

  it("says it of the year the leave is in, to the person and to who decides", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", { employmentStartDate: "2023-06-15" });
    saved(await f.turnOn());
    const shown = async (from: string) =>
      ready(
        await f.hr.call(worker.subject, leave.preview, {
          type: "PERSONAL" as const,
          from,
          to: from,
          reason: "Family matter",
        }),
      ).left;
    const waiting = async () =>
      ready(
        (await f.hr.call(HR_USER, inbox.page, {
          today: START,
          pageSize: 20,
        })) as { ok: true; page: object[] },
      ).page.map((item: object) => ({
        left: "left" in item && item.left,
        uncountedBefore: "uncountedBefore" in item && item.uncountedBefore,
      }));
    // Personal leave counts by calendar year, so January is a clean year.
    expect(await shown("2026-12-24")).toMatchObject({ uncountedBefore: START });
    expect(await shown("2027-01-06")).toMatchObject({ uncountedBefore: null });
    saved(await f.ask(worker.subject, "2026-12-24", { type: "PERSONAL" }));
    // The year is open now, so the form opens the next one before it asks.
    saved(
      await f.hr.call(worker.subject, leave.renewEntitlements, {
        requestId: hrRequestId(),
        asOf: "2027-01-06",
      }),
    );
    saved(await f.ask(worker.subject, "2027-01-06", { type: "PERSONAL" }));
    expect(await waiting()).toEqual([
      { left: 2, uncountedBefore: START },
      { left: 2, uncountedBefore: null },
    ]);
    saved(await f.count(worker.id, { PERSONAL: 1 }));
    expect(await waiting()).toEqual([
      { left: 1, uncountedBefore: null },
      { left: 2, uncountedBefore: null },
    ]);
  });

  it("never takes back days somebody already asked for or took", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", { employmentStartDate: "2023-06-15" });
    saved(await f.turnOn());
    const first = saved(
      await f.ask(worker.subject, "2026-12-24", { to: "2026-12-25" }),
    );
    await f.approve(first.documentId);
    saved(await f.ask(worker.subject, "2026-12-29"));
    // Six a year, two taken and one asked for: three may have been used before.
    expect((await f.people()).page[0]?.ANNUAL).toEqual({
      value: null,
      most: 3,
    });
    expect(await f.count(worker.id, { ANNUAL: 4 })).toMatchObject({
      error: { code: "LEAVE_USED_OVER" },
    });
    saved(await f.count(worker.id, { ANNUAL: 3 }));
    expect(await f.balance(worker.subject)).toMatchObject({
      granted: 6,
      used: 5,
      reserved: 1,
      available: 0,
    });
    saved(await f.count(worker.id, { ANNUAL: 1 }, { brought: 2 }));
    expect(await f.balance(worker.subject)).toMatchObject({
      granted: 8,
      used: 3,
      available: 4,
    });
    await addsUp(f);
  });

  it("follows the days into the next year when HR counts late", async () => {
    const f = await fixture();
    const worker = await f.staff("W001", { employmentStartDate: "2023-06-15" });
    saved(await f.turnOn());
    at("2027-07-05");
    saved(await f.ask(worker.subject, "2027-07-07"));
    expect(await f.balance(worker.subject)).toMatchObject({
      granted: 12,
      available: 11,
      uncountedBefore: START,
    });
    saved(await f.count(worker.id, { ANNUAL: 4 }));
    expect(await f.balance(worker.subject)).toMatchObject({
      granted: 8,
      reserved: 1,
      available: 7,
      uncountedBefore: null,
    });
    await addsUp(f);
  });

  it("saves all of a page or nothing of it", async () => {
    const f = await fixture();
    const [a, b] = [await f.hr.employee("A1"), await f.hr.employee("B1")];
    saved(await f.turnOn({ from: "2026-12-23" }));
    const row = (employeeId: Id<"hrEmployees">, PERSONAL: number) => ({
      employeeId,
      expectedVersion: 0,
      used: { PERSONAL },
    });
    expect(
      await f.hr.call(HR_USER, leaveUsed.save, {
        requestId: hrRequestId(),
        rows: [row(a, 1), row(b, 9)],
      }),
    ).toMatchObject({ error: { code: "LEAVE_USED_OVER" } });
    expect((await f.people()).page).toMatchObject([
      { PERSONAL: { value: null } },
      { PERSONAL: { value: null } },
    ]);
  });
});

describe("News", () => {
  const save = (f: Awaited<ReturnType<typeof fixture>>, fields: object) =>
    f.hr.call(HR_USER, newsSwitch.current, {}).then(async (now) =>
      f.hr.call(HR_USER, newsSwitch.save, {
        requestId: hrRequestId(),
        expectedVersion: ready(now).version,
        on: true,
        audience: "ORGANIZATION" as const,
        confirm: false,
        ...fields,
      }),
    );
  it("goes on and off by itself, without a number about leave", async () => {
    const f = await fixture();
    const worker = await f.staff("W001");
    const gate = async () =>
      ready(await f.hr.call(worker.subject, announcements.self, {})).gate;
    const audience = async () =>
      ready(
        await f.hr.call(HR_USER, announcements.audience, { warehouseIds: [] }),
      );
    expect(await gate()).toBe("POLICY_NOT_ACTIVE");
    saved(await save(f, { confirm: true }));
    expect(await gate()).toBeNull();
    expect(await audience()).toMatchObject({
      policy: { confirmation: true },
      everyone: { people: 1 },
    });
    saved(await save(f, { audience: "SITE" }));
    expect(await audience()).toMatchObject({
      policy: { confirmation: false },
      everyone: null,
    });
    saved(await save(f, { on: false }));
    expect(await gate()).toBe("POLICY_NOT_ACTIVE");
    saved(await save(f, {}));
    expect(await gate()).toBeNull();
    expect((await f.rules()).start).toBeNull();
  });
});

describe("the start list", () => {
  it("names what is missing and is empty once everything is there", async () => {
    const f = await fixture();
    const list = async () =>
      ready(await f.hr.call(HR_USER, startList.current, { today: START }));
    expect(await list()).toMatchObject({
      people: true,
      clock: { name: expect.any(String) },
      shifts: { name: expect.any(String) },
      holidays: { year: "2026" },
      leave: true,
    });
    const id = await f.hr.employee("W001", { schedule: undefined });
    expect(await list()).toMatchObject({
      people: false,
      shifts: { name: expect.any(String) },
    });
    const { orgA: orgId, userA, warehouses } = f.hr.world;
    const warehouseId = warehouses.alphaA;
    await f.hr.world.t.run(async (ctx) => {
      const who = {
        createdAt: 0,
        createdByUserId: userA,
        updatedAt: 0,
        updatedByUserId: userA,
      };
      await ctx.db.insert("hrClockSettings", {
        orgId,
        warehouseId,
        placeRequired: false,
        selfie: "OFF",
        version: 1,
        ...who,
      } as never);
      await ctx.db.patch(id, {
        schedule: {
          workDays: [1],
          startTime: "08:00",
          endTime: "17:00",
          endsNextDay: false,
          breakMinutes: 60,
        },
      });
      for (let month = 1; month <= 13; month += 1)
        await ctx.db.insert("hrHolidays", {
          orgId,
          warehouseId,
          date: `2026-${String(Math.min(month, 12)).padStart(2, "0")}-${month === 13 ? "02" : "01"}`,
          name: "Holiday",
          createdAt: 0,
          createdByUserId: userA,
        });
    });
    // In December the holidays of next year are due as well.
    expect(await list()).toMatchObject({
      clock: null,
      shifts: null,
      holidays: { year: "2027" },
    });
    expect(
      await f.hr.call(HR_USER, startList.current, { today: "2026-11-30" }),
    ).toMatchObject({ holidays: null });
    saved(await f.turnOn());
    expect((await list()).leave).toBe(false);
  });

  it("shows only the steps a person may do", async () => {
    const f = await fixture();
    const officer = await f.hr.member("officer", "HR_OFFICER");
    expect(
      await f.hr.call(officer.subject, startList.current, { today: START }),
    ).toMatchObject({ people: true, clock: null, leave: false });
  });
});
