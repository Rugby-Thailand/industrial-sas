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
import { changedByReader } from "./accountEditors";
import {
  chosenIds,
  idleRun,
  refused,
  runCommand,
  runOf,
  RUNS,
} from "./payrollRunCommand";
import {
  MAX_BATCH,
  pageArgs,
  readBlocked,
  type Row,
  type Run,
} from "./payrollShared";
import { fail, isRefusal, memberName, type Refusal } from "./shared";

type BankFile = Doc<"hrBankFiles">;
export type BankDetails = Doc<"hrEmployeePayments">;
const FILES = "hrBankFiles";
/** Files one run keeps; each approval usually makes one. */
const MAX_FILES = 100;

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

/** Every bank file somebody stands in, the last one at the end. */
export const fileIdsOf = (row: Pick<Row, "bankFileIds" | "bankFileId">) =>
  row.bankFileIds ?? (row.bankFileId === undefined ? [] : [row.bankFileId]);

/** A part of a bank file as it was just read, before it is handed out. */
export interface BankPart {
  readonly run: Run;
  /** Everybody this part went through, and those it pays. */
  readonly read: readonly Row[];
  readonly paid: readonly Row[];
  /** The code it starts after; absent for the first part. */
  readonly cursor: string | undefined;
  /** The code the next part starts after; null when the file is whole. */
  readonly nextCursor: string | null;
}

/**
 * Remember a part of a bank file that is about to be handed out, or refuse to
 * hand it out. What is kept is what the file holds: an old request answered
 * again must hold the same people, and one that cannot is asked for anew.
 */
export async function noteBankFile(
  ctx: TenantFunctionContext,
  { run, read, paid, cursor, nextCursor }: BankPart,
  request: {
    readonly id: string;
    readonly repeated: boolean;
    /** The newest file the reader was told about. */
    readonly afterFileId: string | undefined;
  },
): Promise<Refusal | null> {
  const madeByUserId = ctx.tenant.actor._id;
  const files = await filesOf(ctx, run._id);
  if (request.repeated) {
    const its = files.find((file) => file.requestIds?.includes(request.id));
    const same =
      its === undefined
        ? paid.length === 0
        : its.withdrawn === undefined &&
          read.every(
            (row) => fileIdsOf(row).includes(its._id) === paid.includes(row),
          );
    return same ? null : fail("PAYROLL_FILE_INCOMPLETE", "requestId");
  }
  const out = files.filter((file) => file.withdrawn === undefined);
  const begun =
    cursor === undefined
      ? undefined
      : out.find(
          (file) => file.next === cursor && file.madeByUserId === madeByUserId,
        );
  if (cursor !== undefined && begun === undefined)
    return fail("PAYROLL_FILE_INCOMPLETE", "cursor");
  if (begun === undefined) {
    // Everybody not recorded as paid is in the new file once more.
    const newest = out.find((file) => file.next === undefined);
    if (newest !== undefined && newest._id !== request.afterFileId)
      return fail("PAYROLL_BANK_FILE_EXISTS", "afterFileId");
    if (paid.length === 0 && nextCursor === null) return null;
  }
  const id =
    begun?._id ??
    (await ctx.tenantDb.insert(FILES, {
      runId: run._id,
      madeAt: Date.now(),
      madeByUserId,
      people: 0,
    }));
  await ctx.tenantDb.patch(FILES, id, {
    people: (begun?.people ?? 0) + paid.length,
    requestIds: [...(begun?.requestIds ?? []), request.id],
    next: nextCursor ?? undefined,
  });
  for (const row of paid)
    await ctx.tenantDb.patch("hrPayrollRows", row._id, {
      bankFileIds: [...fileIdsOf(row), id].slice(-MAX_FILES),
      bankFileId: undefined,
    });
  return null;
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
      /** Whole; one that broke off halfway never reached anybody. */
      whole: file.next === undefined,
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
  fileIdsOf(row).length > 0
    ? ("FILE" as const)
    : row.net === 0
      ? ("NOTHING" as const)
      : bank?.method === "CASH"
        ? ("CASH" as const)
        : bank?.accountNumber
          ? ("BANK" as const)
          : ("NO_ACCOUNT" as const);

/** Until when the account of somebody in the run was approved. */
const approvedAt = (run: Run, row: Row) =>
  Math.max(run.confirmedAt ?? 0, row.accountApprovedAt ?? 0);
/** The account is another one than when the run was approved. */
export const accountChanged = (run: Run, row: Row, bank: BankDetails) =>
  bank.updatedAt > approvedAt(run, row);

/** The row this account is still to be approved for, or null. */
async function waitingRow(
  ctx: TenantFunctionContext,
  run: Run,
  bank: BankDetails,
): Promise<Row | null> {
  const row = await ctx.tenantDb
    .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeId", [
      { field: "runId", value: run._id },
      { field: "employeeId", value: bank.employeeId },
    ])
    .unique();
  return row !== null &&
    row.payment.status !== "PAID" &&
    ["FILE", "BANK"].includes(payVia(row, bank)) &&
    bank.method === "BANK" &&
    accountChanged(run, row, bank)
    ? row
    : null;
}

/**
 * People still to be paid whose account changed after the approval, and by
 * whom. No number. A page may be empty and still have a next one: the
 * accounts it went through belong to people this run does not pay.
 */
export const accounts = queryWithOrg({
  args: { runId: v.string(), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayrollRows" },
  handler: async (ctx, { runId, cursor }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const run = await runOf(ctx, runId);
    if (run === null) return { ok: false as const, code: "NOT_FOUND" };
    if (run.status !== "CONFIRMED")
      return { ok: true as const, items: [], nextCursor: null };
    const page = await ctx.tenantDb
      .byIndex<BankDetails>("hrEmployeePayments", "by_orgId_updatedAt", [], {
        field: "updatedAt",
        lower: { value: run.confirmedAt ?? 0, inclusive: false },
      })
      .page(pageArgs(cursor, MAX_BATCH));
    const items = [];
    for (const bank of page.page) {
      const row = await waitingRow(ctx, run, bank);
      if (row === null) continue;
      items.push({
        employeeId: row.employeeId,
        code: row.employeeCode,
        name: row.employeeName,
        at: bank.updatedAt,
        by: await memberName(ctx, bank.updatedByUserId),
        /** The reader changed it too, so somebody else approves it. */
        byMe: await changedByReader(ctx, bank, approvedAt(run, row)),
        /** Sent back with the approval of what was seen. */
        version: bank.version,
      });
    }
    return {
      ok: true as const,
      items,
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/**
 * Approve accounts that changed after the run was approved, as they were
 * seen. The bank file leaves these people out until then. Neither whoever
 * calculated the run nor anybody who changed the account since may do it.
 */
export const approveAccounts = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
    accounts: v.array(
      v.object({ employeeId: v.string(), version: v.number() }),
    ),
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
      if (args.accounts.length === 0 || args.accounts.length > MAX_BATCH)
        return fail("PAYROLL_EMPLOYEES_INVALID", "accounts");
      const people = await chosenIds(
        ctx,
        args.accounts.map((one) => one.employeeId),
        "accounts",
      );
      if (isRefusal(people)) return people;
      const rows: Row[] = [];
      for (const [index, employeeId] of people.entries()) {
        const bank = await ctx.tenantDb
          .byIndex<BankDetails>("hrEmployeePayments", "by_orgId_employeeId", [
            { field: "employeeId", value: employeeId },
          ])
          .unique();
        const row = bank && (await waitingRow(ctx, run, bank));
        if (bank === null || row === null) return fail("NOT_FOUND", "accounts");
        if (bank.version !== args.accounts[index]!.version)
          return fail("PAYMENT_STALE", "accounts");
        if (await changedByReader(ctx, bank, approvedAt(run, row)))
          return fail("PAY_ACCOUNT_OWN_CHANGE", "accounts");
        rows.push(row);
      }
      for (const row of rows)
        await ctx.tenantDb.patch("hrPayrollRows", row._id, {
          accountApprovedAt: Date.now(),
          accountApprovedByUserId: ctx.tenant.actor._id,
        });
      return {
        documentId: run._id,
        changes: rows.map((row) => ({
          field: `account:${row.employeeCode}`,
          to: "APPROVED",
        })),
      };
    }),
});
