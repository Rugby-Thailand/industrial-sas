/**
 * Days people used before the app counted leave. Optional, for as many people
 * at a time as HR likes; who has not been looked at stays "not counted".
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import {
  COUNTED_TYPES,
  firstLeaveYear,
  leaveYears,
  mayHaveUsedBefore,
  type CountedType,
} from "../model/hr/leaveStart";
import {
  leaveFacts,
  leaveRules,
  personDates,
  type LeaveFacts,
  type LeaveRuleRow,
  type LeaveStart,
} from "./leaveOpening";
import {
  hrListInput,
  hrPageArgs,
  hrScanPage,
  HR_MAX_CHUNK,
} from "./pagination";
import {
  authorizedSiteLanes,
  fail,
  hrCommand,
  siteAllowed,
  siteScope,
  type Employee,
} from "./shared";

type Account = Doc<"hrLeaveAccounts">;
/** People one save may hold: a page of the table. */
const MAX_ROWS = 50;
const MOST_DAYS = 366;

/** The first year of this leave in the ledger, and the newest one. */
async function openedYears(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: CountedType,
  start: IsoDate,
) {
  const rows = (order: "asc" | "desc") =>
    ctx.tenantDb
      .byIndex<Account>(
        "hrLeaveAccounts",
        "by_orgId_employeeId_type_periodStart",
        [
          { field: "employeeId", value: employee._id },
          { field: "type", value: type },
        ],
      )
      .take(1, order);
  const [first] = await rows("asc");
  if (first === undefined) return null;
  // Years ahead whose carryover is still open settle it later by themselves.
  const newest = (
    await ctx.tenantDb
      .byIndex<Account>(
        "hrLeaveAccounts",
        "by_orgId_employeeId_type_periodStart",
        [
          { field: "employeeId", value: employee._id },
          { field: "type", value: type },
        ],
      )
      .take(3, "desc")
  ).find((row) => row.rolloverPending !== true);
  const from = firstLeaveYear(type, personDates(employee), start).start;
  return {
    first,
    newest: newest ?? first,
    byRule: first.fromRule === true && first.periodStart === from,
  };
}

interface Cell {
  /** Null while nobody has said. */
  value: number | null;
  most: number;
  /** HR typed the whole balance earlier; it is not changed here. */
  fixed?: true;
}

const free = (account: Account) =>
  account.granted - account.used - account.reserved;

/** What HR may say about one leave of one person; null when nothing. */
async function cellOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: CountedType,
  facts: LeaveFacts,
): Promise<Cell | null> {
  const from = facts.rules[0]!.effectiveDate;
  const dates = personDates(employee);
  if (!mayHaveUsedBefore(type, dates, facts.rules)) return null;
  const looked = facts.start?.before === from;
  const value = (looked ? facts.start?.used[type] : undefined) ?? null;
  const opened = await openedYears(ctx, employee, type, from);
  if (opened !== null && !opened.byRule)
    return { value: opened.first.used, most: opened.first.used, fixed: true };
  if (type === "SICK") return { value, most: MOST_DAYS };
  const counted = facts.start?.used[type] ?? 0;
  if (opened !== null)
    return { value, most: counted + Math.max(0, free(opened.newest)) };
  const [first] =
    leaveYears({
      type,
      dates,
      rules: facts.rules,
      before: null,
      today: facts.today,
      date: from,
    }) ?? [];
  return {
    value,
    most:
      (first?.granted ?? 0) +
      (type === "ANNUAL" ? (facts.start?.brought ?? 0) : 0),
  };
}

const factsOf = async (
  ctx: TenantFunctionContext,
  employee: Employee,
  rules: readonly LeaveRuleRow[],
) => (await leaveFacts(ctx, employee, rules))!;

/** Everybody who worked here before leave was switched on. */
export const people = queryWithOrg({
  args: { ...hrPageArgs, search: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrLeaveStarts" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const rules = await leaveRules(ctx);
    const from = rules[0]?.effectiveDate;
    if (from === undefined)
      return { ok: false as const, code: "POLICY_NOT_ACTIVE" };
    const all = await authorizedSiteLanes(ctx, await siteScope(ctx), {
      activeOnly: true,
      lane: (site) => ({
        index: "by_orgId_warehouseId_code",
        equality: [{ field: "warehouseId", value: site._id }],
      }),
    });
    const page = await hrScanPage(ctx, {
      surface: "leave-used",
      criteria: { search: input.search, from, order: all.order },
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "hrEmployees",
      lanes: all.source,
      chunk: HR_MAX_CHUNK,
      concurrency: 10,
      match: (employee: Employee) =>
        employee.status === "ACTIVE" &&
        COUNTED_TYPES.some((type) =>
          mayHaveUsedBefore(type, personDates(employee), rules),
        ) &&
        (input.search === "" ||
          employee.displayName.toLocaleLowerCase().includes(input.search) ||
          employee.code.toLocaleLowerCase().includes(input.search)),
      hydrate: async (employee) => {
        const facts = await factsOf(ctx, employee, rules);
        const cells = await Promise.all(
          COUNTED_TYPES.map((type) => cellOf(ctx, employee, type, facts)),
        );
        return {
          id: employee._id,
          name: employee.displayName,
          version: facts.start?.version ?? 0,
          ANNUAL: cells[0],
          SICK: cells[1],
          PERSONAL: cells[2],
          brought: facts.start?.brought ?? 0,
        };
      },
    });
    return { ok: true as const, from, ...page };
  },
});

const usedValidator = v.object({
  ANNUAL: v.optional(v.number()),
  SICK: v.optional(v.number()),
  PERSONAL: v.optional(v.number()),
});
interface Posting {
  readonly account: Account;
  readonly granted: number;
  readonly used: number;
  readonly paidUsed: number;
}
type Row = {
  employeeId: Id<"hrEmployees">;
  expectedVersion: number;
  used: typeof usedValidator.type;
  brought?: number;
};

const halfDays = (value: number) =>
  Number.isInteger(value * 2) && value >= 0 && value <= MOST_DAYS;

/** What one row changes, worked out before anything is written. */
async function planRow(
  ctx: TenantFunctionContext,
  employee: Employee,
  row: Row,
  rules: readonly LeaveRuleRow[],
) {
  const facts = await factsOf(ctx, employee, rules);
  const from = rules[0]!.effectiveDate;
  const { start } = facts;
  if ((start?.version ?? 0) !== row.expectedVersion)
    return fail("LEAVE_USED_STALE", undefined, employee.displayName);
  const over = (field: string, most: number) =>
    fail("LEAVE_USED_OVER", field, `${employee.displayName}: ${most}`);
  const postings: Posting[] = [];
  const looked = start?.before === from ? start.used : {};
  const used = { ...looked };
  const brought = row.brought ?? start?.brought ?? 0;
  const more = brought - (start?.brought ?? 0);
  let sickPaid = start?.sickPaid;
  for (const type of COUNTED_TYPES) {
    const value = row.used[type];
    const extra = type === "ANNUAL" ? more : 0;
    if (value === undefined && extra === 0) continue;
    const cell = await cellOf(ctx, employee, type, facts);
    if (cell === null || cell.fixed) return fail("LEAVE_USED_FIXED", type);
    const before = start?.used[type] ?? 0;
    const next = value ?? before;
    if (next > cell.most + extra) return over(type, cell.most + extra);
    if (value !== undefined) used[type] = value;
    const opened = await openedYears(ctx, employee, type, from);
    if (opened === null) continue;
    const { first, newest } = opened;
    const delta = next - before;
    const paid =
      type === "SICK"
        ? (() => {
            const was = sickPaid ?? Math.min(before, first.granted);
            sickPaid = Math.min(
              next,
              was +
                Math.max(
                  0,
                  first.granted - first.paidUsed - first.paidReserved,
                ),
            );
            return sickPaid - was;
          })()
        : delta;
    if (first._id === newest._id || type !== "ANNUAL")
      postings.push({
        account: first,
        granted: extra,
        used: delta,
        paidUsed: paid,
      });
    // The year is over and its unused days went on, so they come from there.
    else
      postings.push(
        { account: first, granted: delta, used: delta, paidUsed: paid },
        { account: newest, granted: extra - delta, used: 0, paidUsed: 0 },
      );
  }
  return {
    employee,
    start,
    postings: postings.filter(
      (row) => row.granted !== 0 || row.used !== 0 || row.paidUsed !== 0,
    ),
    fields: {
      employeeId: employee._id,
      before: from,
      used,
      ...(sickPaid === undefined ? {} : { sickPaid }),
      ...(brought === 0 ? { brought: undefined } : { brought }),
      version: row.expectedVersion + 1,
    },
  };
}
type Plan = Exclude<Awaited<ReturnType<typeof planRow>>, { written: false }>;

async function writeRow(ctx: TenantFunctionContext, plan: Plan) {
  const { employee, start, fields, postings } = plan;
  const by = { updatedAt: Date.now(), updatedByUserId: ctx.tenant.actor._id };
  for (const { account, granted, used, paidUsed } of postings) {
    await ctx.tenantDb.patch("hrLeaveAccounts", account._id, {
      granted: account.granted + granted,
      used: account.used + used,
      paidUsed: account.paidUsed + paidUsed,
      version: account.version + 1,
    });
    await ctx.tenantDb.insert("hrLeaveLedger", {
      accountId: account._id,
      employeeId: employee._id,
      kind: "OPENING",
      grantedDelta: granted,
      usedDelta: used,
      reservedDelta: 0,
      paidUsedDelta: paidUsed,
      paidReservedDelta: 0,
      at: by.updatedAt,
      actorUserId: by.updatedByUserId,
      reason: `HR counted the days used before ${fields.before}`,
    });
  }
  if (start !== null) {
    await ctx.tenantDb.patch("hrLeaveStarts", start._id, { ...fields, ...by });
    return start._id;
  }
  return await ctx.tenantDb.insert("hrLeaveStarts", { ...fields, ...by });
}

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    rows: v.array(
      v.object({
        employeeId: v.id("hrEmployees"),
        expectedVersion: v.number(),
        /** A type left out stays as it is, counted or not. */
        used: usedValidator,
        brought: v.optional(v.number()),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrLeaveStarts" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.leave.saveUsed",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveStarts",
      replay: async (id) =>
        (await ctx.tenantDb.get<LeaveStart>("hrLeaveStarts", id))
          ? { saved: args.rows.length }
          : null,
      run: async () => {
        if (args.rows.length === 0 || args.rows.length > MAX_ROWS)
          return fail("LEAVE_USED_INVALID");
        if (
          new Set(args.rows.map((row) => row.employeeId)).size !==
          args.rows.length
        )
          return fail("LEAVE_USED_INVALID");
        const rules = await leaveRules(ctx);
        if (rules.length === 0) return fail("POLICY_NOT_ACTIVE");
        const scope = await siteScope(ctx);
        // Every row is worked out first: either all of them are saved or none.
        const plans: Plan[] = [];
        for (const row of args.rows) {
          const values = [...Object.values(row.used), row.brought ?? 0];
          if (!values.every(halfDays)) return fail("LEAVE_USED_INVALID");
          const employee = await ctx.tenantDb.get<Employee>(
            "hrEmployees",
            row.employeeId,
          );
          if (
            employee === null ||
            !(await siteAllowed(ctx, scope, employee.warehouseId))
          )
            return fail("NOT_FOUND");
          const plan = await planRow(ctx, employee, row, rules);
          if ("written" in plan) return plan;
          plans.push(plan);
        }
        let documentId = "";
        for (const plan of plans) documentId = await writeRow(ctx, plan);
        return {
          documentId,
          extra: { saved: plans.length },
          changes: plans.map(({ employee, fields }) => ({
            field: employee.displayName,
            to: JSON.stringify(fields.used),
          })),
        };
      },
    }),
});
