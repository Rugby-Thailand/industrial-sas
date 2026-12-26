/**
 * The payslip files at a glance, for whoever brings them in and may not read
 * payroll: which months were imported and how many people were sent theirs.
 * Counts only; the amounts in a file open through `payslips.importAmounts`.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { MAX_IMPORT_ROWS } from "../model/hr/payslip";
import { isPayMonth } from "./payAdjustments";
import { readBlocked } from "./payrollShared";

const IMPORTS = { table: "hrPayslipImports" } as const;
const MAX_REPAYMENTS = 500;
/** One look: this many months, or fewer once it has read enough files. */
const MONTHS = 6;
const ENOUGH_FILES = 60;
/** 4,000 people in one month; a file takes 20. */
const MAX_FILES = 200;

/** One month by its people, whatever number of files they came in. */
async function monthOf(ctx: TenantFunctionContext, payMonth: string) {
  const files = await ctx.tenantDb
    .byIndex<Doc<"hrPayslipImports">>(IMPORTS.table, "by_orgId_to", [], {
      field: "to",
      lower: { value: `${payMonth}-01`, inclusive: true },
      upper: { value: `${payMonth}-31`, inclusive: true },
    })
    .upTo(MAX_FILES);
  const kept = files.rows.filter((file) => file.status !== "DISCARDED");
  const rows = await Promise.all(
    kept.map((file) =>
      ctx.tenantDb
        .byIndex<Doc<"hrPayslipRows">>("hrPayslipRows", "by_orgId_importId", [
          { field: "importId", value: file._id },
        ])
        .take(MAX_IMPORT_ROWS),
    ),
  );
  // A corrected payslip replaces the one before it, and a file may be brought
  // in twice before either is sent: people, not rows.
  const people = (sent: boolean) =>
    new Set(
      rows
        .flat()
        .filter(
          (row) =>
            (row.publishedAt !== undefined) === sent &&
            row.supersededById === undefined,
        )
        .map((row) => row.employeeId),
    ).size;
  return {
    files: files.rows.length,
    month: kept.length > 0 && {
      payMonth,
      sent: people(true),
      waiting: people(false),
      more: files.truncated,
    },
  };
}

export const overview = queryWithOrg({
  args: {
    /** The months before this one: `before` of the last answer. */
    before: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.payslipsManage,
  target: IMPORTS,
  handler: async (ctx, args) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (args.before !== undefined && !isPayMonth(args.before))
      return { ok: false as const, code: "PAY_MONTH_INVALID" };
    const months = [];
    let before: string | null = args.before ?? null;
    let files = 0;
    let done = false;
    while (months.length < MONTHS && files < ENOUGH_FILES) {
      const [newest] = await ctx.tenantDb
        .byIndex<Doc<"hrPayslipImports">>(
          IMPORTS.table,
          "by_orgId_to",
          [],
          before === null
            ? undefined
            : {
                field: "to",
                upper: { value: `${before}-01`, inclusive: false },
              },
        )
        .take(1, "desc");
      if (newest === undefined) {
        done = true;
        break;
      }
      before = newest.to.slice(0, 7);
      const read = await monthOf(ctx, before);
      files += read.files;
      if (read.month) months.push(read.month);
    }
    const owed = await ctx.tenantDb
      .byIndex<Doc<"hrPayAdjustments">>(
        "hrPayAdjustments",
        "by_orgId_kind_status",
        [
          { field: "kind", value: "ADVANCE_REPAYMENT" },
          { field: "status", value: "READY" },
        ],
      )
      .upTo(MAX_REPAYMENTS);
    return {
      ok: true as const,
      months,
      /** Ask again with this for the months before; null when there are none. */
      before: done ? null : before,
      /** People who still have part of an advance to pay back. */
      advances: {
        people: new Set(owed.rows.map((row) => row.employeeId)).size,
        more: owed.truncated,
      },
    };
  },
});
