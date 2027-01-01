/** What came of an order's deposit, and whether its work may start. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { OrderStep } from "../model/sales/orders";
import { depositOf, type DepositState } from "../model/sales/orderSums";
import type { OrderSums } from "./ordersContent";
import type { Order } from "./ordersShared";

export type DepositRow = Doc<"salesOrderDeposits">;
export type DepositAsk = Doc<"salesOrderDepositAsks">;

/** One order never needs so many. */
export const MAX_DEPOSITS = 50;
export const readDeposits = (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
) =>
  ctx.tenantDb
    .byIndex<DepositRow>("salesOrderDeposits", "by_orgId_orderId_at", [
      { field: "orderId", value: orderId },
    ])
    .all(MAX_DEPOSITS);
const sumOf = (rows: readonly DepositRow[]) =>
  rows.reduce(
    (sum, { amountSatang, takenBack }) => sum + (takenBack ? 0 : amountSatang),
    0,
  );
export const depositCame = async (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
) => sumOf(await readDeposits(ctx, orderId));

export interface Deposit extends DepositState {
  readonly rows: readonly DepositRow[];
  /** Asked about exactly what is due and came now. */
  readonly ask?: DepositAsk | undefined;
  /** The work may start: all of it came, nobody has to ask, or it was allowed. */
  readonly mayStart: boolean;
}
export async function readDeposit(
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
  {
    versionId,
    money: { depositSatang: dueSatang },
    depositBps,
  }: {
    readonly versionId: Id<"salesOrderVersions">;
    readonly money: Pick<OrderSums["money"], "depositSatang">;
    readonly depositBps?: number | undefined;
  },
): Promise<Deposit> {
  const [rows, [newest]] = await Promise.all([
    readDeposits(ctx, orderId),
    ctx.tenantDb
      .byIndex<DepositAsk>("salesOrderDepositAsks", "by_orgId_orderId_at", [
        { field: "orderId", value: orderId },
      ])
      .take(1, "desc"),
  ]);
  const state = depositOf({
    dueSatang,
    cameSatang: sumOf(rows),
    overCredit: depositBps !== undefined,
  });
  const ask =
    newest?.versionId === versionId &&
    newest.dueSatang === dueSatang &&
    newest.cameSatang === state.cameSatang
      ? newest
      : undefined;
  return {
    ...state,
    rows,
    ask,
    mayStart: !state.needsYes || ask?.answer?.yes === true,
  };
}

/**
 * Whether the work begins when this is confirmed or agreed, without a word
 * about the deposit. A change waits for one only when it was the way past the
 * credit limit: what was agreed before was for the start of the work.
 */
export const mayBegin = (
  { running }: Pick<Order, "running">,
  { complete }: Pick<Deposit, "complete">,
  { depositBps }: Parameters<typeof readDeposit>[2],
) => complete || (running !== undefined && depositBps === undefined);

/** Who has something to do while an order waits for its deposit. */
export function depositOpen({
  complete,
  ask,
}: Pick<Deposit, "complete" | "ask">): { step: OrderStep; count: number }[] {
  // All of it came, but the work could not start by itself; or the Price
  // approver answered. Else it waits for the customer.
  if (complete || ask?.answer) return [{ step: "CONTACT", count: 1 }];
  return ask ? [{ step: "APPROVE", count: 1 }] : [];
}
