/**
 * Some of what waits goes on a day the customer says later. The rest stays,
 * and no new version of the order is made. Boxes that are here go at once.
 * When some are not made yet, the Planner says if the day is possible
 * (`SEND`), and only then the jobs change.
 */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { ok, type Result } from "../model/result";
import {
  daysAfter,
  DELIVERY_LIMITS,
  takeFrom,
} from "../model/sales/deliveries";
import {
  amountOf,
  piecesOf,
  quantityOf,
  type Answer,
} from "../model/sales/orders";
import {
  changeJob,
  dropShipment,
  finishJob,
  freeStock,
  isOnTruck,
  jobProblem,
  palletsOfJob,
  planJobSplit,
  productForJob,
  readyIn,
  splitJob,
} from "../stock";
import { quantityOk, shortText, type QuestionRow } from "./ordersContent";
import { askAgain, readKept, remindDaysOf, settle } from "./ordersKept";
import { placeReader } from "./ordersPlaces";
import {
  amountIn,
  isKeeping,
  readProgress,
  readSends,
  restOf,
  toMakeOf,
  type Job,
  type LineProgress,
  type Send,
} from "./ordersProgress";
import {
  changeOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  saveOrder,
  tooFew,
  type Order,
  type OrderChange,
  type OrderDone,
  type OrderRefusal,
} from "./ordersShared";
import {
  makeJob,
  numbersOf,
  ofStock,
  readJobs,
  sendStock,
  type PlannedJob,
  type PlannedShipment,
} from "./ordersWork";
import { defined, refuse, todayOf } from "./shared";
import { quantityFields } from "./validators";

type Split = Exclude<
  Awaited<ReturnType<typeof planJobSplit>>,
  { readonly written: unknown }
>;
const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);
const sendKey = (no: number) => `send:${no}`;
export const isSendKey = (key: string) => key.startsWith("send:");

/** A day somebody can still send on. A later one is a typing mistake. */
const dayIsOk = (on: string | undefined, today: string): on is string =>
  on !== undefined &&
  isIsoDate(on) &&
  on >= today &&
  on <= addDays(today, DELIVERY_LIMITS.daysAhead);

/** A checked change of the stock: a refusal now undoes everything. */
async function must<T extends object>(change: Promise<T>): Promise<T> {
  const answer = await change;
  if ("written" in answer) throw new Error("A checked change was refused");
  return answer;
}

/* ---------- the jobs behind it ---------- */

interface SendPlan {
  readonly whole: readonly Job[];
  readonly splits: readonly Split[];
  readonly make?: Pick<PlannedJob, "warehouseId" | "fields"> | undefined;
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
async function planSend(
  ctx: TenantFunctionContext,
  order: Order,
  { line, keeping, asked }: LineProgress,
  amount: number,
  on: string,
): Promise<Result<SendPlan, OrderRefusal>> {
  // Nothing to make on pallets: only the day is kept.
  if (!line.make && keeping.length === 0)
    return ok({ whole: [], splits: [], ready: true });
  const jobs = keeping.filter(isKeeping);
  const kept = await Promise.all(
    jobs.map(async (job) => {
      const standing = await palletsOfJob(ctx, job);
      return {
        jobId: job._id,
        rest: restOf(job),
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
      .map((job) => ({ job, amount: restOf(job) })),
    ...(taking.split
      ? [{ job: jobOf(taking.split.jobId), amount: taking.split.amount }]
      : []),
  ];
  for (const job of [...whole, ...parts.map((part) => part.job)])
    if (!(await canAccessWarehouse(ctx, job.warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "line");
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
  const splits: Split[] = [];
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
    const productId = line.make?.productId ?? line.productId;
    const found = productId && (await productForJob(ctx, productId));
    const perPallet = line.make?.perPallet ?? (found && found.perPallet);
    if (!found || !perPallet) return ofStock("PRODUCT_NOT_FOUND", "line");
    const { warehouseId } = found.product;
    if (!(await canAccessWarehouse(ctx, warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "line");
    const job = {
      customerId: order.customerId,
      productId,
      ordered: piecesOf(taking.make),
      perPallet,
      deliveryOn: on,
    };
    const { number, problem } = await numberFor(warehouseId, job);
    if (problem) return ofStock(problem.error.code, "quantity");
    make = { warehouseId, fields: { ...job, number } };
  }
  const readyOf = (id: Id<"stockPackJobs">, most: number) =>
    Math.min(most, keptBy(id).ready);
  const ready = [
    ...whole.map((job) => readyOf(job._id, restOf(job))),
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
async function carryOut(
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
    await must(changeJob(ctx, { warehouseId, jobId, rev, deliveryOn: on }));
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
    await makeJob(ctx, order, now, { line, send, ...make });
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
async function planStock(
  ctx: TenantFunctionContext,
  { line, waits, asked, here, keeping }: LineProgress,
  amount: number,
  on: string,
  siteId: Id<"customerSites"> | undefined,
): Promise<Result<StockPlan, OrderRefusal>> {
  const productId = line.make?.productId ?? line.productId;
  const found = productId && (await productForJob(ctx, productId));
  if (!found) return ofStock("PRODUCT_NOT_FOUND", "line");
  const { warehouseId } = found.product;
  if (!(await canAccessWarehouse(ctx, warehouseId)))
    return refuse("WAREHOUSE_NOT_YOURS", "line");
  const jobs = keeping.filter(isKeeping);
  const notHere = Math.max(0, waits - here);
  if (amount > notHere)
    return tooFew("KEPT_ARE_HERE", "fromStock", {
      wanted: piecesOf(amount),
      left: piecesOf(notHere),
    });
  const wanted = piecesOf(amount);
  const taken = await freeStock(ctx, warehouseId).take(productId, wanted);
  if (taken.pieces < wanted)
    return taken.tooMany
      ? refuse("TOO_MANY_PALLETS", "fromStock")
      : tooFew("STOCK_IS_LESS", "fromStock", { wanted, left: taken.pieces });
  // First what no job makes, then what is not packed yet.
  let need = Math.max(
    0,
    amount - Math.max(0, waits + asked - sum(jobs.map(restOf))),
  );
  const less: { job: Job; amount: number }[] = [];
  for (const job of jobs) {
    const gives = Math.min(need, toMakeOf(job));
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
async function makeLess(
  ctx: TenantFunctionContext,
  { job, amount }: StockPlan["less"][number],
) {
  const { _id: jobId, warehouseId, updatedAt: rev } = job;
  const ordered = piecesOf(amountIn(job.ordered) - amount);
  await must(
    ordered > 0
      ? changeJob(ctx, { warehouseId, jobId, rev, ordered })
      : finishJob(ctx, job),
  );
}

/* ---------- the steps ---------- */

/** When the reminder was due, a delivery is an answer to it. */
async function answered(
  ctx: TenantFunctionContext,
  order: Order,
  line: number,
  now: number,
) {
  const row = (await readKept(ctx, order._id)).find((one) => one.line === line);
  if (row?.due)
    await askAgain(
      ctx,
      ctx.tenant.organization._id,
      row,
      daysAfter(now, await remindDaysOf(ctx)),
    );
}
const factsOf = ({
  no,
  quantity,
  on,
  place,
}: Pick<Send, "no" | "quantity" | "on" | "place">) =>
  defined({ no, quantity, on, place });

/** Saves a running order after its deliveries changed. */
async function saveSettled(
  ctx: TenantFunctionContext,
  order: Order,
  change: Pick<OrderChange, "now" | "actor">,
  patch: { readonly lastSend?: number } = {},
  counts: "revision" | "answers" = "revision",
): Promise<OrderDone> {
  const { row, waitsFor } = await settle(
    ctx,
    ctx.tenant.organization._id,
    order,
    change.now,
  );
  return saveOrder(
    ctx,
    order,
    change,
    { ...row, ...patch },
    {
      counts,
      waitsFor,
    },
  );
}

/** Some of what waits, on a day. What is left waits as before. */
export const send = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: {
    ...orderArgs,
    line: v.number(),
    quantity: v.object(quantityFields),
    on: v.string(),
    place: v.optional(v.string()),
    siteId: v.optional(v.id("customerSites")),
    /** All of it comes from free stock, not from what is made for them. */
    fromStock: v.optional(v.boolean()),
  },
  returns: orderOutcome,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "sendSome", name: "send", args, fields: ["sends"] },
      async ({ order, version: _version, ...change }) => {
        const { now, actor, rights, log } = change;
        const { quantity, on } = args;
        if (!quantityOk(quantity)) return refuse("FIELD_INVALID", "quantity");
        if (!dayIsOk(on, todayOf(ctx, now)))
          return refuse("FIELD_INVALID", "on");
        const place = await placeReader(ctx, order.customerId)(args);
        if (typeof place === "string") return refuse("FIELD_INVALID", place);
        const progress = (await readProgress(ctx, order)).find(
          ({ line }) => line.no === args.line,
        );
        if (progress?.line.kind !== "PRODUCT")
          return refuse("FIELD_INVALID", "line");
        const amount = amountOf(quantity);
        if (amount > progress.waits)
          return tooFew("MORE_THAN_WAITS", "quantity", {
            wanted: piecesOf(amount),
            left: piecesOf(progress.waits),
          });
        const no = (order.lastSend ?? 0) + 1;
        if (no > DELIVERY_LIMITS.sends) return refuse("TOO_MANY_DELIVERIES");

        const stock = args.fromStock
          ? await planStock(ctx, progress, amount, on, place.siteId)
          : null;
        if (stock && !stock.ok) return stock;
        const plan = stock
          ? null
          : await planSend(ctx, order, progress, amount, on);
        if (plan && !plan.ok) return plan;
        // Everything is checked; from here on it is only written.
        const asks = plan !== null && !plan.value.ready && !rights.has("PLAN");
        const row = defined({
          no,
          line: args.line,
          quantity,
          wantedOn: on,
          on,
          ...place,
          state: asks ? ("ASKED" as const) : ("GOES" as const),
        });
        await ctx.tenantDb.insert("salesOrderSends", {
          orderId: order._id,
          ...row,
          byUserId: actor,
          at: now,
        });
        let jobs: string[] = [];
        let pieces: number | undefined;
        if (asks)
          await ctx.tenantDb.insert("salesOrderQuestions", {
            orderId: order._id,
            key: sendKey(no),
            kind: "SEND",
            line: args.line,
            basis: sendKey(no),
            send: factsOf(row),
            state: "ASKED",
            asked: { byUserId: actor, at: now },
            revision: 1,
            updatedByUserId: actor,
          });
        else if (stock) {
          for (const less of stock.value.less) await makeLess(ctx, less);
          pieces = await sendStock(ctx, order, now, {
            ...stock.value.shipment,
            send: no,
          });
        } else jobs = await carryOut(ctx, order, now, row, plan!.value);
        await answered(ctx, order, args.line, now);
        await log(order, "SENDS", {
          item: shortText(progress.line.text),
          send: factsOf(row),
          step: asks ? "PLAN" : undefined,
          jobs: jobs.length > 0 ? jobs : undefined,
          pieces,
        });
        return ok(await saveSettled(ctx, order, change, { lastSend: no }));
      },
    ),
});

/**
 * The Planner says yes, or another day. Called by `ordersQuestions.answer`,
 * which checked that the question is there and is theirs to answer.
 */
export async function answerSend(
  ctx: TenantFunctionContext,
  { order, ...change }: OrderChange & { readonly order: Order },
  question: QuestionRow,
  given: Answer,
): Promise<Result<OrderDone, OrderRefusal>> {
  const { now } = change;
  const asked = (await readSends(ctx, order._id)).find(
    ({ no }) => no === question.send?.no,
  );
  if (asked?.state !== "ASKED") return refuse("QUESTION_IS_GONE");
  const on = given.choice === "OTHER" ? given.on : asked.on;
  if (!dayIsOk(on, todayOf(ctx, now)))
    return given.choice === "OTHER"
      ? refuse("FIELD_INVALID", "on")
      : ofStock("DATE_IN_THE_PAST", "on");
  const progress = (await readProgress(ctx, order)).find(
    ({ line }) => line.no === asked.line,
  );
  if (!progress) throw new Error("A delivery of an order has no line");
  const plan = await planSend(
    ctx,
    order,
    progress,
    amountOf(asked.quantity),
    on,
  );
  if (!plan.ok) return plan;
  await ctx.tenantDb.patch("salesOrderSends", asked._id, { on, state: "GOES" });
  await ctx.tenantDb.delete("salesOrderQuestions", question._id);
  const jobs = await carryOut(ctx, order, now, { ...asked, on }, plan.value);
  await change.log(order, "ANSWERED", {
    question: "SEND",
    item: shortText(progress.line.text),
    send: question.send,
    answer:
      given.choice === "OTHER" ? { choice: "OTHER", on } : { choice: "TAKE" },
    jobs: jobs.length > 0 ? jobs : undefined,
  });
  return ok(await saveSettled(ctx, order, change, {}, "answers"));
}

/* ---------- taking one back ---------- */

/** It waits again, as long as nothing of it left or is on a truck. */
export const takeBack = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  /** `send`: the number of the delivery, as `ordersFollow.get` gives it. */
  args: { ...orderArgs, send: v.number() },
  returns: orderOutcome,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "sendSome", name: "takeBack", args, fields: ["sends"] },
      async ({ order, version: _version, ...change }) => {
        const { now, log } = change;
        const progress = await readProgress(ctx, order);
        const line = progress.find(({ parts }) =>
          parts.some(({ kind, no }) => kind === "SEND" && no === args.send),
        );
        const part = line?.parts.find(
          ({ kind, no }) => kind === "SEND" && no === args.send,
        );
        if (!line || !part) return refuse("NOT_FOUND", "send");
        const row = part.of as Send;
        if (row.state === "GOES") {
          const back = await planBack(ctx, order, line, part);
          if (!back.ok) return back;
          await giveBack(ctx, order, now, line, part, back.value);
        } else {
          const question = await ctx.tenantDb
            .byIndex<QuestionRow>(
              "salesOrderQuestions",
              "by_orgId_orderId_key",
              [
                { field: "orderId", value: order._id },
                { field: "key", value: sendKey(row.no) },
              ],
            )
            .unique();
          if (question)
            await ctx.tenantDb.delete("salesOrderQuestions", question._id);
        }
        await ctx.tenantDb.patch("salesOrderSends", row._id, {
          state: "TAKEN_BACK",
        });
        await log(order, "SEND_TAKEN_BACK", {
          item: shortText(line.line.text),
          send: factsOf(row),
        });
        return ok(await saveSettled(ctx, order, change));
      },
    ),
});

type Part = LineProgress["parts"][number];
interface BackPlan {
  /** Boxes from stock are free again, so the job makes them after all. */
  readonly more?:
    | { readonly job: Job; readonly ordered: number }
    | Pick<PlannedJob, "warehouseId" | "fields">
    | undefined;
}
async function planBack(
  ctx: TenantFunctionContext,
  order: Order,
  { line, keeping, waits, asked }: LineProgress,
  { progress, amount, jobs, shipments }: Part,
): Promise<Result<BackPlan, OrderRefusal>> {
  if (progress.left > 0) return refuse("ALREADY_LEFT", "send");
  for (const job of jobs) {
    if (!(await canAccessWarehouse(ctx, job.warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", "send");
    if (await isOnTruck(ctx, job)) return refuse("ON_A_TRUCK", "send");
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
  const back = sum(jobs.filter(({ status }) => status === "OPEN").map(restOf));
  // Never more than waits: somebody may have made up for it by hand.
  const missing = Math.min(
    stock,
    waits + asked + amount - back - sum(open.map(restOf)),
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
  const found = await productForJob(ctx, make.productId);
  const perPallet = make.perPallet ?? found?.perPallet;
  if (!found || !perPallet) return ofStock("PRODUCT_NOT_FOUND", "send");
  const { warehouseId } = found.product;
  const job = {
    customerId: order.customerId,
    productId: make.productId,
    ordered: piecesOf(missing),
    perPallet,
  };
  if (!(await canAccessWarehouse(ctx, warehouseId)))
    return refuse("WAREHOUSE_NOT_YOURS", "send");
  const numberFor = await numbersOf(ctx, order);
  const { number, problem } = await numberFor(warehouseId, job);
  return problem
    ? ofStock(problem.error.code, "send")
    : ok({
        more: { warehouseId, fields: { ...job, number, deliveryOn: null } },
      });
}

async function giveBack(
  ctx: TenantFunctionContext,
  order: Order,
  now: number,
  { line }: LineProgress,
  { jobs, shipments }: Part,
  { more }: BackPlan,
) {
  const rows = await readJobs(ctx, order._id);
  for (const job of jobs) {
    if (job.status !== "OPEN") continue;
    const { _id: jobId, warehouseId, updatedAt: rev } = job;
    // Nobody is to make them now. What is packed already is kept.
    if (line.whenNeeded && job.here <= 0) {
      await must(finishJob(ctx, job));
      continue;
    }
    await must(
      changeJob(ctx, {
        warehouseId,
        jobId,
        rev,
        deliveryOn: null,
        ...(line.whenNeeded && toMakeOf(job) > 0 ? { ordered: job.here } : {}),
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
  if (!more) return;
  if ("job" in more) {
    const { _id: jobId, warehouseId, updatedAt: rev } = more.job;
    await must(
      changeJob(ctx, { warehouseId, jobId, rev, ordered: more.ordered }),
    );
  } else await makeJob(ctx, order, now, { line: line.no, ...more });
}

/**
 * The rest of its item is closed: it has only what was sent or is kept for it.
 * Without anything it does not go any more, and nobody is asked about it.
 */
export async function endSend(
  ctx: TenantFunctionContext,
  { _id, orderId, no }: Send,
  amount: number,
) {
  const question = await ctx.tenantDb
    .byIndex<QuestionRow>("salesOrderQuestions", "by_orgId_orderId_key", [
      { field: "orderId", value: orderId },
      { field: "key", value: sendKey(no) },
    ])
    .unique();
  if (question) await ctx.tenantDb.delete("salesOrderQuestions", question._id);
  await ctx.tenantDb.patch(
    "salesOrderSends",
    _id,
    amount > 0 ? { quantity: quantityOf(amount) } : { state: "TAKEN_BACK" },
  );
}
