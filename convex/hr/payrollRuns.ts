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
 * apply exactly once. Calculating and confirming walk employees in creation
 * order, which a rename or back-dated hire cannot reorder. Confirming
 * recomputes each row from live inputs and compares fingerprints before it
 * consumes them, checks that exactly the people who should be paid have a
 * row, and counts the totals again from the rows, so a change after the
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
import { addGone, compareRow, lastMonthOf, noChanges } from "./payrollCompare";
import { deliverNotification } from "./notifications";
import {
  datesOf,
  isWholeCompany,
  runsOfMonth,
  sharePayType,
} from "./payrollDates";
import { evaluateEmployee, stepReads, type PayNotice } from "./payrollInputs";
import { setPayrollLock } from "./payrollPeriodLock";
import {
  created,
  employeeOf,
  scopeBlocker,
  settingsOf,
  stamp,
  type Row,
  type Run,
  type Settings,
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
/** Notices one run keeps; more would only repeat the waiting list. */
const MAX_NOTICES = 500;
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

/** Rows of the run after the cursor, in employee ID order. */
const rowsAfter = async (ctx: TenantFunctionContext, run: Run, limit: number) =>
  await ctx.tenantDb
    .byIndex<Row>(
      "hrPayrollRows",
      "by_orgId_runId_employeeId",
      [{ field: "runId", value: run._id }],
      run.work?.cursor === undefined
        ? undefined
        : {
            field: "employeeId",
            lower: { value: run.work.cursor, inclusive: false },
          },
    )
    .take(limit);

const rowOf = async (
  ctx: TenantFunctionContext,
  run: Run,
  employeeId: string,
) =>
  await ctx.tenantDb
    .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeId", [
      { field: "runId", value: run._id },
      { field: "employeeId", value: employeeId },
    ])
    .unique();

const next = (
  work: Work,
  cursor: string | undefined,
  totals?: Run["totals"],
): Work => ({
  kind: work.kind,
  step: work.step + 1,
  actorUserId: work.actorUserId,
  ...(cursor === undefined ? {} : { cursor }),
  ...(totals === undefined ? {} : { totals }),
});

/**
 * The next employees in creation order. A cursor is the last one's creation
 * time and ID: equal times are read again and skipped up to that ID.
 */
async function employeesAfter(ctx: TenantFunctionContext, cursor?: string) {
  const [time, id] = cursor?.split("|") ?? [];
  const page = await ctx.tenantDb
    .byIndex<Employee>(
      "hrEmployees",
      "by_orgId",
      [],
      time === undefined
        ? undefined
        : {
            field: "_creationTime",
            lower: { value: Number(time), inclusive: true },
          },
    )
    .take(STEP_SCAN);
  let skipping = time !== undefined;
  const employees = page.filter((employee) => {
    if (skipping && employee._creationTime === Number(time)) {
      if (employee._id === id) skipping = false;
      return false;
    }
    skipping = false;
    return true;
  });
  return { employees, more: page.length === STEP_SCAN };
}
const cursorOf = (employee: Employee) =>
  `${employee._creationTime}|${employee._id}`;

const AMOUNTS = [
  "earnings",
  "deductions",
  "net",
  "tax",
  "ssoEmployee",
  "ssoEmployer",
  "pvdEmployee",
  "pvdEmployer",
] as const;
type Counted = Pick<Row, "issues" | "warnings" | (typeof AMOUNTS)[number]>;
/** Count a row's warnings, or take them out again with `sign` -1. */
function countCautions(
  cautions: Map<string, number>,
  row: Pick<Row, "warnings">,
  sign: 1 | -1 = 1,
) {
  for (const code of row.warnings)
    cautions.set(code, (cautions.get(code) ?? 0) + sign);
}
/** Add a row to the totals, or take it out again with `sign` -1. */
function count(totals: Run["totals"], row: Counted, sign: 1 | -1 = 1) {
  totals.employees += sign;
  if (row.issues.length > 0) totals.blocked += sign;
  if (row.warnings.length > 0) totals.warned += sign;
  for (const key of AMOUNTS) totals[key] += sign * row[key];
}

async function calculateStep(ctx: TenantFunctionContext, run: Run, work: Work) {
  const { employees, more } = await employeesAfter(ctx, work.cursor);
  const reads = await stepReads(ctx, run);
  const totals = { ...run.totals };
  const notices: PayNotice[] = [...(run.notices ?? [])];
  const cautions = new Map(
    (run.cautions ?? []).map(({ code, people }) => [code, people]),
  );
  const last = await lastMonthOf(ctx, run);
  const known = run.changes ?? (last === null ? undefined : noChanges(last));
  const changes = known && { ...known, gone: [...known.gone] };
  let examined = 0;
  let evaluated = 0;
  for (const employee of employees) {
    if (evaluated === STEP_EMPLOYEES) break;
    examined += 1;
    const old = await rowOf(ctx, run, employee._id);
    if (old !== null) {
      // A row this calculation already counted leaves the totals with it.
      if (
        run.calculations !== undefined &&
        old.calculation === run.calculations
      ) {
        count(totals, old, -1);
        countCautions(cautions, old, -1);
        if (changes !== undefined && old.attention === "CHANGED")
          changes.changed -= 1;
      }
      await ctx.tenantDb.delete("hrPayrollRows", old._id);
    }
    const result = await evaluateEmployee(ctx, run, reads, employee);
    if (result === null || result.notice !== undefined) {
      await addGone(ctx, last, changes, employee);
      if (result?.notice !== undefined && notices.length < MAX_NOTICES)
        notices.push(result.notice);
      continue;
    }
    const { row } = result;
    evaluated += 1;
    const compared = await compareRow(ctx, last, employee, row);
    if (changes !== undefined && compared.attention === "CHANGED")
      changes.changed += 1;
    countCautions(cautions, row);
    await ctx.tenantDb.insert("hrPayrollRows", {
      ...row,
      ...compared,
      calculation: run.calculations,
      posted: false,
      payment: { status: "UNPAID", attempts: 0 },
    });
    count(totals, row);
  }
  const done = examined === employees.length && !more;
  const reached = employees[examined - 1];
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
    totals,
    notices,
    changes,
    cautions: [...cautions]
      .filter(([, people]) => people > 0)
      .map(([code, people]) => ({ code, people })),
    ...(done
      ? {
          status: "CALCULATED" as const,
          work: undefined,
          calculatedAt: Date.now(),
          calculatedByUserId: work.actorUserId,
          ...stamp(ctx, run),
        }
      : {
          work: next(
            work,
            reached === undefined ? work.cursor : cursorOf(reached),
          ),
        }),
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

/** Give back what a confirm posted and return the run to DRAFT. */
async function stale(
  ctx: TenantFunctionContext,
  run: Run,
  work: Work,
  employeeId?: Row["employeeId"],
) {
  const release: Work = {
    kind: "RELEASING",
    step: work.step + 1,
    actorUserId: work.actorUserId,
  };
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
    work: release,
    failure: {
      code: "PAYROLL_STALE",
      ...(employeeId === undefined ? {} : { employeeId }),
      at: Date.now(),
    },
  });
  await releaseStep(ctx, { ...run, work: release }, release);
}

/**
 * Walk every employee again: each row must match a fresh calculation, and
 * everyone a fresh calculation would pay must have one. The totals are
 * counted again from the rows themselves.
 */
async function confirmStep(ctx: TenantFunctionContext, run: Run, work: Work) {
  const { employees, more } = await employeesAfter(ctx, work.cursor);
  const reads = await stepReads(ctx, run);
  const counted = { ...(work.totals ?? NO_TOTALS) };
  const rows: Row[] = [];
  let examined = 0;
  for (const employee of employees) {
    if (rows.length === STEP_EMPLOYEES) break;
    examined += 1;
    const [row, live] = await Promise.all([
      rowOf(ctx, run, employee._id),
      evaluateEmployee(ctx, run, reads, employee),
    ]);
    const fresh = live?.row;
    if (row === null && fresh === undefined) continue;
    if (row === null || fresh?.fingerprint !== row.fingerprint)
      return await stale(ctx, run, work, employee._id);
    rows.push(row);
    count(counted, row);
  }
  for (const row of rows) {
    await setInputs(ctx, run, row, true);
    await ctx.tenantDb.patch("hrPayrollRows", row._id, { posted: true });
  }
  await setPayrollLock(ctx, run._id, rows, true);
  const last = employees[examined - 1];
  if (examined < employees.length || more) {
    await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
      work: next(
        work,
        last === undefined ? work.cursor : cursorOf(last),
        counted,
      ),
    });
    return;
  }
  // The calculation's own count disagrees: a row came or went outside it.
  if (
    counted.employees !== run.totals.employees ||
    counted.blocked > 0 ||
    counted.employees === 0
  )
    return await stale(ctx, run, work);
  const publish: Work | undefined =
    reads.settings.payslipRelease === "CONFIRMED"
      ? { ...next(work, undefined), kind: "PUBLISHING" }
      : undefined;
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
    status: "CONFIRMED",
    totals: { ...counted, paid: 0 },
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
        ? next(work, rows.at(-1)!.employeeId)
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
      ? { work: next(work, rows.at(-1)!.employeeId) }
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
  fields: Partial<
    Pick<Run, "from" | "to" | "usualFrom" | "month" | "parts">
  > & {
    readonly status?: "DRAFT";
    readonly totals?: Run["totals"];
    readonly notices?: Run["notices"];
    readonly changes?: undefined;
    readonly cautions?: undefined;
    readonly calculations?: number;
    readonly failure?: undefined;
    readonly reopenReason?: string;
    readonly sentBack?: Run["sentBack"];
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

const isPart = (part: number): part is 1 | 2 => part === 1 || part === 2;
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
      if (settings === null) return fail("PAYROLL_SETTINGS_REQUIRED");
      const regular = args.kind === "REGULAR";
      const parts = regular && settings.frequency === "TWICE" ? 2 : 1;
      const part = args.part ?? parts;
      if (!isPart(part) || part > parts)
        return fail("PAY_PART_INVALID", "part");
      const ownDates = args.from !== undefined || args.to !== undefined;
      const range = ownDates
        ? { from: args.from ?? "", to: args.to ?? "" }
        : regular
          ? await datesOf(ctx, settings, { ...args, part })
          : payRange({ ...settings, frequency: "ONCE" }, args.payMonth, 1);
      if (isRefusal(range)) return range;
      if (ownDates && !validPayRange(range.from, range.to))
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
      if (
        regular &&
        chosen === undefined &&
        (await runsOfMonth(ctx, args.payMonth)).some(
          (run) =>
            isWholeCompany(run) &&
            run.part === part &&
            sharePayType(run.payType, args.payType),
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
        ...(ownDates ? { ownDates } : {}),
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

/**
 * The dates a run gets when it is calculated: where the last approved run
 * ended and what the settings say now. Dates somebody gave the run stay.
 */
async function currentDates(
  ctx: TenantFunctionContext,
  run: Run,
  settings: Settings,
) {
  if (run.ownDates || run.kind !== "REGULAR") return null;
  const parts = settings.frequency === "TWICE" ? 2 : 1;
  if (!isPart(run.part) || run.part > parts)
    return fail("PAY_PART_INVALID", "part");
  const dates = await datesOf(ctx, settings, { ...run, part: run.part });
  if (isRefusal(dates)) return dates;
  const { payDate: _payDate, ...range } = dates;
  return { parts, usualFrom: undefined, ...range };
}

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
      const settings = await settingsOf(ctx);
      if (settings === null) return fail("PAYROLL_SETTINGS_REQUIRED");
      // An abandoned calculation may be started over; nothing else may.
      if (run.work !== undefined && run.work.kind !== "CALCULATING")
        return fail("PAYROLL_BUSY");
      const dates = await currentDates(ctx, run, settings);
      if (isRefusal(dates)) return dates;
      await begin(ctx, run, "CALCULATING", {
        ...dates,
        status: "DRAFT",
        totals: NO_TOTALS,
        notices: [],
        changes: undefined,
        cautions: undefined,
        calculations: (run.calculations ?? 0) + 1,
        failure: undefined,
        sentBack: undefined,
      });
      return {
        documentId: run._id,
        ...(dates !== null && (dates.from !== run.from || dates.to !== run.to)
          ? {
              changes: [
                {
                  field: "range",
                  from: `${run.from}..${run.to}`,
                  to: `${dates.from}..${dates.to}`,
                },
              ],
            }
          : {}),
      };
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
      if (settings === null) return fail("PAYROLL_SETTINGS_REQUIRED");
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

const reasonOf = (text: string): string | Refusal => {
  const reason = text.trim();
  return !reason || reason.length > 300
    ? fail("REASON_REQUIRED", "reason")
    : reason;
};
const sentBack = (ctx: TenantFunctionContext, reason: string) => ({
  reason,
  at: Date.now(),
  byUserId: ctx.tenant.actor._id,
});

/**
 * Tell whoever calculated that the run is back with them. The notice names
 * the month only: the reason may speak of somebody's pay, and stays on the
 * payroll page.
 */
async function tellWhoCalculated(ctx: TenantFunctionContext, run: Run) {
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

/** Give a calculated run back to whoever prepares pay, with the reason. */
export const sendBack = mutationWithOrg({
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
    await runCommand(ctx, "hr.payroll.run.sendBack", args, async () => {
      const run = await idleRun(ctx, args.runId, args.expectedVersion, [
        "CALCULATED",
      ]);
      if (refused(run)) return run;
      const reason = reasonOf(args.reason);
      if (isRefusal(reason)) return reason;
      await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
        status: "DRAFT",
        sentBack: sentBack(ctx, reason),
        ...stamp(ctx, run),
      });
      await tellWhoCalculated(ctx, run);
      return {
        documentId: run._id,
        changes: [{ field: "reason", to: reason }],
      };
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
      const reason = reasonOf(args.reason);
      if (isRefusal(reason)) return reason;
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
      await begin(ctx, run, "RELEASING", {
        reopenReason: reason,
        sentBack: sentBack(ctx, reason),
      });
      await tellWhoCalculated(ctx, run);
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
