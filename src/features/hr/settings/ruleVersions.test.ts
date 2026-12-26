import { describe, expect, it } from "vitest";

import type { WorkRuleConfig } from "../../../../convex/model/hr/workRuleConfig";
import { LATE_FIELD } from "./LateRules";
import { REMINDER_FIELD } from "./ReminderRules";
import {
  firstOfNextMonth,
  nextDifferent,
  undoOf,
  type RuleVersion,
} from "./ruleVersions";

const version = (
  effectiveFrom: string,
  rules: WorkRuleConfig,
  status: "ACTIVE" | "VOID" = "ACTIVE",
): RuleVersion => ({
  id: effectiveFrom,
  effectiveFrom,
  rules,
  status,
  version: 1,
});
const late = (lateAfterMinutes: number, more: Partial<WorkRuleConfig> = {}) =>
  ({ attendance: { lateAfterMinutes }, ...more }) satisfies WorkRuleConfig;

it("starts a change on the first of next month, over the year's end too", () => {
  expect(firstOfNextMonth("2026-12-26")).toBe("2027-01-01");
  expect(firstOfNextMonth("2026-01-31")).toBe("2026-02-01");
});

it("changes only its own part of the record", () => {
  const before: WorkRuleConfig = {
    attendance: {
      lateAfterMinutes: 5,
      absentAfterMinutes: 240,
      mobileOnly: true,
      excludeGraceMinutesFromLate: true,
    },
    points: { late: 1, veryLate: 2, absent: 3, earlyLeave: 1 },
    reminders: { missingClockIn: 15 },
  };
  expect(
    LATE_FIELD.write(before, { late: 10, veryLate: 60, absent: null }),
  ).toEqual({
    ...before,
    attendance: {
      mobileOnly: true,
      excludeGraceMinutesFromLate: true,
      lateAfterMinutes: 10,
      veryLateAfterMinutes: 60,
    },
  });
  expect(REMINDER_FIELD.write(before, { clockIn: null, clockOut: 30 })).toEqual(
    { ...before, reminders: { forgottenClockOut: 30 } },
  );
  // Without lateness there is no record to put a reminder in.
  expect(
    REMINDER_FIELD.write(null, { clockIn: 15, clockOut: null }),
  ).toBeNull();
});

it("finds the later record that ends a change, and passes over one that agrees", () => {
  const versions = [
    version("2027-03-01", late(15)),
    version("2027-02-01", late(10)),
    version("2027-01-15", late(20), "VOID"),
  ];
  const draft = LATE_FIELD.read(late(10));
  expect(
    nextDifferent(versions, "2027-01-01", LATE_FIELD, draft)?.effectiveFrom,
  ).toBe("2027-03-01");
  expect(
    nextDifferent(versions, "2027-03-01", LATE_FIELD, draft),
  ).toBeUndefined();
});

describe("taking a coming change back", () => {
  const first = version("2026-01-01", late(5));

  it("removes the record when nothing else changes that day", () => {
    const next = version("2027-01-01", late(10));
    expect(undoOf([first, next], next, LATE_FIELD)).toEqual({ kind: "VOID" });
  });

  it("keeps what another page changed on the same day", () => {
    const next = version(
      "2027-01-01",
      late(10, { reminders: { missingClockIn: 15 } }),
    );
    expect(undoOf([first, next], next, LATE_FIELD)).toEqual({
      kind: "SAVE",
      rules: late(5, { reminders: { missingClockIn: 15 } }),
    });
    expect(undoOf([first, next], next, REMINDER_FIELD)).toEqual({
      kind: "SAVE",
      rules: late(10),
    });
  });

  it("removes a first record only when it holds lateness alone", () => {
    const alone = version("2027-01-01", late(5));
    expect(undoOf([alone], alone, LATE_FIELD)).toEqual({ kind: "VOID" });
    const more = version(
      "2027-01-01",
      late(5, { reminders: { missingClockIn: 15 } }),
    );
    expect(undoOf([more], more, LATE_FIELD)).toBeNull();
  });
});
