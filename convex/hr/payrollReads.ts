/** Payroll screens: runs, rows, waiting one-offs and the year's totals. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isPayMonth } from "./payAdjustments";
import {
  employeeOf,
  pageArgs,
  readBlocked,
  scopeBlocker,
  type Row,
  type Run,
} from "./payrollShared";
import { runOf } from "./payrollRuns";
import { payrollRunStatus } from "./schema/payroll";
import { fail, hrCommand, memberName } from "./shared";

type Adjustment = Doc<"hrPayAdjustments">;
const RUNS = { table: "hrPayrollRuns" } as const;
const MAX_YEAR_RUNS = 500;

export const runs = queryWithOrg({
  args: {
    status: v.optional(payrollRunStatus),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { status, cursor }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const page = await (
      status === undefined
        ? ctx.tenantDb.byIndex<Run>(RUNS.table, "by_orgId_payMonth", [])
        : ctx.tenantDb.byIndex<Run>(RUNS.table, "by_orgId_status_payMonth", [
            { field: "status", value: status },
          ])
    ).page({ ...pageArgs(cursor), order: "desc" });
    return {
      ok: true as const,
      items: page.page.map(({ employeeIds, excludedEmployeeIds, ...run }) => ({
        ...run,
        chosen: employeeIds?.length ?? null,
        excluded: excludedEmployeeIds.length,
      })),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

export const run = queryWithOrg({
  args: { runId: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { runId }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const found = await runOf(ctx, runId);
    if (found === null) return { ok: false as const, code: "NOT_FOUND" };
    return {
      ok: true as const,
      run: {
        ...found,
        calculatedBy: await memberName(ctx, found.calculatedByUserId),
        confirmedBy: await memberName(ctx, found.confirmedByUserId),
      },
    };
  },
});

export const rows = queryWithOrg({
  args: { runId: v.string(), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayrollRows" },
  handler: async (ctx, { runId, cursor }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const page = await ctx.tenantDb
      .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeCode", [
        { field: "runId", value: runId },
      ])
      .page(pageArgs(cursor));
    return {
      ok: true as const,
      items: page.page,
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/** One-offs no payroll has taken yet, up to and including a pay month. */
export const waiting = queryWithOrg({
  args: { payMonth: v.string(), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayAdjustments" },
  handler: async (ctx, { payMonth, cursor }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (!isPayMonth(payMonth))
      return { ok: false as const, code: "PAY_MONTH_INVALID" };
    const page = await ctx.tenantDb
      .byIndex<Adjustment>("hrPayAdjustments", "by_orgId_payMonth_kind", [], {
        field: "payMonth",
        upper: { value: payMonth, inclusive: true },
      })
      .page({ ...pageArgs(cursor, 100), order: "desc" });
    return {
      ok: true as const,
      items: await Promise.all(
        page.page
          .filter((row) => row.status === "READY")
          .map(async (row) => {
            const employee = await employeeOf(ctx, row.employeeId);
            return {
              id: row._id,
              employeeId: row.employeeId,
              code: employee?.code ?? "",
              name: employee?.displayName ?? "",
              payMonth: row.payMonth,
              kind: row.kind,
              label: row.label,
              direction: row.direction,
              amountSatang: row.amountSatang,
              updatedAt: row.updatedAt,
            };
          }),
      ),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/** Move a waiting one-off to another month, such as a repayment too large
 * for this month's net pay. */
export const defer = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.string(),
    payMonth: v.string(),
    expectedUpdatedAt: v.number(),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrPayAdjustments" },
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.adjustment.defer",
      requestId,
      payload: args,
      table: "hrPayAdjustments",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const row = await ctx.tenantDb.get<Adjustment>(
          "hrPayAdjustments",
          args.id,
        );
        if (row === null) return fail("NOT_FOUND", "id");
        if (row.status !== "READY") return fail("PAYROLL_LOCKED");
        if (row.updatedAt !== args.expectedUpdatedAt)
          return fail("VERSION_CONFLICT", "expectedUpdatedAt");
        if (!isPayMonth(args.payMonth))
          return fail("PAY_MONTH_INVALID", "payMonth");
        await ctx.tenantDb.patch("hrPayAdjustments", row._id, {
          payMonth: args.payMonth,
          updatedAt: Math.max(Date.now(), row.updatedAt + 1),
        });
        return {
          documentId: row._id,
          changes: [
            { field: "payMonth", from: row.payMonth, to: args.payMonth },
          ],
        };
      },
    }),
});

/** Confirmed and paid payroll cost per month of a year, from run totals. */
export const yearSummary = queryWithOrg({
  args: { year: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { year }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (!/^20\d\d$/.test(year))
      return { ok: false as const, code: "TAX_YEAR_INVALID" };
    const found = await ctx.tenantDb
      .byIndex<Run>(RUNS.table, "by_orgId_payMonth", [], {
        field: "payMonth",
        lower: { value: `${year}-01`, inclusive: true },
        upper: { value: `${year}-12`, inclusive: true },
      })
      .all(MAX_YEAR_RUNS);
    const months = new Map<string, Run["totals"] & { runs: number }>();
    for (const { status, payMonth, totals } of found) {
      if (status !== "CONFIRMED" && status !== "PAID") continue;
      const sum = months.get(payMonth);
      months.set(
        payMonth,
        sum === undefined
          ? { ...totals, runs: 1 }
          : (Object.fromEntries(
              Object.entries(sum).map(([key, value]) => [
                key,
                value +
                  (key === "runs" ? 1 : totals[key as keyof typeof totals]),
              ]),
            ) as typeof sum),
      );
    }
    return {
      ok: true as const,
      months: [...months].map(([payMonth, totals]) => ({
        payMonth,
        ...totals,
        // What the company spends: pay plus its own contributions.
        companyCost: totals.earnings + totals.ssoEmployer + totals.pvdEmployer,
      })),
    };
  },
});
