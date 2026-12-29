/** A company that switches leave on, for tests of what people then have. */
import { expect, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as leave from "../../convex/hr/leave";
import * as leaveRules from "../../convex/hr/leaveRules";
import * as leaveUsed from "../../convex/hr/leaveUsed";
import * as policies from "../../convex/hr/policies";
import { HR_USER, hrRequestId, hrWorld, ready, saved } from "./hr-backend";

/** The least Thai law gives. */
export const LEAVE_LAW = {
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
/** Ten in the morning in Bangkok; the test fakes `Date`. */
export const setLeaveDay = (date: string) =>
  vi.setSystemTime(Date.parse(`${date}T03:00:00Z`));

export async function leaveWorld(modules: Parameters<typeof hrWorld>[0]) {
  const hr = await hrWorld(modules);
  const staff = async (code: string, fields: object = {}) => {
    const person = await hr.member(code.toLowerCase());
    const id = await hr.employee(code, { userId: person.userId, ...fields });
    return { ...person, id };
  };
  const rules = async () =>
    ready(await hr.call(HR_USER, leaveRules.current, {}));
  const turnOn = async (
    fields: object = {},
    requestId: string = hrRequestId(),
  ) => {
    const now = await rules();
    return await hr.call(HR_USER, leaveRules.save, {
      requestId,
      expectedVersion: now.version,
      from: now.today,
      days: LEAVE_LAW,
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
  const withdraw = async (subject: string, id: string) =>
    await hr.call(subject, leave.cancel, {
      requestId: hrRequestId(),
      leaveRequestId: id as Id<"hrLeaveRequests">,
      expectedVersion: 1,
      reason: "Plans changed",
    });
  /** What the request form does by itself when a year is not open yet. */
  const renew = async (subject: string, asOf?: string) =>
    saved(
      await hr.call(subject, leave.renewEntitlements, {
        requestId: hrRequestId(),
        ...(asOf === undefined ? {} : { asOf }),
      }),
    );
  const people = async (args: object = {}) =>
    ready(await hr.call(HR_USER, leaveUsed.people, { pageSize: 50, ...args }));
  const person = async (id: string) =>
    (await people()).page.find((row: { id: string }) => row.id === id);
  const count = async (
    id: Id<"hrEmployees">,
    used: object,
    fields: object = {},
  ) =>
    await hr.call(HR_USER, leaveUsed.save, {
      requestId: hrRequestId(),
      rows: [
        {
          employeeId: id,
          expectedVersion: (await person(id))?.version ?? 0,
          used,
          ...fields,
        },
      ],
    });
  /** A balance as HR typed it on the screens before leave was one switch. */
  const typed = async (
    employeeId: Id<"hrEmployees">,
    type: "ANNUAL" | "SICK" | "PERSONAL",
    asOf: string,
    granted: number,
    used: number,
    fields: object = {},
  ) =>
    await hr.call(HR_USER, policies.reconcileOpening, {
      requestId: hrRequestId(),
      employeeId,
      type,
      asOf,
      granted,
      used,
      reserved: 0,
      paidUsed: used,
      paidReserved: 0,
      sourceReference: "Leave book of the old system",
      expectedVersion: 0,
      ...fields,
    });
  const rows = <
    Name extends "hrLeaveAccounts" | "hrLeaveLedger" | "hrLeaveRequests",
  >(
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
    withdraw,
    renew,
    people,
    person,
    count,
    typed,
    rows,
  };
}
export type LeaveWorld = Awaited<ReturnType<typeof leaveWorld>>;

/** The ledger must add up to every account, whatever wrote to it. */
export async function ledgerAddsUp(f: Pick<LeaveWorld, "rows">) {
  const ledger = await f.rows("hrLeaveLedger");
  const accounts = await f.rows("hrLeaveAccounts");
  for (const account of accounts) {
    const own = ledger.filter((entry) => entry.accountId === account._id);
    const sum = (
      field:
        | "grantedDelta"
        | "usedDelta"
        | "reservedDelta"
        | "paidUsedDelta"
        | "paidReservedDelta",
    ) => own.reduce((total, entry) => total + entry[field], 0);
    expect({
      granted: sum("grantedDelta"),
      used: sum("usedDelta"),
      reserved: sum("reservedDelta"),
      paidUsed: sum("paidUsedDelta"),
      paidReserved: sum("paidReservedDelta"),
    }).toEqual({
      granted: account.granted,
      used: account.used,
      reserved: account.reserved,
      paidUsed: account.paidUsed,
      paidReserved: account.paidReserved,
    });
    expect(account.paidUsed + account.paidReserved).toBeLessThanOrEqual(
      account.granted,
    );
    // Sick leave has no limit of its own; the number is what is paid.
    if (account.type !== "SICK")
      expect(account.used + account.reserved).toBeLessThanOrEqual(
        account.granted,
      );
    expect(account.used).toBeGreaterThanOrEqual(0);
    expect(account.reserved).toBeGreaterThanOrEqual(0);
  }
  const years = accounts.map((row) =>
    [row.employeeId, row.type, row.periodStart].join(),
  );
  expect(new Set(years).size).toBe(years.length);
}
