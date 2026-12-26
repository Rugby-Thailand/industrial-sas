/**
 * What is different from last month, worked out while a run calculates: the
 * check looks at the people whose pay changed and only counts the others.
 */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addMonths } from "./payAdjustments";
import type { Row, Run } from "./payrollShared";
import type { Employee } from "./shared";

const MAX_MONTH_RUNS = 200;
const MAX_MONTH_ROWS = 100;
/** People named who were paid last month and are not in this run; the others
 * are counted. */
const MAX_GONE = 200;
/** Tax is spread over the year and may move by some satang by itself. */
const TAX_ROUNDING = 100;

type Changes = NonNullable<Run["changes"]>;
type Line = Row["lines"][number];
/** Last month's regular runs, by ID. */
export interface LastMonth {
  readonly payMonth: string;
  readonly runIds: ReadonlySet<string>;
}

/** Last month's confirmed regular runs, or null in the first month here. */
export async function lastMonthOf(
  ctx: TenantFunctionContext,
  run: Run,
): Promise<LastMonth | null> {
  if (run.kind !== "REGULAR") return null;
  const payMonth = addMonths(run.payMonth, -1);
  const runs = await ctx.tenantDb
    .byIndex<Run>("hrPayrollRuns", "by_orgId_payMonth", [
      { field: "payMonth", value: payMonth },
    ])
    .all(MAX_MONTH_RUNS);
  const runIds = runs
    .filter(
      (one) =>
        one.kind === "REGULAR" &&
        one.part === run.part &&
        (one.status === "CONFIRMED" || one.status === "PAID"),
    )
    .map((one) => String(one._id));
  return runIds.length === 0 ? null : { payMonth, runIds: new Set(runIds) };
}

export const noChanges = (last: LastMonth): Changes => ({
  since: last.payMonth,
  changed: 0,
  gone: [],
});

const lastRow = async (
  ctx: TenantFunctionContext,
  last: LastMonth,
  employeeId: string,
) =>
  (
    await ctx.tenantDb
      .byIndex<Row>("hrPayrollRows", "by_orgId_employeeId_posted_payMonth", [
        { field: "employeeId", value: employeeId },
        { field: "posted", value: true },
        { field: "payMonth", value: last.payMonth },
      ])
      .all(MAX_MONTH_ROWS)
  ).find((row) => last.runIds.has(String(row.runId))) ?? null;

const signed = (line: Line) =>
  line.direction === "EARNING" ? line.amountSatang : -line.amountSatang;
const keyOf = (line: Line) =>
  `${line.category}|${
    // An own item or one-off is known by its name; the rest by their kind.
    line.category === "ITEM" || line.category === "ADJUSTMENT" ? line.label : ""
  }`;

/** What moved the pay most, or null when nothing but rounding did. */
export function largestChange(
  before: readonly Line[],
  now: readonly Line[],
): Pick<Line, "category" | "label"> | null {
  const sums = new Map<string, { line: Line; by: number }>();
  for (const [lines, sign] of [
    [before, -1],
    [now, 1],
  ] as const)
    for (const line of lines) {
      const sum = sums.get(keyOf(line));
      sums.set(keyOf(line), {
        line: sum?.line ?? line,
        by: (sum?.by ?? 0) + sign * signed(line),
      });
    }
  const moved = [...sums.values()]
    .filter(
      ({ line, by }) =>
        Math.abs(by) >= (line.category === "TAX" ? TAX_ROUNDING : 1),
    )
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const [top] = moved;
  return top === undefined
    ? null
    : { category: top.line.category, label: top.line.label };
}

/** How a new row differs from last month's; no difference is `SAME`. */
export async function compareRow(
  ctx: TenantFunctionContext,
  last: LastMonth | null,
  employee: Employee,
  row: Pick<Row, "employeeId" | "from" | "to" | "lines" | "issues">,
): Promise<Pick<Row, "attention" | "change">> {
  if (row.issues.length > 0) return { attention: "BLOCKED" };
  if (last === null) return { attention: "SAME" };
  const before = await lastRow(ctx, last, row.employeeId);
  const cause = before === null ? null : largestChange(before.lines, row.lines);
  if (before !== null && cause === null) return { attention: "SAME" };
  const inRange = (date: string | undefined) =>
    date !== undefined && date >= row.from && date <= row.to ? date : undefined;
  const startedOn = inRange(employee.employmentStartDate);
  const leftOn = inRange(employee.employmentEndDate);
  return {
    attention: "CHANGED",
    change: {
      ...(before === null ? {} : { netBefore: before.net }),
      ...(cause === null ? {} : { cause }),
      ...(startedOn === undefined ? {} : { startedOn }),
      ...(leftOn === undefined ? {} : { leftOn }),
    },
  };
}

/** Add somebody who was paid last month and gets nothing from this run. */
export async function addGone(
  ctx: TenantFunctionContext,
  last: LastMonth | null,
  changes: Changes | undefined,
  employee: Employee,
) {
  if (last === null || changes === undefined) return;
  // The row may be one this calculation wrote again.
  if (changes.gone.some((one) => one.employeeId === employee._id)) return;
  if ((await lastRow(ctx, last, employee._id)) === null) return;
  if (changes.gone.length >= MAX_GONE) {
    changes.goneMore = (changes.goneMore ?? 0) + 1;
    return;
  }
  changes.gone.push({
    employeeId: employee._id,
    code: employee.code,
    name: employee.displayName,
  });
}
