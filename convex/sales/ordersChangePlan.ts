/**
 * What a change of a running order does to its jobs and to what it has booked
 * in stock. All of it is worked out and checked here, and nothing is written,
 * so a change that is not possible is refused as a whole. The rules for the
 * jobs are in `model/sales/orderChange.ts`, and those for the stock in
 * `ordersChangeStock.ts`. `ordersChangeWork.ts` does it.
 *
 * An order leaves a job alone unless the change is about it. When somebody
 * changed that job on the Jobs page since, the change says what is different
 * and waits until a person has seen it. A delivery that was asked for later
 * (`salesOrderSends`) is no part of a change: it only takes room in it.
 */
import type { Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { changeJobs, type JobChange } from "../model/sales/orderChange";
import { sum, amountIn, amountOf, piecesOf } from "../model/sales/orders";
import {
  jobProblem,
  MAX_MOVED,
  isOnTruck,
  palletsOfJob,
  planJobSplit,
  type JobSplit,
} from "../stock";
import { refuse } from "./common";
import {
  MOST_PALLETS,
  planStock,
  type PlannedStock,
} from "./ordersChangeStock";
import { productOf, shortText, type OrderDraft } from "./ordersContent";
import {
  orderedOf,
  packedAmount,
  workNow,
  type Job,
  type OrderJob,
  type OrderWork,
} from "./ordersNow";
import { readSends, type Send } from "./ordersProgress";
import {
  ofStock,
  withPacked,
  aboutGone,
  tooFew,
  type Order,
  type OrderRefusal,
} from "./ordersShared";
import {
  makerOf,
  planJob,
  numbersOf,
  type NumberFor,
  type AgreedLine,
  type PlannedJob,
} from "./ordersWork";

/* ---------- what has to stay ---------- */

interface Now extends OrderWork {
  readonly sends: readonly Send[];
}
const readNow = async (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
): Promise<Now> => {
  const [work, sends] = await Promise.all([
    workNow(ctx, orderId),
    readSends(ctx, orderId),
  ]);
  return {
    ...work,
    sends: sends.filter(({ state }) => state !== "TAKEN_BACK"),
  };
};
/** A job without a day, that keeps what waits. */
export const keeps = ({ row }: OrderJob) =>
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
      return aboutGone(gone, withPacked("LESS_THAN_PACKED", field, made));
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

/** Whether a job without a day makes our product once these changes are done. */
function canKeep(
  changes: readonly JobChange[],
  {
    ours,
    own,
    dayOf,
  }: {
    readonly ours: Job["productId"];
    readonly own: readonly OrderJob[];
    /** The day of each job then. */
    readonly dayOf: ReadonlyMap<string, string | null>;
  },
): boolean {
  const makesOurs = new Set<string>(
    own.flatMap(({ job }) => (makesAnother(job, ours) ? [] : [job._id])),
  );
  return (
    changes.some(
      (one) =>
        (one.kind === "ADD" && one.day === null) ||
        // One that was closed is opened again when it is to make more.
        ((one.kind === "CHANGE" || one.kind === "SPLIT") &&
          one.day === null &&
          makesOurs.has(one.id)),
    ) ||
    own.some(
      ({ job }) =>
        job.status === "OPEN" &&
        makesOurs.has(job._id) &&
        dayOf.get(job._id) === null &&
        !changes.some((one) => one.kind === "CLOSE" && one.id === job._id),
    )
  );
}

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
      readonly split: JobSplit;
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
  readonly productId: Id<"finishedGoodsProducts">;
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
  let { moved } = stock.value;
  const pallets = jobPallets(ctx);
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
    const from = new Map(told);
    if (keep) {
      const room = (wanted.get(null) ?? 0) - packed;
      if (amountIn(keep.pieces) > room)
        return tooFew("KEPT_ARE_HERE", `${field}.deliveries`, {
          wanted: keep.pieces,
          left: piecesOf(Math.max(0, room)),
        });
      kept.push({ line: no, productId: productOf(is)!, ...keep });
      // They need an open job. When somebody closed it or took it away, what
      // waits counts as new, so it gets one.
      if (!keeping.some(({ job }) => job.status === "OPEN")) from.delete(null);
    }

    const jobOf = (id: string) => own.find(({ job }) => job._id === id)!;
    const planLine = async (
      mayShare: boolean,
    ): Promise<Result<PlannedSteps | null, OrderRefusal>> => {
      const changed = changeJobs(
        from,
        wanted,
        own.map(({ row, job }) => ({
          id: job._id,
          day: row.deliveryOn ?? null,
          ordered: orderedOf(job),
          packed: packedAmount(job),
          here: amountIn(job.here),
        })),
        same,
        mayShare,
      );
      if (!changed.ok)
        return withPacked("LESS_THAN_PACKED", field, changed.packed);
      // Boxes that left for a day that is gone now are of what has no day.
      const dayOf = new Map(
        own.map(({ row, job }) => [job._id as string, row.deliveryOn ?? null]),
      );
      for (const one of changed.changes)
        if (one.kind === "CHANGE") dayOf.set(one.id, one.day);
      // Only a job that makes the same can keep them.
      if (
        keep &&
        !canKeep(changed.changes, { ours: productOf(is), own, dayOf })
      )
        return refuse("JOB_PRODUCT_DIFFERS", field);
      const later =
        goes +
        asked +
        sum(
          own
            .filter(({ job }) => dayOf.get(job._id) === null)
            .map(({ job }) => amountIn(job.left)),
        );
      if (later > goes && later > withoutDay)
        return tooFew("HAS_LATER_DAYS", gone ? field : `${field}.quantity`, {
          wanted: piecesOf(withoutDay),
          left: piecesOf(later),
        });
      return planSteps(ctx, order, {
        changes: changed.changes,
        line: is,
        no,
        field,
        jobOf,
        numberFor,
        moved,
        pallets,
      });
    };
    let planned = await planLine(true);
    if (planned.ok && !planned.value) planned = await planLine(false);
    if (!planned.ok) return aboutGone(gone, planned);
    const line = planned.value!;
    steps.push(...line.steps);
    moved = line.moved;

    // What the order told a job that this change does something to. One that
    // is what it has to be already, or that only has the same day, is left
    // alone: nobody has to look at it.
    for (const { row, job } of own) {
      if (
        !line.steps.some(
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

interface PlannedSteps {
  readonly steps: readonly JobStep[];
  /** Pallets that the change does something to, up to this item. */
  readonly moved: number;
}
/**
 * A pallet that goes to another job reads twice as much as one from stock: both
 * together have to stay below what Convex allows in one go.
 */
const AS_MANY = 2;
/**
 * A split looks at every pallet of its job. One that moves reads about as much
 * as 16 of those, so eight for each of `MOST_PALLETS`. The largest job has 900:
 * one item always fits, and a change of many such items is done in parts.
 */
const MOST_READ = 8 * MOST_PALLETS + 900;

/** The pallets of the jobs that a change splits, each job read once. */
function jobPallets(ctx: TenantFunctionContext) {
  const known = new Map<string, Awaited<ReturnType<typeof palletsOfJob>>>();
  let looked = 0;
  return {
    /** When so many of `MOST_PALLETS` are used, and this job is read too. */
    tooMany: (used: number, job?: Job) =>
      used > MOST_PALLETS ||
      8 * used + looked + (job && !known.has(job._id) ? job.palletsHere : 0) >
        MOST_READ,
    of: async (job: Job) => {
      const standing = known.get(job._id) ?? (await palletsOfJob(ctx, job));
      if (!known.has(job._id)) looked += standing.length;
      known.set(job._id, standing);
      return standing;
    },
  };
}
/**
 * Each step of the jobs of one item, checked by the rules of the stock. `null`:
 * boxes that could stay cannot go along, so it is worked out again without.
 */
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
    moved: movedBefore,
    pallets,
  }: {
    readonly changes: readonly JobChange[];
    /** As it will be. Missing: it goes away, and nothing is added. */
    readonly line: AgreedLine | undefined;
    readonly no: number;
    readonly field: string;
    readonly jobOf: (id: string) => OrderJob;
    readonly numberFor: NumberFor;
    readonly moved: number;
    readonly pallets: ReturnType<typeof jobPallets>;
  },
): Promise<Result<PlannedSteps | null, OrderRefusal>> {
  const steps: JobStep[] = [];
  const add = async (day: string | null, amount: number) => {
    const maker = await makerOf(ctx, line!, field, { toMake: true });
    const planned = maker.ok
      ? await planJob(order, line!, maker.value, {
          day,
          amount,
          field,
          numberFor,
        })
      : maker;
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
  /** What is left of a job after the parts that were planned already. */
  const remaining = new Map<string, NonNullable<JobSplit["rest"]>>();
  let moved = 0;
  const problemOf = (
    job: Job,
    { day, amount }: { readonly day: string | null; readonly amount: number },
  ) =>
    jobProblem(
      ctx,
      job.warehouseId,
      {
        number: job.number,
        customerId: job.customerId,
        ...(job.productId ? { productId: job.productId } : {}),
        ordered: piecesOf(amount),
        perPallet: job.perPallet,
        deliveryOn: day ?? undefined,
      },
      job,
    );
  for (const [index, change] of changes.entries()) {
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
      const { gives, moves, amount } = change;
      const prior = remaining.get(job._id);
      const source = prior?.job ?? job;
      if (pallets.tooMany(movedBefore + AS_MANY * moved, job))
        return refuse("TOO_MANY_PALLETS", "lines");
      const standing = prior?.standing ?? (await pallets.of(job));
      if (isOnTruck(standing)) return refuse("ON_A_TRUCK", field);
      const more = changes
        .slice(index + 1)
        .some((one) => one.kind === "SPLIT" && one.id === change.id);
      const [left, here] = [amountIn(source.left), amountIn(source.here)];
      const rest = amountIn(source.ordered) - left - gives;
      // What left stays with its job, and the job with its day then. Else the
      // part that keeps the day may be the new job.
      const keepsDay = change.day === null && left === 0 && !more;
      const { number, sheetsOf } = await numberFor(job.warehouseId, job);
      const split = await planJobSplit(ctx, source, {
        standing,
        more,
        pieces: piecesOf(keepsDay ? rest : gives),
        on: keepsDay ? day! : (change.day ?? undefined),
        number,
        sheetsOf,
        packed: piecesOf(keepsDay ? here - moves : moves),
      });
      if (!("written" in split)) {
        if (split.rest) remaining.set(job._id, split.rest);
        moved += split.moves.length;
        if (moved > MAX_MOVED) return ofStock("TOO_MANY_PALLETS", field);
        if (pallets.tooMany(movedBefore + AS_MANY * moved))
          return refuse("TOO_MANY_PALLETS", "lines");
        // The new job may make more than what it gets from the other one.
        const problem = amount > gives ? await problemOf(job, change) : null;
        if (problem) return ofStock(problem.error.code, field);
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
      return ok(null);
    }
    const problem = await problemOf(job, change);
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
  return ok({ steps, moved: movedBefore + AS_MANY * moved });
}
