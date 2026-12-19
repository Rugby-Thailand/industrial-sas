/**
 * Payroll runs, in bounded transactions for any headcount.
 *
 *   DRAFT ─calculate─▶ (CALCULATING) ─▶ CALCULATED ─confirm─▶ (CONFIRMING)
 *     ▲                                    │                      │
 *     └───── (RELEASING) ◀─ reopen / stale input ─────────────────┤
 *                                                                 ▼
 *                        PAID ◀─ every row paid ─ CONFIRMED (PUBLISHING)
 *
 * The command that begins a stage runs its first chunk; `advance` runs each
 * next one, as the attendance close does. A step number makes every chunk
 * apply exactly once. Confirming recomputes each row from live inputs and
 * compares fingerprints before it consumes them, so a change after the
 * calculation sends the whole run back to DRAFT instead of paying old
 * figures. Refusals and audit rows never carry an amount.
 */
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import {
  payDateOf,
  payRange,
  validPayRange,
} from "../model/hr/payrollSchedule";
import { nextDocumentNumber } from "./documentNumbers";
import { addMonths, isPayMonth } from "./payAdjustments";
import { evaluateEmployee, stepReads } from "./payrollInputs";
import { setPayrollLock } from "./payrollPeriodLock";
import {
  created,
  employeeOf,
  scopeBlocker,
  settingsOf,
  stamp,
  type Row,
  type Run,
} from "./payrollShared";
import { releaseSlip } from "./payrollSlips";
import {
  fail,
  hrCommand,
  isRefusal,
  type Employee,
  type Refusal,
} from "./shared";

/** People one calculate or confirm step evaluates. */
const STEP_EMPLOYEES = 20;
/** Employee documents one step examines; people the run skips are cheap. */
const STEP_SCAN = 100;
const MAX_CHOSEN = 500;
const MAX_MONTH_RUNS = 200;
const RUNS = { table: "hrPayrollRuns" } as const;
type Work = NonNullable<Run["work"]>;

const NO_TOTALS: Run["totals"] = {
  employees: 0,
  blocked: 0,
  warned: 0,
  paid: 0,
  earnings: 0,
  deductions: 0,
  net: 0,
  tax: 0,
  ssoEmployee: 0,
  ssoEmployer: 0,
  pvdEmployee: 0,
  pvdEmployer: 0,
};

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

const rowsAfter = async (ctx: TenantFunctionContext, run: Run, limit: number) =>
  await ctx.tenantDb
    .byIndex<Row>(
      "hrPayrollRows",
      "by_orgId_runId_employeeCode",
      [{ field: "runId", value: run._id }],
      run.work?.cursor === undefined
        ? undefined
        : {
            field: "employeeCode",
            lower: { value: run.work.cursor, inclusive: false },
          },
    )
    .take(limit);

const next = (work: Work, cursor: string | undefined): Work => ({
  kind: work.kind,
  step: work.step + 1,
  actorUserId: work.actorUserId,
  ...(cursor === undefined ? {} : { cursor }),
});

async function calculateStep(ctx: TenantFunctionContext, run: Run, work: Work) {
  const employees = await ctx.tenantDb
    .byIndex<Employee>(
      "hrEmployees",
      "by_orgId_code",
      [],
      work.cursor === undefined
        ? undefined
        : { field: "code", lower: { value: work.cursor, inclusive: false } },
    )
    .take(STEP_SCAN);
  const reads = await stepReads(ctx, run);
  const totals = { ...run.totals };
  let examined = 0;
  let evaluated = 0;
  for (const employee of employees) {
    if (evaluated === STEP_EMPLOYEES) break;
    examined += 1;
    const old = await ctx.tenantDb
      .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeId", [
        { field: "runId", value: run._id },
        { field: "employeeId", value: employee._id },
      ])
      .unique();
    if (old !== null) await ctx.tenantDb.delete("hrPayrollRows", old._id);
    const row = await evaluateEmployee(ctx, run, reads, employee);
    if (row === null) continue;
    evaluated += 1;
    await ctx.tenantDb.insert("hrPayrollRows", {
      ...row,
      posted: false,
      payment: { status: "UNPAID", attempts: 0 },
    });
    totals.employees += 1;
    if (row.issues.length > 0) totals.blocked += 1;
    if (row.warnings.length > 0) totals.warned += 1;
    for (const key of [
      "earnings",
      "deductions",
      "net",
      "tax",
      "ssoEmployee",
      "ssoEmployer",
      "pvdEmployee",
      "pvdEmployer",
    ] as const)
      totals[key] += row[key];
  }
  const done = examined === employees.length && employees.length < STEP_SCAN;
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
    totals,
    ...(done
      ? {
          status: "CALCULATED" as const,
          work: undefined,
          calculatedAt: Date.now(),
          calculatedByUserId: work.actorUserId,
          ...stamp(ctx, run),
        }
      : { work: next(work, employees[examined - 1]?.code ?? work.cursor) }),
  });
}

/** Mark a row's inputs used by this run, or give them back. */
async function setInputs(
  ctx: TenantFunctionContext,
  run: Run,
  row: Row,
  consume: boolean,
) {
  const change = {
    status: consume ? ("CONSUMED" as const) : ("READY" as const),
    runId: consume ? run._id : undefined,
    updatedAt: Date.now(),
  };
  for (const id of row.overtimeIds)
    await ctx.tenantDb.patch("hrOvertimeEntries", id, change);
  for (const id of row.adjustmentIds)
    await ctx.tenantDb.patch("hrPayAdjustments", id, change);
}

async function confirmStep(ctx: TenantFunctionContext, run: Run, work: Work) {
  const rows = await rowsAfter(ctx, run, STEP_EMPLOYEES);
  const reads = await stepReads(ctx, run);
  for (const row of rows) {
    const employee = await employeeOf(ctx, row.employeeId);
    const live =
      employee && (await evaluateEmployee(ctx, run, reads, employee));
    if (!live || live.fingerprint !== row.fingerprint) {
      const release: Work = { ...next(work, undefined), kind: "RELEASING" };
      const failure = {
        code: "PAYROLL_STALE",
        employeeId: row.employeeId,
        at: Date.now(),
      };
      await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
        work: release,
        failure,
      });
      await releaseStep(ctx, { ...run, work: release }, release);
      return;
    }
  }
  for (const row of rows) {
    await setInputs(ctx, run, row, true);
    await ctx.tenantDb.patch("hrPayrollRows", row._id, { posted: true });
  }
  await setPayrollLock(ctx, run._id, rows, true);
  if (rows.length === STEP_EMPLOYEES) {
    await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
      work: next(work, rows.at(-1)!.employeeCode),
    });
    return;
  }
  const publish: Work | undefined =
    reads.settings.payslipRelease === "CONFIRMED"
      ? { ...next(work, undefined), kind: "PUBLISHING" }
      : undefined;
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
    status: "CONFIRMED",
    confirmedAt: Date.now(),
    confirmedByUserId: work.actorUserId,
    failure: undefined,
    work: publish,
    ...stamp(ctx, run),
  });
  if (publish !== undefined)
    await publishStep(ctx, { ...run, work: publish }, publish);
}

async function publishStep(ctx: TenantFunctionContext, run: Run, work: Work) {
  const rows = await rowsAfter(ctx, run, STEP_EMPLOYEES);
  for (const row of rows) await releaseSlip(ctx, row);
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
    work:
      rows.length === STEP_EMPLOYEES
        ? next(work, rows.at(-1)!.employeeCode)
        : undefined,
  });
}

async function releaseStep(ctx: TenantFunctionContext, run: Run, work: Work) {
  const rows = await rowsAfter(ctx, run, STEP_EMPLOYEES);
  for (const row of rows) {
    if (!row.posted) continue;
    await setInputs(ctx, run, row, false);
    await ctx.tenantDb.patch("hrPayrollRows", row._id, {
      posted: false,
      releasedAt: undefined,
      payment: { status: "UNPAID", attempts: 0 },
    });
  }
  await setPayrollLock(ctx, run._id, rows, false);
  await ctx.tenantDb.patch(
    "hrPayrollRuns",
    run._id,
    rows.length === STEP_EMPLOYEES
      ? { work: next(work, rows.at(-1)!.employeeCode) }
      : {
          status: "DRAFT",
          work: undefined,
          confirmedAt: undefined,
          confirmedByUserId: undefined,
          ...stamp(ctx, run),
        },
  );
}

const STEPS = {
  CALCULATING: calculateStep,
  CONFIRMING: confirmStep,
  PUBLISHING: publishStep,
  RELEASING: releaseStep,
} as const;

/** Set a stage going and apply its first chunk in the same transaction. */
async function begin(
  ctx: TenantFunctionContext,
  run: Run,
  kind: Work["kind"],
  fields: {
    readonly status?: "DRAFT";
    readonly totals?: Run["totals"];
    readonly failure?: undefined;
    readonly reopenReason?: string;
  } = {},
) {
  const work: Work = {
    kind,
    step: (run.work?.step ?? 0) + 1,
    actorUserId: ctx.tenant.actor._id,
  };
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, { ...fields, work });
  await STEPS[kind](ctx, { ...run, ...fields, work } as Run, work);
}

/** The audited envelope every run command shares. */
const runCommand = async (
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
async function idleRun(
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
const refused = (value: Run | Refusal): value is Refusal => isRefusal(value);

async function chosenIds(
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

const validPayDate = (payDate: string, payMonth: string) =>
  isIsoDate(payDate) &&
  payDate.slice(0, 7) >= payMonth &&
  payDate.slice(0, 7) <= addMonths(payMonth, 2);

export const create = mutationWithOrg({
  args: {
    requestId: v.string(),
    kind: v.union(v.literal("REGULAR"), v.literal("SUPPLEMENTARY")),
    payMonth: v.string(),
    payType: v.union(
      v.literal("MONTHLY"),
      v.literal("DAILY"),
      v.literal("ALL"),
    ),
    part: v.optional(v.number()),
    /** Both or neither: replaces the range the settings give. */
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    payDate: v.optional(v.string()),
    employeeIds: v.optional(v.array(v.string())),
    excludedEmployeeIds: v.optional(v.array(v.string())),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.run.create", args, async () => {
      if (!isPayMonth(args.payMonth))
        return fail("PAY_MONTH_INVALID", "payMonth");
      const settings = await settingsOf(ctx);
      const regular = args.kind === "REGULAR";
      const parts = regular && settings.frequency === "TWICE" ? 2 : 1;
      const part = args.part ?? parts;
      if (part !== 1 && part !== parts) return fail("PAY_PART_INVALID", "part");
      const range =
        args.from === undefined && args.to === undefined
          ? payRange(
              parts === 1 ? { ...settings, frequency: "ONCE" } : settings,
              args.payMonth,
              part as 1 | 2,
            )
          : { from: args.from ?? "", to: args.to ?? "" };
      if (!validPayRange(range.from, range.to))
        return fail("PAY_RANGE_INVALID", "from");
      const payDate = args.payDate ?? payDateOf(settings, args.payMonth);
      if (!validPayDate(payDate, args.payMonth))
        return fail("PAY_DATE_INVALID", "payDate");
      const chosen =
        args.employeeIds &&
        (await chosenIds(ctx, args.employeeIds, "employeeIds"));
      if (chosen !== undefined && isRefusal(chosen)) return chosen;
      if (chosen?.length === 0)
        return fail("PAYROLL_EMPLOYEES_INVALID", "employeeIds");
      const excluded = await chosenIds(
        ctx,
        args.excludedEmployeeIds ?? [],
        "excludedEmployeeIds",
      );
      if (isRefusal(excluded)) return excluded;
      // One whole-company run per month, half and pay type. A run for
      // chosen people is checked person by person when it calculates.
      const existing = await ctx.tenantDb
        .byIndex<Run>(RUNS.table, "by_orgId_payMonth", [
          { field: "payMonth", value: args.payMonth },
        ])
        .all(MAX_MONTH_RUNS);
      if (
        regular &&
        chosen === undefined &&
        existing.some(
          (run) =>
            run.kind === "REGULAR" &&
            run.status !== "CANCELLED" &&
            run.employeeIds === undefined &&
            run.part === part &&
            (run.payType === "ALL" ||
              args.payType === "ALL" ||
              run.payType === args.payType),
        )
      )
        return fail("PAYROLL_RUN_EXISTS", "payMonth");
      const id = await ctx.tenantDb.insert("hrPayrollRuns", {
        number: await nextDocumentNumber(ctx, "PAYROLL_RUN", payDate),
        kind: args.kind,
        status: "DRAFT",
        payMonth: args.payMonth,
        payType: args.payType,
        part,
        parts,
        ...range,
        payDate,
        ...(chosen === undefined ? {} : { employeeIds: [...chosen] }),
        excludedEmployeeIds: [...excluded],
        totals: NO_TOTALS,
        ...stamp(ctx, null),
        ...created(ctx),
      });
      return {
        documentId: id,
        changes: [
          { field: "payMonth", to: args.payMonth },
          { field: "range", to: `${range.from}..${range.to}` },
        ],
      };
    }),
});

/** Change the pay date or who is left out; the run must be recalculated. */
export const update = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
    payDate: v.string(),
    excludedEmployeeIds: v.array(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.run.update", args, async () => {
      const run = await idleRun(ctx, args.runId, args.expectedVersion, [
        "DRAFT",
        "CALCULATED",
      ]);
      if (refused(run)) return run;
      if (!validPayDate(args.payDate, run.payMonth))
        return fail("PAY_DATE_INVALID", "payDate");
      const excluded = await chosenIds(
        ctx,
        args.excludedEmployeeIds,
        "excludedEmployeeIds",
      );
      if (isRefusal(excluded)) return excluded;
      await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
        status: "DRAFT",
        payDate: args.payDate,
        excludedEmployeeIds: [...excluded],
        ...stamp(ctx, run),
      });
      return {
        documentId: run._id,
        changes: [
          { field: "payDate", from: run.payDate, to: args.payDate },
          { field: "excluded", to: String(excluded.length) },
        ],
      };
    }),
});

/** Calculate or recalculate every row from live inputs. */
export const calculate = mutationWithOrg({
  args: { requestId: v.string(), runId: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.run.calculate", args, async () => {
      const run = await runOf(ctx, args.runId);
      if (run === null) return fail("NOT_FOUND", "runId");
      if (run.status !== "DRAFT" && run.status !== "CALCULATED")
        return fail("PAYROLL_STATUS_INVALID");
      // An abandoned calculation may be started over; nothing else may.
      if (run.work !== undefined && run.work.kind !== "CALCULATING")
        return fail("PAYROLL_BUSY");
      await begin(ctx, run, "CALCULATING", {
        status: "DRAFT",
        totals: NO_TOTALS,
        failure: undefined,
      });
      return { documentId: run._id };
    }),
});

/** Apply the next chunk of whichever stage the run is in. */
export const advance = mutationWithOrg({
  args: { requestId: v.string(), runId: v.string(), step: v.number() },
  returns: v.any(),
  anyPermissionCodes: [CODE.hrPayroll.update, CODE.hrPayroll.approve],
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.run.advance", args, async () => {
      const run = await runOf(ctx, args.runId);
      if (run === null) return fail("NOT_FOUND", "runId");
      if (run.work === undefined || run.work.step !== args.step)
        return fail("PAYROLL_STEP_STALE", "step");
      await STEPS[run.work.kind](ctx, run, run.work);
      return { documentId: run._id };
    }),
});

export const confirm = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.approve,
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.run.confirm", args, async () => {
      const run = await idleRun(ctx, args.runId, args.expectedVersion, [
        "CALCULATED",
      ]);
      if (refused(run)) return run;
      const settings = await settingsOf(ctx);
      if (
        settings.requireSeparateApprover &&
        run.calculatedByUserId === ctx.tenant.actor._id
      )
        return fail("PAYROLL_APPROVER_REQUIRED");
      if (run.totals.employees === 0) return fail("PAYROLL_EMPTY");
      if (run.totals.blocked > 0) return fail("PAYROLL_HAS_ISSUES");
      await begin(ctx, run, "CONFIRMING", { failure: undefined });
      return { documentId: run._id };
    }),
});

/** Undo a confirmed run nobody was paid from, giving its inputs back. */
export const reopen = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
    reason: v.string(),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.approve,
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.run.reopen", args, async () => {
      const run = await idleRun(ctx, args.runId, args.expectedVersion, [
        "CONFIRMED",
      ]);
      if (refused(run)) return run;
      const reason = args.reason.trim();
      if (!reason || reason.length > 300)
        return fail("REASON_REQUIRED", "reason");
      if (run.totals.paid > 0) return fail("PAYROLL_ALREADY_PAID");
      // Later payrolls were taxed on top of this one's year-to-date totals.
      for (const status of ["CONFIRMED", "PAID"] as const) {
        const [later] = await ctx.tenantDb
          .byIndex<Run>(
            RUNS.table,
            "by_orgId_status_payMonth",
            [{ field: "status", value: status }],
            {
              field: "payMonth",
              lower: { value: run.payMonth, inclusive: false },
            },
          )
          .take(1);
        if (later !== undefined) return fail("PAYROLL_LATER_RUN_CONFIRMED");
      }
      await begin(ctx, run, "RELEASING", { reopenReason: reason });
      return {
        documentId: run._id,
        changes: [{ field: "reason", to: reason }],
      };
    }),
});

export const cancel = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: RUNS,
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.run.cancel", args, async () => {
      const run = await idleRun(ctx, args.runId, args.expectedVersion, [
        "DRAFT",
        "CALCULATED",
      ]);
      if (refused(run)) return run;
      await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
        status: "CANCELLED",
        ...stamp(ctx, run),
      });
      return { documentId: run._id };
    }),
});
