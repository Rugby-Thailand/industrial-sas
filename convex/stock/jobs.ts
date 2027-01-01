/** Jobs that are packed on pallets: the list by day, adding, changing, ending. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { resolveExactCustomerMatch } from "../customers";
import { validateSaveJobAttachments } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import {
  MAX_OPEN_PALLET_JOBS,
  openPalletJobs,
  palletJobByNumber,
  sheetsInStock,
} from "../lib/palletJobs";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { customerPartKey } from "../model/customers/partNumbers";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import {
  JOB_TICKET_CODE_LIMITS,
  JOB_TICKET_TEXT_LIMITS,
} from "../model/finishedGoods/jobTicketCodes";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { amountOk } from "../model/stock/amounts";
import {
  finished,
  keptMadeDay,
  numberKey,
  stateOf,
} from "../model/stock/packJobs";
import { palletCount } from "../model/stock/receiving";
import { recordedChange, stockCommand, type StockChange } from "./command";
import { piecesOk } from "./handlingPallets";
import { jobOf, jobReader, signedCustomerReader } from "./jobsReading";
import { goWithJob, orderForCustomer } from "./jobsTogether";
import { tellOrders } from "./ordersTold";
import { peopleReader } from "./people";
import {
  MAX_PIECES,
  nextOf,
  pageArgs,
  productsByPart,
  pageOf,
  tooLong,
} from "./productsShared";
import { boardProduct, stockProductRow } from "./rules";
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
};
/** The office sees so many open jobs at once. More than this is not one list. */
export const MAX_OPEN = MAX_OPEN_PALLET_JOBS;

/** Null: no day yet. It has to be said, so nobody forgets the day by accident. */
const dayOrNone = v.union(v.string(), v.null());
export type JobFields = Pick<Job, keyof typeof jobFields> & {
  readonly deliveryOn?: string | undefined;
};
/** An undefined field is taken off the row. */
type JobPatch = {
  [Field in keyof Omit<Job, "_id" | "_creationTime" | "orgId">]?:
    Job[Field] | undefined;
};

/**
 * Open jobs, the oldest day first and those without a day at the end; or
 * closed ones in pages, newest day first.
 */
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
    const read = jobReader(ctx, args.warehouseId);
    if (args.status === "OPEN") {
      const { rows, truncated } = await openPalletJobs(
        ctx.tenantDb,
        args.warehouseId,
      );
      return {
        items: await Promise.all(rows.map(read)),
        more: truncated,
        cursor: null,
      };
    }
    const page = await ctx.tenantDb
      .byIndex<Job>("stockPackJobs", "by_orgId_warehouseId_status_deliveryOn", [
        { field: "warehouseId", value: args.warehouseId },
        { field: "status", value: args.status },
      ])
      .page({ ...pageOf(args), order: "desc" });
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
export async function jobProblem(
  ctx: TenantFunctionContext,
  warehouseId: string,
  job: JobFields,
  was?: Job,
  /**
   * For many jobs at once: `sheetChecker` reads the old sheets once. Sheets
   * that are void with this change are not in the way.
   */
  sheetsOf = (number: string) =>
    sheetsInStock(ctx.tenantDb, warehouseId, number),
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
    const sheets = await sheetsOf(job.number);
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
  // A job from a photo may wait for its product.
  const product = job.productId
    ? await rowOf<Doc<"finishedGoodsProducts">>(
        ctx,
        "finishedGoodsProducts",
        warehouseId,
        job.productId,
      )
    : null;
  if (
    job.productId &&
    job.productId !== was?.productId &&
    product?.status !== "ACTIVE"
  )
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
  // No day is an answer too: the customer has not said when they need it.
  return job.deliveryOn === undefined ||
    job.deliveryOn === was?.deliveryOn ||
    dayOk(ctx, job.deliveryOn)
    ? null
    : refused("DATE_INVALID", undefined, "deliveryOn");
}

/** A day that has passed is fine: a late job can be added too. */
export function dayOk(ctx: TenantFunctionContext, day: string) {
  const today = dayOf(ctx);
  return (
    isIsoDate(day) &&
    day >= addDays(today, -DAYS_BACK) &&
    day <= addDays(today, DAYS_AHEAD)
  );
}

export const pick = (job: JobFields): JobFields => ({
  number: job.number.trim(),
  customerId: job.customerId,
  ...(job.productId ? { productId: job.productId } : {}),
  ordered: job.ordered,
  perPallet: job.perPallet,
  ...(job.deliveryOn === undefined ? {} : { deliveryOn: job.deliveryOn }),
});

/**
 * Adds a job. For a change that makes jobs itself, such as a customer's order:
 * it checks the rights, runs with `inventoryWriter`, and gives up as a whole
 * when a job is refused. `deliveryOn` null: no day yet, it is kept for them.
 */
export async function addJob(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  {
    deliveryOn,
    orderId,
    ...fields
  }: Omit<JobFields, "deliveryOn"> & {
    readonly deliveryOn: string | null;
    readonly orderId?: Id<"salesOrders"> | undefined;
  },
  /** As in `jobProblem`, for who looked at the old sheets already. */
  sheetsOf?: Parameters<typeof jobProblem>[4],
): Promise<StockRefusal | { readonly jobId: Id<"stockPackJobs"> }> {
  const job = { ...fields, deliveryOn: deliveryOn ?? undefined };
  const problem = await jobProblem(ctx, warehouseId, job, undefined, sheetsOf);
  if (problem) return problem;
  const jobId = await insertJob(
    ctx,
    warehouseId,
    job,
    orderId ? { source: "ORDER", orderId } : { source: "MANUAL" },
  );
  return { jobId: jobId as Id<"stockPackJobs"> };
}

/** What an order has to know of a product before a job can be made of it. */
export async function productForJob(
  ctx: TenantFunctionContext,
  productId: Id<"finishedGoodsProducts">,
) {
  const product = await ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
    "finishedGoodsProducts",
    productId,
  );
  if (product === null) return null;
  const { perPallet = null } = boardProduct(
    product,
    await stockProductRow(ctx, productId),
  );
  return { product, perPallet };
}

/**
 * Only who has a right on orders makes a job without a day, as on the screens
 * (`useOrderRight`): before the first sales role there are none.
 */
const noDayProblem = async (ctx: TenantFunctionContext) =>
  (await grantedPermissionsAmong(ctx, ORDER_PERMISSION_CODES)).length > 0
    ? null
    : refused("NOT_ALLOWED", undefined, "deliveryOn");

export const create = mutationWithOrg({
  args: { ...writeArgs, ...jobFields, deliveryOn: dayOrNone },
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
        const problem =
          args.deliveryOn === null ? await noDayProblem(inner) : null;
        if (problem) return problem;
        const added = await addJob(inner, args.warehouseId, args);
        return "written" in added ? added : { documentId: added.jobId };
      },
    ),
});

export async function insertJob(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  job: JobFields,
  more: Pick<Job, "source"> &
    Partial<
      Pick<
        Job,
        | "orderedFirst"
        | "productText"
        | "photoAssetId"
        | "madeOn"
        | "productBarcode"
        | "orderId"
      >
    >,
) {
  const now = Date.now();
  const actor = ctx.tenant.actor._id;
  return ctx.tenantDb.insert("stockPackJobs", {
    warehouseId,
    ...pick(job),
    ...more,
    numberKey: numberKey(job.number),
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
}

/** A job from a photo needs the right to read sheets, besides packing. */
const mayReadSheets = async (ctx: TenantFunctionContext) =>
  (await grantedPermissionsAmong(ctx, [CODE.scanRecords.create])).length > 0;

/**
 * What the app already knows of what was read from a photographed sheet. The
 * customer is matched exactly or not at all, and so is a product by the
 * customer's own part number; names and SKUs are compared on the page.
 */
export const sheetMatch = queryWithOrg({
  args: {
    ...warehouseArgs,
    number: v.string(),
    customerName: v.string(),
    productCode: v.string(),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const none = { job: null, customer: null, productIds: [] as string[] };
    if (!(await mayReadSheets(ctx))) return none;
    const same = await palletJobByNumber(
      ctx.tenantDb,
      args.warehouseId,
      args.number,
    );
    const match = await resolveExactCustomerMatch(
      ctx.tenantDb,
      args.customerName,
    );
    const customerId = match.kind === "MATCHED" ? match.customerId : null;
    const partKey = customerPartKey(args.productCode);
    const productIds =
      customerId && partKey
        ? await productsByPart(ctx, args.warehouseId, customerId, partKey)
        : [];
    return {
      job: same && { id: same._id, number: same.number },
      customer: customerId ? await signedCustomerReader(ctx)(customerId) : null,
      productIds,
    };
  },
});

/**
 * A job from one photo of its old sheet, as the packer confirmed it. The
 * photo stays with the job; it is never saved as a ticket. One that is not
 * saved is removed by the hourly clean-up, like the photo of an unsaved sheet.
 */
export const addFromPhoto = mutationWithOrg({
  args: {
    ...writeArgs,
    ...jobFields,
    // The sheet has a day on it, so whoever photographs it says which.
    deliveryOn: v.string(),
    /** Left out when the product on the sheet is not one of the app's. */
    productId: v.optional(jobFields.productId),
    productText: v.optional(v.string()),
    productBarcode: v.optional(v.string()),
    madeOn: v.optional(v.string()),
    photoAssetId: v.optional(v.id("jobTicketAssets")),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.jobs.addFromPhoto",
      "stockPackJobs",
      async (inner) => {
        const { warehouseId, photoAssetId } = args;
        if (!(await mayReadSheets(inner))) return refused("NOT_ALLOWED");
        const productText = args.productText?.trim() || undefined;
        const productBarcode = args.productBarcode?.trim() || undefined;
        if (!args.productId && !productText)
          return refused("PRODUCT_NOT_FOUND", undefined, "productId");
        const long =
          tooLong({ productText }, JOB_TICKET_TEXT_LIMITS.partName) ??
          tooLong(
            { productBarcode },
            JOB_TICKET_CODE_LIMITS.productBarcodeText,
          );
        if (long) return long;
        const problem = await jobProblem(inner, warehouseId, args);
        if (problem) return problem;
        const madeOn = keptMadeDay(args.madeOn, dayOf(inner));
        if (photoAssetId) {
          const photo = await validateSaveJobAttachments(inner, warehouseId, [
            { source: "AI", imageAssetId: photoAssetId },
          ]);
          if ("written" in photo)
            return refused("JOB_PHOTO_GONE", undefined, "photoAssetId");
        }
        const documentId = await insertJob(inner, warehouseId, args, {
          source: "PHOTO",
          ...(productText ? { productText } : {}),
          ...(productBarcode ? { productBarcode } : {}),
          ...(madeOn ? { madeOn } : {}),
          ...(photoAssetId ? { photoAssetId } : {}),
        });
        // Attached photos are never cleaned up.
        if (photoAssetId)
          await inner.tenantDb.patch("jobTicketAssets", photoAssetId, {
            state: "ATTACHED",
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

/**
 * Whoever added a job from a photo by mistake takes it back themselves, as
 * long as nothing was packed on it. That needs no right to plan the work. It
 * is cancelled, which frees its number.
 */
export const takeBack = mutationWithOrg({
  args: changeArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockPackJobs", id: (args) => args.jobId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.jobs.takeBack", "stockPackJobs", (inner) =>
      onJob(inner, args, async (was, now) => {
        if (
          was.source !== "PHOTO" ||
          was.createdByUserId !== inner.tenant.actor._id
        )
          return refused("NOT_ALLOWED");
        if (was.lastNo > 0)
          return refused("JOB_IS_PACKED", { number: was.number });
        if (was.status !== "OPEN")
          return refused("CHANGED_MEANWHILE", { pallet: was.number });
        return { ...finished(was, now), numberKey: undefined };
      }),
    ),
});

/** What its pallets and their stickers say. */
const FIXED_ONCE_PACKED = ["number", "productId"] as const;

const productOfChange = (productId: Job["productId"]) =>
  productId ? { productId } : {};

interface ChangeOfJob {
  readonly warehouseId: Id<"warehouses">;
  readonly jobId: Id<"stockPackJobs">;
  readonly rev: number;
  readonly number?: string | undefined;
  readonly customerId?: Id<"customers"> | undefined;
  readonly productId?: Id<"finishedGoodsProducts"> | undefined;
  readonly ordered?: number | undefined;
  readonly perPallet?: number | undefined;
  /** Null takes the day off: it is kept until the customer needs it. */
  readonly deliveryOn?: string | null | undefined;
  readonly together?: readonly Id<"stockPackJobs">[] | undefined;
}

/**
 * Sets what is given. A job that was cancelled comes back with it, if nobody
 * used its number since.
 */
const changed = (ctx: TenantFunctionContext, args: ChangeOfJob) =>
  onJob(ctx, args, async (was, now) => {
    const job = pick({
      number: args.number ?? was.number,
      customerId: args.customerId ?? was.customerId,
      ...productOfChange(args.productId ?? was.productId),
      ordered: args.ordered ?? was.ordered,
      perPallet: args.perPallet ?? was.perPallet,
      deliveryOn:
        args.deliveryOn === undefined
          ? was.deliveryOn
          : (args.deliveryOn ?? undefined),
    });
    const fixed =
      was.lastNo > 0 &&
      FIXED_ONCE_PACKED.find((field) => job[field] !== was[field]);
    if (fixed) return refused("JOB_IS_PACKED", { number: was.number }, fixed);
    const problem = await jobProblem(ctx, args.warehouseId, job, was);
    if (problem) return problem;
    const { customerId } = job;
    const others =
      customerId === was.customerId
        ? []
        : await goWithJob(ctx, was, args.together);
    if ("written" in others) return others;
    for (const other of others)
      await ctx.tenantDb.patch("stockPackJobs", other._id, {
        customerId,
        orderId: await orderForCustomer(ctx, other, customerId),
        updatedAt: Math.max(now, other.updatedAt + 1),
        updatedByUserId: ctx.tenant.actor._id,
      });
    const orderId = await orderForCustomer(ctx, was, customerId);
    if (orderId && job.productId !== was.productId)
      await tellOrders(ctx, [orderId], {
        number: job.number,
        ...productOfChange(job.productId),
      });
    const fewer = job.ordered < (was.orderedFirst ?? 0);
    const { status, closedAt, closedBecause } = stateOf(
      { ...was, ordered: job.ordered },
      was.closedAt ?? now,
    );
    return {
      ...job,
      orderId,
      // Left out of `job` when there is none: then it is taken off the row.
      deliveryOn: job.deliveryOn,
      numberKey: numberKey(job.number),
      orderedFirst: fewer ? was.orderedFirst : undefined,
      status,
      closedAt,
      closedBecause,
    };
  });

/**
 * The same for a change that does more than this, such as one of a customer's
 * order: also gives a job its day, moves it or takes it off again. The trucks
 * follow. See `addJob` for what the caller does.
 */
export const changeJob = (ctx: TenantFunctionContext, args: ChangeOfJob) =>
  recordedChange(ctx, args.warehouseId, (inner) => changed(inner, args));

export const change = mutationWithOrg({
  args: {
    ...changeArgs,
    number: v.optional(jobFields.number),
    customerId: v.optional(jobFields.customerId),
    productId: v.optional(jobFields.productId),
    ordered: v.optional(jobFields.ordered),
    perPallet: v.optional(jobFields.perPallet),
    deliveryOn: v.optional(dayOrNone),
    /**
     * Jobs that get the new customer too, because they share a pallet: those
     * that `JOB_SHARES_A_PALLET` named. Undo names them again.
     */
    together: v.optional(v.array(v.id("stockPackJobs"))),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockPackJobs", id: (args) => args.jobId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.jobs.change",
      "stockPackJobs",
      async (inner) => {
        const loses =
          args.deliveryOn === null &&
          (await jobOf(inner, args))?.deliveryOn !== undefined;
        return (
          (loses ? await noDayProblem(inner) : null) ?? changed(inner, args)
        );
      },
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
        const job = await ended(inner, was, now);
        const cancelled = job.closedBecause === "CANCELLED";
        return args.cancel !== undefined && args.cancel !== cancelled
          ? refused("CHANGED_MEANWHILE", { pallet: was.number })
          : job;
      }),
    ),
});

/** Without a number once it is cancelled, unless a pallet of it can turn up. */
async function ended(
  ctx: TenantFunctionContext,
  was: Job,
  now: number,
): Promise<JobPatch> {
  const job = finished(was, was.closedAt ?? now);
  return job.closedBecause === "CANCELLED" &&
    !(await palletMayComeBack(ctx, was))
    ? { ...job, numberKey: undefined }
    : job;
}

/** The same for a change of a customer's order. See `addJob`. */
export const finishJob = (
  ctx: TenantFunctionContext,
  { _id: jobId, warehouseId, updatedAt: rev }: Job,
) =>
  recordedChange(ctx, warehouseId, (inner) =>
    onJob(inner, { warehouseId, jobId, rev }, (was, now) =>
      ended(inner, was, now),
    ),
  );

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
