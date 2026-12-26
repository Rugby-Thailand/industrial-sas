/** Who has actually been paid from a confirmed run, person by person. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutationWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  MAX_BATCH,
  paymentsBlocker,
  scopeBlocker,
  stamp,
  type Row,
} from "./payrollShared";
import { runOf } from "./payrollRunCommand";
import { releaseSlip } from "./payrollSlips";
import { definedFields, fail, hrCommand } from "./shared";

/**
 * Record transfers that succeeded or failed. A failed one can be recorded
 * again later. A paid row refuses a second payment, but may be marked failed
 * with a reason when the bank returns the money; the run then waits again.
 * Refused, also for a repeated request, while the organization does not pay
 * from here.
 */
export const record = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    results: v.array(
      v.object({
        rowId: v.string(),
        status: v.union(v.literal("PAID"), v.literal("FAILED")),
        reference: v.optional(v.string()),
        reason: v.optional(v.string()),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.recordPayment,
  target: { table: "hrPayrollRuns" },
  handler: async (ctx, { requestId, runId, results }) => {
    const blocker = async () =>
      scopeBlocker(ctx) ?? (await paymentsBlocker(ctx));
    const answer = async () => {
      const run = await runOf(ctx, runId);
      return run === null
        ? fail("NOT_FOUND", "runId")
        : {
            status: run.status,
            paid: run.totals.paid,
            employees: run.totals.employees,
          };
    };
    return await hrCommand(ctx, {
      operation: "hr.payroll.payment.record",
      requestId,
      payload: { runId, results },
      table: "hrPayrollRuns",
      replay: async () => (await blocker()) ?? (await answer()),
      run: async () => {
        const blocked = await blocker();
        if (blocked) return blocked;
        const run = await runOf(ctx, runId);
        if (run === null) return fail("NOT_FOUND", "runId");
        if (run.work !== undefined) return fail("PAYROLL_BUSY");
        if (run.status !== "CONFIRMED" && run.status !== "PAID")
          return fail("PAYROLL_STATUS_INVALID");
        if (
          results.length === 0 ||
          results.length > MAX_BATCH ||
          new Set(results.map((result) => result.rowId)).size !== results.length
        )
          return fail("PAYMENT_ROWS_INVALID", "results");
        const rows: Row[] = [];
        for (const [index, result] of results.entries()) {
          const row = await ctx.tenantDb.get<Row>(
            "hrPayrollRows",
            result.rowId,
          );
          if (row === null || row.runId !== run._id)
            return fail("NOT_FOUND", `results.${index}`);
          if (result.status === "PAID" && row.payment.status === "PAID")
            return fail("PAYMENT_ALREADY_RECORDED", `results.${index}`);
          if (result.status === "FAILED" && !result.reason?.trim())
            return fail("REASON_REQUIRED", `results.${index}`);
          if (
            (result.reason?.length ?? 0) > 300 ||
            (result.reference?.length ?? 0) > 120
          )
            return fail("PAYMENT_TEXT_INVALID", `results.${index}`);
          rows.push(row);
        }
        let paid = run.totals.paid;
        for (const [index, row] of rows.entries()) {
          const result = results[index]!;
          const bank = await ctx.tenantDb
            .byIndex<Doc<"hrEmployeePayments">>(
              "hrEmployeePayments",
              "by_orgId_employeeId",
              [{ field: "employeeId", value: row.employeeId }],
            )
            .unique();
          if (result.status === "PAID") paid += 1;
          else if (row.payment.status === "PAID") paid -= 1;
          await ctx.tenantDb.patch("hrPayrollRows", row._id, {
            payment: {
              status: result.status,
              attempts: row.payment.attempts + 1,
              at: Date.now(),
              byUserId: ctx.tenant.actor._id,
              ...definedFields({
                method: bank?.method,
                reference: result.reference?.trim() || undefined,
                reason: result.reason?.trim() || undefined,
              }),
            },
          });
          if (result.status === "PAID") await releaseSlip(ctx, row);
        }
        // The confirm counted the rows themselves, so every row paid is
        // exactly this count.
        const complete =
          run.totals.employees > 0 && paid >= run.totals.employees;
        await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
          totals: { ...run.totals, paid },
          status: complete ? "PAID" : "CONFIRMED",
          paidAt: complete ? Date.now() : undefined,
          ...stamp(ctx, run),
        });
        const extra = await answer();
        if ("error" in extra) return extra;
        return {
          documentId: run._id,
          extra,
          changes: results.map((result) => ({
            field: `payment:${result.rowId}`,
            to: result.status,
          })),
        };
      },
    });
  },
});
