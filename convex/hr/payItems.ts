/**
 * Recurring and one-month earnings and deductions, and who gets them. What
 * an item pays is read through an audited command (`payAccess.ts`).
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isSatang } from "../model/hr/money";
import type { PayItem } from "../model/hr/payrollCalc";
import { payCommand } from "./payAccess";
import { isPayMonth } from "./payAdjustments";
import {
  created,
  employeeOf,
  MAX_BATCH,
  needsSeparateApprover,
  ownRecord,
  pageArgs,
  scopeBlocker,
  stamp,
} from "./payrollShared";
import { payItemFields } from "./schema/payroll";
import { fail, hrCommand } from "./shared";

type Item = Doc<"hrPayItems">;
type ItemEmployee = Doc<"hrPayItemEmployees">;
const MAX_ITEMS = 200;
const ITEMS = { table: "hrPayItems" } as const;

const allItems = async (ctx: TenantFunctionContext) =>
  await ctx.tenantDb
    .byIndex<Item>("hrPayItems", "by_orgId_code", [])
    .all(MAX_ITEMS);

/** Active items of one pay month, read once per payroll step. */
export const itemsOfMonth = async (
  ctx: TenantFunctionContext,
  payMonth: string,
) =>
  (await allItems(ctx)).filter(
    (item) =>
      item.active &&
      (item.payMonth === undefined || item.payMonth === payMonth),
  );

/** The items one employee gets, at their own amount where one is set. */
export async function itemsFor(
  ctx: TenantFunctionContext,
  items: readonly Item[],
  employeeId: string,
): Promise<readonly PayItem[]> {
  const chosen = new Map(
    (
      await ctx.tenantDb
        .byIndex<ItemEmployee>("hrPayItemEmployees", "by_orgId_employeeId", [
          { field: "employeeId", value: employeeId },
        ])
        .all(MAX_ITEMS)
    ).map((row) => [row.itemId as string, row]),
  );
  return items
    .filter((item) => item.eligibility === "ALL" || chosen.has(item._id))
    .map((item) => ({
      id: item._id,
      code: item.code,
      name: item.name,
      direction: item.direction,
      amountSatang: chosen.get(item._id)?.amountSatang ?? item.amountSatang,
      recurring: item.payMonth === undefined,
      taxable: item.taxable,
      ssoWage: item.ssoWage,
      perfectAttendance: item.perfectAttendance,
      fullMonth: item.fullMonth === true,
    }));
}

export const list = mutationWithOrg({
  args: { requestId: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: ITEMS,
  handler: async (ctx, { requestId }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.items.open",
      requestId,
      payload: {},
      table: ITEMS.table,
      kind: "SALARY",
      read: async () => ({
        documentId: "items",
        employeeIds: [],
        extra: { items: await allItems(ctx) },
      }),
    }),
});

export const employees = mutationWithOrg({
  args: {
    requestId: v.string(),
    itemId: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayItemEmployees" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.item.employees.open",
      requestId,
      payload: args,
      table: "hrPayItemEmployees",
      kind: "SALARY",
      read: async () => {
        const page = await ctx.tenantDb
          .byIndex<ItemEmployee>(
            "hrPayItemEmployees",
            "by_orgId_itemId_employeeId",
            [{ field: "itemId", value: args.itemId }],
          )
          .page(pageArgs(args.cursor));
        return {
          documentId: args.itemId,
          employeeIds: page.page.map((row) => row.employeeId),
          extra: {
            items: await Promise.all(
              page.page.map(async (row) => {
                const employee = await employeeOf(ctx, row.employeeId);
                return {
                  employeeId: row.employeeId,
                  code: employee?.code ?? "",
                  name: employee?.displayName ?? "",
                  amountSatang: row.amountSatang ?? null,
                };
              }),
            ),
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.optional(v.string()),
    expectedVersion: v.number(),
    item: v.object(payItemFields),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: ITEMS,
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.item.save",
      requestId,
      payload: args,
      table: ITEMS.table,
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const items = await allItems(ctx);
        const before =
          args.id === undefined
            ? null
            : (items.find((item) => item._id === args.id) ?? null);
        if (args.id !== undefined && before === null)
          return fail("NOT_FOUND", "id");
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const item = {
          ...args.item,
          code: args.item.code.trim().toUpperCase(),
          name: args.item.name.trim(),
        };
        if (!/^[A-Z0-9_-]{1,20}$/.test(item.code))
          return fail("PAY_ITEM_CODE_INVALID", "code");
        if (items.some((row) => row.code === item.code && row !== before))
          return fail("PAY_ITEM_CODE_USED", "code");
        if (!item.name || item.name.length > 120)
          return fail("PAY_ITEM_NAME_INVALID", "name");
        if (!isSatang(item.amountSatang) || item.amountSatang === 0)
          return fail("AMOUNT_INVALID", "amountSatang");
        if (item.payMonth !== undefined && !isPayMonth(item.payMonth))
          return fail("PAY_MONTH_INVALID", "payMonth");
        // A deduction never lowers taxable or insured pay, and a lateness
        // deduction would be a fine, which payroll must not take.
        if (
          item.direction === "DEDUCTION" &&
          (item.taxable || item.ssoWage || item.perfectAttendance)
        )
          return fail("PAY_ITEM_DEDUCTION_INVALID", "direction");
        if (before === null && items.length >= MAX_ITEMS)
          return fail("PAY_ITEM_LIMIT");
        let id: string | undefined = before?._id;
        if (before !== null)
          await ctx.tenantDb.patch("hrPayItems", before._id, {
            payMonth: undefined,
            fullMonth: undefined,
            ...item,
            ...stamp(ctx, before),
          });
        else
          id = await ctx.tenantDb.insert("hrPayItems", {
            ...item,
            ...stamp(ctx, null),
            ...created(ctx),
          });
        return {
          documentId: id!,
          changes: [
            { field: "code", to: item.code },
            { field: "active", to: String(item.active) },
          ],
        };
      },
    }),
});

/** Add, re-price or remove the employees of a CHOSEN item. */
export const setEmployees = mutationWithOrg({
  args: {
    requestId: v.string(),
    itemId: v.string(),
    set: v.array(
      v.object({
        employeeId: v.string(),
        amountSatang: v.optional(v.number()),
      }),
    ),
    remove: v.array(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrPayItemEmployees" },
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.item.employees",
      requestId,
      payload: args,
      table: ITEMS.table,
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const item = await ctx.tenantDb.get<Item>(ITEMS.table, args.itemId);
        if (item === null) return fail("NOT_FOUND", "itemId");
        if (item.eligibility !== "CHOSEN")
          return fail("PAY_ITEM_NOT_CHOSEN", "itemId");
        const ids = [...args.set.map((row) => row.employeeId), ...args.remove];
        if (
          ids.length === 0 ||
          ids.length > MAX_BATCH ||
          new Set(ids).size !== ids.length
        )
          return fail("PAY_ITEM_EMPLOYEES_INVALID", "set");
        const requireSeparateApprover = await needsSeparateApprover(ctx);
        const plans: {
          employeeId: Id<"hrEmployees">;
          before: ItemEmployee | null;
        }[] = [];
        for (const [index, employeeId] of ids.entries()) {
          const employee = await employeeOf(ctx, employeeId);
          if (employee === null) return fail("NOT_FOUND", `employees.${index}`);
          if (requireSeparateApprover && ownRecord(ctx, employee))
            return fail("OWN_PAY_FORBIDDEN", `employees.${index}`);
          const amount = args.set[index]?.amountSatang;
          if (amount !== undefined && (!isSatang(amount) || amount === 0))
            return fail("AMOUNT_INVALID", `employees.${index}`);
          plans.push({
            employeeId: employee._id,
            before: await ctx.tenantDb
              .byIndex<ItemEmployee>(
                "hrPayItemEmployees",
                "by_orgId_itemId_employeeId",
                [
                  { field: "itemId", value: item._id },
                  { field: "employeeId", value: employee._id },
                ],
              )
              .unique(),
          });
        }
        for (const [index, { employeeId, before }] of plans.entries()) {
          const row = args.set[index];
          if (row === undefined) {
            if (before !== null)
              await ctx.tenantDb.delete("hrPayItemEmployees", before._id);
            continue;
          }
          const fields = {
            amountSatang: row.amountSatang,
            updatedAt: Date.now(),
            updatedByUserId: ctx.tenant.actor._id,
          };
          if (before !== null)
            await ctx.tenantDb.patch("hrPayItemEmployees", before._id, fields);
          else
            await ctx.tenantDb.insert("hrPayItemEmployees", {
              itemId: item._id,
              employeeId,
              ...(row.amountSatang === undefined
                ? {}
                : { amountSatang: row.amountSatang }),
              updatedAt: fields.updatedAt,
              updatedByUserId: fields.updatedByUserId,
            });
        }
        return {
          documentId: item._id,
          changes: [
            { field: "set", to: String(args.set.length) },
            { field: "removed", to: String(args.remove.length) },
          ],
        };
      },
    }),
});
