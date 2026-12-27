/** Jobs that are packed on pallets: the list by day, adding, changing, ending. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { inventoryWriter } from "../lib/inventoryWriter";
import { palletJobByNumber, sheetsInStock } from "../lib/palletJobs";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { JOB_TICKET_CODE_LIMITS } from "../model/finishedGoods/jobTicketCodes";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { amountOk } from "../model/stock/amounts";
import { finished, numberKey, stateOf } from "../model/stock/packJobs";
import { palletCount } from "../model/stock/receiving";
import { stockCommand, type StockChange } from "./command";
import { piecesOk } from "./handlingPallets";
import { jobOf, jobReader } from "./jobsReading";
import { peopleReader } from "./people";
import {
  MAX_PIECES,
  nextOf,
  pageArgs,
  pageOf,
  tooLong,
} from "./productsShared";
import {
  dayOf,
  ofWarehouse,
  refused,
  rowOf,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";

type Job = Doc<"stockPackJobs">;

/** The office sees all open jobs at once. More than this is not one list. */
export const MAX_OPEN = 500;
/** More pallets than this for one job is a typing mistake. */
const MAX_JOB_PALLETS = 500;
/** A day outside of this is a typing mistake, such as a Buddhist year. */
const DAYS_BACK = 366;
const DAYS_AHEAD = 731;

const jobFields = {
  number: v.string(),
  customerId: v.id("customers"),
  productId: v.id("finishedGoodsProducts"),
  ordered: v.number(),
  perPallet: v.number(),
  deliveryOn: v.string(),
};
type JobFields = Pick<Job, keyof typeof jobFields>;
/** An undefined field is taken off the row. */
type JobPatch = {
  [Field in keyof Omit<Job, "_id" | "_creationTime" | "orgId">]?:
    Job[Field] | undefined;
};

/** Open jobs, the oldest day first; or closed ones in pages, newest day first. */
export const list = queryWithOrg({
  args: {
    ...warehouseArgs,
    status: v.union(v.literal("OPEN"), v.literal("CLOSED")),
    ...pageArgs,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const jobs = ctx.tenantDb.byIndex<Job>(
      "stockPackJobs",
      "by_orgId_warehouseId_status_deliveryOn",
      [
        { field: "warehouseId", value: args.warehouseId },
        { field: "status", value: args.status },
      ],
    );
    const read = jobReader(ctx, args.warehouseId);
    if (args.status === "OPEN") {
      const { rows, truncated } = await jobs.upTo(MAX_OPEN);
      return {
        items: await Promise.all(rows.map(read)),
        more: truncated,
        cursor: null,
      };
    }
    const page = await jobs.page({ ...pageOf(args), order: "desc" });
    return {
      items: await Promise.all(page.page.map(read)),
      more: false,
      cursor: nextOf(page),
    };
  },
});

export const get = queryWithOrg({
  // From the address of the page: a damaged link finds no job.
  args: { ...warehouseArgs, jobId: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockPackJobs", id: (args) => args.jobId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const job = await jobOf(ctx, args);
    return job
      ? {
          ...(await jobReader(ctx, args.warehouseId)(job)),
          addedAt: job.createdAt,
          addedBy: await peopleReader(ctx)(job.createdByUserId),
        }
      : null;
  },
});

/**
 * The first thing that is wrong with a job, or null. What `was` already has
 * is not checked again: a customer may have been archived since.
 */
async function jobProblem(
  ctx: TenantFunctionContext,
  warehouseId: string,
  job: JobFields,
  was?: Job,
): Promise<StockRefusal | null> {
  const key = numberKey(job.number);
  if (!key) return refused("JOB_NUMBER_NEEDED", undefined, "number");
  const long = tooLong(
    { number: job.number },
    JOB_TICKET_CODE_LIMITS.factoryOrder,
  );
  if (long) return long;
  if (key !== was?.numberKey) {
    const same = await palletJobByNumber(ctx.tenantDb, warehouseId, key);
    if (same && same._id !== was?._id)
      return refused(
        "JOB_EXISTS",
        { number: same.number, jobId: same._id },
        "number",
      );
    const sheets = await sheetsInStock(ctx.tenantDb, warehouseId, job.number);
    if (sheets !== "NONE")
      return refused(
        sheets === "HERE" ? "JOB_HAS_SHEETS" : "JOB_SHEETS_NOT_READY",
        { number: job.number.trim() },
        "number",
      );
  }
  if (job.customerId !== was?.customerId) {
    const customer = await ctx.tenantDb.get<Doc<"customers">>(
      "customers",
      job.customerId,
    );
    if (customer?.status !== "ACTIVE")
      return refused("JOB_CUSTOMER_NEEDED", undefined, "customerId");
  }
  const product = await rowOf<Doc<"finishedGoodsProducts">>(
    ctx,
    "finishedGoodsProducts",
    warehouseId,
    job.productId,
  );
  if (job.productId !== was?.productId && product?.status !== "ACTIVE")
    return refused("PRODUCT_NOT_FOUND", undefined, "productId");
  const unit = product?.unit ?? "";
  if (!amountOk(job.ordered, unit, MAX_PIECES))
    return refused("PIECES_INVALID", undefined, "ordered");
  if (!piecesOk(job.perPallet, unit))
    return refused("PIECES_INVALID", undefined, "perPallet");
  const pallets = palletCount(job.ordered, job.perPallet);
  if (pallets > MAX_JOB_PALLETS)
    return refused(
      "JOB_TOO_MANY_PALLETS",
      { pallets, most: MAX_JOB_PALLETS },
      "perPallet",
    );
  return job.deliveryOn === was?.deliveryOn || dayOk(ctx, job.deliveryOn)
    ? null
    : refused("DATE_INVALID", undefined, "deliveryOn");
}

/** A day that has passed is fine: a late job can be added too. */
function dayOk(ctx: TenantFunctionContext, day: string) {
  const today = dayOf(ctx);
  return (
    isIsoDate(day) &&
    day >= addDays(today, -DAYS_BACK) &&
    day <= addDays(today, DAYS_AHEAD)
  );
}

const pick = (job: JobFields): JobFields => ({
  number: job.number.trim(),
  customerId: job.customerId,
  productId: job.productId,
  ordered: job.ordered,
  perPallet: job.perPallet,
  deliveryOn: job.deliveryOn,
});

export const create = mutationWithOrg({
  args: { ...writeArgs, ...jobFields },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.jobs.create",
      "stockPackJobs",
      async (inner) => {
        const { warehouseId } = args;
        const problem = await jobProblem(inner, warehouseId, args);
        if (problem) return problem;
        const now = Date.now();
        const actor = inner.tenant.actor._id;
        const documentId = await inner.tenantDb.insert("stockPackJobs", {
          warehouseId,
          ...pick(args),
          numberKey: numberKey(args.number),
          source: "MANUAL",
          status: "OPEN",
          lastNo: 0,
          here: 0,
          left: 0,
          palletsHere: 0,
          palletsLeft: 0,
          createdAt: now,
          createdByUserId: actor,
          updatedAt: now,
          updatedByUserId: actor,
        });
        return { documentId };
      },
    ),
});

const changeArgs = {
  ...writeArgs,
  jobId: v.id("stockPackJobs"),
  /** The `rev` of the job that was changed. */
  rev: v.number(),
};

/** Runs a change on the job as the person saw it. */
async function onJob(
  ctx: TenantFunctionContext,
  args: {
    warehouseId: Id<"warehouses">;
    jobId: Id<"stockPackJobs">;
    rev: number;
  },
  run: (job: Job, now: number) => Promise<StockRefusal | JobPatch>,
): Promise<StockRefusal | StockChange> {
  const job = await jobOf(ctx, args);
  if (!job) return refused("JOB_NOT_FOUND");
  if (job.updatedAt !== args.rev)
    return refused("CHANGED_MEANWHILE", { pallet: job.number });
  // Two changes in one millisecond still have two revisions.
  const now = Math.max(Date.now(), job.updatedAt + 1);
  const result = await run(job, now);
  if ("written" in result) return result;
  await ctx.tenantDb.patch("stockPackJobs", job._id, {
    ...result,
    updatedAt: now,
    updatedByUserId: ctx.tenant.actor._id,
  });
  // For Undo, which takes back this change and nobody else's.
  return { documentId: job._id, answer: { rev: now } };
}

/** What its pallets and their stickers say. */
const FIXED_ONCE_PACKED = ["number", "productId"] as const;

/**
 * Sets what is given. A job that was cancelled comes back with it, if nobody
 * used its number since.
 */
export const change = mutationWithOrg({
  args: {
    ...changeArgs,
    number: v.optional(jobFields.number),
    customerId: v.optional(jobFields.customerId),
    productId: v.optional(jobFields.productId),
    ordered: v.optional(jobFields.ordered),
    perPallet: v.optional(jobFields.perPallet),
    deliveryOn: v.optional(jobFields.deliveryOn),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockPackJobs", id: (args) => args.jobId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.jobs.change", "stockPackJobs", (inner) =>
      onJob(inner, args, async (was, now) => {
        const job = pick({
          number: args.number ?? was.number,
          customerId: args.customerId ?? was.customerId,
          productId: args.productId ?? was.productId,
          ordered: args.ordered ?? was.ordered,
          perPallet: args.perPallet ?? was.perPallet,
          deliveryOn: args.deliveryOn ?? was.deliveryOn,
        });
        const fixed =
          was.lastNo > 0 &&
          FIXED_ONCE_PACKED.find((field) => job[field] !== was[field]);
        if (fixed)
          return refused("JOB_IS_PACKED", { number: was.number }, fixed);
        const problem = await jobProblem(inner, args.warehouseId, job, was);
        if (problem) return problem;
        const fewer = job.ordered < (was.orderedFirst ?? 0);
        const { status, closedAt, closedBecause } = stateOf(
          { ...was, ordered: job.ordered },
          was.closedAt ?? now,
        );
        return {
          ...job,
          numberKey: numberKey(job.number),
          orderedFirst: fewer ? was.orderedFirst : undefined,
          status,
          closedAt,
          closedBecause,
        };
      }),
    ),
});

/** Done, no more to make. With nothing packed the job is cancelled. */
export const finish = mutationWithOrg({
  args: {
    ...changeArgs,
    /**
     * What the person was told: true, it is cancelled. A pallet that was
     * packed or taken back since makes it something else, so then it is
     * refused. A new pallet leaves the `rev` as it is.
     */
    cancel: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockPackJobs", id: (args) => args.jobId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.jobs.finish", "stockPackJobs", (inner) =>
      onJob(inner, args, async (was, now) => {
        const job = finished(was, was.closedAt ?? now);
        const cancelled = job.closedBecause === "CANCELLED";
        if (args.cancel !== undefined && args.cancel !== cancelled)
          return refused("CHANGED_MEANWHILE", { pallet: was.number });
        return cancelled && !(await palletMayComeBack(inner, was))
          ? { ...job, numberKey: undefined }
          : job;
      }),
    ),
});

/** More pallets than this that all came to nothing: then it keeps its number. */
const MAX_ENDED = 100;

/**
 * A pallet that was lost or written off can still turn up, with the number of
 * its job on it. Then the job opens again, so nobody else may have the number.
 * One that was undone never comes back.
 */
async function palletMayComeBack(ctx: TenantFunctionContext, job: Job) {
  if (!job.lastNo) return false;
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Doc<"stockPalletLines">>(
      "stockPalletLines",
      "by_orgId_jobId_here_no",
      [
        { field: "jobId", value: job._id },
        { field: "here", value: false },
      ],
    )
    .upTo(MAX_ENDED);
  if (truncated) return true;
  const pallets = await Promise.all(
    rows.map(({ palletId }) =>
      ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
        "finishedGoodsPallets",
        palletId,
      ),
    ),
  );
  return pallets.some(({ retirementKind }) => retirementKind !== "UNDONE");
}
