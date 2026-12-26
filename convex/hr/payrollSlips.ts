/**
 * Calculated payslips. An employee lists their own released slips without
 * figures and opens one through an audited command after signing in again,
 * exactly as imported payslips do (`payslips.ts`, which stays separate).
 */
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { deliverNotification } from "./notifications";
import { companyProfile } from "./org";
import { paySignIn, type PayOpened } from "./payAccess";
import { pageArgs, type Row, type Run } from "./payrollShared";
import {
  fail,
  hrCommand,
  isRefusal,
  linkedEmployee,
  type Refusal,
} from "./shared";

const ROWS = { table: "hrPayrollRows" } as const;

/**
 * Let the employee see this row and tell them once per run. Its own event:
 * PAYSLIP_PUBLISHED names an imported payslip, whose row is in another table.
 */
export async function releaseSlip(ctx: TenantFunctionContext, row: Row) {
  if (row.releasedAt !== undefined) return;
  await ctx.tenantDb.patch(ROWS.table, row._id, { releasedAt: Date.now() });
  const id = await deliverNotification(ctx, {
    employeeId: row.employeeId,
    event: "PAYROLL_SLIP_RELEASED",
    eventKey: `payroll-payslip:${row.runId}`,
    title: "Payslip released",
    resourceId: row._id,
  });
  // A reopened and recalculated run replaced the row the notice named.
  await ctx.tenantDb.patch("hrNotifications", id, { resourceId: row._id });
}

const metadata = (row: Row) => ({
  id: row._id,
  kind: row.kind,
  payMonth: row.payMonth,
  from: row.from,
  to: row.to,
  payDate: row.payDate,
  releasedAt: row.releasedAt,
  /** The transfer is recorded; a payslip may be out before that. */
  paid: row.payment.status === "PAID",
});

export const self = queryWithOrg({
  args: { cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: ROWS,
  handler: async (ctx, { cursor }) => {
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const page = await ctx.tenantDb
      .byIndex<Row>(
        ROWS.table,
        "by_orgId_employeeId_releasedAt",
        [{ field: "employeeId", value: employee._id }],
        { field: "releasedAt", lower: { value: 0, inclusive: true } },
      )
      .page({ ...pageArgs(cursor, 24), order: "desc" });
    return {
      ok: true as const,
      items: page.page.map(metadata),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

async function opened(ctx: TenantFunctionContext, rowId: string) {
  const employee = await linkedEmployee(ctx);
  const row = await ctx.tenantDb.get<Row>(ROWS.table, rowId);
  if (
    employee === null ||
    row === null ||
    row.employeeId !== employee._id ||
    row.releasedAt === undefined
  )
    return fail("NOT_FOUND");
  const run = await ctx.tenantDb.get<Run>("hrPayrollRuns", row.runId);
  if (run?.status !== "CONFIRMED" && run?.status !== "PAID")
    return fail("NOT_FOUND");
  const signIn = await paySignIn(ctx);
  if (isRefusal(signIn)) return signIn;
  const company = await companyProfile(ctx);
  return {
    ...metadata(row),
    expiresAt: signIn.expiresAt,
    company: company && { name: company.name, taxId: company.taxId },
    employee: { code: row.employeeCode, name: row.employeeName },
    lines: row.lines.map(({ sourceId: _source, ...line }) => line),
    earnings: row.earnings,
    deductions: row.deductions,
    net: row.net,
    employer: {
      ssoSatang: row.ssoEmployer,
      pvdSatang: row.pvdEmployer,
    },
    payment: { status: row.payment.status, at: row.payment.at ?? null },
  };
}

type Opened = Awaited<ReturnType<typeof opened>>;

/** Amounts leave only through this audited command, never a subscription. */
export const open = mutationWithOrg({
  args: { requestId: v.string(), rowId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: ROWS,
  handler: async (ctx, { requestId, rowId }) =>
    // `replay` and `run` both answer everything `opened` found.
    (await hrCommand(ctx, {
      operation: "hr.payroll.payslip.open",
      requestId,
      payload: { rowId },
      table: ROWS.table,
      replay: async () => await opened(ctx, rowId),
      run: async () => {
        const extra = await opened(ctx, rowId);
        return isRefusal(extra) ? extra : { documentId: rowId, extra };
      },
    })) as Refusal | PayOpened<Exclude<Opened, Refusal>>,
});
