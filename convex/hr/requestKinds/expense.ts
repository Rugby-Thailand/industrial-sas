import type { Doc } from "../../_generated/dataModel";
import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import { isIsoDate } from "../../model/hr/calendar";
import {
  groupByTax,
  isPositiveSatang,
  MAX_EXPENSE_LINES,
} from "../../model/hr/claims";
import { isSatang, sumSatang } from "../../model/hr/money";
import {
  adjustmentsOf,
  isPayMonth,
  schedulePayAdjustments,
  voidPayAdjustments,
} from "../payAdjustments";
import { fail, type Refusal } from "../shared";
import { paymentOf } from "./payments";
import type { DetailsOf, RequestKindHandler } from "./types";

type Category = Doc<"hrExpenseCategories">;

/** The lines' live categories, or why one cannot be used. */
async function categoriesOf(
  ctx: TenantFunctionContext,
  details: DetailsOf<"EXPENSE">,
): Promise<Refusal | ReadonlyMap<string, Category>> {
  const found = new Map<string, Category>();
  for (const line of details.lines) {
    const category =
      found.get(line.categoryId) ??
      (await ctx.tenantDb.get<Category>(
        "hrExpenseCategories",
        line.categoryId,
      ));
    if (!category?.active) return fail("EXPENSE_CATEGORY_INVALID", "lines");
    if (!isPositiveSatang(line.amountSatang))
      return fail("AMOUNT_INVALID", "lines");
    if (
      category.maxPerLineSatang !== undefined &&
      line.amountSatang > category.maxPerLineSatang
    )
      return fail("EXPENSE_OVER_CATEGORY_LIMIT", "lines");
    if (category.receiptRequired && line.attachmentIds.length === 0)
      return fail("RECEIPT_REQUIRED", "lines");
    if ((line.description?.length ?? 0) > 300)
      return fail("DESCRIPTION_INVALID", "lines");
    found.set(line.categoryId, category);
  }
  return found;
}

export const expense: RequestKindHandler<"EXPENSE"> = {
  validate: async (ctx, { details, clock }) => {
    const title = details.title.trim();
    if (title === "" || title.length > 200)
      return fail("TITLE_INVALID", "title");
    if (!isIsoDate(details.expenseDate) || details.expenseDate > clock.today)
      return fail("DATE_INVALID", "expenseDate");
    const { lines } = details;
    if (lines.length === 0 || lines.length > MAX_EXPENSE_LINES)
      return fail("EXPENSE_LINES_INVALID", "lines");
    const costCentre = details.costCentre?.trim();
    if ((costCentre?.length ?? 0) > 60)
      return fail("COST_CENTRE_INVALID", "costCentre");
    const categories = await categoriesOf(ctx, details);
    if ("written" in categories) return categories;
    const totalSatang = sumSatang(lines.map((line) => line.amountSatang));
    if (!isSatang(totalSatang) || totalSatang !== details.totalSatang)
      return fail("EXPENSE_TOTAL_MISMATCH", "totalSatang");
    if (
      details.settlement === "PAYROLL"
        ? details.payMonth === undefined ||
          !isPayMonth(details.payMonth) ||
          details.payMonth < clock.today.slice(0, 7)
        : details.payMonth !== undefined
    )
      return fail("PAY_MONTH_INVALID", "payMonth");
    const { costCentre: _raw, ...rest } = details;
    void _raw;
    return {
      details: { ...rest, title, ...(costCentre ? { costCentre } : {}) },
      fromDate: details.expenseDate,
      toDate: details.expenseDate,
    };
  },
  onApproved: async (ctx, request) => {
    const { details } = request;
    if (details.kind !== "EXPENSE") return fail("NOT_FOUND");
    // SEPARATE waits for a recorded payment instead.
    if (details.settlement === "SEPARATE") return null;
    const categories = new Map<string, boolean>();
    for (const line of details.lines)
      categories.set(
        line.categoryId,
        (
          await ctx.tenantDb.get<Category>(
            "hrExpenseCategories",
            line.categoryId,
          )
        )?.taxable ?? true,
      );
    return await schedulePayAdjustments(
      ctx,
      { table: "hrRequests", id: request._id },
      groupByTax(details.lines, (line) => categories.get(line.categoryId)!).map(
        (part) => ({
          ...part,
          employeeId: request.employeeId,
          payMonth: details.payMonth!,
          direction: "EARNING" as const,
          kind: "EXPENSE" as const,
          label: `${request.number} ${details.title}`.slice(0, 120),
          ssoWage: false,
        }),
      ),
    );
  },
  onCancelled: async (ctx, request) =>
    (await paymentOf(ctx, request._id))?.status === "PAID"
      ? fail("CLAIM_ALREADY_PAID")
      : (await adjustmentsOf(ctx, "hrRequests", request._id)).length === 0
        ? null
        : await voidPayAdjustments(ctx, "hrRequests", request._id),
};
