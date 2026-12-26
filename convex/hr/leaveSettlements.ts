/**
 * Paying a leaver's unused annual leave. Payroll proposes the days, a second
 * person approves, and only then does the balance close and the amount wait
 * for a payroll month. Amounts reveal pay, so payroll permissions apply.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { accountPeriod } from "../model/hr/policy";
import { isSatang, mulDiv } from "../model/hr/money";
import { advanceSalary } from "./advanceSalary";
import { settleLeave } from "./leaveLedger";
import { payCommand } from "./payAccess";
import {
  isPayMonth,
  schedulePayAdjustments,
  voidPayAdjustments,
} from "./payAdjustments";
import {
  employeeOf,
  needsSeparateApprover,
  ownRecord,
  scopeBlocker,
  settingsOf,
} from "./payrollShared";
import { fail, hrCommand, type Employee } from "./shared";

type Settlement = Doc<"hrLeaveSettlements">;
type Account = Doc<"hrLeaveAccounts">;
/** Balances are exact in 1/1024 of a day. */
const DAY_UNITS = 1024;

async function finalBalance(ctx: TenantFunctionContext, employee: Employee) {
  const last = employee.separation?.lastWorkingDate;
  if (last === undefined) return fail("EMPLOYEE_NOT_SEPARATED", "employeeId");
  const period = accountPeriod(
    "ANNUAL",
    employee.leaveServiceStartDate ?? employee.employmentStartDate,
    last,
  );
  const account = await ctx.tenantDb
    .byIndex<Account>(
      "hrLeaveAccounts",
      "by_orgId_employeeId_type_periodStart",
      [
        { field: "employeeId", value: employee._id },
        { field: "type", value: "ANNUAL" },
        { field: "periodStart", value: period.start },
      ],
    )
    .unique();
  if (account === null) return fail("LEAVE_ACCOUNT_MISSING", "employeeId");
  const carriedOver = account.granted - (account.baseGrant ?? account.granted);
  return {
    last,
    account,
    remaining: account.granted - account.used - account.reserved,
    carriedOver: Math.max(0, carriedOver),
  };
}

const settlementOf = async (
  ctx: TenantFunctionContext,
  employeeId: string,
  lastWorkingDate: string,
) =>
  await ctx.tenantDb
    .byIndex<Settlement>(
      "hrLeaveSettlements",
      "by_orgId_employeeId_lastWorkingDate",
      [
        { field: "employeeId", value: employeeId },
        { field: "lastWorkingDate", value: lastWorkingDate },
      ],
    )
    .unique();

async function dailyRate(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: string,
) {
  const pay = await advanceSalary(ctx, employee._id, date);
  if (pay === null) return fail("SALARY_MISSING", "employeeId");
  if (pay.payType === "DAILY") return pay.amountSatang;
  const settings = await settingsOf(ctx);
  return settings === null
    ? fail("PAYROLL_SETTINGS_REQUIRED")
    : mulDiv(pay.amountSatang, 1, settings.monthDays);
}

/** The balance and rate a proposal starts from. */
export const preview = mutationWithOrg({
  args: { requestId: v.string(), employeeId: v.id("hrEmployees") },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrLeaveSettlements" },
  handler: async (ctx, { requestId, employeeId }) =>
    await payCommand(ctx, {
      operation: "hr.leaveSettlement.preview",
      requestId,
      payload: { employeeId },
      table: "hrLeaveSettlements",
      kind: "EXTRA",
      read: async () => {
        const employee = await employeeOf(ctx, employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const balance = await finalBalance(ctx, employee);
        if ("error" in balance) return balance;
        const saved = await settlementOf(ctx, employee._id, balance.last);
        const daily = await dailyRate(ctx, employee, balance.last);
        return {
          documentId: employee._id,
          employeeIds: [employee._id],
          extra: {
            lastWorkingDate: balance.last,
            separationType: employee.separation!.type,
            remainingDays: balance.remaining,
            /** Days from earlier years, owed however the employment ended. */
            carriedOverDays: balance.carriedOver,
            reservedDays: balance.account.reserved,
            dailySatang: typeof daily === "number" ? daily : null,
            settlement: saved,
          },
        };
      },
    }),
});

export const propose = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    /** The law depends on why employment ended, so a person sets the days. */
    days: v.number(),
    payMonth: v.string(),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrLeaveSettlements" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.leaveSettlement.propose",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveSettlements",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const employee = await employeeOf(ctx, args.employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const balance = await finalBalance(ctx, employee);
        if ("error" in balance) return balance;
        const units = args.days * DAY_UNITS;
        if (!Number.isSafeInteger(units) || units <= 0)
          return fail("DAYS_INVALID", "days");
        if (args.days > balance.remaining)
          return fail("LEAVE_INSUFFICIENT", "days");
        if (
          !isPayMonth(args.payMonth) ||
          args.payMonth < balance.last.slice(0, 7)
        )
          return fail("PAY_MONTH_INVALID", "payMonth");
        const dailySatang = await dailyRate(ctx, employee, balance.last);
        if (typeof dailySatang !== "number") return dailySatang;
        const amountSatang = mulDiv(dailySatang, units, DAY_UNITS);
        if (!isSatang(amountSatang) || amountSatang === 0)
          return fail("AMOUNT_INVALID", "days");
        const before = await settlementOf(ctx, employee._id, balance.last);
        if (before !== null && before.status !== "CANCELLED")
          return fail("SETTLEMENT_EXISTS");
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = {
          employeeId: employee._id,
          warehouseId: employee.warehouseId,
          lastWorkingDate: balance.last,
          accountId: balance.account._id,
          days: args.days,
          dailySatang,
          amountSatang,
          payMonth: args.payMonth,
          status: "PROPOSED" as const,
          version: (before?.version ?? 0) + 1,
          createdAt: now,
          createdByUserId: actor,
          updatedAt: now,
          updatedByUserId: actor,
        };
        let id: string;
        if (before === null)
          id = await ctx.tenantDb.insert("hrLeaveSettlements", fields);
        else {
          id = before._id;
          await ctx.tenantDb.patch("hrLeaveSettlements", id, {
            ...fields,
            decidedAt: undefined,
            decidedByUserId: undefined,
          });
        }
        return { documentId: id, warehouseId: employee.warehouseId };
      },
    }),
});

const decisionArgs = {
  requestId: v.string(),
  settlementId: v.id("hrLeaveSettlements"),
  expectedVersion: v.number(),
};

export const approve = mutationWithOrg({
  args: decisionArgs,
  returns: v.any(),
  permissionCode: CODE.hrPayroll.approve,
  target: { table: "hrLeaveSettlements", id: (args) => args.settlementId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.leaveSettlement.approve",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveSettlements",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const row = await ctx.tenantDb.get<Settlement>(
          "hrLeaveSettlements",
          args.settlementId,
        );
        const employee = row && (await employeeOf(ctx, row.employeeId));
        if (row === null || employee === null)
          return fail("NOT_FOUND", "settlementId");
        if (row.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (row.status !== "PROPOSED") return fail("SETTLEMENT_NOT_PROPOSED");
        const actor = ctx.tenant.actor._id;
        if (
          (await needsSeparateApprover(ctx)) &&
          (row.createdByUserId === actor || ownRecord(ctx, employee))
        )
          return fail("SEPARATE_APPROVER_REQUIRED");
        // Reinstatement or leave decided since the proposal changes the sum.
        const balance = await finalBalance(ctx, employee);
        if ("error" in balance) return balance;
        if (
          balance.last !== row.lastWorkingDate ||
          balance.account._id !== row.accountId ||
          row.days > balance.remaining
        )
          return fail("SETTLEMENT_STALE");
        const refused = await schedulePayAdjustments(
          ctx,
          { table: "hrLeaveSettlements", id: row._id },
          [
            {
              employeeId: row.employeeId,
              payMonth: row.payMonth,
              direction: "EARNING",
              kind: "LEAVE_PAYOUT",
              label: `Unused annual leave ${row.days} d`,
              amountSatang: row.amountSatang,
              taxable: true,
              ssoWage: false,
            },
          ],
        );
        if (refused) return refused;
        await settleLeave(
          ctx,
          row.accountId,
          "CONSUME",
          row.days,
          "Paid out on leaving",
        );
        const now = Date.now();
        await ctx.tenantDb.patch("hrLeaveSettlements", row._id, {
          status: "APPROVED",
          decidedAt: now,
          decidedByUserId: actor,
          version: row.version + 1,
          updatedAt: now,
          updatedByUserId: actor,
        });
        return { documentId: row._id, warehouseId: row.warehouseId };
      },
    }),
});

/** Withdraw a proposal, or undo an approval payroll has not paid yet. */
export const cancel = mutationWithOrg({
  args: decisionArgs,
  returns: v.any(),
  permissionCode: CODE.hrPayroll.approve,
  target: { table: "hrLeaveSettlements", id: (args) => args.settlementId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.leaveSettlement.cancel",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveSettlements",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const row = await ctx.tenantDb.get<Settlement>(
          "hrLeaveSettlements",
          args.settlementId,
        );
        if (row === null) return fail("NOT_FOUND", "settlementId");
        if (row.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (row.status === "CANCELLED") return fail("SETTLEMENT_CANCELLED");
        if (row.status === "APPROVED") {
          const refused = await voidPayAdjustments(
            ctx,
            "hrLeaveSettlements",
            row._id,
          );
          if (refused) return refused;
          await settleLeave(
            ctx,
            row.accountId,
            "RESTORE",
            row.days,
            "Leaving payout cancelled",
          );
        }
        const now = Date.now();
        await ctx.tenantDb.patch("hrLeaveSettlements", row._id, {
          status: "CANCELLED",
          decidedAt: now,
          decidedByUserId: ctx.tenant.actor._id,
          version: row.version + 1,
          updatedAt: now,
          updatedByUserId: ctx.tenant.actor._id,
        });
        return { documentId: row._id, warehouseId: row.warehouseId };
      },
    }),
});

export const list = mutationWithOrg({
  args: {
    requestId: v.string(),
    status: v.union(
      v.literal("PROPOSED"),
      v.literal("APPROVED"),
      v.literal("CANCELLED"),
    ),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrLeaveSettlements" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.leaveSettlement.list",
      requestId,
      payload: args,
      table: "hrLeaveSettlements",
      kind: "EXTRA",
      read: async () => {
        const page = await ctx.tenantDb
          .byIndex<Settlement>(
            "hrLeaveSettlements",
            "by_orgId_status_createdAt",
            [{ field: "status", value: args.status }],
          )
          .page({
            limit: 50,
            order: "desc",
            ...(args.cursor ? { cursor: args.cursor } : {}),
          });
        return {
          documentId: args.status,
          employeeIds: page.page.map((row) => row.employeeId),
          extra: {
            items: await Promise.all(
              page.page.map(async (row) => {
                const employee = await employeeOf(ctx, row.employeeId);
                return {
                  ...row,
                  employeeCode: employee?.code ?? "",
                  employeeName: employee?.displayName ?? "",
                };
              }),
            ),
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});
