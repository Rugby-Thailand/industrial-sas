/**
 * What each employee is paid: salary history, tax and Social Security
 * choices, and provident fund membership. Reading any of it is an audited
 * command (`payAccess.ts`); audit rows name the changed fields and dates,
 * never an amount.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { BASIS_POINTS, isSatang, sumSatang } from "../model/hr/money";
import { payCommand } from "./payAccess";
import { itemsFor, itemsOfMonth } from "./payItems";
import {
  created,
  employeeOf,
  MAX_BATCH,
  needsSeparateApprover,
  ownRecord,
  pageArgs,
  salariesOf,
  scopeBlocker,
  stamp,
  type Row,
  type Salary,
} from "./payrollShared";
import {
  payrollProfileFields,
  payTypeValidator,
  providentFields,
} from "./schema/payroll";
import {
  fail,
  hrCommand,
  orgClock,
  type Employee,
  type Refusal,
} from "./shared";

/** Posted pays of one employee read for fund balances: twenty years. */
const MAX_POSTED = 600;

export const profileOf = async (
  ctx: TenantFunctionContext,
  employeeId: string,
) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrPayrollProfiles">>(
      "hrPayrollProfiles",
      "by_orgId_employeeId",
      [{ field: "employeeId", value: employeeId }],
    )
    .unique();
export const providentOf = async (
  ctx: TenantFunctionContext,
  employeeId: string,
) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrProvidentMembers">>(
      "hrProvidentMembers",
      "by_orgId_employeeId",
      [{ field: "employeeId", value: employeeId }],
    )
    .unique();

/** Last day a confirmed regular payroll already paid this employee for. */
async function paidThrough(ctx: TenantFunctionContext, employeeId: string) {
  const rows = await ctx.tenantDb
    .byIndex<Row>("hrPayrollRows", "by_orgId_employeeId_posted_to", [
      { field: "employeeId", value: employeeId },
      { field: "posted", value: true },
    ])
    .take(MAX_BATCH, "desc");
  return rows.find((row) => row.kind === "REGULAR")?.to ?? null;
}

async function editable(
  ctx: TenantFunctionContext,
  employeeId: string,
  separate: boolean,
): Promise<{ employee: Employee } | Refusal> {
  const employee = await employeeOf(ctx, employeeId);
  if (employee === null) return fail("NOT_FOUND", "employeeId");
  return separate && ownRecord(ctx, employee)
    ? fail("OWN_PAY_FORBIDDEN", "employeeId")
    : { employee };
}

/** Everything one person is paid from, opened for the person who asks. */
export const employeePay = mutationWithOrg({
  args: { requestId: v.string(), employeeId: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrSalaries" },
  handler: async (ctx, { requestId, employeeId }) =>
    await payCommand(ctx, {
      operation: "hr.salary.open",
      requestId,
      payload: { employeeId },
      table: "hrSalaries",
      kind: "SALARY",
      read: async () => {
        const employee = await employeeOf(ctx, employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_INVALID");
        const provident = await providentOf(ctx, employeeId);
        const posted =
          provident === null
            ? []
            : await ctx.tenantDb
                .byIndex<Row>(
                  "hrPayrollRows",
                  "by_orgId_employeeId_posted_to",
                  [
                    { field: "employeeId", value: employeeId },
                    { field: "posted", value: true },
                  ],
                )
                .all(MAX_POSTED);
        return {
          documentId: employee._id,
          employeeIds: [employee._id],
          extra: {
            employee: {
              id: employee._id,
              code: employee.code,
              name: employee.displayName,
            },
            salaries: await salariesOf(ctx, employeeId),
            /** Earnings and deductions of this month beside the salary. */
            items: await itemsFor(
              ctx,
              await itemsOfMonth(ctx, clock.today.slice(0, 7)),
              employeeId,
            ),
            profile: await profileOf(ctx, employeeId),
            provident: provident && {
              ...provident,
              balance: {
                employeeSatang: sumSatang([
                  provident.openingEmployeeSatang,
                  ...posted.map((row) => row.pvdEmployee),
                ]),
                employerSatang: sumSatang([
                  provident.openingEmployerSatang,
                  ...posted.map((row) => row.pvdEmployer),
                ]),
              },
            },
            paidThrough: await paidThrough(ctx, employeeId),
          },
        };
      },
    }),
});

/** Employees in code order with the salary in force on a date, or null. */
export const list = mutationWithOrg({
  args: {
    requestId: v.string(),
    date: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrSalaries" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.salary.list",
      requestId,
      payload: args,
      table: "hrSalaries",
      kind: "SALARY",
      read: async () => {
        if (!isIsoDate(args.date)) return fail("DATE_INVALID", "date");
        const page = await ctx.tenantDb
          .byIndex<Employee>("hrEmployees", "by_orgId_code", [])
          .page(pageArgs(args.cursor));
        const items = await Promise.all(
          page.page.map(async (employee) => {
            const [salary] = await ctx.tenantDb
              .byIndex<Salary>(
                "hrSalaries",
                "by_orgId_employeeId_effectiveDate",
                [{ field: "employeeId", value: employee._id }],
                {
                  field: "effectiveDate",
                  upper: { value: args.date, inclusive: true },
                },
              )
              .take(1, "desc");
            return {
              employeeId: employee._id,
              code: employee.code,
              name: employee.displayName,
              status: employee.status,
              salary: salary
                ? {
                    payType: salary.payType,
                    amountSatang: salary.amountSatang,
                    effectiveDate: salary.effectiveDate,
                  }
                : null,
            };
          }),
        );
        return {
          documentId: args.date,
          employeeIds: items
            .filter((item) => item.salary !== null)
            .map((item) => item.employeeId),
          extra: {
            items,
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

/**
 * Save salary changes for one or many employees at once. A date inside a
 * confirmed payroll is refused, so paid history always matches its salary.
 */
export const saveMany = mutationWithOrg({
  args: {
    requestId: v.string(),
    rows: v.array(
      v.object({
        employeeId: v.string(),
        effectiveDate: v.string(),
        payType: payTypeValidator,
        amountSatang: v.number(),
        reason: v.string(),
        /** 0 for a new date. */
        expectedVersion: v.number(),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrSalaries" },
  handler: async (ctx, { requestId, rows }) =>
    await hrCommand(ctx, {
      operation: "hr.salary.save",
      requestId,
      payload: { rows },
      table: "hrSalaries",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        if (rows.length === 0 || rows.length > 50)
          return fail("SALARY_ROWS_INVALID", "rows");
        const keys = rows.map(
          (row) => `${row.employeeId}:${row.effectiveDate}`,
        );
        if (new Set(keys).size !== keys.length)
          return fail("SALARY_ROWS_DUPLICATE", "rows");
        const requireSeparateApprover = await needsSeparateApprover(ctx);
        const plans: { employee: Employee; before: Salary | null }[] = [];
        for (const [index, row] of rows.entries()) {
          const at = (field: string) => `rows.${index}.${field}`;
          const found = await editable(
            ctx,
            row.employeeId,
            requireSeparateApprover,
          );
          if ("error" in found) return fail(found.error.code, at("employeeId"));
          if (!isIsoDate(row.effectiveDate))
            return fail("DATE_INVALID", at("effectiveDate"));
          if (!isSatang(row.amountSatang) || row.amountSatang === 0)
            return fail("AMOUNT_INVALID", at("amountSatang"));
          if (!row.reason.trim() || row.reason.length > 300)
            return fail("REASON_REQUIRED", at("reason"));
          const paid = await paidThrough(ctx, row.employeeId);
          if (paid !== null && row.effectiveDate <= paid)
            return fail("SALARY_DATE_LOCKED", at("effectiveDate"));
          const before =
            (await salariesOf(ctx, row.employeeId)).find(
              (salary) => salary.effectiveDate === row.effectiveDate,
            ) ?? null;
          if ((before?.version ?? 0) !== row.expectedVersion)
            return fail("VERSION_CONFLICT", at("expectedVersion"));
          plans.push({ employee: found.employee, before });
        }
        let last = "";
        for (const [index, { employee, before }] of plans.entries()) {
          const { payType, amountSatang, effectiveDate, reason } = rows[index]!;
          const fields = {
            payType,
            amountSatang,
            reason: reason.trim(),
            ...stamp(ctx, before),
          };
          if (before !== null) {
            last = before._id;
            await ctx.tenantDb.patch("hrSalaries", before._id, fields);
          } else
            last = await ctx.tenantDb.insert("hrSalaries", {
              employeeId: employee._id,
              effectiveDate,
              ...fields,
              ...created(ctx),
            });
        }
        return {
          documentId: last,
          changes: plans.map(({ employee }, index) => ({
            field: `salary:${employee._id}`,
            to: rows[index]!.effectiveDate,
          })),
        };
      },
    }),
});

/** Take back a salary change that no confirmed payroll has used yet. */
export const remove = mutationWithOrg({
  args: { requestId: v.string(), id: v.string(), expectedVersion: v.number() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrSalaries" },
  handler: async (ctx, { requestId, id, expectedVersion }) =>
    await hrCommand(ctx, {
      operation: "hr.salary.remove",
      requestId,
      payload: { id, expectedVersion },
      table: "hrSalaries",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const salary = await ctx.tenantDb.get<Salary>("hrSalaries", id);
        if (salary === null) return fail("NOT_FOUND", "id");
        if (salary.version !== expectedVersion) return fail("VERSION_CONFLICT");
        const requireSeparateApprover = await needsSeparateApprover(ctx);
        const found = await editable(
          ctx,
          salary.employeeId,
          requireSeparateApprover,
        );
        if ("error" in found) return found;
        const paid = await paidThrough(ctx, salary.employeeId);
        if (paid !== null && salary.effectiveDate <= paid)
          return fail("SALARY_DATE_LOCKED");
        await ctx.tenantDb.delete("hrSalaries", salary._id);
        return {
          documentId: salary._id,
          changes: [
            {
              field: `salary:${salary.employeeId}`,
              from: salary.effectiveDate,
            },
          ],
        };
      },
    }),
});

const changedFields = (
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
) =>
  Object.keys(after)
    .filter(
      (key) => JSON.stringify(before?.[key]) !== JSON.stringify(after[key]),
    )
    .map((field) => ({ field, to: "changed" }));

/** Create or replace the single row one employee has in a table. */
async function replaceOne(
  ctx: TenantFunctionContext,
  table: "hrPayrollProfiles" | "hrProvidentMembers",
  employeeId: Id<"hrEmployees">,
  before: Doc<"hrPayrollProfiles"> | Doc<"hrProvidentMembers"> | null,
  fields: Record<string, unknown>,
) {
  const values = { employeeId, ...fields, ...stamp(ctx, before) };
  const id: string =
    before === null
      ? await ctx.tenantDb.insert(table, {
          ...values,
          ...created(ctx),
        } as never)
      : before._id;
  if (before !== null)
    await ctx.tenantDb.patch(table, before._id, values as never);
  return { documentId: id, changes: changedFields(before, fields) };
}

export const saveProfile = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.string(),
    expectedVersion: v.number(),
    profile: v.object(payrollProfileFields),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrPayrollProfiles" },
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.profile.save",
      requestId,
      payload: args,
      table: "hrPayrollProfiles",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const requireSeparateApprover = await needsSeparateApprover(ctx);
        const found = await editable(
          ctx,
          args.employeeId,
          requireSeparateApprover,
        );
        if ("error" in found) return found;
        const before = await profileOf(ctx, args.employeeId);
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT");
        const { tax, opening, ssoNumber, ssoMember } = args.profile;
        const amounts = [
          tax.mode === "AUTOMATIC" ? (tax.allowancesSatang ?? 0) : 0,
          tax.mode === "FIXED" ? tax.amountSatang : 0,
          opening?.incomeSatang ?? 0,
          opening?.taxSatang ?? 0,
          opening?.ssoSatang ?? 0,
          opening?.pvdSatang ?? 0,
        ];
        if (!amounts.every(isSatang)) return fail("AMOUNT_INVALID");
        if (opening !== undefined && !/^20\d\d$/.test(opening.taxYear))
          return fail("TAX_YEAR_INVALID", "opening");
        const number = ssoNumber?.replace(/[\s-]/g, "");
        if (number && !/^\d{10,13}$/.test(number))
          return fail("SSO_NUMBER_INVALID", "ssoNumber");
        return await replaceOne(
          ctx,
          "hrPayrollProfiles",
          found.employee._id,
          before,
          { tax, ssoMember, ssoNumber: number || undefined, opening },
        );
      },
    }),
});

export const saveProvident = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.string(),
    expectedVersion: v.number(),
    membership: v.object(providentFields),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrProvidentMembers" },
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.provident.save",
      requestId,
      payload: args,
      table: "hrProvidentMembers",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const requireSeparateApprover = await needsSeparateApprover(ctx);
        const found = await editable(
          ctx,
          args.employeeId,
          requireSeparateApprover,
        );
        if ("error" in found) return found;
        const before = await providentOf(ctx, args.employeeId);
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT");
        const { membership } = args;
        if (
          !isIsoDate(membership.joinDate) ||
          (membership.leaveDate !== undefined &&
            (!isIsoDate(membership.leaveDate) ||
              membership.leaveDate < membership.joinDate))
        )
          return fail("DATE_INVALID");
        const rates: readonly (readonly [number | undefined, number])[] = [
          [membership.employeeBasisPoints, 1500],
          [membership.employerBasisPoints, BASIS_POINTS],
        ];
        if (
          rates.some(
            ([rate, max]) =>
              rate !== undefined &&
              !(Number.isInteger(rate) && rate >= 0 && rate <= max),
          )
        )
          return fail("PVD_RATE_INVALID");
        if (
          !isSatang(membership.openingEmployeeSatang) ||
          !isSatang(membership.openingEmployerSatang)
        )
          return fail("AMOUNT_INVALID");
        return await replaceOne(
          ctx,
          "hrProvidentMembers",
          found.employee._id,
          before,
          {
            memberNumber: membership.memberNumber?.trim() || undefined,
            joinDate: membership.joinDate,
            leaveDate: membership.leaveDate,
            employeeBasisPoints: membership.employeeBasisPoints,
            employerBasisPoints: membership.employerBasisPoints,
            openingEmployeeSatang: membership.openingEmployeeSatang,
            openingEmployerSatang: membership.openingEmployerSatang,
          },
        );
      },
    }),
});
