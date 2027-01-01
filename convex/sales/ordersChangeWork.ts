/**
 * Does what confirming an order starts: the first jobs, or what a change does
 * to them (`ordersChangePlan.ts`).
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { piecesOf } from "../model/sales/orders";
import { packedOf } from "../model/stock/packJobs";
import { checked, changeJob, finishJob, keepForJob, splitJob } from "../stock";
import { refuse, todayOf } from "./common";
import { keeps, planChange, type PlannedChange } from "./ordersChangePlan";
import { applyStock, type StockByHand } from "./ordersChangeStock";
import { productOf } from "./ordersContent";
import { jobsNow, orderedOf, type Job, type OrderJob } from "./ordersNow";
import {
  type Order,
  type OrderChange,
  type OrderRefusal,
} from "./ordersShared";
import {
  agreedLines,
  makeJob,
  planWork,
  sendStock,
  startWork,
  stockAmountProblem,
  type AgreedLine,
} from "./ordersWork";

type JobRow = Doc<"salesOrderJobs">;
/** Do it. What is booked for a day that is gone comes free first. */
export async function applyChange(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number" | "customerId" | "versionNo">,
  { steps, stock, keeps: kept }: PlannedChange,
  { now, log }: Pick<OrderChange, "now" | "log">,
) {
  await applyStock(ctx, order, stock);
  const fresh = ({ _id }: Pick<Job, "_id">) =>
    ctx.tenantDb.getX<Job>("stockPackJobs", _id);
  /** One job as it has to be, and what the order told it. */
  const set = async (
    row: Pick<JobRow, "_id">,
    jobId: Id<"stockPackJobs">,
    day: string | null,
    amount: number,
  ) => {
    const job = await fresh({ _id: jobId });
    if (orderedOf(job) !== amount || (job.deliveryOn ?? null) !== day)
      await checked(
        changeJob(ctx, {
          warehouseId: job.warehouseId,
          jobId,
          rev: job.updatedAt,
          ordered: piecesOf(amount),
          deliveryOn: day,
        }),
      );
    await ctx.tenantDb.patch("salesOrderJobs", row._id, {
      deliveryOn: day ?? undefined,
    });
  };
  const changed: string[] = [];
  const made: string[] = [];
  /** Where the rest of a job is, once a part of it went away. */
  const restOf = new Map<
    Id<"stockPackJobs">,
    readonly [Pick<JobRow, "_id">, Id<"stockPackJobs">]
  >();
  for (const step of steps) {
    const { line, day, amount } = step;
    if (step.kind === "ADD") {
      await makeJob(ctx, order, now, step.planned);
      made.push(step.planned.fields.number);
      continue;
    }
    const { row, job } = step.now;
    if (!changed.includes(job.number)) changed.push(job.number);
    if (step.kind === "CLOSE") await endJob(ctx, step.now);
    else if (step.kind === "CHANGE") {
      const [its, jobId] = restOf.get(job._id) ?? [row, job._id];
      await set(its, jobId, day, amount);
    } else if (step.kind === "SPLIT") {
      const { goes, stays } = await splitJob(ctx, step.split);
      const [given, old] = step.part === "goes" ? [goes, stays] : [stays, goes];
      const rowOf = async (jobId: Id<"stockPackJobs">) => {
        if (jobId === job._id) return row;
        const _id = (await ctx.tenantDb.insert("salesOrderJobs", {
          orderId: order._id,
          line,
          jobId,
          warehouseId: job.warehouseId,
          at: now,
        })) as Id<"salesOrderJobs">;
        return { _id };
      };
      await set(await rowOf(given), given, day, amount);
      const its = await rowOf(old);
      await set(
        its,
        old,
        row.deliveryOn ?? null,
        orderedOf(await fresh({ _id: old })),
      );
      restOf.set(job._id, [its, old]);
      made.push(step.split.fields.number);
    }
  }
  if (changed.length > 0) await log(order, "JOBS_CHANGED", { jobs: changed });
  if (made.length > 0) await log(order, "JOBS_MADE", { jobs: made });
  const jobs = await jobsNow(ctx, order._id);
  let pieces = 0;
  for (const keep of kept) {
    const waits = jobs.find(
      (one) =>
        keeps(one) &&
        one.row.line === keep.line &&
        one.job.warehouseId === keep.warehouseId &&
        one.job.productId === keep.productId &&
        one.job.status === "OPEN",
    );
    if (!waits) throw new Error("Boxes that are kept have no job");
    await keepForJob(ctx, keep.warehouseId, waits.job._id, keep.palletIds);
    pieces += keep.pieces;
  }
  for (const shipment of stock.takes)
    pieces += await sendStock(ctx, order, now, shipment);
  if (pieces > 0) await log(order, "STOCK_USED", { pieces });
}

/** No more is made of it. With nothing packed the order has it no longer. */
export async function endJob(
  ctx: TenantFunctionContext,
  { row, job }: OrderJob,
) {
  if (job.closedBecause !== "CANCELLED") await checked(finishJob(ctx, job));
  if (packedOf(job) <= 0)
    await ctx.tenantDb.patch("salesOrderJobs", row._id, { over: true });
}

/** What somebody has seen that was changed by hand, as it was then. */
export interface Seen {
  readonly jobsSeen?:
    | readonly { readonly jobId: Id<"stockPackJobs">; readonly rev: number }[]
    | undefined;
  readonly shipmentsSeen?:
    | readonly {
        readonly shipmentId: Id<"stockShipments">;
        readonly rev: number;
      }[]
    | undefined;
  readonly makeMissing?: boolean | undefined;
}
const isSeen = (
  { byHand, stock }: PlannedChange,
  { jobsSeen = [], shipmentsSeen = [] }: Seen,
) =>
  byHand.every(({ job }) =>
    jobsSeen.some(
      ({ jobId, rev }) => jobId === job._id && rev === job.updatedAt,
    ),
  ) &&
  stock.byHand.every(({ shipment }: StockByHand) =>
    shipmentsSeen.some(
      ({ shipmentId, rev }) =>
        shipmentId === shipment._id && rev === shipment.updatedAt,
    ),
  );

/**
 * What confirming starts: the first jobs of an order, or what a change does to
 * them. Checked here, and done when the answer is called.
 */
export async function planStart(
  ctx: TenantFunctionContext,
  order: Order,
  lines: readonly AgreedLine[],
  now: number,
  seen: Seen,
): Promise<
  Result<
    (change: Pick<OrderChange, "now" | "log">) => Promise<void>,
    OrderRefusal
  >
> {
  // A deposit or customer agreement can start work long after confirmation.
  if (order.status !== "CHECK") {
    for (const [index, line] of lines.entries()) {
      const problem = await stockAmountProblem(
        ctx,
        productOf(line),
        line,
        `lines.${index}.`,
      );
      if (problem) return problem;
    }
  }
  const { running } = order;
  if (running?.versionId === undefined) {
    const work = await planWork(ctx, order, lines, seen);
    return work.ok
      ? ok((change) => startWork(ctx, order, work.value, change))
      : work;
  }
  const plan = await planChange(
    ctx,
    order,
    await agreedLines(ctx, running.versionId),
    lines,
    { makeMissing: seen.makeMissing, today: todayOf(ctx, now) },
  );
  if (!plan.ok) return plan;
  return isSeen(plan.value, seen)
    ? ok((change) => applyChange(ctx, order, plan.value, change))
    : refuse("JOB_CHANGED_BY_HAND");
}
