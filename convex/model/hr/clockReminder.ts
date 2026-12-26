/** When a person is told they forgot to clock in or out. */
import type { LeaveFact } from "./dayResult";
import { MS_PER_MINUTE } from "./calendar";
import { plannedSpan } from "./overtime";
import type { DayPlan } from "./schedule";
import type { WorkRuleConfig } from "./workRuleConfig";

/** An old unfinished day is HR's to correct; nobody is reminded for weeks. */
const STOP_AFTER_MINUTES = 12 * 60;

export function clockReminder(input: {
  readonly plan: DayPlan;
  readonly clockInAt?: number | undefined;
  readonly clockOutAt?: number | undefined;
  /** End of the day's approved overtime. */
  readonly overtimeEndAt?: number | undefined;
  readonly reminders: WorkRuleConfig["reminders"];
  readonly leave?: LeaveFact | undefined;
  readonly now: number;
}): "CLOCK_IN_MISSING" | "CLOCK_OUT_MISSING" | null {
  const { plan, clockInAt, clockOutAt, reminders, leave, now } = input;
  if (plan.kind !== "SCHEDULED" || plan.options?.mode === "FREELANCE")
    return null;
  if (clockInAt === undefined) {
    const wait = reminders?.missingClockIn;
    // Any start counts in an hours shift, so nobody is late for one.
    if (wait === undefined || plan.options?.mode === "HOURS") return null;
    if (leave !== undefined && leave.partial === undefined) return null;
    const startAt =
      leave?.partial !== undefined && leave.partial.startAt <= plan.startAt
        ? Math.max(plan.startAt, leave.partial.endAt)
        : plan.startAt;
    return now >= startAt + wait * MS_PER_MINUTE && now < plan.endAt
      ? "CLOCK_IN_MISSING"
      : null;
  }
  const wait = reminders?.forgottenClockOut;
  if (clockOutAt !== undefined || wait === undefined) return null;
  const endAt =
    plannedSpan(plan, { startAt: clockInAt, endAt: now })?.endAt ?? plan.endAt;
  const due =
    Math.max(endAt, clockInAt, input.overtimeEndAt ?? 0) + wait * MS_PER_MINUTE;
  return now >= due && now < due + STOP_AFTER_MINUTES * MS_PER_MINUTE
    ? "CLOCK_OUT_MISSING"
    : null;
}
