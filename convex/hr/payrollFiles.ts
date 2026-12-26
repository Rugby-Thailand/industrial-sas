/**
 * Payroll files, a bounded part at a time through one audited command. Each
 * part answers its own totals and the rows it had to leave out, so the sum of
 * the parts can be checked against the payroll before anyone pays from it.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { HR_PERMISSION } from "../lib/permissions";
import { CODE } from "../model/authorization/featureRegistry";
import { sumSatang } from "../model/hr/money";
import {
  certificateDue,
  payrollCsv,
  type PayrollFile,
} from "../model/hr/payrollFiles";
import { openPay, type PayAnswer, type PayOpened } from "./payAccess";
import { isPayMonth } from "./payAdjustments";
import {
  accountChanged,
  noteBankFile,
  type BankPart,
} from "./payrollBankFiles";
import {
  employeeOf,
  MAX_BATCH,
  paymentsBlocker,
  scopeBlocker,
  type Row,
} from "./payrollShared";
import { runOf } from "./payrollRunCommand";
import { providentOf } from "./salary";
import { fail, holds, hrCommand, isRefusal, type Refusal } from "./shared";

/** Rows one part of a monthly or yearly file reads before it stops. */
const PART_ROWS = 600;

const bankOf = async (ctx: TenantFunctionContext, employeeId: string) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrEmployeePayments">>(
      "hrEmployeePayments",
      "by_orgId_employeeId",
      [{ field: "employeeId", value: employeeId }],
    )
    .unique();
const personOf = async (ctx: TenantFunctionContext, employeeId: string) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrEmployeeProfiles">>(
      "hrEmployeeProfiles",
      "by_orgId_employeeId",
      [{ field: "employeeId", value: employeeId }],
    )
    .unique();

type LeftOut = {
  readonly employeeCode: string;
  readonly employeeName: string;
  readonly reason: string;
  readonly net: number;
};
/** What every part answers; `runTotals` is there for files of one run. */
type FilePart = {
  readonly csv: string;
  readonly totals: Readonly<Record<string, number>>;
  /** People missing from the file, or listed with something missing. */
  readonly leftOut: readonly LeftOut[];
  readonly nextCursor: string | null;
  readonly runTotals?: { readonly employees: number; readonly net: number };
};
/** A part, and everybody whose pay is in it or among those left out. */
type ReadPart = {
  readonly part: FilePart;
  readonly employeeIds: readonly Id<"hrEmployees">[];
  /** What is kept of a bank file: who it pays. */
  readonly bank?: BankPart;
};

const sum = (
  rows: readonly Row[],
  key:
    | "net"
    | "earnings"
    | "deductions"
    | "taxableIncome"
    | "tax"
    | "ssoWage"
    | "ssoEmployee"
    | "ssoEmployer"
    | "pvdEmployee"
    | "pvdEmployer",
) => sumSatang(rows.map((row) => row[key]));
const money = (satang: number) => ({ satang });

/** One part of a run, in employee code order. */
async function runPart(
  ctx: TenantFunctionContext,
  file: "BANK" | "REGISTER",
  runId: string,
  cursor: string | undefined,
): Promise<ReadPart | Refusal> {
  const run = await runOf(ctx, runId);
  if (run === null) return fail("NOT_FOUND", "period");
  if (run.status !== "CONFIRMED" && run.status !== "PAID")
    return fail("PAYROLL_STATUS_INVALID");
  const rows = await ctx.tenantDb
    .byIndex<Row>(
      "hrPayrollRows",
      "by_orgId_runId_employeeCode",
      [{ field: "runId", value: run._id }],
      cursor === undefined
        ? undefined
        : {
            field: "employeeCode",
            lower: { value: cursor, inclusive: false },
          },
    )
    .take(MAX_BATCH);
  const common = {
    nextCursor: rows.length === MAX_BATCH ? rows.at(-1)!.employeeCode : null,
    runTotals: { employees: run.totals.employees, net: run.totals.net },
  };
  const employeeIds = rows.map((row) => row.employeeId);
  if (file === "REGISTER") {
    const departments = new Map<string, string>();
    for (const { departmentId } of rows)
      if (departmentId !== undefined && !departments.has(departmentId))
        departments.set(
          departmentId,
          (
            await ctx.tenantDb.get<Doc<"hrDepartments">>(
              "hrDepartments",
              departmentId,
            )
          )?.name ?? "",
        );
    const part = {
      ...common,
      csv: payrollCsv(
        file,
        rows.map((row) => {
          const of = (category: string, direction = "EARNING") =>
            sumSatang(
              row.lines
                .filter(
                  (line) =>
                    line.category === category && line.direction === direction,
                )
                .map((line) => line.amountSatang),
            );
          return [
            run.number,
            row.payMonth,
            row.employeeCode,
            row.employeeName,
            departments.get(row.departmentId ?? "") ?? "",
            money(of("SALARY")),
            money(of("OVERTIME")),
            money(of("ITEM")),
            money(of("ADJUSTMENT")),
            money(row.earnings),
            money(of("UNPAID", "DEDUCTION")),
            money(row.ssoEmployee),
            money(row.tax),
            money(row.pvdEmployee),
            money(of("ITEM", "DEDUCTION") + of("ADJUSTMENT", "DEDUCTION")),
            money(row.deductions),
            money(row.net),
            money(row.ssoEmployer),
            money(row.pvdEmployer),
            row.payment.status,
          ];
        }),
        cursor === undefined,
      ),
      totals: {
        rows: rows.length,
        earnings: sum(rows, "earnings"),
        deductions: sum(rows, "deductions"),
        net: sum(rows, "net"),
      },
      leftOut: [],
    };
    return { part, employeeIds };
  }
  // Only money still to be sent by bank; everyone else is named instead.
  const paid: Row[] = [];
  const leftOut: LeftOut[] = [];
  const lines = [];
  for (const row of rows) {
    const bank = await bankOf(ctx, row.employeeId);
    const reason =
      row.payment.status === "PAID"
        ? "ALREADY_PAID"
        : row.net === 0
          ? "NOTHING_TO_PAY"
          : bank?.method === "CASH"
            ? "CASH"
            : !bank?.accountNumber
              ? "PAYMENT_DETAILS_MISSING"
              : accountChanged(run, row, bank)
                ? "ACCOUNT_CHANGED"
                : null;
    if (reason !== null) {
      leftOut.push({
        employeeCode: row.employeeCode,
        employeeName: row.employeeName,
        reason,
        net: row.net,
      });
      continue;
    }
    paid.push(row);
    lines.push([
      run.number,
      row.payDate,
      row.employeeCode,
      bank!.bankName ?? "",
      bank!.bankBranchCode ?? "",
      bank!.accountNumber!,
      bank!.accountName ?? row.employeeName,
      money(row.net),
    ]);
  }
  return {
    part: {
      ...common,
      csv: payrollCsv(file, lines, cursor === undefined),
      totals: { rows: paid.length, net: sum(paid, "net") },
      leftOut,
    },
    employeeIds,
    bank: { run, read: rows, paid, cursor, nextCursor: common.nextCursor },
  };
}

const PERIOD_INDEX = {
  SSO: ["by_orgId_posted_payMonth_employeeId", "payMonth"],
  PVD: ["by_orgId_posted_payMonth_employeeId", "payMonth"],
  PND1: ["by_orgId_posted_payDateMonth_employeeId", "payDateMonth"],
  PND1KOR: ["by_orgId_posted_taxYear_employeeId", "taxYear"],
  TAWI50: ["by_orgId_posted_taxYear_employeeId", "taxYear"],
} as const;

/** One part of a month or year over every confirmed run, person by person. */
async function periodPart(
  ctx: TenantFunctionContext,
  file: keyof typeof PERIOD_INDEX,
  period: string,
  cursor: string | undefined,
): Promise<ReadPart | Refusal> {
  const [index, field] = PERIOD_INDEX[file];
  if (field === "taxYear" ? !/^20\d\d$/.test(period) : !isPayMonth(period))
    return fail("PERIOD_INVALID", "period");
  const people = new Map<string, Row[]>();
  let after = cursor;
  let read = 0;
  let done = false;
  while (read < PART_ROWS) {
    const rows = await ctx.tenantDb
      .byIndex<Row>(
        "hrPayrollRows",
        index,
        [
          { field: "posted", value: true },
          { field, value: period },
        ],
        after === undefined
          ? undefined
          : { field: "employeeId", lower: { value: after, inclusive: false } },
      )
      .take(MAX_BATCH);
    read += rows.length;
    // A full batch may end inside one person's rows: leave them for the next.
    const last =
      rows.length === MAX_BATCH ? rows.at(-1)!.employeeId : undefined;
    for (const row of rows) {
      if (row.employeeId === last) break;
      people.set(row.employeeId, [...(people.get(row.employeeId) ?? []), row]);
      after = row.employeeId;
    }
    if (last === undefined) {
      done = true;
      break;
    }
    if (last === rows[0]!.employeeId) return fail("CAPACITY_DATA_LIMIT");
  }
  const monthly = file === "SSO" || file === "PVD";
  const lines = [];
  const used: Row[] = [];
  const leftOut: LeftOut[] = [];
  for (const [employeeId, rows] of people) {
    const relevant =
      file === "SSO"
        ? sum(rows, "ssoEmployee") > 0
        : file === "PVD"
          ? sum(rows, "pvdEmployee") + sum(rows, "pvdEmployer") > 0
          : sum(rows, "taxableIncome") > 0;
    if (!relevant) continue;
    const profile = await personOf(ctx, employeeId);
    const { employeeCode, employeeName } = rows.at(-1)!;
    used.push(...rows);
    // Still listed, so totals reconcile, but the gap is named.
    if (file !== "PVD" && !profile?.nationalId)
      leftOut.push({
        employeeCode,
        employeeName,
        reason: "NATIONAL_ID_MISSING",
        net: 0,
      });
    const name = [
      profile?.firstName ?? employeeName,
      profile?.lastName ?? "",
    ] as const;
    if (file === "PVD") {
      const member = await providentOf(ctx, employeeId);
      lines.push([
        period,
        employeeCode,
        member?.memberNumber ?? "",
        ...name,
        money(sum(rows, "pvdEmployee")),
        money(sum(rows, "pvdEmployer")),
      ]);
      continue;
    }
    const person = [
      period,
      employeeCode,
      profile?.nationalId ?? "",
      profile?.title ?? "",
      ...name,
    ];
    const tax = [
      money(sum(rows, "taxableIncome")),
      money(sum(rows, "tax")),
    ] as const;
    const address = [profile?.address, profile?.province, profile?.postalCode]
      .filter(Boolean)
      .join(" ");
    if (file === "SSO")
      lines.push([
        ...person,
        money(sum(rows, "ssoWage")),
        money(sum(rows, "ssoEmployee")),
        money(sum(rows, "ssoEmployer")),
      ]);
    else if (file === "PND1")
      lines.push([
        ...person,
        rows
          .map((row) => row.payDate)
          .sort()
          .at(-1)!,
        ...tax,
      ]);
    else if (file === "PND1KOR") lines.push([...person, address, ...tax]);
    else
      lines.push([
        ...person,
        address,
        ...tax,
        money(sum(rows, "ssoEmployee")),
        money(sum(rows, "pvdEmployee")),
        certificateDue(
          period,
          (await employeeOf(ctx, employeeId))?.employmentEndDate,
        ),
      ]);
  }
  return {
    part: {
      csv: payrollCsv(file, lines, cursor === undefined),
      totals: {
        rows: lines.length,
        ...(monthly
          ? {
              employee: sum(
                used,
                file === "SSO" ? "ssoEmployee" : "pvdEmployee",
              ),
              employer: sum(
                used,
                file === "SSO" ? "ssoEmployer" : "pvdEmployer",
              ),
            }
          : { income: sum(used, "taxableIncome"), tax: sum(used, "tax") }),
      },
      leftOut,
      nextCursor: done ? null : after!,
    },
    employeeIds: used.map((row) => row.employeeId),
  };
}

const TAX_FILE = [CODE.hrPayroll.update, HR_PERMISSION.privateRead] as const;
/**
 * What a file needs beyond reading payroll: account numbers go to who pays,
 * national IDs and addresses to who prepares payroll and may read them.
 */
const FILE_CODES: Readonly<Record<PayrollFile, readonly string[]>> = {
  BANK: [CODE.hrPayroll.recordPayment],
  SSO: TAX_FILE,
  PND1: TAX_FILE,
  PND1KOR: TAX_FILE,
  TAWI50: TAX_FILE,
  REGISTER: [],
  PVD: [],
};

/**
 * Permission, a recent sign-in, the part, and a record of whose pay is in
 * it. Asked again for a repeated request, which is answered without `run`.
 */
async function openPart(
  ctx: TenantFunctionContext,
  file: PayrollFile,
  period: string,
  cursor: string | undefined,
  request: Parameters<typeof noteBankFile>[2],
): Promise<PayAnswer<FilePart & { readonly expiresAt: number }> | Refusal> {
  const scope = scopeBlocker(ctx);
  if (scope) return scope;
  for (const code of FILE_CODES[file])
    if (!(await holds(ctx, code)))
      return fail(
        code === HR_PERMISSION.privateRead
          ? "PRIVATE_ACCESS_REQUIRED"
          : "PAYROLL_FILE_ACCESS_REQUIRED",
        "file",
      );
  if (file === "BANK") {
    const off = await paymentsBlocker(ctx);
    if (off) return off;
  }
  return await openPay(ctx, "FILE", async () => {
    const read =
      file === "BANK" || file === "REGISTER"
        ? await runPart(ctx, file, period, cursor)
        : await periodPart(ctx, file, period, cursor);
    if (isRefusal(read)) return read;
    if (read.bank !== undefined) {
      const refusal = await noteBankFile(ctx, read.bank, request);
      if (refusal) return refusal;
    }
    return {
      documentId: period,
      extra: read.part,
      employeeIds: read.employeeIds,
      changes: [
        { field: "file", to: file },
        { field: "rows", to: String(read.part.totals.rows ?? 0) },
      ],
    };
  });
}

export const download = mutationWithOrg({
  args: {
    requestId: v.string(),
    file: v.union(
      v.literal("BANK"),
      v.literal("REGISTER"),
      v.literal("SSO"),
      v.literal("PVD"),
      v.literal("PND1"),
      v.literal("PND1KOR"),
      v.literal("TAWI50"),
    ),
    /** A run ID (BANK, REGISTER), a month (SSO, PVD, PND1) or a year. */
    period: v.string(),
    cursor: v.optional(v.string()),
    /**
     * BANK, once a file was made: the newest one the reader knows of. A new
     * file pays everybody in it again who is not recorded as paid.
     */
    afterFileId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayrollRows" },
  handler: async (ctx, { requestId, file, period, cursor, afterFileId }) =>
    // `replay` and `run` both answer the whole part.
    (await hrCommand(ctx, {
      operation: "hr.payroll.file.download",
      requestId,
      payload: { file, period, cursor, afterFileId },
      table: "hrPayrollRuns",
      replay: async () => {
        const opened = await openPart(ctx, file, period, cursor, {
          id: requestId,
          repeated: true,
          afterFileId,
        });
        return isRefusal(opened) ? opened : opened.extra;
      },
      run: async () => {
        const opened = await openPart(ctx, file, period, cursor, {
          id: requestId,
          repeated: false,
          afterFileId,
        });
        if (isRefusal(opened)) return opened;
        const { employeeIds: _people, ...result } = opened;
        return result;
      },
    })) as Refusal | PayOpened<FilePart>,
});
