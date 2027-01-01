/**
 * Jobs that hang together: they have pieces on the same pallet, or share one
 * with a job that does. A pallet goes to one customer, so when that was typed
 * wrong, all of them change in one go or none does. Registers no functions.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { holding } from "../model/stock/palletParts";
import { isUnfinished } from "./ordersTold";
import type { JobId, PalletLine } from "./palletJobs";
import { refused, rowOf, type StockRefusal } from "./shared";

type Job = Doc<"stockPackJobs">;
type Pallet = Doc<"finishedGoodsPallets">;

/** So many jobs change their customer in one go at most. */
export const MAX_TOGETHER = 10;
/** A job has two or three of these. More than this is not read. */
const MAX_SHARED_PALLETS = 100;

/**
 * The jobs whose customer changes with that of `job`, checked before anything
 * is written. `agreed` are those the office was told about and said yes to:
 * when others share a pallet, it is asked first. Undo names them as well, also
 * those that went to a pallet of their own since.
 */
export async function goWithJob(
  ctx: TenantFunctionContext,
  job: Job,
  agreed: readonly JobId[] = [],
): Promise<readonly Job[] | StockRefusal> {
  const tooMany = () =>
    refused(
      "JOBS_SHARE_TOO_MUCH",
      { number: job.number, most: MAX_TOGETHER },
      "customerId",
    );
  const ids = new Set<JobId>([job._id, ...agreed]);
  const jobs: Job[] = [];
  // It grows while it is walked through: a job brings those beside it.
  for (const jobId of ids) {
    if (ids.size > MAX_TOGETHER) return tooMany();
    const one = await rowOf<Job>(ctx, "stockPackJobs", job.warehouseId, jobId);
    if (!one) return refused("JOB_NOT_FOUND");
    // What left is on the papers and counts for an order, this one's or the
    // one it was of before.
    if (
      (one.source === "ORDER" && one.left > 0) ||
      (one.orderId && (await isUnfinished(ctx, one.orderId)))
    )
      return refused("ORDER_JOB_CUSTOMER", undefined, "customerId");
    jobs.push(one);
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<PalletLine>("stockPalletLines", "by_orgId_jobId_shares", [
        { field: "jobId", value: jobId },
        { field: "shares", value: true },
      ])
      .upTo(MAX_SHARED_PALLETS);
    if (truncated) return tooMany();
    for (const { palletId } of rows) {
      const pallet = await ctx.tenantDb.getX<Pallet>(
        "finishedGoodsPallets",
        palletId,
      );
      for (const part of holding(pallet.jobs ?? [])) ids.add(part.jobId);
    }
  }
  const others = jobs.slice(1);
  if (!others.length) return others;
  const gone = jobs.find(({ left }) => left > 0);
  if (gone)
    return refused(
      "SHARED_JOB_HAS_LEFT",
      { job: gone.number, number: job.number },
      "customerId",
    );
  if (others.some(({ _id }) => !agreed.includes(_id)))
    return refused(
      "JOB_SHARES_A_PALLET",
      {
        number: job.number,
        others: others.map(({ number }) => number).join(", "),
        jobs: jobs.length,
        /** What to send as `together`, with a space between two of them. */
        together: others.map(({ _id }) => _id).join(" "),
      },
      "customerId",
    );
  const changed = others.find(
    ({ customerId }) => customerId !== job.customerId,
  );
  return changed
    ? refused("CHANGED_MEANWHILE", { pallet: changed.number })
    : others;
}

/**
 * The order of a job that gets this customer. One that goes to another customer
 * is not that order's any more, and is again when it comes back to them.
 */
export async function orderForCustomer(
  ctx: TenantFunctionContext,
  job: Job,
  customerId: Job["customerId"],
) {
  if (customerId === job.customerId) return job.orderId;
  if (job.source !== "ORDER" || job.orderId) return undefined;
  const made = await ctx.tenantDb
    .byIndex<Doc<"salesOrderJobs">>("salesOrderJobs", "by_orgId_jobId", [
      { field: "jobId", value: job._id },
    ])
    .unique();
  const order =
    made &&
    (await ctx.tenantDb.getX<Doc<"salesOrders">>("salesOrders", made.orderId));
  return order?.customerId === customerId ? order._id : undefined;
}
