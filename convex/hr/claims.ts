/**
 * Expense categories, advance settings, claims entered for several people,
 * and instalment plans deducted from salary. Single claims go through the
 * shared request engine; payments are recorded in `claimPayments`.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  isPositiveSatang,
  MAX_INSTALLMENTS,
  splitEvenly,
} from "../model/hr/claims";
import { normalizedNameKey } from "../model/hr/org";
import { payCommand } from "./payAccess";
import {
  addMonths,
  adjustmentsOf,
  isPayMonth,
  schedulePayAdjustments,
  voidPayAdjustments,
} from "./payAdjustments";
import { advanceSettings, owedRepayments } from "./requestKinds/advance";
import { prepareRequest, saveRequest, type PreparedRequest } from "./requests";
import { advanceSettingFields, expenseCategoryFields } from "./schema/expenses";
import { requestDetailsValidator } from "./schema/requests";
import {
  employeeReviewIdentities,
  fail,
  hrCommand,
  isRefusal,
  linkedEmployee,
  orgClock,
  siteAllowed,
  siteScope,
  type Employee,
  type Refusal,
} from "./shared";

const MAX_BULK_EMPLOYEES = 50;
type Category = Doc<"hrExpenseCategories">;
type Plan = Doc<"hrInstallmentPlans">;

export const categories = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrExpenseCategories" },
  handler: async (ctx) =>
    await ctx.tenantDb
      .byIndex<Category>("hrExpenseCategories", "by_orgId_nameKey", [])
      .all(1000),
});

export const saveCategory = mutationWithOrg({
  args: {
    requestId: v.string(),
    categoryId: v.optional(v.id("hrExpenseCategories")),
    ...expenseCategoryFields,
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrExpenseCategories", id: (args) => args.categoryId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.expenseCategory.save",
      requestId: args.requestId,
      payload: args,
      table: "hrExpenseCategories",
      run: async () => {
        const name = args.name.trim();
        const nameEn = args.nameEn?.trim() || undefined;
        if (name === "" || name.length > 80 || (nameEn?.length ?? 0) > 80)
          return fail("NAME_INVALID", "name");
        if (
          args.maxPerLineSatang !== undefined &&
          !isPositiveSatang(args.maxPerLineSatang)
        )
          return fail("AMOUNT_INVALID", "maxPerLineSatang");
        const nameKey = normalizedNameKey(name);
        const row =
          args.categoryId === undefined
            ? null
            : await ctx.tenantDb.get<Category>(
                "hrExpenseCategories",
                args.categoryId,
              );
        if (args.categoryId !== undefined && row === null)
          return fail("NOT_FOUND", "categoryId");
        if ((row?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const same = await ctx.tenantDb
          .byIndex<Category>("hrExpenseCategories", "by_orgId_nameKey", [
            { field: "nameKey", value: nameKey },
          ])
          .unique();
        if (same !== null && same._id !== row?._id)
          return fail("NAME_TAKEN", "name");
        const fields = {
          name,
          ...(nameEn === undefined ? {} : { nameEn }),
          nameKey,
          taxable: args.taxable,
          ...(args.maxPerLineSatang === undefined
            ? {}
            : { maxPerLineSatang: args.maxPerLineSatang }),
          receiptRequired: args.receiptRequired,
          active: args.active,
          version: args.expectedVersion + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert(
              "hrExpenseCategories",
              fields,
            ),
          };
        await ctx.tenantDb.replace("hrExpenseCategories", row._id, fields);
        return { documentId: row._id };
      },
    }),
});

export const getAdvanceSettings = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrAdvanceSettings" },
  handler: async (ctx) => await advanceSettings(ctx),
});

export const saveAdvanceSettings = mutationWithOrg({
  args: {
    requestId: v.string(),
    ...advanceSettingFields,
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrAdvanceSettings" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.advanceSettings.save",
      requestId: args.requestId,
      payload: args,
      table: "hrAdvanceSettings",
      run: async () => {
        const { requestId, expectedVersion, ...draft } = args;
        void requestId;
        if (
          draft.maxAmountSatang !== undefined &&
          !isPositiveSatang(draft.maxAmountSatang)
        )
          return fail("AMOUNT_INVALID", "maxAmountSatang");
        for (const [field, least, most] of [
          ["maxSalaryBasisPoints", 1, 100_000],
          ["maxDailyWageDays", 1, 366],
          ["maxInstallments", 1, MAX_INSTALLMENTS],
          ["maxMonthsAhead", 0, 12],
          ["minWorkedDays", 0, 365],
        ] as const) {
          const value = draft[field];
          if (
            value !== undefined &&
            (!Number.isSafeInteger(value) || value < least || value > most)
          )
            return fail("ADVANCE_SETTING_INVALID", field);
        }
        // Switching advances on without any cap must be a visible choice.
        if (
          draft.enabled &&
          draft.maxAmountSatang === undefined &&
          draft.maxSalaryBasisPoints === undefined &&
          draft.maxDailyWageDays === undefined
        )
          return fail("ADVANCE_LIMIT_REQUIRED", "maxAmountSatang");
        const row = await advanceSettings(ctx);
        if ((row?.version ?? 0) !== expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const fields = {
          ...draft,
          version: expectedVersion + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert("hrAdvanceSettings", fields),
          };
        await ctx.tenantDb.replace("hrAdvanceSettings", row._id, fields);
        return { documentId: row._id };
      },
    }),
});

/** The employee inside the actor's sites, ACTIVE, or null. */
async function scopedActive(ctx: TenantFunctionContext, id: string) {
  const employee = await ctx.tenantDb.get<Employee>("hrEmployees", id);
  return employee?.status === "ACTIVE" &&
    (await siteAllowed(ctx, await siteScope(ctx), employee.warehouseId))
    ? employee
    : null;
}

/** Nobody sets up or stops deductions from their own pay. */
async function ownMoney(
  ctx: TenantFunctionContext,
  employeeId: string,
): Promise<Refusal | null> {
  const employee = await ctx.tenantDb.get<Employee>("hrEmployees", employeeId);
  const own =
    employee === null ? null : await employeeReviewIdentities(ctx, employee);
  if (own === null) return fail("LIMIT_EXCEEDED");
  return own.has(ctx.tenant.actor._id) ? fail("SELF_REVIEW") : null;
}

/** The same expense for several people: one request each, all or none. */
export const createExpenses = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeIds: v.array(v.id("hrEmployees")),
    details: requestDetailsValidator,
    reason: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.requestsManage,
  target: { table: "hrRequests" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.expense.createMany",
      requestId: args.requestId,
      payload: args,
      table: "hrRequests",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const ids = args.employeeIds;
        if (
          ids.length === 0 ||
          ids.length > MAX_BULK_EMPLOYEES ||
          new Set(ids).size !== ids.length
        )
          return fail("EMPLOYEES_INVALID", "employeeIds");
        if (args.details.kind !== "EXPENSE")
          return fail("REQUEST_KIND_FIXED", "details");
        // One file belongs to one claim, so a shared receipt has no owner.
        if (args.details.lines.some((line) => line.attachmentIds.length > 0))
          return fail("ATTACHMENT_INVALID", "details");
        const prepared: PreparedRequest[] = [];
        for (const id of ids) {
          const employee = await scopedActive(ctx, id);
          if (employee === null) return fail("NOT_FOUND", "employeeIds", id);
          const ready = await prepareRequest(ctx, {
            employee,
            onBehalf: true,
            clock,
            details: args.details,
            reason: args.reason,
            attachmentIds: [],
          });
          if (isRefusal(ready)) return ready;
          prepared.push(ready);
        }
        const saved = [];
        for (const ready of prepared)
          saved.push(await saveRequest(ctx, ready, clock));
        return {
          documentId: saved[0]!.id,
          extra: { numbers: saved.map((row) => row.number) },
        };
      },
    }),
});

const planView = async (ctx: TenantFunctionContext, plan: Plan) => {
  const parts = await adjustmentsOf(ctx, "hrInstallmentPlans", plan._id);
  return {
    ...plan,
    paidSatang: parts
      .filter((part) => part.status === "CONSUMED")
      .reduce((sum, part) => sum + part.amountSatang, 0),
    schedule: parts.map(({ payMonth, amountSatang, status }) => ({
      payMonth,
      amountSatang,
      status,
    })),
  };
};

export const installments = mutationWithOrg({
  args: {
    requestId: v.string(),
    status: v.optional(v.union(v.literal("ACTIVE"), v.literal("CANCELLED"))),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.payslipsManage,
  target: { table: "hrInstallmentPlans" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.installments.open",
      requestId,
      payload: args,
      table: "hrInstallmentPlans",
      kind: "ADVANCE",
      reach: "SITES",
      read: async () => {
        const scope = await siteScope(ctx);
        const page = await ctx.tenantDb
          .byIndex<Plan>("hrInstallmentPlans", "by_orgId_status_createdAt", [
            { field: "status", value: args.status ?? "ACTIVE" },
          ])
          .page({
            limit: 25,
            order: "desc",
            ...(args.cursor ? { cursor: args.cursor } : {}),
          });
        const items = [];
        for (const plan of page.page)
          if (await siteAllowed(ctx, scope, plan.warehouseId))
            items.push(await planView(ctx, plan));
        return {
          documentId: "plans",
          employeeIds: items.map((plan) => plan.employeeId),
          extra: {
            items,
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

export const createInstallments = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    title: v.string(),
    totalSatang: v.number(),
    installments: v.number(),
    firstPayMonth: v.string(),
    consentReference: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.payslipsManage,
  target: { table: "hrInstallmentPlans" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.installments.create",
      requestId: args.requestId,
      payload: args,
      table: "hrInstallmentPlans",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const employee = await scopedActive(ctx, args.employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const own = await ownMoney(ctx, employee._id);
        if (own) return own;
        const title = args.title.trim();
        if (title === "" || title.length > 100)
          return fail("TITLE_INVALID", "title");
        const consentReference = args.consentReference.trim();
        if (consentReference === "" || consentReference.length > 200)
          return fail("CONSENT_REQUIRED", "consentReference");
        if (!isPositiveSatang(args.totalSatang))
          return fail("AMOUNT_INVALID", "totalSatang");
        if (
          !Number.isSafeInteger(args.installments) ||
          args.installments < 1 ||
          args.installments > MAX_INSTALLMENTS ||
          args.installments > args.totalSatang
        )
          return fail("INSTALLMENTS_INVALID", "installments");
        if (
          !isPayMonth(args.firstPayMonth) ||
          args.firstPayMonth < clock.today.slice(0, 7)
        )
          return fail("PAY_MONTH_INVALID", "firstPayMonth");
        const id = (await ctx.tenantDb.insert("hrInstallmentPlans", {
          employeeId: employee._id,
          warehouseId: employee.warehouseId,
          title,
          totalSatang: args.totalSatang,
          installments: args.installments,
          firstPayMonth: args.firstPayMonth,
          consentReference,
          status: "ACTIVE",
          createdAt: clock.now,
          createdByUserId: ctx.tenant.actor._id,
          version: 1,
          updatedAt: clock.now,
          updatedByUserId: ctx.tenant.actor._id,
        })) as Id<"hrInstallmentPlans">;
        const refused = await schedulePayAdjustments(
          ctx,
          { table: "hrInstallmentPlans", id },
          splitEvenly(args.totalSatang, args.installments).map(
            (amountSatang, index) => ({
              employeeId: employee._id,
              payMonth: addMonths(args.firstPayMonth, index),
              direction: "DEDUCTION" as const,
              kind: "INSTALLMENT" as const,
              label: `${title} ${index + 1}/${args.installments}`,
              amountSatang,
              taxable: false,
              ssoWage: false,
            }),
          ),
        );
        // Every input was checked above; undo the plan if this ever differs.
        if (refused) throw new Error(`Instalments: ${refused.error.code}`);
        return { documentId: id, warehouseId: employee.warehouseId };
      },
    }),
});

export const cancelInstallments = mutationWithOrg({
  args: {
    requestId: v.string(),
    planId: v.id("hrInstallmentPlans"),
    reason: v.string(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.payslipsManage,
  target: { table: "hrInstallmentPlans", id: (args) => args.planId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.installments.cancel",
      requestId: args.requestId,
      payload: args,
      table: "hrInstallmentPlans",
      run: async () => {
        const plan = await ctx.tenantDb.get<Plan>(
          "hrInstallmentPlans",
          args.planId,
        );
        if (
          plan === null ||
          !(await siteAllowed(ctx, await siteScope(ctx), plan.warehouseId))
        )
          return fail("NOT_FOUND", "planId");
        const own = await ownMoney(ctx, plan.employeeId);
        if (own) return own;
        if (plan.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (plan.status !== "ACTIVE") return fail("ALREADY_CANCELLED");
        const reason = args.reason.trim();
        if (reason === "" || reason.length > 500)
          return fail("REASON_REQUIRED", "reason");
        // Parts payroll already deducted stay; only what is unpaid stops,
        // such as the rest of a plan a leaver can no longer repay.
        const refused = await voidPayAdjustments(
          ctx,
          "hrInstallmentPlans",
          plan._id,
          { unpaidOnly: true },
        );
        if (refused) return refused;
        await ctx.tenantDb.patch("hrInstallmentPlans", plan._id, {
          status: "CANCELLED",
          cancelReason: reason,
          version: plan.version + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        });
        return { documentId: plan._id, warehouseId: plan.warehouseId };
      },
    }),
});

/** The employee's own repayments and instalment plans. */
export const mine = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrInstallmentPlans" },
  handler: async (ctx) => {
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const plans = await ctx.tenantDb
      .byIndex<Plan>("hrInstallmentPlans", "by_orgId_employeeId_createdAt", [
        { field: "employeeId", value: employee._id },
      ])
      .take(50, "desc");
    return {
      ok: true as const,
      advanceRepayments: (await owedRepayments(ctx, employee._id)).map(
        ({ payMonth, amountSatang, label }) => ({
          payMonth,
          amountSatang,
          label,
        }),
      ),
      installments: await Promise.all(plans.map((plan) => planView(ctx, plan))),
    };
  },
});
