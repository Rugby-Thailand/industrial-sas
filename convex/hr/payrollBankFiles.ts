/**
 * What becomes of a bank file once it was downloaded: who made it, who is in
 * it, that the bank did not pay it when a run is opened again, and accounts
 * that changed between the approval and the file.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  chosenIds,
  idleRun,
  refused,
  runCommand,
  runOf,
  RUNS,
} from "./payrollRunCommand";
import { MAX_BATCH, readBlocked, type Row, type Run } from "./payrollShared";
import { fail, isRefusal, memberName } from "./shared";

type BankFile = Doc<"hrBankFiles">;
export type BankDetails = Doc<"hrEmployeePayments">;
const FILES = "hrBankFiles";
/** Files one run keeps; each approval usually makes one. */
const MAX_FILES = 100;
/** Accounts changed since an approval that one page looks through. */
const MAX_CHANGED = 500;

/** Newest first. */
const filesOf = async (ctx: TenantFunctionContext, runId: Run["_id"]) =>
  await ctx.tenantDb
    .byIndex<BankFile>(FILES, "by_orgId_runId_madeAt", [
      { field: "runId", value: runId },
    ])
    .take(MAX_FILES, "desc");

/** Whether a file the bank may still pay is with somebody. */
export const bankFileOut = async (
  ctx: TenantFunctionContext,
  runId: Run["_id"],
) => (await filesOf(ctx, runId)).some((file) => file.withdrawn === undefined);

/**
 * Remember a part of a bank file that is about to be handed out. The first
 * part starts the file, the others belong to the one the member began last.
 */
export async function noteBankFile(
  ctx: TenantFunctionContext,
  run: Run,
  rows: readonly Row[],
  part: "FIRST" | "NEXT" | "REPEATED",
) {
  const madeByUserId = ctx.tenant.actor._id;
  const known =
    part === "FIRST"
      ? undefined
      : (await filesOf(ctx, run._id)).find(
          (file) =>
            file.withdrawn === undefined && file.madeByUserId === madeByUserId,
        );
  // The same request answered twice is the same file.
  if (part === "REPEATED" && known !== undefined) return;
  const id =
    known?._id ??
    (await ctx.tenantDb.insert(FILES, {
      runId: run._id,
      madeAt: Date.now(),
      madeByUserId,
      people: 0,
    }));
  await ctx.tenantDb.patch(FILES, id, {
    people: (known?.people ?? 0) + rows.length,
  });
  for (const row of rows)
    await ctx.tenantDb.patch("hrPayrollRows", row._id, { bankFileId: id });
}

/** Keep the word that the bank did not pay any file of this run. */
export async function withdrawBankFiles(
  ctx: TenantFunctionContext,
  run: Run,
  reason: string,
) {
  for (const file of await filesOf(ctx, run._id))
    if (file.withdrawn === undefined)
      await ctx.tenantDb.patch(FILES, file._id, {
        withdrawn: { at: Date.now(), byUserId: ctx.tenant.actor._id, reason },
      });
}

/** The files of a run for its page. Counts and names, no amount. */
export const bankFilesView = async (
  ctx: TenantFunctionContext,
  runId: Run["_id"],
) =>
  await Promise.all(
    (await filesOf(ctx, runId)).map(async (file) => ({
      id: file._id,
      at: file.madeAt,
      by: await memberName(ctx, file.madeByUserId),
      people: file.people,
      withdrawn: file.withdrawn
        ? {
            at: file.withdrawn.at,
            by: await memberName(ctx, file.withdrawn.byUserId),
            reason: file.withdrawn.reason,
          }
        : null,
    })),
  );

/** How somebody gets their pay from an approved run. */
export const payVia = (row: Row, bank: BankDetails | null) =>
  row.bankFileId !== undefined
    ? ("FILE" as const)
    : row.net === 0
      ? ("NOTHING" as const)
      : bank?.method === "CASH"
        ? ("CASH" as const)
        : bank?.accountNumber
          ? ("BANK" as const)
          : ("NO_ACCOUNT" as const);

/** The account is another one than when the run was approved. */
export const accountChanged = (run: Run, row: Row, bank: BankDetails) =>
  bank.updatedAt > Math.max(run.confirmedAt ?? 0, row.accountApprovedAt ?? 0);

/** People still to be paid whose account changed since the approval. */
async function changedAccounts(ctx: TenantFunctionContext, run: Run) {
  const { rows: changed, truncated } = await ctx.tenantDb
    .byIndex<BankDetails>("hrEmployeePayments", "by_orgId_updatedAt", [], {
      field: "updatedAt",
      lower: { value: run.confirmedAt ?? 0, inclusive: false },
    })
    .upTo(MAX_CHANGED);
  const found: { row: Row; bank: BankDetails }[] = [];
  for (const bank of changed) {
    const row = await ctx.tenantDb
      .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeId", [
        { field: "runId", value: run._id },
        { field: "employeeId", value: bank.employeeId },
      ])
      .unique();
    if (
      row !== null &&
      row.payment.status !== "PAID" &&
      ["FILE", "BANK"].includes(payVia(row, bank)) &&
      bank.method === "BANK" &&
      accountChanged(run, row, bank)
    )
      found.push({ row, bank });
  }
  return { found, truncated };
}

/** Whose account changed after the approval, and by whom. No number. */
export const accounts = queryWithOrg({
  args: { runId: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayrollRows" },
  handler: async (ctx, { runId }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const run = await runOf(ctx, runId);
    if (run === null) return { ok: false as const, code: "NOT_FOUND" };
    const { found, truncated } =
      run.status === "CONFIRMED"
        ? await changedAccounts(ctx, run)
        : { found: [], truncated: false };
    return {
      ok: true as const,
      more: truncated,
      items: await Promise.all(
        found.map(async ({ row, bank }) => ({
          employeeId: row.employeeId,
          code: row.employeeCode,
          name: row.employeeName,
          at: bank.updatedAt,
          by: await memberName(ctx, bank.updatedByUserId),
          byMe: bank.updatedByUserId === ctx.tenant.actor._id,
        })),
      ),
    };
  },
});

/**
 * Approve accounts that changed after the run was approved. The bank file
 * leaves these people out until then. Neither whoever calculated the run nor
 * whoever changed the account may do it.
 */
export const approveAccounts = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
    employeeIds: v.array(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.approve,
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.accounts.approve", args, async () => {
      const run = await idleRun(ctx, args.runId, args.expectedVersion, [
        "CONFIRMED",
      ]);
      if (refused(run)) return run;
      if (run.calculatedByUserId === ctx.tenant.actor._id)
        return fail("PAYROLL_APPROVER_REQUIRED");
      if (args.employeeIds.length === 0 || args.employeeIds.length > MAX_BATCH)
        return fail("PAYROLL_EMPLOYEES_INVALID", "employeeIds");
      const people = await chosenIds(ctx, args.employeeIds, "employeeIds");
      if (isRefusal(people)) return people;
      const { found } = await changedAccounts(ctx, run);
      const chosen = found.filter(({ row }) => people.includes(row.employeeId));
      if (chosen.length !== people.length)
        return fail("NOT_FOUND", "employeeIds");
      if (
        chosen.some(({ bank }) => bank.updatedByUserId === ctx.tenant.actor._id)
      )
        return fail("PAY_ACCOUNT_OWN_CHANGE", "employeeIds");
      for (const { row } of chosen)
        await ctx.tenantDb.patch("hrPayrollRows", row._id, {
          accountApprovedAt: Date.now(),
          accountApprovedByUserId: ctx.tenant.actor._id,
        });
      return {
        documentId: run._id,
        changes: chosen.map(({ row }) => ({
          field: `account:${row.employeeCode}`,
          to: "APPROVED",
        })),
      };
    }),
});
