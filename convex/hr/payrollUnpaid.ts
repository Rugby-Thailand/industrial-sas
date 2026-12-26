/**
 * Settling employed days no approved run paid. A run that found some is not
 * approved before each of them is paid with it, paid in a run of its own, or
 * said to be owed no pay, with a reason that stays. Names and days only: no
 * amount leaves here.
 */
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isApproved, monthRuns, type MonthRuns } from "./payrollDates";
import {
  chosenIds,
  idleRun,
  reasonOf,
  refused,
  runCommand,
} from "./payrollRunCommand";
import { insertRun, validPayDate } from "./payrollRunCreate";
import {
  employeeOf,
  pageArgs,
  readBlocked,
  settingsOf,
  stamp,
  type Run,
} from "./payrollShared";
import {
  daysBefore,
  earlierPays,
  firstPaidDay,
  MAX_DAYS_HERE,
  payMonthsOf,
  type EarlierPay,
  type UnpaidDays,
} from "./payrollUnpaidDays";
import { fail, isRefusal, memberName, type Refusal } from "./shared";

const TABLE = "hrUnpaidDays";
/** People one run can have days to settle for. */
const MAX_PEOPLE = 500;

/** Runs for just this person that are still being worked on. */
const ownRunsOf = async (runsOf: MonthRuns, days: UnpaidDays) =>
  (await Promise.all(payMonthsOf(days).map(runsOf)))
    .flat()
    .filter(
      (run) =>
        run.kind === "REGULAR" &&
        run.status !== "CANCELLED" &&
        !isApproved(run) &&
        run._id !== days.runId &&
        run.employeeIds?.includes(days.employeeId),
    );

/** Who has days nobody paid, by employee code, and what was decided. */
export const list = queryWithOrg({
  args: { runId: v.string(), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: { table: TABLE },
  handler: async (ctx, { runId, cursor }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const page = await ctx.tenantDb
      .byIndex<UnpaidDays>(TABLE, "by_orgId_runId_employeeCode", [
        { field: "runId", value: runId },
      ])
      .page(pageArgs(cursor));
    const names = new Map<string, Promise<string | null>>();
    const runsOf = monthRuns(ctx);
    return {
      ok: true as const,
      items: await Promise.all(
        page.page.map(async (row) => ({
          id: row._id,
          employeeId: row.employeeId,
          code: row.employeeCode,
          name: row.employeeName,
          from: row.from,
          to: row.to,
          days: row.days,
          status: row.status,
          reason: row.reason ?? null,
          by: await memberName(ctx, row.decidedByUserId, names),
          at: row.decidedAt ?? null,
          own:
            row.status === "OPEN"
              ? (await ownRunsOf(runsOf, row)).map((run) => ({
                  runId: run._id,
                  payMonth: run.payMonth,
                  status: run.status,
                }))
              : [],
        })),
      ),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/** The runs that pay these people the days, one per pay they missed. */
async function ownRuns(
  ctx: TenantFunctionContext,
  run: Run,
  runsOf: MonthRuns,
  entries: readonly UnpaidDays[],
): Promise<Refusal | null> {
  const settings = await settingsOf(ctx);
  if (settings === null) return fail("PAYROLL_SETTINGS_REQUIRED");
  const since = await firstPaidDay(ctx, run.payType);
  const pays = new Map<
    string,
    { pay: EarlierPay; people: Set<Id<"hrEmployees">> }
  >();
  for (const { employeeId } of entries) {
    const employee = await employeeOf(ctx, employeeId);
    const before = employee && (await daysBefore(ctx, run, since, employee));
    if (!before || before.dates.length === 0) continue;
    for (const pay of await earlierPays(
      runsOf,
      settings,
      run.payType,
      before.dates,
    )) {
      const key = `${pay.payMonth}:${pay.part}`;
      const known = pays.get(key) ?? { pay, people: new Set() };
      known.people.add(employeeId);
      pays.set(key, known);
    }
  }
  // Paid already since the run was calculated: calculating again shows it.
  if (pays.size === 0) return fail("PAYROLL_STALE");
  for (const { pay } of pays.values())
    if (!validPayDate(run.payDate, pay.payMonth, true))
      return fail("PAY_DATE_INVALID", "payDate");
  for (const { pay, people } of pays.values())
    await insertRun(ctx, {
      kind: "REGULAR",
      payMonth: pay.payMonth,
      payType: run.payType,
      part: pay.part,
      parts: pay.parts,
      from: pay.from,
      to: pay.to,
      usualFrom: pay.usualFrom,
      month: pay.month,
      payDate: run.payDate,
      ownPayDate: true,
      employeeIds: [...people],
      excludedEmployeeIds: [],
    });
  return null;
}

/** Say what becomes of the days, for some people or everybody still open. */
export const settle = mutationWithOrg({
  args: {
    requestId: v.string(),
    runId: v.string(),
    expectedVersion: v.number(),
    /** Absent means everybody nobody has decided about yet. */
    employeeIds: v.optional(v.array(v.string())),
    choice: v.union(
      /** This run pays them. */
      v.literal("HERE"),
      /** A run of their own pays them, before this one is approved. */
      v.literal("OWN_RUN"),
      /** No pay is owed for them; the reason is kept. */
      v.literal("NOTHING"),
      /** Take the last choice back. */
      v.literal("ASK"),
    ),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: { table: TABLE },
  handler: async (ctx, args) =>
    await runCommand(ctx, "hr.payroll.unpaid.settle", args, async () => {
      const run = await idleRun(ctx, args.runId, args.expectedVersion, [
        "DRAFT",
        "CALCULATED",
      ]);
      if (refused(run)) return run;
      const { choice } = args;
      const reason = choice === "NOTHING" ? reasonOf(args.reason ?? "") : "";
      if (isRefusal(reason)) return reason;
      const people =
        args.employeeIds &&
        (await chosenIds(ctx, args.employeeIds, "employeeIds"));
      if (people !== undefined && isRefusal(people)) return people;
      const runsOf = monthRuns(ctx);
      const entries = (
        await ctx.tenantDb
          .byIndex<UnpaidDays>(TABLE, "by_orgId_runId_employeeCode", [
            { field: "runId", value: run._id },
          ])
          .all(MAX_PEOPLE * 2)
      ).filter((row) => people?.includes(row.employeeId) ?? true);
      const chosen: UnpaidDays[] = [];
      for (const row of entries) {
        // A choice already made is taken back before another one is made.
        if ((row.status === "OPEN") === (choice === "ASK")) continue;
        if (choice !== "ASK" && (await ownRunsOf(runsOf, row)).length > 0) {
          if (people === undefined) continue;
          return fail("PAYROLL_RUN_EXISTS", "employeeIds");
        }
        chosen.push(row);
      }
      if (
        chosen.length === 0 ||
        people?.some((id) => !chosen.some((row) => row.employeeId === id))
      )
        return fail("NOT_FOUND", "employeeIds");
      if (choice === "HERE" && chosen.some((row) => row.days > MAX_DAYS_HERE))
        return fail("PAYROLL_DAYS_MANY", "employeeIds");
      if (choice === "OWN_RUN") {
        const refusal = await ownRuns(ctx, run, runsOf, chosen);
        if (refusal !== null) return refusal;
      } else {
        for (const row of chosen)
          await ctx.tenantDb.patch(
            TABLE,
            row._id,
            choice === "ASK"
              ? {
                  status: "OPEN",
                  reason: undefined,
                  decidedAt: undefined,
                  decidedByUserId: undefined,
                }
              : {
                  status: choice,
                  reason: reason === "" ? undefined : reason,
                  decidedAt: Date.now(),
                  decidedByUserId: ctx.tenant.actor._id,
                },
          );
        // The rows were worked out without this: calculate again.
        await ctx.tenantDb.patch("hrPayrollRuns", run._id, {
          status: "DRAFT",
          ...stamp(ctx, run),
        });
      }
      return {
        documentId: run._id,
        changes: [
          { field: "choice", to: choice },
          ...(reason === "" ? [] : [{ field: "reason", to: reason }]),
          ...chosen.map((row) => ({
            field: `days:${row.employeeCode}`,
            from: row.status,
            to: `${row.from}..${row.to}`,
          })),
        ],
      };
    }),
});
