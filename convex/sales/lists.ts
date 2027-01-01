/**
 * What the lists of quotations and of customers' orders read the same way:
 * names, pages, and finding by a number or a customer. Registers no functions.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { TenantIndexReader, TenantOwnedDocument } from "../lib/tenantDb";
import { memoizeLookup } from "../lib/tenantContextLookups";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { normalizeCustomerName } from "../model/customers/customers";

const MAX_PAGE = 50;
const MAX_TYPED = 100;
const MAX_FOUND_CUSTOMERS = 5;
/** For a person or a customer who is not there any more. */
export const NO_NAME = "—";

export const present = <T>(value: T | null): value is T => value !== null;

export const personName = async (ctx: TenantFunctionContext, userId: string) =>
  (await ctx.members.displayName(userId)) ?? NO_NAME;
/** What people are called, each read once. */
export const namesOf = (ctx: TenantFunctionContext) =>
  memoizeLookup((userId: string) => personName(ctx, userId));

export const customer = v.object({
  customerId: v.id("customers"),
  name: v.string(),
});
/** The customers of some rows, each read once. */
export const customersOf = (ctx: TenantFunctionContext) =>
  memoizeLookup(async (customerId: Id<"customers">) => ({
    customerId,
    name:
      (await ctx.tenantDb.get<Doc<"customers">>("customers", customerId))
        ?.name ?? NO_NAME,
  }));

/** One page, the newest first, and the cursor of the next if there is one. */
export async function newestPage<Row extends TenantOwnedDocument>(
  reader: Pick<TenantIndexReader<Row>, "page">,
  { pageSize = MAX_PAGE, cursor }: { pageSize?: number; cursor?: string },
) {
  const found = await reader.page({
    limit: Math.min(Math.max(1, Math.trunc(pageSize)), MAX_PAGE),
    ...(cursor === undefined ? {} : { cursor }),
    order: "desc",
  });
  return {
    rows: found.page,
    next: found.isDone ? {} : { cursor: found.continueCursor },
  };
}

/** What somebody looks for; `null` when there is nothing to look for. */
export function typedText(text: string) {
  const typed = text.normalize("NFKC").trim();
  return typed === "" || typed.length > MAX_TYPED ? null : typed;
}
export const startsWith = (field: string, value: string) => ({
  field,
  lower: { value, inclusive: true },
  upper: { value: `${value}\uffff`, inclusive: false },
});
/** "412" finds QT-0412 too. */
export const numberStarts = (prefix: "QT" | "SO", typed: string) =>
  startsWith(
    "number",
    /^\d+$/.test(typed)
      ? `${prefix}-${typed.padStart(4, "0")}`
      : typed.toUpperCase(),
  );
export const customersNamed = (
  { tenantDb }: Pick<TenantFunctionContext, "tenantDb">,
  typed: string,
) =>
  tenantDb
    .byIndex<Doc<"customers">>(
      "customers",
      "by_orgId_normalizedName",
      [],
      startsWith("normalizedName", normalizeCustomerName(typed)),
    )
    .take(MAX_FOUND_CUSTOMERS);
/** Each row once. */
export const distinct = <Row extends { readonly _id: string }>(
  rows: readonly Row[],
) => [...new Map(rows.map((row) => [row._id, row])).values()];
