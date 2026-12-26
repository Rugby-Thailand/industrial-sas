/**
 * Tells staff in the app that they have not clocked in or out (S05-08, 09).
 * Runs every quarter of an hour, only for companies whose work rules set a
 * waiting time; a person hears about each date and each kind once.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { addDays, timezoneOffsetMinutes, toLocal } from "../model/hr/calendar";
import { clockReminder } from "../model/hr/clockReminder";
import { rosterPlanFor } from "../model/hr/roster";
import { isEmployedOn } from "../model/hr/schedule";
import { rulesOn } from "../model/hr/workRuleConfig";
import { leaveFacts, ruleVersions } from "./dayResults";
import { deliverNotification } from "./notifications";
import {
  employeeDaysInRange,
  employeeRosterInRange,
  employmentOf,
  holidaysInRange,
  recordedDay,
  type Employee,
} from "./shared";

const ORGANIZATIONS_PER_PAGE = 25;
const EMPLOYEES_PER_PAGE = 50;

export const dispatch = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (raw, args) => {
    const page = await raw.db.query("organizations").paginate({
      numItems: ORGANIZATIONS_PER_PAGE,
      cursor: args.cursor ?? null,
    });
    for (const organization of page.page)
      await raw.scheduler.runAfter(0, internal.hr.clockReminders.runOrg, {
        orgId: organization._id,
      });
    if (!page.isDone)
      await raw.scheduler.runAfter(1000, internal.hr.clockReminders.dispatch, {
        cursor: page.continueCursor,
      });
    return null;
  },
});

export const runOrg = internalMutation({
  args: { orgId: v.id("organizations"), cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (raw, args) => {
    const organization = await raw.db.get(args.orgId);
    if (organization === null) return null;
    const offset = timezoneOffsetMinutes(organization.settings.timezone);
    if (!offset.ok) return null;
    const requestId = crypto.randomUUID();
    // The readers below use the tenant database alone; a job has no actor.
    const ctx = {
      requestId,
      tenantDb: createTenantDocumentAccess(
        { orgId: args.orgId, requestId },
        createMutationTenantStorage(raw, requestId),
      ),
    } as unknown as TenantFunctionContext;
    const now = Date.now();
    const today = toLocal(now, offset.value).date;
    // A night shift that began yesterday may still be running.
    const dates = [addDays(today, -1), today] as const;
    const versions = await ruleVersions(ctx);
    // No rule version, or none that asks for reminders: nothing more to read.
    if (dates.every((date) => !rulesOn(versions, date)?.reminders)) return null;
    // Only active staff are reminded, so leavers are never read.
    const page = await ctx.tenantDb
      .byIndex<Employee>(
        "hrEmployees",
        "by_orgId_status_employmentStartDate_code",
        [{ field: "status", value: "ACTIVE" }],
      )
      .page({
        limit: EMPLOYEES_PER_PAGE,
        ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
      });
    const sites = new Map<string, ReturnType<typeof holidaysInRange>>();
    for (const employee of page.page) {
      // Without an account there is nobody to read the notice.
      if (employee.status !== "ACTIVE" || employee.userId === undefined)
        continue;
      const { warehouseId } = employee;
      if (!sites.has(warehouseId))
        sites.set(warehouseId, holidaysInRange(ctx, warehouseId, ...dates));
      const [holidays, days, roster, leave] = await Promise.all([
        sites.get(warehouseId)!,
        employeeDaysInRange(ctx, employee._id, ...dates),
        employeeRosterInRange(ctx, employee, ...dates),
        leaveFacts(ctx, employee._id, ...dates, offset.value),
      ]);
      for (const date of dates) {
        if (!isEmployedOn(employmentOf(employee), date)) continue;
        const day = days.get(date);
        if (
          day?.certification !== undefined ||
          day?.pendingCorrectionId !== undefined
        )
          continue;
        const event = clockReminder({
          plan:
            (day && recordedDay(day, offset.value)?.plan) ??
            rosterPlanFor({
              date,
              schedule: employee.schedule,
              assignment: roster.get(date),
              holidayName: holidays.get(date),
              offsetMinutes: offset.value,
            }),
          clockInAt: day?.clockInAt,
          clockOutAt: day?.clockOutAt,
          overtimeEndAt: day?.overtimeEndAt,
          reminders: rulesOn(versions, date)?.reminders,
          leave: leave.get(date),
          now,
        });
        if (event !== null)
          await deliverNotification(ctx, {
            employeeId: employee._id,
            event,
            title: date,
            eventKey: `${event}:${date}`,
          });
      }
    }
    if (!page.isDone)
      await raw.scheduler.runAfter(0, internal.hr.clockReminders.runOrg, {
        orgId: args.orgId,
        cursor: page.continueCursor,
      });
    return null;
  },
});
