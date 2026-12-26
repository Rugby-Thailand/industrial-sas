/**
 * What every command on a pay run shares: the audited envelope, the check of
 * its version and state, and giving it back to whoever prepared it. Refusals
 * and audit rows never carry an amount.
 */
import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { deliverNotification } from "./notifications";
import { employeeOf, scopeBlocker, type Run } from "./payrollShared";
import {
  fail,
  hrCommand,
  isRefusal,
  type Employee,
  type Refusal,
} from "./shared";

export const MAX_CHOSEN = 500;
export const RUNS = { table: "hrPayrollRuns" } as const;

export const runOf = async (ctx: TenantFunctionContext, id: string) =>
  await ctx.tenantDb.get<Run>(RUNS.table, id);

/** Where a run stands. Counts only: an amount never leaves a command. */
async function progress(ctx: TenantFunctionContext, runId: string) {
  const run = await runOf(ctx, runId);
  return run === null
    ? fail("NOT_FOUND", "runId")
    : {
        status: run.status,
        version: run.version,
        work: run.work ? { kind: run.work.kind, step: run.work.step } : null,
        employees: run.totals.employees,
        blocked: run.totals.blocked,
        failure: run.failure ?? null,
      };
}

/** The audited envelope every run command shares. */
export const runCommand = async (
  ctx: TenantFunctionContext,
  operation: string,
  args: { readonly requestId: string } & Record<string, unknown>,
  run: () => Promise<
    | Refusal
    | {
        documentId: string;
        changes?: readonly { field: string; from?: string; to?: string }[];
      }
  >,
) => {
  const { requestId, ...payload } = args;
  return await hrCommand(ctx, {
    operation,
    requestId,
    payload,
    table: RUNS.table,
    replay: async (id) => await progress(ctx, id),
    run: async () => {
      const scope = scopeBlocker(ctx);
      if (scope) return scope;
      const result = await run();
      if (isRefusal(result)) return result;
      const extra = await progress(ctx, result.documentId);
      return isRefusal(extra) ? extra : { ...result, extra };
    },
  });
};

/** The run at the version the caller saw, with no stage under way. */
export async function idleRun(
  ctx: TenantFunctionContext,
  runId: string,
  expectedVersion: number,
  statuses: readonly Run["status"][],
): Promise<Run | Refusal> {
  const run = await runOf(ctx, runId);
  if (run === null) return fail("NOT_FOUND", "runId");
  if (run.work !== undefined) return fail("PAYROLL_BUSY");
  if (!statuses.includes(run.status)) return fail("PAYROLL_STATUS_INVALID");
  return run.version === expectedVersion
    ? run
    : fail("VERSION_CONFLICT", "expectedVersion");
}
export const refused = (value: Run | Refusal): value is Refusal =>
  isRefusal(value);

export async function chosenIds(
  ctx: TenantFunctionContext,
  ids: readonly string[],
  field: string,
): Promise<readonly Id<"hrEmployees">[] | Refusal> {
  if (ids.length > MAX_CHOSEN || new Set(ids).size !== ids.length)
    return fail("PAYROLL_EMPLOYEES_INVALID", field);
  const found: Id<"hrEmployees">[] = [];
  for (const id of ids) {
    const employee = await employeeOf(ctx, id);
    if (employee === null) return fail("NOT_FOUND", field);
    found.push(employee._id);
  }
  return found;
}

export const reasonOf = (text: string): string | Refusal => {
  const reason = text.trim();
  return !reason || reason.length > 300
    ? fail("REASON_REQUIRED", "reason")
    : reason;
};
export const sentBack = (ctx: TenantFunctionContext, reason: string) => ({
  reason,
  at: Date.now(),
  byUserId: ctx.tenant.actor._id,
});

/**
 * Tell whoever calculated that the run is back with them. The notice names
 * the month only: the reason may speak of somebody's pay, and stays on the
 * payroll page.
 */
export async function tellWhoCalculated(ctx: TenantFunctionContext, run: Run) {
  const userId = run.calculatedByUserId;
  if (userId === undefined || userId === ctx.tenant.actor._id) return;
  const employee = await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
      { field: "userId", value: userId },
    ])
    .unique();
  // Without an employee record there is nowhere to deliver a notice.
  if (employee === null) return;
  await deliverNotification(ctx, {
    employeeId: employee._id,
    event: "PAYROLL_SENT_BACK",
    title: run.payMonth,
    resourceId: run.payMonth,
    eventKey: `payroll-sent-back:${run._id}:${run.version}`,
  });
}
