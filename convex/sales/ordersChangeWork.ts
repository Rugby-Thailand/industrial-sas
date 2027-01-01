/**
 * What a change of a running order does to its jobs and to what it has booked
 * in stock. All of it is worked out and checked before the first write, so a
 * change that is not possible is refused as a whole. The rules for the jobs
 * are in `model/sales/orderChange.ts`, and those for the stock in
 * `ordersChangeStock.ts`.
 *
 * An order leaves a job alone unless the change is about it. When somebody
 * changed that job on the Jobs page since, the change says what is different
 * and waits until a person has seen it. A delivery that was asked for later
 * (`salesOrderSends`) is no part of a change: it only takes room in it.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { changeJobs, type JobChange } from "../model/sales/orderChange";
import { amountOf, piecesOf } from "../model/sales/orders";
import { packedOf } from "../model/stock/packJobs";
import {
  changeJob,
  finishJob,
  jobProblem,
  keepForJob,
  palletsOfJob,
  planJobSplit,
  productForJob,
  splitJob,
} from "../stock";
import {
  applyStock,
  lessThan,
  planStock,
  stockNow,
  type OrderStock,
  type PlannedStock,
  type StockByHand,
} from "./ordersChangeStock";
import { shortText, type OrderDraft } from "./ordersContent";
import { amountIn, readSends, type Job, type Send } from "./ordersProgress";
import {
  aboutGone,
  tooFew,
  type Order,
  type OrderChange,
  type OrderRefusal,
} from "./ordersShared";
import {
  agreedLines,
  makeJob,
  numbersOf,
  ofStock,
  planWork,
  readJobs,
  sendStock,
  startWork,
  type AgreedLine,
  type PlannedJob,
} from "./ordersWork";
import { refuse, todayOf } from "./shared";

type JobRow = Doc<"salesOrderJobs">;
type Split = Exclude<
  Awaited<ReturnType<typeof planJobSplit>>,
  { readonly written: unknown }
>;
type NumberFor = Awaited<ReturnType<typeof numbersOf>>;
export interface OrderJob {
  readonly row: JobRow;
  readonly job: Job;
}
export const packedAmount = (job: Job) => amountIn(packedOf(job));
const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);

/** The jobs an order has now, as they are in the stock. */
export async function jobsNow(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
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

/* ---------- what has to stay ---------- */

interface Now {
  readonly jobs: readonly OrderJob[];
  readonly stock: readonly OrderStock[];
  readonly sends: readonly Send[];
}
const readNow = async (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
): Promise<Now> => {
  const [jobs, stock, sends] = await Promise.all([
    jobsNow(ctx, orderId),
    stockNow(ctx, orderId),
    readSends(ctx, orderId),
  ]);
  return {
    jobs,
    stock,
    sends: sends.filter(({ state }) => state !== "TAKEN_BACK"),
  };
};
/** A job without a day, that keeps what waits. */
const keeps = ({ row }: OrderJob) =>
  row.send === undefined && row.deliveryOn === undefined;

/**
 * An item cannot go under what is packed or sent of it, nor be left out or
 * become another product then. What has a later day of its own, or left
 * without one, has to fit beside the deliveries.
 */
function lessThanMade(
  { jobs, stock, sends }: Now,
  before: readonly Pick<AgreedLine, "no" | "text" | "productId">[],
  items: readonly {
    readonly no: number;
    /** It is no product, such as a text line. */
    readonly isText: boolean;
    readonly productId?: string | undefined;
    readonly amount: number;
    readonly dated: number;
  }[],
): Result<never, OrderRefusal> | undefined {
  const lines = new Set([
    ...[...jobs, ...stock].map(({ row }) => row.line),
    ...sends.map(({ line }) => line),
  ]);
  for (const line of lines) {
    const own = jobs.filter(({ row }) => row.line === line);
    const booked = stock.filter(({ row }) => row.line === line);
    const index = items.findIndex(({ no }) => no === line);
    const item = items[index];
    // As the order has it: a job that makes another one now still counts.
    const was = before.find(({ no }) => no === line);
    const product = was?.productId;
    const same =
      item !== undefined &&
      !item.isText &&
      (item.productId === undefined ||
        product === undefined ||
        item.productId === product);
    const field = index < 0 ? "lines" : `lines.${index}.quantity`;
    const gone = index < 0 && was ? shortText(was.text) : undefined;
    const made =
      sum(own.map(({ job }) => packedAmount(job))) +
      sum(booked.map(({ left, fixed }) => left + fixed));
    if (made > (same ? item.amount : 0))
      return aboutGone(gone, lessThan(made, field));
    const later =
      sum(
        sends
          .filter((one) => one.line === line)
          .map(({ quantity }) => amountOf(quantity)),
      ) + sum(own.filter(keeps).map(({ job }) => amountIn(job.left)));
    const room = same ? item.amount - item.dated : 0;
    if (later > room)
      return aboutGone(
        gone,
        tooFew("HAS_LATER_DAYS", field, {
          wanted: piecesOf(room),
          left: piecesOf(later),
        }),
      );
  }
  return undefined;
}

/**
 * While somebody types. The days are looked at when the change is confirmed,
 * as they may still be asked.
 */
export async function lessThanPacked(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id">,
  agreed: { readonly drafts: readonly OrderDraft[] },
  { drafts }: { readonly drafts: readonly OrderDraft[] },
) {
  return lessThanMade(
    await readNow(ctx, order._id),
    agreed.drafts,
    drafts.map(({ no, kind, productId, quantity, deliveries }) => ({
      no,
      isText: kind === "TEXT",
      productId,
      amount: amountOf(quantity),
      dated: sum(
        deliveries.map((one) => (one.wantedOn ? amountOf(one.quantity) : 0)),
      ),
    })),
  );
}

/* ---------- what it does ---------- */

/** Somebody gave the job another product on the Jobs page. Its pieces count. */
export const makesAnother = (
  { productId }: Pick<Job, "productId">,
  ours: Job["productId"],
) => productId !== undefined && ours !== undefined && productId !== ours;

/** What somebody changed on the Jobs page since the order told the job. */
export interface ByHand {
  readonly job: Job;
  readonly line: number;
  readonly told: { readonly amount: number; readonly day: string | null };
  /** It makes another product than the order has. */
  readonly otherProduct: boolean;
}
export type JobStep = (
  | { readonly kind: "ADD"; readonly planned: PlannedJob }
  /** A part of `now` becomes a job of its own, which may make more. */
  | {
      readonly kind: "SPLIT";
      readonly now: OrderJob;
      readonly split: Split;
      /** The part that gets the day of this step. */
      readonly part: "goes" | "stays";
    }
  | { readonly kind: "CHANGE"; readonly now: OrderJob }
  | { readonly kind: "CLOSE"; readonly now: OrderJob }
) & {
  readonly line: number;
  readonly amount: number;
  readonly day: string | null;
};
/** Boxes of free stock that wait with a job of an item. */
interface Keep {
  readonly line: number;
  readonly warehouseId: Id<"warehouses">;
  readonly palletIds: readonly Id<"finishedGoodsPallets">[];
  readonly pieces: number;
}
export interface PlannedChange {
  readonly steps: readonly JobStep[];
  readonly byHand: readonly ByHand[];
  readonly stock: PlannedStock;
  readonly keeps: readonly Keep[];
}

type ByDay = Map<string | null, number>;
const productOf = (line: AgreedLine | undefined) =>
  line?.make?.productId ?? line?.productId;
const dated = (line: AgreedLine) => line.deliveries.filter(({ on }) => on);
/** Nothing is made for what waits; the job only keeps what is there. */
const onlyKeeps = ({ whenNeeded, make }: AgreedLine) => whenNeeded || !make;

/**
 * Works out the whole change. Writes nothing. `today`: a query gives the
 * reader's day, as it does not look at the clock.
 */
export async function planChange(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number" | "customerId">,
  before: readonly AgreedLine[],
  after: readonly AgreedLine[],
  {
    makeMissing = false,
    today,
  }: { readonly makeMissing?: boolean | undefined; readonly today: string },
): Promise<Result<PlannedChange, OrderRefusal>> {
  const now = await readNow(ctx, order._id);
  const less = lessThanMade(
    now,
    before.map((line) => ({ ...line, productId: productOf(line) })),
    after.map((line) => ({
      no: line.no,
      isText: productOf(line) === undefined,
      productId: productOf(line),
      amount: amountOf(line.quantity),
      dated: sum(dated(line).map(({ quantity }) => amountOf(quantity))),
    })),
  );
  if (less) return less;
  const stock = await planStock(ctx, now.stock, before, after, {
    makeMissing,
    today,
  });
  if (!stock.ok) return stock;

  const numberFor = await numbersOf(ctx, order);
  const steps: JobStep[] = [];
  const byHand: ByHand[] = [];
  const kept: Keep[] = [];
  const lines = new Set([...before, ...after].map(({ no }) => no));
  for (const no of lines) {
    const was = before.find((line) => line.no === no);
    const index = after.findIndex((line) => line.no === no);
    const is = after[index];
    const field = index < 0 ? "lines" : `lines.${index}`;
    const gone = index < 0 && was ? shortText(was.text) : undefined;
    const own = now.jobs.filter(
      ({ row }) => row.line === no && row.send === undefined,
    );
    const same = !was || !is || productOf(was) === productOf(is);
    const goes = sum(
      now.sends
        .filter(({ line, state }) => line === no && state === "GOES")
        .map(({ quantity }) => amountOf(quantity)),
    );
    const asked = sum(
      now.sends
        .filter(({ line, state }) => line === no && state === "ASKED")
        .map(({ quantity }) => amountOf(quantity)),
    );
    const byDay = (
      line: AgreedLine | undefined,
      booked: (delivery: number) => number,
    ): ByDay => {
      const days: ByDay = new Map();
      if (!line) return days;
      let rest = amountOf(line.quantity) - goes;
      for (const { no: delivery, on, quantity } of dated(line)) {
        rest -= amountOf(quantity);
        if (line.make)
          days.set(
            on!,
            (days.get(on!) ?? 0) + amountOf(quantity) - booked(delivery),
          );
      }
      days.set(null, rest);
      return days;
    };
    const told = byDay(was, stock.value.told);
    const wanted = byDay(is, stock.value.booked);
    const withoutDay = goes + (wanted.get(null) ?? 0);
    const keeping = own.filter(keeps);
    const ordered = sum(keeping.map(({ job }) => orderedOf(job)));
    const packed = sum(keeping.map(({ job }) => packedAmount(job)));
    const keep = stock.value.keeps.get(no);
    if (was && onlyKeeps(was)) told.set(null, ordered);
    if (is && onlyKeeps(is)) {
      const has = was && same && onlyKeeps(was) ? ordered : packed;
      wanted.set(
        null,
        Math.min(wanted.get(null)!, has + amountIn(keep?.pieces ?? 0)),
      );
    }
    if (keep) {
      const room = (wanted.get(null) ?? 0) - packed;
      if (amountIn(keep.pieces) > room)
        return tooFew("KEPT_ARE_HERE", `${field}.deliveries`, {
          wanted: keep.pieces,
          left: piecesOf(Math.max(0, room)),
        });
      kept.push({ line: no, ...keep });
      // Somebody took its job away, and these need one.
      if (keeping.length === 0) told.delete(null);
    }

    const changed = changeJobs(
      told,
      wanted,
      own.map(({ row, job }) => ({
        id: job._id,
        day: row.deliveryOn ?? null,
        ordered: orderedOf(job),
        packed: packedAmount(job),
        here: amountIn(job.here),
      })),
      same,
    );
    if (!changed.ok) return aboutGone(gone, lessThan(changed.packed, field));
    const jobOf = (id: string) => own.find(({ job }) => job._id === id)!;
    // Boxes that left for a day that is gone now are of what has no day.
    const dayOf = new Map(
      own.map(({ row, job }) => [job._id as string, row.deliveryOn ?? null]),
    );
    for (const one of changed.changes)
      if (one.kind === "CHANGE") dayOf.set(one.id, one.day);
    const later =
      goes +
      asked +
      sum(
        own
          .filter(({ job }) => dayOf.get(job._id) === null)
          .map(({ job }) => amountIn(job.left)),
      );
    if (later > goes && later > withoutDay)
      return aboutGone(
        gone,
        tooFew("HAS_LATER_DAYS", gone ? field : `${field}.quantity`, {
          wanted: piecesOf(withoutDay),
          left: piecesOf(later),
        }),
      );
    const planned = await planSteps(ctx, order, {
      changes: changed.changes,
      line: is,
      no,
      field,
      jobOf,
      numberFor,
    });
    if (!planned.ok) return aboutGone(gone, planned);
    steps.push(...planned.value);

    // What the order told a job that this change does something to. One that
    // is what it has to be already, or that only has the same day, is left
    // alone: nobody has to look at it.
    for (const { row, job } of own) {
      if (
        !planned.value.some(
          (step) => step.kind !== "ADD" && step.now.job._id === job._id,
        )
      )
        continue;
      const day = row.deliveryOn ?? null;
      const all = sum(
        own
          .filter((one) => (one.row.deliveryOn ?? null) === day)
          .map((one) => orderedOf(one.job)),
      );
      const other = all - (told.get(day) ?? all);
      const cancelled = job.closedBecause === "CANCELLED";
      const otherProduct = makesAnother(job, productOf(was));
      if (
        cancelled
          ? other < 0
          : other !== 0 || (job.deliveryOn ?? null) !== day || otherProduct
      )
        byHand.push({
          job,
          line: no,
          told: { amount: Math.max(0, orderedOf(job) - other), day },
          otherProduct,
        });
    }
  }
  return ok({ steps, byHand, stock: stock.value, keeps: kept });
}
/** A job that was cancelled makes nothing, whatever it still says. */
const orderedOf = (job: Job) =>
  job.closedBecause === "CANCELLED" ? 0 : amountIn(job.ordered);

/** Each step of the jobs of one item, checked by the rules of the stock. */
async function planSteps(
  ctx: TenantFunctionContext,
  order: Pick<Order, "number" | "customerId">,
  {
    changes,
    line,
    no,
    field,
    jobOf,
    numberFor,
  }: {
    readonly changes: readonly JobChange[];
    /** As it will be. Missing: it goes away, and nothing is added. */
    readonly line: AgreedLine | undefined;
    readonly no: number;
    readonly field: string;
    readonly jobOf: (id: string) => OrderJob;
    readonly numberFor: NumberFor;
  },
): Promise<Result<JobStep[], OrderRefusal>> {
  const steps: JobStep[] = [];
  const add = async (day: string | null, amount: number) => {
    const planned = await newJob(ctx, order, line!, {
      day,
      amount,
      field,
      numberFor,
    });
    if (planned.ok)
      steps.push({
        kind: "ADD",
        day,
        amount,
        line: no,
        planned: planned.value,
      });
    return planned;
  };
  for (const change of changes) {
    if (change.kind === "ADD") {
      const added = await add(change.day, change.amount);
      if (!added.ok) return added;
      continue;
    }
    const now = jobOf(change.id);
    const { job, row } = now;
    const day = row.deliveryOn ?? null;
    if (!(await canAccessWarehouse(ctx, job.warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", field);
    if (change.kind === "CLOSE") {
      steps.push({ kind: "CLOSE", now, line: no, amount: 0, day });
      continue;
    }
    if (change.kind === "SPLIT") {
      const { gives } = change;
      const [left, here] = [amountIn(job.left), amountIn(job.here)];
      const rest = amountIn(job.ordered) - left - gives;
      // What left stays with its job, and the job with its day then. Else the
      // part that keeps the day may be the new job.
      const keepsDay = change.day === null && left === 0;
      const { number, sheetsOf } = await numberFor(job.warehouseId, job);
      const split = await planJobSplit(ctx, job, {
        standing: await palletsOfJob(ctx, job),
        pieces: piecesOf(keepsDay ? rest : gives),
        on: keepsDay ? day! : (change.day ?? undefined),
        number,
        sheetsOf,
        ...(change.day === null && !keepsDay
          ? { packed: piecesOf(here - Math.min(rest, here)) }
          : {}),
      });
      if (!("written" in split)) {
        const { amount } = change;
        steps.push({
          kind: "SPLIT",
          now,
          split,
          part: keepsDay ? "stays" : "goes",
          line: no,
          amount,
          day: change.day,
        });
        continue;
      }
      if (change.needed) return ofStock(split.error.code, field);
      // Then the boxes stay, and that day is made new.
      const added = await add(change.day, change.amount);
      if (!added.ok) return added;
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
    // A job is what it has to be already, unless a part of it goes away.
    const isSplit = steps.some(
      (step) => step.kind === "SPLIT" && step.now === now,
    );
    if (
      !isSplit &&
      orderedOf(job) === change.amount &&
      day === change.day &&
      (job.deliveryOn ?? null) === change.day
    )
      continue;
    const { amount } = change;
    steps.push({ kind: "CHANGE", now, line: no, amount, day: change.day });
  }
  return ok(steps);
}

/** A job for a day that had none, by the rules of the first ones. */
async function newJob(
  ctx: TenantFunctionContext,
  order: Pick<Order, "number" | "customerId">,
  line: AgreedLine,
  {
    day,
    amount,
    field,
    numberFor,
  }: {
    readonly day: string | null;
    readonly amount: number;
    readonly field: string;
    readonly numberFor: NumberFor;
  },
): Promise<Result<PlannedJob, OrderRefusal>> {
  const productId = productOf(line);
  const found = productId && (await productForJob(ctx, productId));
  const perPallet = line.make?.perPallet ?? (found && found.perPallet);
  if (!found || !perPallet) return ofStock("PRODUCT_NOT_FOUND", field);
  const { warehouseId } = found.product;
  if (!(await canAccessWarehouse(ctx, warehouseId)))
    return refuse("WAREHOUSE_NOT_YOURS", field);
  const job = {
    customerId: order.customerId,
    productId,
    ordered: piecesOf(amount),
    perPallet,
    deliveryOn: day ?? undefined,
  };
  const { number, problem, sheetsOf } = await numberFor(warehouseId, job);
  return problem
    ? ofStock(problem.error.code, field)
    : ok({
        line: line.no,
        warehouseId,
        fields: { ...job, number, deliveryOn: day },
        sheetsOf,
        keeps: [],
      });
}

/* ---------- doing it ---------- */

/** A checked change of a job: a refusal now undoes everything. */
async function must<T extends object>(change: Promise<T>): Promise<T> {
  const done = await change;
  if ("written" in done) throw new Error("A checked change was refused");
  return done;
}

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
      await must(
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
  if (job.closedBecause !== "CANCELLED") await must(finishJob(ctx, job));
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
