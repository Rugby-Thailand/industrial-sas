/**
 * One-off earnings and deductions waiting for payroll. Producers (expenses,
 * advances, bonuses, leave payouts) write only through these helpers; the
 * payroll run consumes rows when it is confirmed.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantTableName } from "../lib/schemaPolicy";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isSatang } from "../model/hr/money";
import { fail, type Refusal } from "./shared";

type Adjustment = Doc<"hrPayAdjustments">;
/** Parts one source may be split into, such as monthly repayments. */
export const MAX_ADJUSTMENT_PARTS = 60;
export const isPayMonth = (value: string) =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export function addMonths(payMonth: string, count: number): string {
  const index =
    Number(payMonth.slice(0, 4)) * 12 + Number(payMonth.slice(5)) - 1 + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export async function adjustmentsOf(
  ctx: TenantFunctionContext,
  sourceTable: TenantTableName,
  sourceId: string,
): Promise<readonly Adjustment[]> {
  return await ctx.tenantDb
    .byIndex<Adjustment>(
      "hrPayAdjustments",
      "by_orgId_sourceTable_sourceId_part",
      [
        { field: "sourceTable", value: sourceTable },
        { field: "sourceId", value: sourceId },
      ],
    )
    .all(MAX_ADJUSTMENT_PARTS);
}

/**
 * Save the parts of one source. A part that already exists is reused when it
 * was voided (an approval repeated after a cancellation) and refused
 * otherwise, so a source can never be paid or deducted twice.
 */
export async function schedulePayAdjustments(
  ctx: TenantFunctionContext,
  source: { readonly table: TenantTableName; readonly id: string },
  parts: readonly (Pick<
    Adjustment,
    | "payMonth"
    | "direction"
    | "kind"
    | "label"
    | "amountSatang"
    | "taxable"
    | "ssoWage"
  > & { readonly employeeId: Id<"hrEmployees"> })[],
): Promise<Refusal | null> {
  if (
    parts.length === 0 ||
    parts.length > MAX_ADJUSTMENT_PARTS ||
    parts.some(
      (part) =>
        !isSatang(part.amountSatang) ||
        part.amountSatang === 0 ||
        !isPayMonth(part.payMonth),
    )
  )
    return fail("PAY_ADJUSTMENT_INVALID");
  const existing = await adjustmentsOf(ctx, source.table, source.id);
  if (existing.some((row) => row.status !== "VOID"))
    return fail("PAY_ADJUSTMENT_EXISTS");
  const now = Date.now();
  for (const [index, part] of parts.entries()) {
    const fields = {
      ...part,
      sourceTable: source.table,
      sourceId: source.id,
      part: index + 1,
      status: "READY" as const,
      createdAt: now,
      createdByUserId: ctx.tenant.actor._id,
      updatedAt: now,
    };
    const row = existing.find((item) => item.part === index + 1);
    if (row === undefined)
      await ctx.tenantDb.insert("hrPayAdjustments", fields);
    else await ctx.tenantDb.patch("hrPayAdjustments", row._id, fields);
  }
  return null;
}

/**
 * Undo a source's parts; refused once a confirmed payroll used any. With
 * `unpaidOnly` the parts payroll already took stay and only the rest are
 * voided, such as the repayments a leaver can no longer make.
 */
export async function voidPayAdjustments(
  ctx: TenantFunctionContext,
  sourceTable: TenantTableName,
  sourceId: string,
  { unpaidOnly = false }: { readonly unpaidOnly?: boolean } = {},
): Promise<Refusal | null> {
  const rows = await adjustmentsOf(ctx, sourceTable, sourceId);
  if (!unpaidOnly && rows.some((row) => row.status === "CONSUMED"))
    return fail("PAYROLL_LOCKED");
  if (unpaidOnly && !rows.some((row) => row.status === "READY"))
    return fail("NOTHING_UNPAID");
  for (const row of rows)
    if (row.status === "READY")
      await ctx.tenantDb.patch("hrPayAdjustments", row._id, {
        status: "VOID",
        updatedAt: Date.now(),
      });
  return null;
}
