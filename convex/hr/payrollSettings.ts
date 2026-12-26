/** Company payroll rules: pay calendar, divisors, approval and fund rates. */
import { v } from "convex/values";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { BASIS_POINTS } from "../model/hr/money";
import { inclusiveDayCount } from "../model/hr/calendar";
import { calendarError } from "../model/hr/payrollSchedule";
import { ssoRuleFor } from "../model/hr/payrollStatutory";
import { rulesOn } from "../model/hr/workRuleConfig";
import { ruleVersions } from "./dayResults";
import { isPayMonth } from "./payAdjustments";
import { datesOf, nextDates } from "./payrollDates";
import { runOf } from "./payrollRunCommand";
import { currentDates } from "./payrollRunCreate";
import {
  created,
  FIXED_SETTINGS,
  readBlocked,
  scopeBlocker,
  settingsOf,
  stamp,
} from "./payrollShared";
import { payrollSettingsFields } from "./schema/payroll";
import {
  diff,
  fail,
  hrCommand,
  isRefusal,
  orgClock,
  sitePeriodsEndingFrom,
  type Employee,
} from "./shared";
import type { Doc } from "../_generated/dataModel";

const TABLE = { table: "hrPayrollSettings" } as const;
const MAX_SITES = 200;
/** Saving needs no month: nothing is paid yet, so nothing can be left out. */
const NO_MONTH = "2026-01";

export const get = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: TABLE,
  handler: async (ctx) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const settings = await settingsOf(ctx);
    const clock = orgClock(ctx);
    return {
      ok: true as const,
      /** Null until somebody answers how the company pays. */
      settings,
      version: settings?.version ?? 0,
      // How overtime and lateness count is an HR rule with its own dates.
      workRulesFrom:
        clock === null ? null : await workRulesFrom(ctx, clock.today),
    };
  },
});

/** From when the rules in force on a date count, or null without any. */
async function workRulesFrom(ctx: TenantFunctionContext, date: string) {
  const versions = await ruleVersions(ctx);
  const rules = rulesOn(versions, date);
  return versions.find((row) => row.rules === rules)?.effectiveFrom ?? null;
}

/** Whether anybody works, or worked, at a site. */
const hasPeople = async (ctx: TenantFunctionContext, siteId: string) =>
  (
    await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", "by_orgId_warehouseId_code", [
        { field: "warehouseId", value: siteId },
      ])
      .take(1)
  ).length > 0;

const basisPoints = (value: number, max: number) =>
  Number.isInteger(value) && value >= 0 && value <= max;

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    expectedVersion: v.number(),
    settings: v.object(payrollSettingsFields),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: TABLE,
  handler: async (ctx, { requestId, expectedVersion, settings }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.settings.save",
      requestId,
      payload: { expectedVersion, settings },
      table: TABLE.table,
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const before = await settingsOf(ctx);
        if ((before?.version ?? 0) !== expectedVersion)
          return fail("VERSION_CONFLICT");
        const field =
          calendarError(settings) ??
          (Number.isInteger(settings.monthDays) &&
          settings.monthDays >= 1 &&
          settings.monthDays <= 31
            ? null
            : "monthDays") ??
          (Number.isInteger(settings.hoursPerDay) &&
          settings.hoursPerDay >= 1 &&
          settings.hoursPerDay <= 12
            ? null
            : "hoursPerDay") ??
          // A provident fund member saves 2% to 15% of wages; 0 is no fund.
          (basisPoints(settings.pvdEmployeeBasisPoints, 1500)
            ? null
            : "pvdEmployeeBasisPoints") ??
          (basisPoints(settings.pvdEmployerBasisPoints, BASIS_POINTS)
            ? null
            : "pvdEmployerBasisPoints") ??
          (settings.requireSeparateApprover ===
          FIXED_SETTINGS.requireSeparateApprover
            ? null
            : "requireSeparateApprover") ??
          (settings.payslipRelease === FIXED_SETTINGS.payslipRelease
            ? null
            : "payslipRelease");
        if (field !== null) return fail("PAYROLL_SETTING_INVALID", field);
        const next = await nextDates(ctx, settings, NO_MONTH);
        if (isRefusal(next)) return next;
        const fields = {
          midCutOffDay: undefined,
          ...settings,
          ...stamp(ctx, before),
        };
        let id: string | undefined = before?._id;
        if (before !== null)
          await ctx.tenantDb.patch("hrPayrollSettings", before._id, fields);
        else
          id = await ctx.tenantDb.insert("hrPayrollSettings", {
            ...settings,
            ...stamp(ctx, null),
            ...created(ctx),
          });
        return { documentId: id!, changes: diff(before, settings) };
      },
    }),
});

const { frequency, cutOffDay, midCutOffDay, payDate } = payrollSettingsFields;

/**
 * The days the next pay would cover with these answers, before anybody saves
 * them: it goes on where the last approved run ended.
 */
export const preview = queryWithOrg({
  args: {
    /** Shown while no run was ever approved. */
    payMonth: v.string(),
    calendar: v.object({ frequency, cutOffDay, midCutOffDay, payDate }),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: TABLE,
  handler: async (ctx, { payMonth, calendar }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (!isPayMonth(payMonth))
      return { ok: false as const, code: "PAY_MONTH_INVALID" };
    if (calendarError(calendar) !== null)
      return { ok: false as const, code: "PAYROLL_SETTING_INVALID" };
    const next = await nextDates(ctx, calendar, payMonth);
    if (isRefusal(next)) return { ok: false as const, code: next.error.code };
    return {
      ok: true as const,
      payMonth: next.payMonth,
      /** The last day already paid for, or null before the first approval. */
      after: next.after,
      payDate: next.payDate,
      parts: next.parts.map(({ from, to, usualFrom }) => ({
        from,
        to,
        days: inclusiveDayCount(from, to),
        usual: inclusiveDayCount(usualFrom ?? from, to),
      })),
    };
  },
});

/**
 * The dates a new run would get, and the periods that cover them at every
 * active site with people. The run itself checks each employee again.
 */
export const proposal = queryWithOrg({
  args: {
    payMonth: v.string(),
    part: v.optional(v.number()),
    /** A run that is there already: the dates it gets when calculated. */
    runId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: TABLE,
  handler: async (ctx, args) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (!isPayMonth(args.payMonth))
      return { ok: false as const, code: "PAY_MONTH_INVALID" };
    const settings = await settingsOf(ctx);
    if (settings === null)
      return { ok: false as const, code: "PAYROLL_SETTINGS_REQUIRED" };
    const run = args.runId === undefined ? null : await runOf(ctx, args.runId);
    const dates =
      run === null
        ? await datesOf(ctx, settings, {
            payMonth: args.payMonth,
            payType: "ALL",
            part: args.part === 2 ? 2 : 1,
          })
        : await currentDates(ctx, run, settings);
    if (isRefusal(dates)) return { ok: false as const, code: dates.error.code };
    const range = { usualFrom: run?.usualFrom, ...dates };
    const active = (
      await ctx.tenantDb
        .byIndex<Doc<"warehouses">>("warehouses", "by_orgId_code", [])
        .all(MAX_SITES)
    ).filter((site) => site.status === "ACTIVE");
    const people = await Promise.all(
      active.map((site) => hasPeople(ctx, site._id)),
    );
    const sites = active.filter((_, index) => people[index]);
    return {
      ok: true as const,
      from: range.from,
      to: range.to,
      /** More or fewer days than a month usually has: the cut-off changed. */
      days: inclusiveDayCount(range.from, range.to),
      usual: inclusiveDayCount(range.usualFrom ?? range.from, range.to),
      payDate: range.payDate,
      parts: settings.frequency === "TWICE" ? 2 : 1,
      ratesKnown: ssoRuleFor(args.payMonth) !== null,
      sites: await Promise.all(
        sites.map(async (site) => ({
          id: site._id,
          name: site.name,
          periods: (await sitePeriodsEndingFrom(ctx, site._id, range.from))
            .filter((period) => period.startDate <= range.to)
            .map((period) => ({
              id: period._id,
              from: period.startDate,
              to: period.endDate,
              status: period.status,
            })),
        })),
      ),
    };
  },
});
