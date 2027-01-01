/**
 * What a later delivery takes: of the jobs that keep boxes, or of free stock.
 * Each part is planned first, which checks it and writes nothing, and then
 * done. The steps of people are in `ordersSends.ts`.
 */

import type { Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import { type TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { takeFrom } from "../model/sales/deliveries";
import { sum, amountIn, piecesOf, quantityOf } from "../model/sales/orders";
import {
  checked,
  changeJob,
  dropShipment,
  finishJob,
  freeStock,
  isOnTruck,
  jobProblem,
  palletsOfJob,
  planJobSplit,
  readyIn,
  splitJob,
  type JobSplit,
} from "../stock";
import { defined, refuse } from "./common";
import { toldPieces } from "./ordersChangeStock";
import type { Job } from "./ordersNow";
import {
  isKeeping,
  toDeliver,
  toPack,
  type LineProgress,
  type Send,
} from "./ordersProgress";
import { productOf } from "./ordersContent";
import { ofStock, tooFew, type Order, type OrderRefusal } from "./ordersShared";
import {
  stockAmountProblem,
  makerOf,
  planJob,
  lessStock,
  makeJob,
  numbersOf,
  readJobs,
  readShipments,
  type PlannedJob,
  type PlannedShipment,
} from "./ordersWork";

/* ---------- the jobs behind it ---------- */

interface SendPlan {
  readonly whole: readonly Job[];
  readonly splits: readonly JobSplit[];
  readonly make?: PlannedJob | undefined;
  /**
   * All of it is packed and here, and no other delivery that the Planner was
   * asked about needs it: nobody has to be asked.
   */
  readonly ready: boolean;
}

/**
 * Which jobs give this many for a day: what is ready first. What no job has is
 * made new, as with a line that is only made when they need it. Writes nothing.
 */
export async function planSend(
  ctx: TenantFunctionContext,
  order: Order,
  { line, keeping, asked }: LineProgress,
  amount: number,
  on: string,
): Promise<Result<SendPlan, OrderRefusal>> {
  // Nothing to make on pallets: only the day is kept.
  if (!line.make && keeping.length === 0)
    return ok({ whole: [], splits: [], ready: true });
  const invalid = await stockAmountProblem(
    ctx,
    productOf(line),
    { quantity: quantityOf(amount) },
    "",
  );
  if (invalid) return invalid;
  const jobs = keeping.filter(isKeeping);
  const kept = await Promise.all(
    jobs.map(async (job) => {
      const standing = await palletsOfJob(ctx, job);
      return {
        jobId: job._id,
        rest: toDeliver(job),
        ready: amountIn(readyIn(standing)),
        standing,
      };
    }),
  );
  const taking = takeFrom(kept, amount);
  const keptBy = (id: Id<"stockPackJobs">) =>
    kept.find(({ jobId }) => jobId === id)!;
  const jobOf = (id: Id<"stockPackJobs">) =>
    jobs.find(({ _id }) => _id === id)!;
  // What has left of a job was not for this delivery, so it stays behind.
  const given = taking.whole.map(jobOf);
  const whole = given.filter(({ left }) => left <= 0);
  const parts = [
    ...given
      .filter(({ left }) => left > 0)
      .map((job) => ({ job, amount: toDeliver(job) })),
    ...(taking.split
      ? [{ job: jobOf(taking.split.jobId), amount: taking.split.amount }]
      : []),
  ];
  for (const job of [...whole, ...parts.map((part) => part.job)]) {
    if (!(await canAccessWarehouse(ctx, job.warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "line");
    if (isOnTruck(keptBy(job._id).standing))
      return refuse("ON_A_TRUCK", "quantity");
  }
  for (const job of whole) {
    const problem = await jobProblem(
      ctx,
      job.warehouseId,
      { ...job, deliveryOn: on },
      job,
    );
    if (problem) return ofStock(problem.error.code, "on");
  }

  const numberFor = await numbersOf(ctx, order);
  const splits: JobSplit[] = [];
  for (const { job, amount: gives } of parts) {
    const { number, sheetsOf } = await numberFor(job.warehouseId, job);
    const planned = await planJobSplit(ctx, job, {
      standing: keptBy(job._id).standing,
      pieces: piecesOf(gives),
      on,
      number,
      sheetsOf,
    });
    if ("written" in planned) return ofStock(planned.error.code, "quantity");
    splits.push(planned);
  }
  let make: SendPlan["make"];
  if (taking.make > 0) {
    const maker = await makerOf(ctx, line, "line", { toMake: true });
    if (!maker.ok) return maker;
    const planned = await planJob(order, line, maker.value, {
      day: on,
      amount: taking.make,
      field: "quantity",
      numberFor,
    });
    if (!planned.ok) return planned;
    make = planned.value;
  }
  const readyOf = (id: Id<"stockPackJobs">, most: number) =>
    Math.min(most, keptBy(id).ready);
  const ready = [
    ...whole.map((job) => readyOf(job._id, toDeliver(job))),
    ...parts.map((part) => readyOf(part.job._id, part.amount)),
  ];
  // What is packed goes first with those the Planner was asked about already.
  const free = sum(kept.map(({ ready }) => ready)) - asked;
  return ok({
    whole,
    splits,
    make,
    ready: amount <= Math.min(sum(ready), free),
  });
}

/** Gives the jobs their day, and the numbers of the new ones. */
export async function carryOut(
  ctx: TenantFunctionContext,
  order: Order,
  now: number,
  { line, no: send, on }: Pick<Send, "line" | "no" | "on">,
  { whole, splits, make }: SendPlan,
): Promise<string[]> {
  const rows = await readJobs(ctx, order._id);
  const giveTo = async (jobId: Id<"stockPackJobs">) => {
    const row = rows.find((one) => one.jobId === jobId)!;
    await ctx.tenantDb.patch("salesOrderJobs", row._id, { send });
  };
  for (const { _id: jobId, warehouseId, updatedAt: rev } of whole) {
    await checked(changeJob(ctx, { warehouseId, jobId, rev, deliveryOn: on }));
    await giveTo(jobId);
  }
  const made: string[] = [];
  for (const split of splits) {
    const { goes, stays } = await splitJob(ctx, split);
    const old = split.job._id;
    if (goes === old) await giveTo(old);
    await ctx.tenantDb.insert(
      "salesOrderJobs",
      defined({
        orderId: order._id,
        line,
        send: goes === old ? undefined : send,
        jobId: goes === old ? stays : goes,
        warehouseId: split.job.warehouseId,
        at: now,
      }),
    );
    made.push(split.fields.number);
  }
  if (make) {
    await makeJob(ctx, order, now, { ...make, send });
    made.push(make.fields.number);
  }
  return made;
}

/* ---------- from the stock that is free ---------- */

interface StockPlan {
  readonly shipment: Omit<PlannedShipment, "send">;
  /** So much less for the jobs that were to make them. */
  readonly less: readonly { readonly job: Job; readonly amount: number }[];
}
export async function planFromStock(
  ctx: TenantFunctionContext,
  { line, waits, asked, here, keeping }: LineProgress,
  amount: number,
  on: string,
  siteId: Id<"customerSites"> | undefined,
): Promise<Result<StockPlan, OrderRefusal>> {
  const maker = await makerOf(ctx, line, "line");
  if (!maker.ok) return maker;
  const { productId, warehouseId } = maker.value;
  const invalid = await stockAmountProblem(
    ctx,
    productId,
    { quantity: quantityOf(amount) },
    "",
  );
  if (invalid) return invalid;
  const jobs = keeping.filter(isKeeping);
  const notHere = Math.max(0, waits - here);
  if (amount > notHere)
    return tooFew("KEPT_ARE_HERE", "fromStock", {
      wanted: piecesOf(amount),
      left: piecesOf(notHere),
    });
  const wanted = piecesOf(amount);
  const taken = await freeStock(ctx, warehouseId, { products: 1 }).take(
    productId,
    wanted,
  );
  const enough = lessStock(taken, wanted, "fromStock");
  if (!enough.ok) return enough;
  // First what no job makes, then what is not packed yet.
  let need = Math.max(
    0,
    amount - Math.max(0, waits + asked - sum(jobs.map(toDeliver))),
  );
  const less: { job: Job; amount: number }[] = [];
  for (const job of jobs) {
    const gives = Math.min(need, toPack(job));
    if (gives <= 0) continue;
    if (!(await canAccessWarehouse(ctx, job.warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "line");
    less.push({ job, amount: gives });
    need -= gives;
  }
  return ok({
    shipment: { line: line.no, productId, warehouseId, on, siteId, taken },
    less,
  });
}
/** A job for nothing is no job: then it ends, and with nothing packed it is cancelled. */
export async function makeLess(
  ctx: TenantFunctionContext,
  { job, amount }: StockPlan["less"][number],
) {
  const { _id: jobId, warehouseId, updatedAt: rev } = job;
  const ordered = piecesOf(amountIn(job.ordered) - amount);
  await checked(
    ordered > 0
      ? changeJob(ctx, { warehouseId, jobId, rev, ordered })
      : finishJob(ctx, job),
  );
}

/* ---------- taking one back ---------- */

type Part = LineProgress["parts"][number];
interface BackPlan {
  /** Boxes from stock are free again, so the job makes them after all. */
  readonly more?:
    { readonly job: Job; readonly ordered: number } | PlannedJob | undefined;
}
export async function planBack(
  ctx: TenantFunctionContext,
  order: Order,
  { line, keeping, waits, asked }: LineProgress,
  { progress, amount, jobs, shipments }: Part,
): Promise<Result<BackPlan, OrderRefusal>> {
  if (progress.left > 0) return refuse("ALREADY_LEFT", "send");
  for (const job of jobs) {
    if (!(await canAccessWarehouse(ctx, job.warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "send");
    if (isOnTruck(await palletsOfJob(ctx, job)))
      return refuse("ON_A_TRUCK", "send");
  }
  for (const { warehouseId } of shipments)
    if (!(await canAccessWarehouse(ctx, warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "send");
  if (shipments.some(({ loaded, status }) => loaded || status === "LOADING"))
    return refuse("ON_A_TRUCK", "send");
  const stock = sum(shipments.map(({ here }) => amountIn(here)));
  const { make } = line;
  if (stock <= 0 || line.whenNeeded || !make) return ok({});
  const open = keeping.filter(isKeeping);
  const back = sum(
    jobs.filter(({ status }) => status === "OPEN").map(toDeliver),
  );
  // Never more than waits: somebody may have made up for it by hand.
  const missing = Math.min(
    stock,
    waits + asked + amount - back - sum(open.map(toDeliver)),
  );
  if (missing <= 0) return ok({});
  const [first] = open;
  if (first) {
    if (!(await canAccessWarehouse(ctx, first.warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "send");
    const ordered = piecesOf(amountIn(first.ordered) + missing);
    const problem = await jobProblem(
      ctx,
      first.warehouseId,
      { ...first, ordered },
      first,
    );
    return problem
      ? ofStock(problem.error.code, "send")
      : ok({ more: { job: first, ordered } });
  }
  const maker = await makerOf(ctx, line, "send", { toMake: true });
  if (!maker.ok) return maker;
  const planned = await planJob(order, line, maker.value, {
    day: null,
    amount: missing,
    field: "send",
    numberFor: await numbersOf(ctx, order),
  });
  return planned.ok ? ok({ more: planned.value }) : planned;
}

export async function giveBack(
  ctx: TenantFunctionContext,
  order: Order,
  now: number,
  { line }: LineProgress,
  { no, jobs, shipments }: Part,
  { more }: BackPlan,
) {
  const [rows, booked] = await Promise.all([
    readJobs(ctx, order._id),
    readShipments(ctx, order._id),
  ]);
  for (const job of jobs) {
    if (job.status !== "OPEN") continue;
    const { _id: jobId, warehouseId, updatedAt: rev } = job;
    // Nobody is to make them now. What is packed already is kept.
    if (line.whenNeeded && job.here <= 0) {
      await checked(finishJob(ctx, job));
      continue;
    }
    await checked(
      changeJob(ctx, {
        warehouseId,
        jobId,
        rev,
        deliveryOn: null,
        ...(line.whenNeeded && toPack(job) > 0 ? { ordered: job.here } : {}),
      }),
    );
    await ctx.tenantDb.patch(
      "salesOrderJobs",
      rows.find((row) => row.jobId === jobId)!._id,
      { send: undefined },
    );
  }
  for (const { shipmentId, warehouseId, status } of shipments)
    if (status === "PLANNED") await dropShipment(ctx, warehouseId, shipmentId);
  // Nothing of them left, so the order does not wait for them any more.
  for (const row of booked) if (row.send === no) await toldPieces(ctx, row, 0);
  if (!more) return;
  if ("job" in more) {
    const { _id: jobId, warehouseId, updatedAt: rev } = more.job;
    await checked(
      changeJob(ctx, { warehouseId, jobId, rev, ordered: more.ordered }),
    );
  } else await makeJob(ctx, order, now, more);
}
