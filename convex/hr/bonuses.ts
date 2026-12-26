/**
 * Bonus, commission and other one-off pay for many people at once. One
 * approval turns each line into a pay adjustment the month's payroll takes.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { addDays } from "../model/hr/calendar";
import { isSatang, percentOf, sumSatang } from "../model/hr/money";
import { salaryOn } from "../model/hr/payrollCalc";
import { payCommand } from "./payAccess";
import {
  addMonths,
  adjustmentsOf,
  isPayMonth,
  schedulePayAdjustments,
  voidPayAdjustments,
} from "./payAdjustments";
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
} from "./payrollShared";
import { payBatchFields } from "./schema/payroll";
import {
  definedFields,
  fail,
  holds,
  hrCommand,
  linkedEmployee,
  memberName,
} from "./shared";

type Batch = Doc<"hrPayBatches">;
type Line = Doc<"hrPayBatchLines">;
const BATCHES = { table: "hrPayBatches" } as const;
/** Ten years of monthly salary: a typing slip, not a bonus. */
const MAX_SALARY_BASIS_POINTS = 1_200_000;

const linesOf = async (ctx: TenantFunctionContext, batchId: string) =>
  await ctx.tenantDb
    .byIndex<Line>("hrPayBatchLines", "by_orgId_batchId_employeeId", [
      { field: "batchId", value: batchId },
    ])
    .all(MAX_BATCH);

export const create = mutationWithOrg({
  args: {
    requestId: v.string(),
    ...payBatchFields,
    lines: v.array(
      v.object({
        employeeId: v.string(),
        /** Exactly one: an amount, or months of salary (15000 = 1.5). */
        amountSatang: v.optional(v.number()),
        salaryBasisPoints: v.optional(v.number()),
        note: v.optional(v.string()),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: BATCHES,
  handler: async (ctx, { requestId, lines, ...batch }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.bonus.create",
      requestId,
      payload: { ...batch, lines },
      table: BATCHES.table,
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const label = batch.label.trim();
        if (!label || label.length > 120)
          return fail("BONUS_LABEL_INVALID", "label");
        if (!isPayMonth(batch.payMonth))
          return fail("PAY_MONTH_INVALID", "payMonth");
        if (
          batch.direction === "DEDUCTION" &&
          (batch.kind !== "ONE_OFF" || batch.taxable || batch.ssoWage)
        )
          return fail("BONUS_DEDUCTION_INVALID", "direction");
        if (
          lines.length === 0 ||
          lines.length > MAX_BATCH ||
          new Set(lines.map((line) => line.employeeId)).size !== lines.length
        )
          return fail("BONUS_LINES_INVALID", "lines");
        const monthEnd = addDays(`${addMonths(batch.payMonth, 1)}-01`, -1);
        const ready: Omit<
          Line,
          "_id" | "_creationTime" | "orgId" | "batchId"
        >[] = [];
        for (const [index, line] of lines.entries()) {
          const at = `lines.${index}`;
          const employee = await employeeOf(ctx, line.employeeId);
          if (employee === null) return fail("NOT_FOUND", at);
          let amount = line.amountSatang;
          if ((amount === undefined) === (line.salaryBasisPoints === undefined))
            return fail("AMOUNT_INVALID", at);
          if (line.salaryBasisPoints !== undefined) {
            const salary = salaryOn(
              await salariesOf(ctx, employee._id),
              monthEnd,
            );
            if (salary?.payType !== "MONTHLY")
              return fail("BONUS_NEEDS_MONTHLY_SALARY", at);
            if (
              !Number.isInteger(line.salaryBasisPoints) ||
              line.salaryBasisPoints <= 0 ||
              line.salaryBasisPoints > MAX_SALARY_BASIS_POINTS
            )
              return fail("AMOUNT_INVALID", at);
            amount = percentOf(salary.amountSatang, line.salaryBasisPoints);
          }
          if (!isSatang(amount) || amount === 0)
            return fail("AMOUNT_INVALID", at);
          if ((line.note?.length ?? 0) > 300)
            return fail("BONUS_NOTE_INVALID", at);
          ready.push({
            employeeId: employee._id,
            amountSatang: amount,
            ...definedFields({
              salaryBasisPoints: line.salaryBasisPoints,
              note: line.note?.trim() || undefined,
            }),
          });
        }
        const batchId = await ctx.tenantDb.insert("hrPayBatches", {
          ...batch,
          label,
          status: "PENDING",
          employees: ready.length,
          totalSatang: sumSatang(ready.map((line) => line.amountSatang)),
          ...stamp(ctx, null),
          ...created(ctx),
        });
        for (const line of ready)
          await ctx.tenantDb.insert("hrPayBatchLines", {
            batchId: batchId as Id<"hrPayBatches">,
            ...line,
          });
        return {
          documentId: batchId,
          changes: [
            { field: "kind", to: batch.kind },
            { field: "payMonth", to: batch.payMonth },
            { field: "employees", to: String(ready.length) },
          ],
        };
      },
    }),
});

export const decide = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.string(),
    expectedVersion: v.number(),
    outcome: v.union(v.literal("APPROVED"), v.literal("REJECTED")),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.approve,
  target: BATCHES,
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.bonus.decide",
      requestId,
      payload: args,
      table: BATCHES.table,
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const batch = await ctx.tenantDb.get<Batch>(BATCHES.table, args.id);
        if (batch === null) return fail("NOT_FOUND", "id");
        if (batch.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (batch.status !== "PENDING") return fail("BONUS_STATUS_INVALID");
        const reason = args.reason?.trim();
        if (
          (reason?.length ?? 0) > 300 ||
          (args.outcome === "REJECTED" && !reason)
        )
          return fail("REASON_REQUIRED", "reason");
        const lines = await linesOf(ctx, batch._id);
        if (args.outcome === "APPROVED") {
          const requireSeparateApprover = await needsSeparateApprover(ctx);
          if (requireSeparateApprover) {
            if (batch.createdByUserId === ctx.tenant.actor._id)
              return fail("PAYROLL_APPROVER_REQUIRED");
            const self = await linkedEmployee(ctx);
            if (
              self !== null &&
              ownRecord(ctx, self) &&
              lines.some((line) => line.employeeId === self._id)
            )
              return fail("SELF_REVIEW");
          }
          for (const line of lines) {
            const refused = await schedulePayAdjustments(
              ctx,
              { table: "hrPayBatchLines", id: line._id },
              [
                {
                  employeeId: line.employeeId,
                  payMonth: batch.payMonth,
                  direction: batch.direction,
                  kind: batch.kind,
                  label: batch.label,
                  amountSatang: line.amountSatang,
                  taxable: batch.taxable,
                  ssoWage: batch.ssoWage,
                },
              ],
            );
            // Unreachable for a first approval; throw so no part survives.
            if (refused) throw new Error(refused.error.code);
          }
        }
        await ctx.tenantDb.patch("hrPayBatches", batch._id, {
          status: args.outcome,
          decidedAt: Date.now(),
          decidedByUserId: ctx.tenant.actor._id,
          ...(reason ? { decisionReason: reason } : {}),
          ...stamp(ctx, batch),
        });
        return {
          documentId: batch._id,
          changes: [{ field: "status", from: "PENDING", to: args.outcome }],
        };
      },
    }),
});

/** Withdraw a batch; once approved, only an approver may, and only unpaid. */
export const cancel = mutationWithOrg({
  args: { requestId: v.string(), id: v.string(), expectedVersion: v.number() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: BATCHES,
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.bonus.cancel",
      requestId,
      payload: args,
      table: BATCHES.table,
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const batch = await ctx.tenantDb.get<Batch>(BATCHES.table, args.id);
        if (batch === null) return fail("NOT_FOUND", "id");
        if (batch.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (batch.status !== "PENDING" && batch.status !== "APPROVED")
          return fail("BONUS_STATUS_INVALID");
        if (batch.status === "APPROVED") {
          if (!(await holds(ctx, CODE.hrPayroll.approve)))
            return fail("PAYROLL_APPROVER_REQUIRED");
          const lines = await linesOf(ctx, batch._id);
          for (const line of lines)
            if (
              (await adjustmentsOf(ctx, "hrPayBatchLines", line._id)).some(
                (row) => row.status === "CONSUMED",
              )
            )
              return fail("PAYROLL_LOCKED");
          for (const line of lines)
            await voidPayAdjustments(ctx, "hrPayBatchLines", line._id);
        }
        await ctx.tenantDb.patch("hrPayBatches", batch._id, {
          status: "CANCELLED",
          ...stamp(ctx, batch),
        });
        return {
          documentId: batch._id,
          changes: [{ field: "status", from: batch.status, to: "CANCELLED" }],
        };
      },
    }),
});

export const list = mutationWithOrg({
  args: {
    requestId: v.string(),
    status: v.optional(
      v.union(
        v.literal("PENDING"),
        v.literal("APPROVED"),
        v.literal("REJECTED"),
        v.literal("CANCELLED"),
      ),
    ),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: BATCHES,
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.bonus.list",
      requestId,
      payload: args,
      table: BATCHES.table,
      kind: "EXTRA",
      read: async () => {
        const { status, cursor } = args;
        const page = await (
          status === undefined
            ? ctx.tenantDb.byIndex<Batch>(
                BATCHES.table,
                "by_orgId_payMonth",
                [],
              )
            : ctx.tenantDb.byIndex<Batch>(
                BATCHES.table,
                "by_orgId_status_payMonth",
                [{ field: "status", value: status }],
              )
        ).page({ ...pageArgs(cursor), order: "desc" });
        // The total of a batch for one person is that person's bonus.
        const single = await Promise.all(
          page.page
            .filter((batch) => batch.employees === 1)
            .map((batch) => linesOf(ctx, batch._id)),
        );
        return {
          documentId: "batches",
          employeeIds: single.flat().map((line) => line.employeeId),
          extra: {
            items: page.page,
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

export const detail = mutationWithOrg({
  args: { requestId: v.string(), id: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: BATCHES,
  handler: async (ctx, { requestId, id }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.bonus.open",
      requestId,
      payload: { id },
      table: BATCHES.table,
      kind: "EXTRA",
      read: async () => {
        const batch = await ctx.tenantDb.get<Batch>(BATCHES.table, id);
        if (batch === null) return fail("NOT_FOUND", "id");
        const lines = await linesOf(ctx, batch._id);
        return {
          documentId: batch._id,
          employeeIds: lines.map((line) => line.employeeId),
          extra: {
            batch: {
              ...batch,
              createdBy: await memberName(ctx, batch.createdByUserId),
              decidedBy: await memberName(ctx, batch.decidedByUserId),
            },
            lines: await Promise.all(
              lines.map(async (line) => {
                const employee = await employeeOf(ctx, line.employeeId);
                const [adjustment] = await adjustmentsOf(
                  ctx,
                  "hrPayBatchLines",
                  line._id,
                );
                return {
                  employeeId: line.employeeId,
                  code: employee?.code ?? "",
                  name: employee?.displayName ?? "",
                  amountSatang: line.amountSatang,
                  salaryBasisPoints: line.salaryBasisPoints ?? null,
                  note: line.note ?? null,
                  payroll: adjustment?.status ?? null,
                };
              }),
            ),
          },
        };
      },
    }),
});
