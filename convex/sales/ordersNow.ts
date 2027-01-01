/**
 * The jobs and shipments an order has now, as they are in the stock: somebody
 * may have changed them there. Amounts are in thousandths, as `amountOf` gives
 * them. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { amountIn, sum } from "../model/sales/orders";
import { packedOf } from "../model/stock/packJobs";
import { shipmentProgress } from "../stock";
import { readJobs, readShipments } from "./ordersWork";

type Tenant = Pick<TenantFunctionContext, "tenantDb">;
export type Job = Doc<"stockPackJobs">;

export interface OrderJob {
  readonly row: Doc<"salesOrderJobs">;
  readonly job: Job;
}
/** Packed for it: here, or gone. */
export const packedAmount = (job: Job) => amountIn(packedOf(job));
/** A job that was cancelled makes nothing, whatever it still says. */
export const orderedOf = (job: Job) =>
  job.closedBecause === "CANCELLED" ? 0 : amountIn(job.ordered);
/** Without those that a change ended, or that went to another customer. */
export async function jobsNow(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
): Promise<OrderJob[]> {
  const rows = (await readJobs(ctx, orderId)).filter(({ over }) => !over);
  const jobs = await Promise.all(
    rows.map(async (row) => ({
      row,
      job: await ctx.tenantDb.getX<Job>("stockPackJobs", row.jobId),
    })),
  );
  return jobs.filter(({ job }) => job.orderId === orderId);
}

/** Boxes from stock that an order has booked. */
export interface OrderStock {
  readonly row: Doc<"salesOrderShipments">;
  readonly shipment: Doc<"stockShipments">;
  readonly left: number;
  /** Booked and not on a truck, and what stands on one. */
  readonly here: number;
  readonly fixed: number;
  /** Pallets that are booked for it. */
  readonly pallets: number;
  readonly waiting: boolean;
}
export async function stockNow(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
): Promise<OrderStock[]> {
  return Promise.all(
    (await readShipments(ctx, orderId)).map(async (row) => {
      const [shipment, now] = await Promise.all([
        ctx.tenantDb.getX<Doc<"stockShipments">>(
          "stockShipments",
          row.shipmentId,
        ),
        shipmentProgress(ctx, row.warehouseId, row.shipmentId, row.productId),
      ]);
      const here = amountIn(now?.here ?? 0);
      const onTruck = now?.loaded === true || shipment.status === "LOADING";
      return {
        row,
        shipment,
        left: amountIn(now?.left ?? 0),
        here: onTruck ? 0 : here,
        fixed: onTruck ? here : 0,
        pallets: now?.pallets ?? 0,
        waiting: now?.waiting ?? false,
      };
    }),
  );
}

/** All of it. */
export interface OrderWork {
  readonly jobs: readonly OrderJob[];
  readonly stock: readonly OrderStock[];
}
export async function workNow(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
): Promise<OrderWork> {
  const [jobs, stock] = await Promise.all([
    jobsNow(ctx, orderId),
    stockNow(ctx, orderId),
  ]);
  return { jobs, stock };
}
export const ofLine = (
  { jobs, stock }: OrderWork,
  line: number,
): OrderWork => ({
  jobs: jobs.filter(({ row }) => row.line === line),
  stock: stock.filter(({ row }) => row.line === line),
});
export const sentOf = ({ jobs, stock }: OrderWork) =>
  sum(jobs.map(({ job }) => amountIn(job.left))) +
  sum(stock.map(({ left }) => left));
/** Made for them or booked in stock, and here. */
export const hereOf = ({ jobs, stock }: OrderWork) =>
  sum(jobs.map(({ job }) => amountIn(job.here))) +
  sum(stock.map(({ here, fixed }) => here + fixed));
/** The app knows how far an item is. */
export const isTracked = (
  { make, whenNeeded }: Pick<Doc<"salesOrderLines">, "make" | "whenNeeded">,
  { jobs, stock }: OrderWork,
) =>
  make !== undefined || whenNeeded === true || jobs.length + stock.length > 0;
