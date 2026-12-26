/**
 * Payroll screens. Queries answer where a run stands and how many people it
 * covers; every amount comes from an audited command (`payAccess.ts`).
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { payCommand } from "./payAccess";
import { addMonths, isPayMonth } from "./payAdjustments";
import {
  employeeOf,
  MAX_BATCH,
  pageArgs,
  paymentsOn,
  readBlocked,
  scopeBlocker,
  type Row,
  type Run,
} from "./payrollShared";
import { bankFilesView, payVia, type BankDetails } from "./payrollBankFiles";
import { isApproved, isWholeCompany, runsOfMonth } from "./payrollDates";
import { runOf } from "./payrollRunCommand";
import { anyDaysOpen } from "./payrollUnpaidDays";
import { payrollRunStatus } from "./schema/payroll";
import { fail, hrCommand, memberName } from "./shared";

type Adjustment = Doc<"hrPayAdjustments">;
const RUNS = { table: "hrPayrollRuns" } as const;
const MAX_YEAR_RUNS = 500;

/** A run as a query may answer it: states, dates and counts, no amount. */
function runView({
  totals,
  notices,
  work,
  employeeIds,
  excludedEmployeeIds,
  sentBack: _sentBack,
  ...run
}: Run) {
  return {
    ...run,
    totals: {
      employees: totals.employees,
      blocked: totals.blocked,
      warned: totals.warned,
      paid: totals.paid,
    },
    notices: (notices ?? []).map(({ employeeId, employeeCode, code }) => ({
      employeeId,
      employeeCode,
      code,
    })),
    work: work ? { kind: work.kind, step: work.step } : null,
    chosen: employeeIds?.length ?? null,
    excluded: excludedEmployeeIds.length,
  };
}

export const runs = queryWithOrg({
  args: {
    status: v.optional(payrollRunStatus),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { status, cursor }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const page = await (
      status === undefined
        ? ctx.tenantDb.byIndex<Run>(RUNS.table, "by_orgId_payMonth", [])
        : ctx.tenantDb.byIndex<Run>(RUNS.table, "by_orgId_status_payMonth", [
            { field: "status", value: status },
          ])
    ).page({ ...pageArgs(cursor), order: "desc" });
    return {
      ok: true as const,
      items: page.page.map(runView),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

export const run = queryWithOrg({
  args: { runId: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { runId }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const found = await runOf(ctx, runId);
    if (found === null) return { ok: false as const, code: "NOT_FOUND" };
    return {
      ok: true as const,
      run: {
        ...runView(found),
        calculatedBy: await memberName(ctx, found.calculatedByUserId),
        confirmedBy: await memberName(ctx, found.confirmedByUserId),
      },
    };
  },
});

/**
 * The month to work on after the newest one with a run: the same one until
 * every part of it is finished. A run is finished once everybody is paid, or
 * once it is approved while the company does not pay from here.
 */
async function monthInHand(
  ctx: TenantFunctionContext,
  payMonth: string,
  payments: boolean,
) {
  const runs = (await runsOfMonth(ctx, payMonth)).filter(isWholeCompany);
  const parts = Math.max(...runs.map((run) => run.parts));
  const finished =
    runs.every((run) => (payments ? run.status === "PAID" : isApproved(run))) &&
    Array.from({ length: parts }, (_, index) => index + 1).every((part) =>
      runs.some((run) => run.part === part),
    );
  return finished ? addMonths(payMonth, 1) : payMonth;
}

const isOwnRun = (run: Run) =>
  run.kind === "REGULAR" &&
  run.status !== "CANCELLED" &&
  run.employeeIds !== undefined;
const byPart = (a: Run, b: Run) =>
  a.payMonth.localeCompare(b.payMonth) || a.part - b.part;

/** Runs for chosen people that an earlier month still waits for. */
async function unfinishedOwnRuns(
  ctx: TenantFunctionContext,
  payMonth: string,
  payments: boolean,
) {
  const found: Run[] = [];
  for (const status of [
    "DRAFT",
    "CALCULATED",
    // Approved is as far as a run goes while nothing is paid from here.
    ...(payments ? (["CONFIRMED"] as const) : []),
  ] as const)
    found.push(
      ...(
        await ctx.tenantDb
          .byIndex<Run>(
            RUNS.table,
            "by_orgId_status_payMonth",
            [{ field: "status", value: status }],
            {
              field: "payMonth",
              upper: { value: payMonth, inclusive: false },
            },
          )
          .take(MAX_BATCH, "desc")
      ).filter(isOwnRun),
    );
  return found;
}

/** A run on the page of its month: who did what, and what it waits for. */
async function monthRun(ctx: TenantFunctionContext, run: Run) {
  const named = async (ids: readonly Id<"hrEmployees">[]) =>
    await Promise.all(
      ids.map(async (id) => {
        const employee = await employeeOf(ctx, id);
        return {
          employeeId: id,
          code: employee?.code ?? "",
          name: employee?.displayName ?? "",
        };
      }),
    );
  return {
    ...runView(run),
    calculatedBy: await memberName(ctx, run.calculatedByUserId),
    confirmedBy: await memberName(ctx, run.confirmedByUserId),
    /** Why the approver gave it back, until it is calculated again. */
    sentBack: run.sentBack
      ? {
          reason: run.sentBack.reason,
          by: await memberName(ctx, run.sentBack.byUserId),
          byMe: run.sentBack.byUserId === ctx.tenant.actor._id,
        }
      : null,
    /** The reader calculated it, so somebody else approves it. */
    calculatedByMe: run.calculatedByUserId === ctx.tenant.actor._id,
    confirmedByMe: run.confirmedByUserId === ctx.tenant.actor._id,
    /** Somebody has to say what becomes of days nobody paid. */
    daysOpen: await anyDaysOpen(ctx, run._id),
    /** Files the bank was given, or may have been; newest first. */
    bankFiles: await bankFilesView(ctx, run._id),
    leftOut: await named(run.excludedEmployeeIds),
    /** The first of the people a run is for; `chosen` counts them all. */
    people: await named(run.employeeIds?.slice(0, MAX_BATCH) ?? []),
  };
}

/**
 * One month's regular runs: those for the whole company, first half first,
 * and those for chosen people, with the ones earlier months still wait for.
 * Without a month it is the one to work on (`monthInHand`), or `fallback`
 * where nothing was ever calculated.
 */
export const month = queryWithOrg({
  args: { payMonth: v.optional(v.string()), fallback: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { payMonth: asked, fallback }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (!isPayMonth(asked ?? fallback))
      return { ok: false as const, code: "PAY_MONTH_INVALID" };
    const newest =
      asked === undefined
        ? (
            await ctx.tenantDb
              .byIndex<Run>(RUNS.table, "by_orgId_payMonth", [])
              .take(MAX_BATCH, "desc")
          ).find(isWholeCompany)
        : undefined;
    const payments = await paymentsOn(ctx);
    const payMonth =
      asked ??
      (newest ? await monthInHand(ctx, newest.payMonth, payments) : fallback);
    const found = await runsOfMonth(ctx, payMonth);
    const view = async (runs: readonly Run[]) =>
      await Promise.all(
        [...runs].sort(byPart).map(async (run) => await monthRun(ctx, run)),
      );
    return {
      ok: true as const,
      payMonth,
      paymentsOn: payments,
      runs: await view(found.filter(isWholeCompany)),
      own: await view([
        ...(await unfinishedOwnRuns(ctx, payMonth, payments)),
        ...found.filter(isOwnRun),
      ]),
    };
  },
});

/** Whose pay a run's total is: a total of one person is that person's pay. */
async function onlyPerson(ctx: TenantFunctionContext, run: Run) {
  if (run.totals.employees !== 1) return [];
  const rows = await ctx.tenantDb
    .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeCode", [
      { field: "runId", value: run._id },
    ])
    .take(1);
  return rows.map((row) => row.employeeId);
}

/** What a run costs in total, and what people it does not pay still owe. */
export const totals = mutationWithOrg({
  args: { requestId: v.string(), runId: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { requestId, runId }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.totals.open",
      requestId,
      payload: { runId },
      table: RUNS.table,
      kind: "PAYROLL",
      read: async () => {
        const found = await runOf(ctx, runId);
        if (found === null) return fail("NOT_FOUND", "runId");
        const notices = found.notices ?? [];
        return {
          documentId: found._id,
          employeeIds: [
            ...(await onlyPerson(ctx, found)),
            ...notices.map((notice) => notice.employeeId),
          ],
          extra: { totals: found.totals, notices },
        };
      },
    }),
});

export const rows = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayrollRows" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.rows.open",
      requestId,
      payload: args,
      table: "hrPayrollRows",
      kind: "PAYROLL",
      read: async () => {
        const page = await ctx.tenantDb
          .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeCode", [
            { field: "runId", value: args.runId },
          ])
          .page(pageArgs(args.cursor));
        return {
          documentId: args.runId,
          employeeIds: page.page.map((row) => row.employeeId),
          extra: {
            items: await Promise.all(
              page.page.map(async (row) => ({
                ...row,
                /** By the bank file, or another way. */
                via: payVia(
                  row,
                  await ctx.tenantDb
                    .byIndex<BankDetails>(
                      "hrEmployeePayments",
                      "by_orgId_employeeId",
                      [{ field: "employeeId", value: row.employeeId }],
                    )
                    .unique(),
                ),
              })),
            ),
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

/**
 * The people a check looks at, with every amount: those who cannot be paid
 * yet, then those whose pay changed since last month. The others are a count.
 */
export const changes = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayrollRows" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.changes.open",
      requestId,
      payload: args,
      table: "hrPayrollRows",
      kind: "PAYROLL",
      read: async () => {
        const page = await ctx.tenantDb
          .byIndex<Row>(
            "hrPayrollRows",
            "by_orgId_runId_attention_employeeCode",
            [{ field: "runId", value: args.runId }],
            {
              field: "attention",
              lower: { value: "BLOCKED", inclusive: true },
              upper: { value: "CHANGED", inclusive: true },
            },
          )
          .page(pageArgs(args.cursor));
        return {
          documentId: args.runId,
          employeeIds: page.page.map((row) => row.employeeId),
          extra: {
            items: page.page,
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

/** One-offs no payroll has taken yet, up to and including a pay month. */
export const waiting = mutationWithOrg({
  args: {
    requestId: v.string(),
    payMonth: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: "hrPayAdjustments" },
  handler: async (ctx, { requestId, ...args }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.waiting.open",
      requestId,
      payload: args,
      table: "hrPayAdjustments",
      kind: "EXTRA",
      read: async () => {
        if (!isPayMonth(args.payMonth))
          return fail("PAY_MONTH_INVALID", "payMonth");
        const page = await ctx.tenantDb
          .byIndex<Adjustment>(
            "hrPayAdjustments",
            "by_orgId_payMonth_kind",
            [],
            {
              field: "payMonth",
              upper: { value: args.payMonth, inclusive: true },
            },
          )
          .page({ ...pageArgs(args.cursor, 100), order: "desc" });
        const items = await Promise.all(
          page.page
            .filter((row) => row.status === "READY")
            .map(async (row) => {
              const employee = await employeeOf(ctx, row.employeeId);
              return {
                id: row._id,
                employeeId: row.employeeId,
                code: employee?.code ?? "",
                name: employee?.displayName ?? "",
                payMonth: row.payMonth,
                kind: row.kind,
                label: row.label,
                direction: row.direction,
                amountSatang: row.amountSatang,
                updatedAt: row.updatedAt,
              };
            }),
        );
        return {
          documentId: args.payMonth,
          employeeIds: items.map((item) => item.employeeId),
          extra: {
            items,
            nextCursor: page.isDone ? null : page.continueCursor,
          },
        };
      },
    }),
});

/** Move a waiting one-off to another month, such as a repayment too large
 * for this month's net pay. */
export const defer = mutationWithOrg({
  args: {
    requestId: v.string(),
    id: v.string(),
    payMonth: v.string(),
    expectedUpdatedAt: v.number(),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: "hrPayAdjustments" },
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.adjustment.defer",
      requestId,
      payload: args,
      table: "hrPayAdjustments",
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const row = await ctx.tenantDb.get<Adjustment>(
          "hrPayAdjustments",
          args.id,
        );
        if (row === null) return fail("NOT_FOUND", "id");
        if (row.status !== "READY") return fail("PAYROLL_LOCKED");
        if (row.updatedAt !== args.expectedUpdatedAt)
          return fail("VERSION_CONFLICT", "expectedUpdatedAt");
        if (!isPayMonth(args.payMonth))
          return fail("PAY_MONTH_INVALID", "payMonth");
        await ctx.tenantDb.patch("hrPayAdjustments", row._id, {
          payMonth: args.payMonth,
          updatedAt: Math.max(Date.now(), row.updatedAt + 1),
        });
        return {
          documentId: row._id,
          changes: [
            { field: "payMonth", from: row.payMonth, to: args.payMonth },
          ],
        };
      },
    }),
});

/** Confirmed and paid payroll cost per month of a year, from run totals. */
export const yearSummary = mutationWithOrg({
  args: { requestId: v.string(), year: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: RUNS,
  handler: async (ctx, { requestId, year }) =>
    await payCommand(ctx, {
      operation: "hr.payroll.year.open",
      requestId,
      payload: { year },
      table: RUNS.table,
      kind: "PAYROLL",
      read: async () => {
        if (!/^20\d\d$/.test(year)) return fail("TAX_YEAR_INVALID", "year");
        const found = await ctx.tenantDb
          .byIndex<Run>(RUNS.table, "by_orgId_payMonth", [], {
            field: "payMonth",
            lower: { value: `${year}-01`, inclusive: true },
            upper: { value: `${year}-12`, inclusive: true },
          })
          .all(MAX_YEAR_RUNS);
        const months = new Map<string, Run["totals"] & { runs: number }>();
        const employeeIds: Row["employeeId"][] = [];
        for (const run of found) {
          const { status, payMonth, totals } = run;
          if (status !== "CONFIRMED" && status !== "PAID") continue;
          employeeIds.push(...(await onlyPerson(ctx, run)));
          const sum = months.get(payMonth);
          months.set(
            payMonth,
            sum === undefined
              ? { ...totals, runs: 1 }
              : (Object.fromEntries(
                  Object.entries(sum).map(([key, value]) => [
                    key,
                    value +
                      (key === "runs" ? 1 : totals[key as keyof typeof totals]),
                  ]),
                ) as typeof sum),
          );
        }
        return {
          documentId: year,
          employeeIds,
          extra: {
            months: [...months].map(([payMonth, totals]) => ({
              payMonth,
              ...totals,
              // What the company spends: pay plus its own contributions.
              companyCost:
                totals.earnings + totals.ssoEmployer + totals.pvdEmployer,
            })),
          },
        };
      },
    }),
});
