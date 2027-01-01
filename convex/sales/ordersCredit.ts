/**
 * A customer's credit limit, and what counts against it. When it is asked
 * about is in `model/sales/orderSums.ts`. Nothing here is an answer to
 * anybody: `ordersDetailRead.ts` decides who gets what. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { type OrderStatus } from "../model/sales/orders";
import type { SumsFacts } from "../model/sales/orderSums";
import type { Order } from "./ordersShared";

type LimitRow = Doc<"salesCreditLimits">;

/** The limit of a customer as it stands, with its history from new to old. */
export const creditLimits = (
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  most = 1,
) =>
  ctx.tenantDb
    .byIndex<LimitRow>("salesCreditLimits", "by_orgId_customerId_no", [
      { field: "customerId", value: customerId },
    ])
    .take(most, "desc");

/** Confirmed and not closed. */
const COUNTS: readonly OrderStatus[] = ["SENT", "DEPOSIT", "RUNNING"];
/** More orders of one customer at once than one look adds up. */
const MAX_COUNTED = 200;

/**
 * What counts of one confirmed order against the limit: all of it, with VAT,
 * until it is closed. The app has no invoices and no payments yet; when it
 * has, what was paid goes off here and what is billed and not paid of a closed
 * order comes in `owedBy`.
 */
async function owedOf(
  ctx: TenantFunctionContext,
  { versionId, change }: Order,
) {
  // A change we confirmed counts too, when it makes the order bigger.
  const versions = [
    versionId,
    change && change.status !== "CHECK" ? change.versionId : undefined,
  ].filter((id) => id !== undefined);
  const sums = await Promise.all(
    versions.map((id) =>
      ctx.tenantDb
        .byIndex<Doc<"salesOrderSums">>(
          "salesOrderSums",
          "by_orgId_versionId",
          [{ field: "versionId", value: id }],
        )
        .unique(),
    ),
  );
  return Math.max(0, ...sums.map((one) => one?.money.totalSatang ?? 0));
}

/** What each open order of a customer counts for. */
async function openOrders(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) {
  const found = await Promise.all(
    COUNTS.map((status) =>
      ctx.tenantDb
        .byIndex<Order>("salesOrders", "by_orgId_customerId_status", [
          { field: "customerId", value: customerId },
          { field: "status", value: status },
        ])
        .upTo(MAX_COUNTED),
    ),
  );
  return {
    sums: new Map(
      await Promise.all(
        found
          .flatMap(({ rows }) => rows)
          .map(async (order) => [order._id, await owedOf(ctx, order)] as const),
      ),
    ),
    more: found.some(({ truncated }) => truncated),
  };
}
const sumOf = (sums: ReadonlyMap<string, number>) =>
  [...sums.values()].reduce((sum, one) => sum + one, 0);

/** What a customer has open with us. */
export async function owedBy(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
): Promise<{ owedSatang: number; orders: number; more: boolean }> {
  const { sums, more } = await openOrders(ctx, customerId);
  return { owedSatang: sumOf(sums), orders: sums.size, more };
}

/**
 * The limit of a customer with what is open, for any number of their orders
 * that are checked: an order that is checked does not count itself.
 */
export async function customerCredit(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) {
  const [limit] = await creditLimits(ctx, customerId);
  // Most customers have none, and then their orders are not read.
  return limit?.limitSatang === undefined
    ? undefined
    : {
        limitSatang: limit.limitSatang,
        ...(await openOrders(ctx, customerId)),
      };
}
export type CustomerCredit = Awaited<ReturnType<typeof customerCredit>>;
/** The same for one order: what it counts for now goes off. */
export const creditFacts = (
  credit: CustomerCredit,
  orderId: Order["_id"] | undefined,
): SumsFacts["credit"] =>
  credit && {
    limitSatang: credit.limitSatang,
    owedSatang:
      sumOf(credit.sums) -
      ((orderId !== undefined && credit.sums.get(orderId)) || 0),
    more: credit.more,
  };
