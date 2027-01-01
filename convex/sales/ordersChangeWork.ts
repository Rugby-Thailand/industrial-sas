/**
 * What a change of a running order does to its jobs. All of it is worked out
 * and checked before the first write, so a change that is not possible is
 * refused as a whole. The rules are in `model/sales/orderChange.ts`.
 *
 * An order leaves a job alone unless the change is about it. When somebody
 * changed that job on the Jobs page since, the change says what is different
 * and waits until a person has seen it.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { changeJobs, type JobChange } from "../model/sales/orderChange";
import {
  amountOf,
  ORDER_LIMITS as LIMITS,
  piecesOf,
} from "../model/sales/orders";
import { packedOf } from "../model/stock/packJobs";
import { changeJob, finishJob, jobProblem, productForJob } from "../stock";
import type { OrderDraft } from "./ordersContent";
import type { Order, OrderChange, OrderRefusal } from "./ordersShared";
import {
  agreedLines,
  ofStock,
  piecesByDay,
  planWork,
  readJobs,
  startWork,
  type AgreedLine,
  type PlannedJob,
} from "./ordersWork";
import { refuse } from "./shared";

export type Job = Doc<"stockPackJobs">;
type JobRow = Doc<"salesOrderJobs">;
export interface OrderJob {
  readonly row: JobRow;
  readonly job: Job;
}

/** Pieces of the stock as an amount in thousandths. */
export const amountIn = (pieces: number) =>
  Math.round(pieces * 10 ** LIMITS.quantityScale);
export const packedAmount = (job: Job) => amountIn(packedOf(job));

/** The jobs an order has now, as they are in the stock. */
export async function jobsNow(
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
): Promise<OrderJob[]> {
  const rows = (await readJobs(ctx, orderId)).filter(({ over }) => !over);
  return Promise.all(
    rows.map(async (row) => ({
      row,
      job: await ctx.tenantDb.getX<Job>("stockPackJobs", row.jobId),
    })),
  );
}

const lessThan = (packed: number, field: string) => {
  const refused = refuse("LESS_THAN_PACKED", field);
  return refused.ok
    ? refused
    : {
        ...refused,
        error: { ...refused.error, packed: piecesOf(packed) } as OrderRefusal,
      };
};

/**
 * While somebody types: an item cannot go under what is packed of it, nor be
 * left out or become another product then. The days are looked at when the
 * change is confirmed, as they may still be asked.
 */
export async function lessThanPacked(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id">,
  { drafts }: { readonly drafts: readonly OrderDraft[] },
) {
  const packed = new Map<number, number>();
  const products = new Map<number, Job["productId"]>();
  for (const { row, job } of await jobsNow(ctx, order._id)) {
    packed.set(row.line, (packed.get(row.line) ?? 0) + packedAmount(job));
    products.set(row.line, job.productId);
  }
  for (const [line, made] of packed) {
    const index = drafts.findIndex(({ no }) => no === line);
    const draft = drafts[index];
    const same =
      draft?.kind === "PRODUCT" &&
      (draft.productId === undefined || draft.productId === products.get(line));
    if (made > (same ? amountOf(draft.quantity) : 0))
      return lessThan(made, index < 0 ? "lines" : `lines.${index}.quantity`);
  }
  return undefined;
}

/** What somebody changed on the Jobs page since the order told the job. */
export interface ByHand {
  readonly job: Job;
  readonly line: number;
  readonly told: { readonly amount: number; readonly day: string | null };
}
export type JobStep = (
  | { readonly kind: "ADD"; readonly planned: PlannedJob }
  | {
      readonly kind: "CHANGE" | "CLOSE";
      readonly now: OrderJob;
    }
) & {
  readonly line: number;
  readonly amount: number;
  readonly day: string | null;
};
export interface PlannedChange {
  readonly steps: readonly JobStep[];
  readonly byHand: readonly ByHand[];
}

/** Works out the whole change of the jobs. Writes nothing. */
export async function planChange(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number" | "customerId">,
  before: readonly AgreedLine[],
  after: readonly AgreedLine[],
): Promise<Result<PlannedChange, OrderRefusal>> {
  const all = await jobsNow(ctx, order._id);
  // A number of an ended job stays with it, so no new job looks like an old one.
  let last = (await readJobs(ctx, order._id)).length;
  const steps: JobStep[] = [];
  const byHand: ByHand[] = [];
  const lines = new Set([...before, ...after].map(({ no }) => no));
  for (const no of lines) {
    const was = before.find((line) => line.no === no);
    const index = after.findIndex((line) => line.no === no);
    const is = after[index];
    const field = index < 0 ? "lines" : `lines.${index}`;
    const own = all.filter(({ row }) => row.line === no);
    const told = was?.make
      ? piecesByDay(was)
      : new Map<string | null, number>();
    const changed = changeJobs(
      told,
      is?.make ? piecesByDay(is) : new Map(),
      own.map(({ row, job }) => ({
        id: job._id,
        day: row.deliveryOn ?? null,
        packed: packedAmount(job),
      })),
      !is?.make || !was?.make || is.make.productId === was.make.productId,
    );
    if (!changed.ok) return lessThan(changed.packed, field);
    for (const change of changed.changes) {
      if (change.kind === "ADD") {
        const planned = await newJob(
          ctx,
          order,
          is!,
          change,
          field,
          () => ++last,
        );
        if (!planned.ok) return planned;
        steps.push({ ...change, line: no, planned: planned.value });
        continue;
      }
      const now = own.find(({ job }) => job._id === change.id)!;
      const { job, row } = now;
      if (!(await canAccessWarehouse(ctx, job.warehouseId)))
        return refuse("WAREHOUSE_NOT_YOURS", field);
      const day = row.deliveryOn ?? null;
      const amount = told.get(day) ?? 0;
      if (
        job.closedBecause === "CANCELLED" ||
        amountIn(job.ordered) !== amount ||
        (job.deliveryOn ?? null) !== day
      )
        byHand.push({ job, line: no, told: { amount, day } });
      if (change.kind === "CLOSE") {
        steps.push({ kind: "CLOSE", now, line: no, amount: 0, day });
        continue;
      }
      const problem = await jobProblem(
        ctx,
        job.warehouseId,
        {
          number: job.number,
          customerId: job.customerId,
          ...(job.productId ? { productId: job.productId } : {}),
          ordered: piecesOf(change.amount),
          perPallet: job.perPallet,
          deliveryOn: change.day ?? undefined,
        },
        job,
      );
      if (problem) return ofStock(problem.error.code, field);
      steps.push({
        kind: "CHANGE",
        now,
        line: no,
        amount: change.amount,
        day: change.day,
      });
    }
  }
  return ok({ steps, byHand });
}

/** A job for a day that had none, by the rules of the first ones. */
async function newJob(
  ctx: TenantFunctionContext,
  order: Pick<Order, "number" | "customerId">,
  { no, make }: AgreedLine,
  { day, amount }: Extract<JobChange, { readonly kind: "ADD" }>,
  field: string,
  next: () => number,
): Promise<Result<PlannedJob, OrderRefusal>> {
  const found = make && (await productForJob(ctx, make.productId));
  const perPallet = make?.perPallet ?? found?.perPallet;
  if (!found || !perPallet) return ofStock("PRODUCT_NOT_FOUND", field);
  const { _id: productId, warehouseId } = found.product;
  if (!(await canAccessWarehouse(ctx, warehouseId)))
    return refuse("WAREHOUSE_NOT_YOURS", field);
  const fields = {
    number: `${order.number}-${next()}`,
    customerId: order.customerId,
    productId,
    ordered: piecesOf(amount),
    perPallet,
    deliveryOn: day,
  };
  const problem = await jobProblem(ctx, warehouseId, {
    ...fields,
    deliveryOn: day ?? undefined,
  });
  return problem
    ? ofStock(problem.error.code, field)
    : ok({ line: no, warehouseId, fields });
}

/** Do it. A job that is refused now undoes everything. */
export async function applyChange(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "versionNo">,
  { steps }: PlannedChange,
  change: Pick<OrderChange, "now" | "log">,
) {
  const numbers: string[] = [];
  for (const step of steps) {
    if (step.kind === "ADD") continue;
    const { row, job } = step.now;
    numbers.push(job.number);
    if (step.kind === "CLOSE") {
      await endJob(ctx, step.now);
      continue;
    }
    const done = await changeJob(ctx, {
      warehouseId: job.warehouseId,
      jobId: job._id,
      rev: job.updatedAt,
      ordered: piecesOf(step.amount),
      deliveryOn: step.day,
    });
    if ("written" in done)
      throw new Error(`A checked job was refused: ${done.error.code}`);
    if (step.day !== (row.deliveryOn ?? null))
      await ctx.tenantDb.patch("salesOrderJobs", row._id, {
        deliveryOn: step.day ?? undefined,
      });
  }
  if (numbers.length > 0)
    await change.log(order, "JOBS_CHANGED", { jobs: numbers });
  await startWork(
    ctx,
    order,
    steps.flatMap((step) => (step.kind === "ADD" ? step.planned : [])),
    change,
  );
}

/** No more is made of it. With nothing packed the order has it no longer. */
export async function endJob(
  ctx: TenantFunctionContext,
  { row, job }: OrderJob,
) {
  if (job.closedBecause !== "CANCELLED") {
    const done = await finishJob(ctx, job);
    if ("written" in done)
      throw new Error(`A job could not be ended: ${done.error.code}`);
  }
  if (packedOf(job) <= 0)
    await ctx.tenantDb.patch("salesOrderJobs", row._id, { over: true });
}

/** The jobs somebody has seen, each as it was then. */
export type JobsSeen =
  | readonly { readonly jobId: Id<"stockPackJobs">; readonly rev: number }[]
  | undefined;

/**
 * What confirming starts: the first jobs of an order, or what a change does to
 * them. Checked here, and done when the answer is called.
 */
export async function planStart(
  ctx: TenantFunctionContext,
  order: Order,
  lines: readonly AgreedLine[],
  jobsSeen: JobsSeen,
): Promise<
  Result<
    (change: Pick<OrderChange, "now" | "log">) => Promise<void>,
    OrderRefusal
  >
> {
  const { running } = order;
  if (running?.versionId === undefined) {
    const work = await planWork(ctx, order, lines);
    return work.ok
      ? ok((change) => startWork(ctx, order, work.value, change))
      : work;
  }
  const plan = await planChange(
    ctx,
    order,
    await agreedLines(ctx, running.versionId),
    lines,
  );
  if (!plan.ok) return plan;
  const unseen = plan.value.byHand.some(
    ({ job }) =>
      !jobsSeen?.some(
        ({ jobId, rev }) => jobId === job._id && rev === job.updatedAt,
      ),
  );
  return unseen
    ? refuse("JOB_CHANGED_BY_HAND")
    : ok((change) => applyChange(ctx, order, plan.value, change));
}
