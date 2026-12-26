/** Whether somebody who arrives in the evening is early for the next day. */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { certificationIsCurrent } from "../model/hr/attendance";
import { addDays, toLocal, type IsoDate } from "../model/hr/calendar";
import {
  EARLY_ARRIVAL_MINUTES,
  isEmployedOn,
  type DayPlan,
} from "../model/hr/schedule";
import { overtimeEnd } from "./overtimeEntries";
import { employmentOf, type AttendanceDay, type Employee } from "./shared";

interface PlannedDay {
  readonly day: AttendanceDay | null;
  readonly plan: DayPlan;
}

/**
 * The next day's plan, when an arrival at `at` may be early for its shift:
 * midnight is near, and today takes no arrival any more, because its shift is
 * over, worked or missed, or it has none. Whoever still has approved overtime
 * today was called in for that. `boundaries` collects when the answer can
 * change with the clock alone.
 */
export async function comingPlan(
  ctx: TenantFunctionContext,
  employee: Employee,
  at: number,
  offset: number,
  { day, plan }: PlannedDay,
  load: (date: IsoDate) => Promise<PlannedDay>,
  boundaries: number[] = [],
): Promise<DayPlan | undefined> {
  const evening = (instant: number) =>
    toLocal(instant, offset).minute >= 1440 - EARLY_ARRIVAL_MINUTES;
  if (plan.kind === "SCHEDULED" && evening(plan.endAt))
    boundaries.push(plan.endAt);
  const today = toLocal(at, offset).date;
  const tomorrow = addDays(today, 1);
  const employment = employmentOf(employee);
  if (!evening(at) || !isEmployedOn(employment, tomorrow)) return undefined;
  const settled =
    day?.clockOutAt !== undefined ||
    (day !== null && certificationIsCurrent(day.certification, day.revision)) ||
    !isEmployedOn(employment, today);
  if (!settled) {
    if (plan.kind === "SCHEDULED" && at < plan.endAt) return undefined;
    const overtime = await overtimeEnd(ctx, employee._id, today);
    if (overtime !== undefined && at < overtime) {
      boundaries.push(overtime);
      return undefined;
    }
  }
  return (await load(tomorrow)).plan;
}
