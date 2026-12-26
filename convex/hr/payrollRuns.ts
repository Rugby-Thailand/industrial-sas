/**
 * Payroll runs, in bounded transactions for any headcount.
 *
 *   DRAFT ─calculate─▶ (CALCULATING) ─▶ CALCULATED ─confirm─▶ (CONFIRMING)
 *     ▲                                    │                      │
 *     └───── (RELEASING) ◀─ reopen / stale input ─────────────────┤
 *                                                                 ▼
 *                        PAID ◀──── every row paid ──── CONFIRMED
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
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { payDateOf } from "../model/hr/payrollSchedule";
import { addGone, compareRow, lastMonthOf, noChanges } from "./payrollCompare";
import { bankFileOut, withdrawBankFiles } from "./payrollBankFiles";
import { laterApproved } from "./payrollDates";
import { evaluateEmployee, stepReads, type PayNotice } from "./payrollInputs";
import { addPastEnd, type PastEnd } from "./payrollPastEnd";
import { setPayrollLock } from "./payrollPeriodLock";
import {
  chosenIds,
  idleRun,
  reasonOf,
  refused,
  runCommand,
  runOf,
  RUNS,
  sentBack,
  tellWhoCalculated,
} from "./payrollRunCommand";
import {
  createRun,
  currentDates,
  NO_TOTALS,
  validPayDate,
  type RunMonth,
} from "./payrollRunCreate";
import { settingsOf, stamp, type Row, type Run } from "./payrollShared";
import { anyDaysOpen, noteUnpaid } from "./payrollUnpaidDays";
import { fail, isRefusal, type Employee } from "./shared";

/** People one calculate or confirm step evaluates. */
const STEP_EMPLOYEES = 20;
/** Employee documents one step examines; people the run skips are cheap. */
const STEP_SCAN = 100;
/** Notices one run keeps; more would only repeat the waiting list. */
const MAX_NOTICES = 500;
type Work = NonNullable<Run["work"]>;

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
  let noticesMore = run.noticesMore ?? 0;
  const pastEnd: PastEnd = {
    people: [...(run.paidPastEnd?.people ?? [])],
    more: run.paidPastEnd?.more ?? 0,
  };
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
    await noteUnpaid(ctx, run, employee, result?.before ?? null);
    await addPastEnd(ctx, run, reads, pastEnd, employee);
    if (result?.row === undefined) {
      // A run for chosen people leaves nobody else out of anything.
      if (
        run.employeeIds === undefined ||
        run.employeeIds.includes(employee._id)
      )
        await addGone(ctx, last, changes, employee);
      if (result?.notice === undefined) continue;
      if (notices.length < MAX_NOTICES) notices.push(result.notice);
      else noticesMore += 1;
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
    ...(noticesMore === 0 ? {} : { noticesMore }),
    ...(pastEnd.people.length === 0 ? {} : { paidPastEnd: pastEnd }),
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
    // Days nobody has decided about came up since the calculation.
    if (live?.before && live.before.dates.length > 0 && !live.before.here)
      return await stale(ctx, run, work, employee._id);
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
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
    status: "CONFIRMED",
    totals: { ...counted, paid: 0 },
    confirmedAt: Date.now(),
    confirmedByUserId: work.actorUserId,
    failure: undefined,
    work: undefined,
    ...stamp(ctx, run),
  });
}

/** Payslips once went out at approval; now each one follows its payment. */
const endPublishing = async (ctx: TenantFunctionContext, run: Run) =>
  await ctx.tenantDb.patch("hrPayrollRuns", run._id, { work: undefined });

async function releaseStep(ctx: TenantFunctionContext, run: Run, work: Work) {
  const rows = await rowsAfter(ctx, run, STEP_EMPLOYEES);
  for (const row of rows) {
    if (!row.posted) continue;
    await setInputs(ctx, run, row, false);
    await ctx.tenantDb.patch("hrPayrollRows", row._id, {
      posted: false,
      releasedAt: undefined,
      bankFileId: undefined,
      bankFileIds: undefined,
      accountApprovedAt: undefined,
      accountApprovedByUserId: undefined,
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
  PUBLISHING: endPublishing,
  RELEASING: releaseStep,
} as const;

/** Set a stage going and apply its first chunk in the same transaction. */
async function begin(
  ctx: TenantFunctionContext,
  run: Run,
  kind: Work["kind"],
  fields: Partial<Pick<Run, "from" | "to" | "part" | "parts" | "payDate">> &
    RunMonth & {
      readonly status?: "DRAFT";
      readonly totals?: Run["totals"];
      readonly notices?: Run["notices"];
      readonly noticesMore?: undefined;
      readonly paidPastEnd?: undefined;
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
    await runCommand(
      ctx,
      "hr.payroll.run.create",
      args,
      async () => await createRun(ctx, args),
    ),
});

/**
 * Set the pay day or who is left out, or both; what is absent stays. The run
 * must be calculated again. The company's own day makes it follow that again.
 */
export const update = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
    payDate: v.optional(v.string()),
    excludedEmployeeIds: v.optional(v.array(v.string())),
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
      const { payDate = run.payDate } = args;
      if (!validPayDate(payDate, run.payMonth, run.employeeIds !== undefined))
        return fail("PAY_DATE_INVALID", "payDate");
      const settings = await settingsOf(ctx);
      if (settings === null) return fail("PAYROLL_SETTINGS_REQUIRED");
      const excluded = await chosenIds(
        ctx,
        args.excludedEmployeeIds ?? run.excludedEmployeeIds,
        "excludedEmployeeIds",
      );
      if (isRefusal(excluded)) return excluded;
      await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
        status: "DRAFT",
        payDate,
        ...(args.payDate === undefined
          ? {}
          : {
              ownPayDate:
                payDate === payDateOf(settings, run.payMonth)
                  ? undefined
                  : true,
            }),
        excludedEmployeeIds: [...excluded],
        ...stamp(ctx, run),
      });
      return {
        documentId: run._id,
        changes: [
          { field: "payDate", from: run.payDate, to: payDate },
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
        noticesMore: undefined,
        paidPastEnd: undefined,
        changes: undefined,
        cautions: undefined,
        calculations: (run.calculations ?? 0) + 1,
        failure: undefined,
        sentBack: undefined,
      });
      return {
        documentId: run._id,
        changes: [
          {
            field: "range",
            from: `${run.from}..${run.to}`,
            to: `${dates.from}..${dates.to}`,
          },
          { field: "payDate", from: run.payDate, to: dates.payDate },
        ].filter((change) => change.from !== change.to),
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
      if (run.calculatedByUserId === ctx.tenant.actor._id)
        return fail("PAYROLL_APPROVER_REQUIRED");
      if (run.totals.employees === 0) return fail("PAYROLL_EMPTY");
      if (run.totals.blocked > 0) return fail("PAYROLL_HAS_ISSUES");
      if (await anyDaysOpen(ctx, run._id)) return fail("PAYROLL_DAYS_OPEN");
      await begin(ctx, run, "CONFIRMING", { failure: undefined });
      return { documentId: run._id };
    }),
});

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

/**
 * Undo a confirmed run nobody was paid from, giving its inputs back. Once a
 * bank file was made the bank may have paid it, whatever is recorded here, so
 * the reader has to say that it did not.
 */
export const reopen = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
    reason: v.string(),
    /** “The bank did not pay the file”; needed once there is one. */
    bankDidNotPay: v.optional(v.boolean()),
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
      if (await laterApproved(ctx, run))
        return fail("PAYROLL_LATER_RUN_CONFIRMED");
      const fileOut = await bankFileOut(ctx, run._id);
      if (fileOut && args.bankDidNotPay !== true)
        return fail("PAYROLL_BANK_FILE_MADE", "bankDidNotPay");
      if (fileOut) await withdrawBankFiles(ctx, run, reason);
      await begin(ctx, run, "RELEASING", {
        reopenReason: reason,
        sentBack: sentBack(ctx, reason),
      });
      await tellWhoCalculated(ctx, run);
      return {
        documentId: run._id,
        changes: [
          { field: "reason", to: reason },
          ...(fileOut ? [{ field: "bankDidNotPay", to: "true" }] : []),
        ],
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
