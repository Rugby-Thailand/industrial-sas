/**
 * The start of the work: the jobs an order makes. One for each item with its
 * own day, and one without a day for what the customer needs later.
 *
 * Part O3 adds here: what comes from stock, and what is made only when they
 * need it. How a change of a running order changes its jobs is in
 * `ordersChangeWork.ts`.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import {
  amountOf,
  ORDER_LIMITS as LIMITS,
  piecesOf,
} from "../model/sales/orders";
import { addJob, jobProblem, productForJob } from "../stock";
import { readGoods } from "./ordersContent";
import type { Order, OrderChange, OrderRefusal } from "./ordersShared";
import { defined, refuse } from "./shared";

type JobRow = Doc<"salesOrderJobs">;

/** A line as it was agreed. */
export interface AgreedLine {
  readonly no: number;
  readonly quantity: { readonly units: number; readonly scale: number };
  readonly make?: Doc<"salesOrderLines">["make"] | undefined;
  readonly deliveries: readonly {
    readonly quantity: { readonly units: number; readonly scale: number };
    readonly on?: string | undefined;
  }[];
}
export interface PlannedJob {
  readonly line: number;
  readonly warehouseId: Id<"warehouses">;
  readonly fields: Omit<Parameters<typeof addJob>[2], "orderId">;
}

/** Every line may have a rest besides its deliveries, in every version. */
const MAX_JOBS = 4 * (LIMITS.lines + LIMITS.deliveries);
export const readJobs = (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  orderId: Id<"salesOrders">,
) =>
  ctx.tenantDb
    .byIndex<JobRow>("salesOrderJobs", "by_orgId_orderId", [
      { field: "orderId", value: orderId },
    ])
    .all(MAX_JOBS);

/** Pieces by the day they go; `null` is what has no day. */
export function piecesByDay({ quantity, deliveries }: AgreedLine) {
  const days = new Map<string | null, number>();
  let rest = amountOf(quantity);
  for (const delivery of deliveries) {
    const amount = amountOf(delivery.quantity);
    rest -= amount;
    const day = delivery.on ?? null;
    days.set(day, (days.get(day) ?? 0) + amount);
  }
  if (rest > 0) days.set(null, (days.get(null) ?? 0) + rest);
  return days;
}

/**
 * The jobs an order needs, each one checked by the rules of the stock. Writes
 * nothing, so an order that cannot start is refused as a whole.
 */
export async function planWork(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number" | "customerId">,
  lines: readonly AgreedLine[],
): Promise<Result<readonly PlannedJob[], OrderRefusal>> {
  if ((await readJobs(ctx, order._id)).length > 0)
    throw new Error("An order makes its first jobs once");
  const jobs: PlannedJob[] = [];
  for (const [index, line] of lines.entries()) {
    const { make } = line;
    // A text line, or the Planner said that it needs no job.
    if (make === undefined) continue;
    const field = `lines.${index}`;
    const found = await productForJob(ctx, make.productId);
    const perPallet = make.perPallet ?? found?.perPallet;
    if (!found || !perPallet) return ofStock("PRODUCT_NOT_FOUND", field);
    const { warehouseId } = found.product;
    if (!(await canAccessWarehouse(ctx, warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", field);
    for (const [deliveryOn, amount] of piecesByDay(line)) {
      const fields = {
        number: `${order.number}-${jobs.length + 1}`,
        customerId: order.customerId,
        productId: make.productId,
        ordered: piecesOf(amount),
        perPallet,
        deliveryOn,
      };
      const problem = await jobProblem(ctx, warehouseId, {
        ...fields,
        deliveryOn: deliveryOn ?? undefined,
      });
      if (problem) return ofStock(problem.error.code, field);
      jobs.push({ line: line.no, warehouseId, fields });
    }
  }
  return ok(jobs);
}
export const ofStock = (
  reason: string,
  field: string,
): Result<never, OrderRefusal> => {
  const refused = refuse("JOB_NOT_POSSIBLE", field);
  return refused.ok
    ? refused
    : { ...refused, error: { ...refused.error, reason } };
};

/** The items of a version as they were confirmed. */
export async function agreedLines(
  ctx: TenantFunctionContext,
  versionId: Id<"salesOrderVersions">,
): Promise<AgreedLine[]> {
  const { lines, deliveries } = await readGoods(ctx, versionId);
  return lines.map(({ no, quantity, make }) => ({
    no,
    quantity,
    make,
    deliveries: deliveries.filter(({ line }) => line === no),
  }));
}

/** Make them all. A job that is refused now undoes everything. */
export async function startWork(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "versionNo">,
  jobs: readonly PlannedJob[],
  { now, log }: Pick<OrderChange, "now" | "log">,
) {
  for (const { line, warehouseId, fields } of jobs) {
    const added = await addJob(ctx, warehouseId, {
      ...fields,
      orderId: order._id,
    });
    if ("written" in added)
      throw new Error(`A checked job was refused: ${added.error.code}`);
    await ctx.tenantDb.insert(
      "salesOrderJobs",
      defined({
        orderId: order._id,
        line,
        deliveryOn: fields.deliveryOn ?? undefined,
        jobId: added.jobId,
        warehouseId,
        at: now,
      }),
    );
  }
  if (jobs.length > 0)
    await log(order, "JOBS_MADE", {
      jobs: jobs.map(({ fields }) => fields.number),
    });
}
