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
  openAt,
  personDates,
  typedYears,
  type LeaveFacts,
  type LeaveRuleRow,
  type LeaveStart,
} from "./leaveOpening";
import { left, moveDays, openingOf, passedOn } from "./leaveTyped";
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

/**
 * The year of the first day of the rules in the ledger, and the newest one.
 * Null while that year has no row; `fixed` when HR has nothing to say about
 * it, because it was typed later or the ledger begins after it.
 */
async function openedYears(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: CountedType,
  { rules }: LeaveFacts,
) {
  const start = rules[0]!.effectiveDate;
  const from = firstLeaveYear(type, personDates(employee), start).start;
  const rows = await ctx.tenantDb
    .byIndex<Account>(
      "hrLeaveAccounts",
      "by_orgId_employeeId_type_periodStart",
      [
        { field: "employeeId", value: employee._id },
        { field: "type", value: type },
      ],
      { field: "periodStart", lower: { value: from, inclusive: true } },
    )
    .all(100);
  const [first] = rows;
  if (first === undefined) return null;
  return {
    first,
    // A year ahead whose carryover is still open settles it later by itself.
    newest: rows.filter((row) => row.rolloverPending !== true).at(-1) ?? first,
    opening: await openingOf(ctx, first),
    /** Unused annual days that are in later years by now. */
    passed: type === "ANNUAL" ? await passedOn(ctx, first) : 0,
    typed: first.fromRule !== true,
    fixed:
      first.periodStart !== from ||
      (first.fromRule !== true && first.asOf >= start),
  };
}
type Opened = NonNullable<Awaited<ReturnType<typeof openedYears>>>;

interface Cell {
  /** Null while nobody has said. */
  value: number | null;
  most: number;
  /** What HR typed before the first day; there may be more since. */
  typed?: number;
  /** HR typed the whole balance later; it is not changed here. */
  fixed?: true;
}

/** Days gone when the year was opened, booked ones of the old system too. */
const goneAt = ({ opening }: Opened) => opening.used + opening.reserved;

/**
 * Days of the first year that nobody used or asked for. Unused annual days
 * went on, so as many of them count as the newest year still has.
 */
const roomIn = (type: CountedType, { first, newest, passed }: Opened) =>
  type !== "ANNUAL" || first._id === newest._id
    ? left(first)
    : Math.min(left(newest), left(first) + passed);

/** Annual days from earlier years, as HR said or as the ledger has them. */
async function broughtOver(
  ctx: TenantFunctionContext,
  employee: Employee,
  facts: LeaveFacts,
  annual: Opened | null,
) {
  if (facts.counted?.brought !== undefined) return facts.counted.brought;
  return annual === null
    ? ((await typedYears(ctx, employee, facts.rules))?.left ?? 0)
    : annual.opening.brought;
}

/** What HR may say about one leave of one person; null when nothing. */
async function cellOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  type: CountedType,
  facts: LeaveFacts,
  opened: Opened | null,
): Promise<Cell | null> {
  const start = facts.rules[0]!.effectiveDate;
  const dates = personDates(employee);
  if (!mayHaveUsedBefore(type, dates, facts.rules)) return null;
  const said = facts.counted?.used[type] ?? null;
  if (opened === null) {
    if (type === "SICK") return { value: said, most: MOST_DAYS };
    const [first] =
      leaveYears({
        type,
        dates,
        rules: facts.rules,
        before: facts.counted,
        earlier:
          type === "ANNUAL"
            ? await typedYears(ctx, employee, facts.rules)
            : null,
        today: facts.today,
        date: start,
      }) ?? [];
    return { value: said, most: first?.granted ?? 0 };
  }
  const gone = goneAt(opened);
  if (opened.fixed) return { value: gone, most: gone, fixed: true };
  const most = type === "SICK" ? MOST_DAYS : gone + roomIn(type, opened);
  if (said !== null || !opened.typed) return { value: said, most };
  return openAt(opened.first, start)
    ? { value: null, typed: gone, most }
    : { value: gone, most };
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
        const opened = await Promise.all(
          COUNTED_TYPES.map((type) => openedYears(ctx, employee, type, facts)),
        );
        const cells = await Promise.all(
          COUNTED_TYPES.map((type, index) =>
            cellOf(ctx, employee, type, facts, opened[index]!),
          ),
        );
        return {
          id: employee._id,
          name: employee.displayName,
          version: facts.start?.version ?? 0,
          ANNUAL: cells[0],
          SICK: cells[1],
          PERSONAL: cells[2],
          brought: await broughtOver(ctx, employee, facts, opened[0]!),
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
const DELTAS = [
  "granted",
  "used",
  "reserved",
  "paidUsed",
  "paidReserved",
] as const;
interface Posting {
  readonly account: Account;
  readonly deltas: Partial<Record<(typeof DELTAS)[number], number>>;
  readonly on?: { readonly to: Account; readonly days: number };
}
type Row = {
  employeeId: Id<"hrEmployees">;
  expectedVersion: number;
  used: typeof usedValidator.type;
  brought?: number;
};

const halfDays = (value: number) =>
  Number.isInteger(value * 2) && value >= 0 && value <= MOST_DAYS;

/** Sick days are paid as far as the year has paid days; the others too. */
function paidOf(type: CountedType, { first, opening }: Opened, used: number) {
  if (type !== "SICK") return used;
  const taken =
    first.paidUsed -
    opening.paidUsed +
    (first.paidReserved - opening.paidReserved);
  return Math.min(used, Math.max(0, first.granted - taken));
}

/** What changes when `used` days in all, or none said, were used before. */
function postingFor(
  type: CountedType,
  opened: Opened,
  used: number | undefined,
  extra: number,
): Posting {
  const { first, newest, opening } = opened;
  const change = used === undefined ? 0 : used - goneAt(opened);
  return {
    account: first,
    deltas: {
      granted: extra,
      ...(used === undefined
        ? {}
        : {
            used: used - opening.used,
            reserved: -opening.reserved,
            paidUsed: paidOf(type, opened, used) - opening.paidUsed,
            paidReserved: -opening.paidReserved,
          }),
    },
    // Unused annual days are in the newest year by now, so more or fewer of
    // them move between the two.
    ...(type === "ANNUAL" && first._id !== newest._id
      ? { on: { to: newest, days: extra - change } }
      : {}),
  };
}

/** What one row changes, worked out before anything is written. */
async function planRow(
  ctx: TenantFunctionContext,
  employee: Employee,
  row: Row,
  rules: readonly LeaveRuleRow[],
) {
  const facts = await factsOf(ctx, employee, rules);
  const { start, counted } = facts;
  if ((start?.version ?? 0) !== row.expectedVersion)
    return fail("LEAVE_USED_STALE", undefined, employee.displayName);
  const postings: Posting[] = [];
  const used = { ...counted?.used };
  let { brought } = counted ?? {};
  for (const type of COUNTED_TYPES) {
    const value = row.used[type];
    const annual = type === "ANNUAL";
    if (value === undefined && !(annual && row.brought !== undefined)) continue;
    const opened = await openedYears(ctx, employee, type, facts);
    const cell = await cellOf(ctx, employee, type, facts, opened);
    if (cell === null || cell.fixed) return fail("LEAVE_USED_FIXED", type);
    let extra = 0;
    if (annual) {
      const before = await broughtOver(ctx, employee, facts, opened);
      brought = row.brought ?? before;
      extra = brought - before;
    }
    const next =
      value ?? (opened === null ? (counted?.used[type] ?? 0) : goneAt(opened));
    const most = cell.most + extra;
    if (next > most)
      return fail("LEAVE_USED_OVER", type, `${employee.displayName}: ${most}`);
    if (value !== undefined) used[type] = value;
    if (opened !== null) postings.push(postingFor(type, opened, value, extra));
  }
  return {
    employee,
    start,
    postings: postings.filter(
      ({ deltas, on }) =>
        Object.values(deltas).some((days) => days !== 0) ||
        (on?.days ?? 0) !== 0,
    ),
    fields: {
      employeeId: employee._id,
      before: rules[0]!.effectiveDate,
      used,
      brought,
      version: row.expectedVersion + 1,
    },
  };
}
type Plan = Exclude<Awaited<ReturnType<typeof planRow>>, { written: false }>;

async function writeRow(ctx: TenantFunctionContext, plan: Plan) {
  const { employee, start, fields, postings } = plan;
  const by = { updatedAt: Date.now(), updatedByUserId: ctx.tenant.actor._id };
  const reason = `HR counted the days used before ${fields.before}`;
  for (const { account, deltas, on } of postings) {
    const of = (field: (typeof DELTAS)[number]) => deltas[field] ?? 0;
    await ctx.tenantDb.patch("hrLeaveAccounts", account._id, {
      ...Object.fromEntries(
        DELTAS.map((field) => [field, account[field] + of(field)]),
      ),
      version: account.version + 1,
    });
    await ctx.tenantDb.insert("hrLeaveLedger", {
      accountId: account._id,
      employeeId: employee._id,
      kind: "OPENING",
      grantedDelta: of("granted"),
      usedDelta: of("used"),
      reservedDelta: of("reserved"),
      paidUsedDelta: of("paidUsed"),
      paidReservedDelta: of("paidReserved"),
      at: by.updatedAt,
      actorUserId: by.updatedByUserId,
      reason,
    });
    if (on !== undefined)
      await moveDays(
        ctx,
        employee,
        [
          { accountId: account._id, days: -on.days },
          { accountId: on.to._id, days: on.days },
        ],
        reason,
      );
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
