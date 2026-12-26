/**
 * Expense, salary-advance and warning-letter reports. A page holds rows and
 * their totals; `download` answers the same page as one part of a CSV file.
 * What somebody borrowed from their salary is a pay figure: the page of
 * advances leaves the amounts out, and its file asks for a recent sign-in.
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION, type HrPermissionCode } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  addDays,
  fromLocal,
  isIsoDate,
  timezoneOffsetMinutes,
} from "../model/hr/calendar";
import { csvFile } from "../model/hr/csv";
import { bahtText, sumSatang } from "../model/hr/money";
import { openPay } from "./payAccess";
import { adjustmentsOf } from "./payAdjustments";
import { paymentOf } from "./requestKinds/payments";
import { requestStatusValidator } from "./schema/requests";
import {
  fail,
  holds,
  hrCommand,
  isRefusal,
  siteAllowed,
  siteScope,
  type Employee,
  type Refusal,
} from "./shared";

const PAGE = 50;
type Request = Doc<"hrRequests">;

const reportValidator = v.union(
  v.literal("EXPENSES"),
  v.literal("ADVANCES"),
  v.literal("WARNINGS"),
);
const reportArgs = {
  report: reportValidator,
  /** Claims by submission date, warnings by issue date; both inclusive. */
  from: v.string(),
  to: v.string(),
  /** Claims only, such as APPROVED. */
  status: v.optional(requestStatusValidator),
  employeeId: v.optional(v.id("hrEmployees")),
  cursor: v.optional(v.string()),
};
type Args = {
  readonly report: Infer<typeof reportValidator>;
  readonly from: string;
  readonly to: string;
  readonly status?: Request["status"] | undefined;
  readonly employeeId?: string | undefined;
  readonly cursor?: string | undefined;
};
type Row = Readonly<Record<string, string | number>>;

/** Each report opens with the code of the area whose records it lists. */
const REPORT_PERMISSION = {
  EXPENSES: HR_PERMISSION.requestsManage,
  WARNINGS: HR_PERMISSION.warningsManage,
  ADVANCES: HR_PERMISSION.payslipsManage,
} as const satisfies Record<Args["report"], HrPermissionCode>;
/** Any of them reaches the function; `reportPage` checks the one asked for. */
const REPORT_CODES = [
  HR_PERMISSION.requestsManage,
  HR_PERMISSION.warningsManage,
  HR_PERMISSION.payslipsManage,
] as const;

const PERSON = ["employee_code", "employee_name"] as const;
const COLUMNS = {
  EXPENSES: [
    "number",
    ...PERSON,
    "expense_date",
    "title",
    "categories",
    "cost_centre",
    "amount",
    "status",
    "settlement",
    "pay_month",
    "paid_date",
    "paid_reference",
  ],
  ADVANCES: [
    "number",
    ...PERSON,
    "requested_date",
    "amount",
    "installments",
    "first_pay_month",
    "status",
    "paid_date",
    "paid_reference",
    "repaid",
    "outstanding",
  ],
  WARNINGS: [
    "number",
    ...PERSON,
    "incident_date",
    "issued_date",
    "valid_until",
    "level",
    "subject",
    "penalty_points",
    "status",
    "acknowledged",
  ],
} as const satisfies Record<Args["report"], readonly string[]>;
/** Satang in rows and totals, baht in files. */
const MONEY: ReadonlySet<string> = new Set(["amount", "repaid", "outstanding"]);
/** The columns of a report's page, without what only its file may show. */
const pageColumns = (report: Args["report"]): readonly string[] =>
  report === "ADVANCES"
    ? COLUMNS[report].filter((column) => !MONEY.has(column))
    : COLUMNS[report];

const orgOffset = (ctx: TenantFunctionContext) => {
  const offset = timezoneOffsetMinutes(
    ctx.tenant.organization.settings.timezone,
  );
  return offset.ok ? offset.value : null;
};

/** What payroll has taken back of one paid advance, and what is left. */
async function repayment(ctx: TenantFunctionContext, request: Request) {
  const paid = (await paymentOf(ctx, request._id))?.status === "PAID";
  const parts = paid ? await adjustmentsOf(ctx, "hrRequests", request._id) : [];
  const total = (status: "READY" | "CONSUMED") =>
    sumSatang(
      parts
        .filter(
          (part) => part.kind === "ADVANCE_REPAYMENT" && part.status === status,
        )
        .map((part) => part.amountSatang),
    );
  return { repaid: total("CONSUMED"), outstanding: total("READY") };
}

async function claimRow(
  ctx: TenantFunctionContext,
  request: Request,
  person: Row,
): Promise<Row> {
  const { details } = request;
  const payment = await paymentOf(ctx, request._id);
  const paid =
    payment?.status === "PAID"
      ? { paid_date: payment.paidDate, paid_reference: payment.reference }
      : { paid_date: "", paid_reference: "" };
  if (details.kind === "EXPENSE") {
    const names = new Set<string>();
    for (const line of details.lines)
      names.add(
        (
          await ctx.tenantDb.get<Doc<"hrExpenseCategories">>(
            "hrExpenseCategories",
            line.categoryId,
          )
        )?.name ?? "",
      );
    return {
      number: request.number,
      ...person,
      expense_date: details.expenseDate,
      title: details.title,
      categories: [...names].join(" / "),
      cost_centre: details.costCentre ?? "",
      amount: details.totalSatang,
      status: request.status,
      settlement: details.settlement,
      pay_month: details.payMonth ?? "",
      ...paid,
    };
  }
  if (details.kind !== "ADVANCE") throw new Error("Not a money claim");
  return {
    number: request.number,
    ...person,
    requested_date: request.fromDate,
    amount: details.amountSatang,
    installments: details.installments,
    first_pay_month: details.firstPayMonth,
    status: request.status,
    ...paid,
    ...(await repayment(ctx, request)),
  };
}

/** Every way to a report's rows comes through here, a repeated download too. */
async function reportPage(
  ctx: TenantFunctionContext,
  args: Args,
): Promise<
  | Refusal
  | {
      rows: Row[];
      totals: Row;
      nextCursor: string | null;
      employeeIds: Id<"hrEmployees">[];
    }
> {
  if (!(await holds(ctx, REPORT_PERMISSION[args.report])))
    return fail("REPORT_ACCESS_REQUIRED", "report");
  if (!isIsoDate(args.from) || !isIsoDate(args.to) || args.from > args.to)
    return fail("DATE_RANGE_INVALID", "from");
  const scope = await siteScope(ctx);
  const person = async (id: string) => {
    if (args.employeeId !== undefined && id !== args.employeeId) return null;
    const employee = await ctx.tenantDb.get<Employee>("hrEmployees", id);
    return employee !== null &&
      (await siteAllowed(ctx, scope, employee.warehouseId))
      ? {
          employee_code: employee.code,
          employee_name: employee.displayName,
        }
      : null;
  };
  const paging = {
    limit: PAGE,
    ...(args.cursor ? { cursor: args.cursor } : {}),
  };
  const rows: Row[] = [];
  const employeeIds: Id<"hrEmployees">[] = [];
  let nextCursor: string | null;
  if (args.report === "WARNINGS") {
    const page = await ctx.tenantDb
      .byIndex<Doc<"hrWarningLetters">>(
        "hrWarningLetters",
        "by_orgId_issuedDate",
        [],
        {
          field: "issuedDate",
          lower: { value: args.from, inclusive: true },
          upper: { value: args.to, inclusive: true },
        },
      )
      .page(paging);
    for (const row of page.page) {
      const who = await person(row.employeeId);
      if (who !== null)
        rows.push({
          number: row.number,
          ...who,
          incident_date: row.incidentDate,
          issued_date: row.issuedDate,
          valid_until: row.validUntil,
          level: row.level,
          subject: row.subject,
          penalty_points: row.penalty?.points ?? "",
          status: row.status,
          acknowledged: row.acknowledgedAt === undefined ? "NO" : "YES",
        });
    }
    nextCursor = page.isDone ? null : page.continueCursor;
  } else {
    const offset = orgOffset(ctx);
    if (offset === null) return fail("TIMEZONE_UNSUPPORTED");
    const page = await ctx.tenantDb
      .byIndex<Request>(
        "hrRequests",
        "by_orgId_kind_submittedAt",
        [
          {
            field: "kind",
            value: args.report === "EXPENSES" ? "EXPENSE" : "ADVANCE",
          },
        ],
        {
          field: "submittedAt",
          lower: {
            value: fromLocal(args.from, 0, offset),
            inclusive: true,
          },
          upper: {
            value: fromLocal(addDays(args.to, 1), 0, offset),
            inclusive: false,
          },
        },
      )
      .page(paging);
    for (const request of page.page) {
      if (args.status !== undefined && request.status !== args.status) continue;
      const who = await person(request.employeeId);
      if (who === null) continue;
      employeeIds.push(request.employeeId);
      rows.push(await claimRow(ctx, request, who));
    }
    nextCursor = page.isDone ? null : page.continueCursor;
  }
  const totals: Record<string, number> = { rows: rows.length };
  for (const column of COLUMNS[args.report])
    if (MONEY.has(column))
      totals[column] = sumSatang(rows.map((row) => Number(row[column])));
  return { rows, totals, nextCursor, employeeIds };
}

/** One page, with totals of that page only. Amounts are in satang. */
export const report = queryWithOrg({
  args: reportArgs,
  returns: v.any(),
  anyPermissionCodes: REPORT_CODES,
  target: { table: "hrRequests" },
  handler: async (ctx, args) => {
    const page = await reportPage(ctx, args);
    if ("written" in page) return { ok: false as const, code: page.error.code };
    const columns = pageColumns(args.report);
    const shown = (row: Row, extra: readonly string[] = []): Row =>
      Object.fromEntries(
        Object.entries(row).filter(
          ([column]) => columns.includes(column) || extra.includes(column),
        ),
      );
    return {
      ok: true as const,
      columns,
      rows: page.rows.map((row) => shown(row)),
      totals: shown(page.totals, ["rows"]),
      nextCursor: page.nextCursor,
    };
  },
});

async function reportFile(ctx: TenantFunctionContext, args: Args) {
  if (args.report !== "ADVANCES") {
    const page = await reportPage(ctx, args);
    return "written" in page ? page : fileOf(args, page);
  }
  // Who may not open the report hears that before being asked to sign in.
  if (!(await holds(ctx, REPORT_PERMISSION.ADVANCES)))
    return fail("REPORT_ACCESS_REQUIRED", "report");
  const opened = await openPay(ctx, "FILE", async () => {
    const page = await reportPage(ctx, args);
    return "written" in page
      ? page
      : {
          documentId: args.report,
          extra: fileOf(args, page),
          employeeIds: page.employeeIds,
        };
  });
  return isRefusal(opened) ? opened : opened.extra;
}

function fileOf(
  args: Args,
  page: { readonly rows: readonly Row[]; readonly nextCursor: string | null },
) {
  const columns: readonly string[] = COLUMNS[args.report];
  return {
    fileName: `${args.report.toLowerCase()}_${args.from}_${args.to}.csv`,
    content: csvFile(
      columns,
      page.rows.map((row) =>
        columns.map((column) =>
          MONEY.has(column)
            ? bahtText(Number(row[column]))
            : String(row[column]),
        ),
      ),
      args.cursor === undefined,
    ),
    rows: page.rows.length,
    nextCursor: page.nextCursor,
  };
}

/** One part of the report's CSV file; join the parts in order. */
export const download = mutationWithOrg({
  args: { requestId: v.string(), ...reportArgs },
  returns: v.any(),
  anyPermissionCodes: REPORT_CODES,
  target: { table: "hrRequests" },
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.peopleReport.download",
      requestId,
      payload: args,
      table: "hrRequests",
      replay: async () => await reportFile(ctx, args),
      run: async () => {
        const extra = await reportFile(ctx, args);
        return "written" in extra
          ? extra
          : {
              documentId: args.report,
              extra,
              changes: [
                { field: "report", to: args.report },
                { field: "rows", to: String(extra.rows) },
              ],
            };
      },
    }),
});
