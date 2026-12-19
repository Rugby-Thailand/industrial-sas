/** Company payroll rules: pay calendar, divisors, approval and fund rates. */
import { v } from "convex/values";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { BASIS_POINTS } from "../model/hr/money";
import {
  calendarError,
  payDateOf,
  payRange,
} from "../model/hr/payrollSchedule";
import { ssoRuleFor } from "../model/hr/payrollStatutory";
import { isPayMonth } from "./payAdjustments";
import {
  created,
  readBlocked,
  scopeBlocker,
  settingsOf,
  settingsRow,
  stamp,
} from "./payrollShared";
import { payrollSettingsFields } from "./schema/payroll";
import { diff, fail, holds, hrCommand, sitePeriodsEndingFrom } from "./shared";
import type { Doc } from "../_generated/dataModel";

const TABLE = { table: "hrPayrollSettings" } as const;
const MAX_SITES = 200;

export const get = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: TABLE,
  handler: async (ctx) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const row = await settingsRow(ctx);
    return {
      ok: true as const,
      settings: row ?? (await settingsOf(ctx)),
      version: row?.version ?? 0,
    };
  },
});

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
        const before = await settingsRow(ctx);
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
            : "pvdEmployerBasisPoints");
        if (field !== null) return fail("PAYROLL_SETTING_INVALID", field);
        const current = await settingsOf(ctx);
        // Dropping the second pair of eyes is the approver's decision.
        if (
          current.requireSeparateApprover &&
          !settings.requireSeparateApprover &&
          !(await holds(ctx, CODE.hrPayroll.approve))
        )
          return fail("PAYROLL_APPROVER_REQUIRED", "requireSeparateApprover");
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

/**
 * The dates a new run would get, and whether every active site's closed
 * attendance covers them. The run itself checks each employee again.
 */
export const proposal = queryWithOrg({
  args: { payMonth: v.string(), part: v.optional(v.number()) },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: TABLE,
  handler: async (ctx, args) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (!isPayMonth(args.payMonth))
      return { ok: false as const, code: "PAY_MONTH_INVALID" };
    const settings = await settingsOf(ctx);
    const range = payRange(settings, args.payMonth, args.part === 2 ? 2 : 1);
    const sites = await ctx.tenantDb
      .byIndex<Doc<"warehouses">>("warehouses", "by_orgId_code", [])
      .all(MAX_SITES);
    return {
      ok: true as const,
      ...range,
      payDate: payDateOf(settings, args.payMonth),
      parts: settings.frequency === "TWICE" ? 2 : 1,
      ratesKnown: ssoRuleFor(args.payMonth) !== null,
      sites: await Promise.all(
        sites
          .filter((site) => site.status === "ACTIVE")
          .map(async (site) => ({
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
