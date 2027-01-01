/**
 * The start of the work: what an order takes from stock and the jobs it makes.
 * One job for each item with its own day, and one without a day for what the
 * customer needs later. `ordersProgress.ts` reads how far it is.
 *
 * How a change of a running order changes this is in `ordersChangePlan.ts`.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import { sheetChecker } from "../lib/palletJobs";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { DELIVERY_LIMITS } from "../model/sales/deliveries";
import {
  amountIn,
  sum,
  amountOf,
  ORDER_LIMITS as LIMITS,
  piecesOf,
} from "../model/sales/orders";
import { amountOk, MOST_PIECES } from "../model/stock/amounts";
import {
  checked,
  addJob,
  bookFromStock,
  freeStock,
  jobProblem,
  keepForJob,
  productForJob,
} from "../stock";
import { defined, refuse, todayOf } from "./common";
import { productOf, readGoods } from "./ordersContent";
import {
  ofStock,
  tooFew,
  type Order,
  type OrderChange,
  type OrderRefusal,
} from "./ordersShared";

type Tenant = Pick<TenantFunctionContext, "tenantDb">;
type JobRow = Doc<"salesOrderJobs">;
type ShipmentRow = Doc<"salesOrderShipments">;
type Taken = Awaited<ReturnType<ReturnType<typeof freeStock>["take"]>>;
export type NumberFor = Awaited<ReturnType<typeof numbersOf>>;
type Quantity = { readonly units: number; readonly scale: number };

/** A line as it was agreed. */
export interface AgreedLine {
  readonly no: number;
  readonly text: string;
  readonly quantity: Quantity;
  readonly make?: Doc<"salesOrderLines">["make"] | undefined;
  readonly productId?: Doc<"salesOrderLines">["productId"] | undefined;
  readonly whenNeeded?: true | undefined;
  readonly deliveries: readonly {
    readonly no: number;
    readonly quantity: Quantity;
    readonly on?: string | undefined;
    readonly siteId?: Id<"customerSites"> | undefined;
    readonly fromStock?: Quantity | undefined;
  }[];
}

/** The product in stock decides whether fractions are possible, not the words on the order. */
export async function stockAmountProblem(
  ctx: TenantFunctionContext,
  productId: string | undefined,
  {
    quantity,
    deliveries = [],
  }: { quantity: Quantity; deliveries?: AgreedLine["deliveries"] },
  field: string,
  knownUnit?: string,
) {
  if (!productId) return null;
  const unit =
    knownUnit ??
    (
      await ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        productId,
      )
    )?.unit;
  if (unit === undefined) return null;
  const valid = (value: Quantity) =>
    amountOk(piecesOf(amountOf(value)), unit, MOST_PIECES);
  if (!valid(quantity)) return refuse("FIELD_INVALID", field + "quantity");
  for (const [index, delivery] of deliveries.entries()) {
    const at = `${field}deliveries.${index}`;
    if (!valid(delivery.quantity))
      return refuse("FIELD_INVALID", `${at}.quantity`);
    if (delivery.fromStock && !valid(delivery.fromStock))
      return refuse("FIELD_INVALID", `${at}.fromStock`);
  }
  return null;
}

export interface PlannedJob {
  readonly line: number;
  readonly warehouseId: Id<"warehouses">;
  readonly fields: Omit<Parameters<typeof addJob>[2], "orderId">;
  /** Who looked at the old paper sheets for its number, as in `jobProblem`. */
  readonly sheetsOf: Parameters<typeof addJob>[3];
  /** Pallets from stock that are kept with it. */
  readonly keeps: readonly Id<"finishedGoodsPallets">[];
}
/** A part of an order that comes from stock, on its day. */
export interface PlannedShipment {
  readonly line: number;
  readonly delivery?: number;
  readonly send?: number;
  readonly productId: Id<"finishedGoodsProducts">;
  readonly warehouseId: Id<"warehouses">;
  readonly on: string;
  readonly siteId?: Id<"customerSites"> | undefined;
  readonly taken: Taken;
}
export interface PlannedWork {
  readonly jobs: readonly PlannedJob[];
  readonly shipments: readonly PlannedShipment[];
}

/**
 * One for each line and delivery, and two for each that came later. Those that
 * a change ended stay, so there may be several times as many.
 */
const MAX_ROWS =
  4 * (LIMITS.lines + LIMITS.deliveries) + 2 * DELIVERY_LIMITS.sends;
/** The same from two buildings. */
const MAX_SHIPMENTS = 2 * MAX_ROWS;
const ofOrder = (orderId: Id<"salesOrders">) => [
  { field: "orderId", value: orderId },
];
export const readJobs = (
  { tenantDb }: Tenant,
  orderId: Id<"salesOrders">,
): Promise<readonly JobRow[]> =>
  tenantDb
    .byIndex<JobRow>("salesOrderJobs", "by_orgId_orderId", ofOrder(orderId))
    .all(MAX_ROWS);
export const readShipments = (
  { tenantDb }: Tenant,
  orderId: Id<"salesOrders">,
): Promise<readonly ShipmentRow[]> =>
  tenantDb
    .byIndex<ShipmentRow>(
      "salesOrderShipments",
      "by_orgId_orderId",
      ofOrder(orderId),
    )
    .all(MAX_SHIPMENTS);

const NO_DAY = "9999-12-31";

/**
 * What an order needs, each part checked by the rules of the stock. Writes
 * nothing, so an order that cannot start is refused as a whole. With less in
 * stock than was chosen it is refused too, unless somebody said to make what
 * is missing.
 */
export async function planWork(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number" | "customerId">,
  lines: readonly AgreedLine[],
  { makeMissing = false }: { readonly makeMissing?: boolean | undefined } = {},
): Promise<Result<PlannedWork, OrderRefusal>> {
  if (
    (await readJobs(ctx, order._id)).length > 0 ||
    (await readShipments(ctx, order._id)).length > 0
  )
    throw new Error("An order makes its first jobs once");
  const jobs: PlannedJob[] = [];
  const shipments: PlannedShipment[] = [];
  const today = todayOf(ctx, Date.now());
  const numberFor = await numbersOf(ctx, order);
  const products = new Set(
    lines
      .filter(({ deliveries }) => deliveries.some((one) => one.fromStock))
      .map(productOf),
  ).size;
  const stockIn = freeStocks(ctx, { products });
  for (const [index, line] of lines.entries()) {
    const { make } = line;
    // A text line, or the Planner said that it needs no job.
    if (!make && !line.deliveries.some(({ fromStock }) => fromStock)) continue;
    const field = `lines.${index}`;
    const maker = await makerOf(ctx, line, field);
    if (!maker.ok) return maker;
    const { productId, warehouseId } = maker.value;

    /** To make, by the day it goes; `null` is what has no day. */
    const days = new Map<string | null, number>();
    const keeps: Id<"finishedGoodsPallets">[] = [];
    let kept = 0;
    let rest = amountOf(line.quantity);
    // The first day takes first: what stands on top leaves first.
    const inOrder = [...line.deliveries.entries()].sort(([, a], [, b]) =>
      (a.on ?? NO_DAY) < (b.on ?? NO_DAY) ? -1 : 1,
    );
    for (const [at, delivery] of inOrder) {
      const amount = amountOf(delivery.quantity);
      const day = delivery.on ?? null;
      rest -= amount;
      let here = 0;
      if (delivery.fromStock) {
        const where = `${field}.deliveries.${at}.fromStock`;
        const wanted = piecesOf(amountOf(delivery.fromStock));
        if (day !== null && day < today)
          return ofStock("DATE_IN_THE_PAST", where);
        const taken = await stockIn(warehouseId).take(productId, wanted, {
          whole: day === null,
        });
        const less = lessStock(
          taken,
          wanted,
          where,
          makeMissing && make !== undefined,
        );
        if (!less.ok) return less;
        here = amountIn(taken.pieces);
        const pallets = taken.buildings.flatMap((one) => one.pallets);
        if (day === null) {
          keeps.push(...pallets.map(({ palletId }) => palletId));
          kept += here;
        } else if (pallets.length > 0)
          shipments.push({
            line: line.no,
            delivery: delivery.no,
            productId,
            warehouseId,
            on: day,
            siteId: delivery.siteId,
            taken,
          });
      }
      // Boxes that are kept belong to the job that keeps them.
      const makes = day === null ? amount : amount - here;
      days.set(day, (days.get(day) ?? 0) + makes);
    }
    days.set(null, (days.get(null) ?? 0) + rest);
    if (line.whenNeeded || !make) days.set(null, kept);

    for (const [day, amount] of days) {
      if (amount <= 0 || (!make && day !== null)) continue;
      const job = await planJob(order, line, maker.value, {
        day,
        amount,
        field,
        numberFor,
      });
      if (!job.ok) return job;
      jobs.push(day === null ? { ...job.value, keeps } : job.value);
    }
  }
  return ok({ jobs, shipments });
}
/** What is free in each warehouse, looked at once. */
export function freeStocks(
  ctx: TenantFunctionContext,
  options: Parameters<typeof freeStock>[2],
) {
  const stocks = new Map<string, ReturnType<typeof freeStock>>();
  return (warehouseId: Id<"warehouses">) => {
    const stock =
      stocks.get(warehouseId) ?? freeStock(ctx, warehouseId, options);
    stocks.set(warehouseId, stock);
    return stock;
  };
}

/** Where an item is made, and how many go on a pallet. */
interface Maker {
  readonly productId: Id<"finishedGoodsProducts">;
  readonly warehouseId: Id<"warehouses">;
  readonly perPallet: number | null;
}
/** `toMake`: it has to be known how many go on a pallet. */
export async function makerOf(
  ctx: TenantFunctionContext,
  line: Pick<AgreedLine, "make" | "productId">,
  field: string,
  { toMake = false }: { readonly toMake?: boolean } = {},
): Promise<Result<Maker, OrderRefusal>> {
  const productId = productOf(line);
  const found = productId && (await productForJob(ctx, productId));
  if (!found) return ofStock("PRODUCT_NOT_FOUND", field);
  const perPallet = line.make?.perPallet ?? found.perPallet;
  if (toMake && !perPallet) return ofStock("PRODUCT_NOT_FOUND", field);
  const { warehouseId } = found.product;
  return (await canAccessWarehouse(ctx, warehouseId))
    ? ok({ productId, warehouseId, perPallet })
    : refuse("WAREHOUSE_NOT_YOURS", field);
}
/** A new job of an order, checked by the rules of the stock. */
export async function planJob(
  { customerId }: Pick<Order, "customerId">,
  { no }: Pick<AgreedLine, "no">,
  { productId, warehouseId, perPallet }: Maker,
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
  if (!perPallet) return ofStock("PRODUCT_NOT_FOUND", field);
  const job = { customerId, productId, ordered: piecesOf(amount), perPallet };
  const { number, problem, sheetsOf } = await numberFor(warehouseId, {
    ...job,
    deliveryOn: day ?? undefined,
  });
  return problem
    ? ofStock(problem.error.code, field)
    : ok({
        line: no,
        warehouseId,
        fields: { ...job, number, deliveryOn: day },
        sheetsOf,
        keeps: [],
      });
}

/**
 * Less is free than was chosen. Only then somebody may have the rest made
 * (`makeMissing`): not when nobody could look at all of it, as the boxes may
 * be here.
 */
export function lessStock(
  { pieces: left, tooMany, notSeen }: Taken,
  wanted: number,
  field: string,
  makeMissing = false,
): Result<null, OrderRefusal> {
  if (left >= wanted) return ok(null);
  if (tooMany) return refuse("TOO_MANY_PALLETS", field);
  if (notSeen) return tooFew("STOCK_NOT_ALL_SEEN", field, { wanted, left });
  return makeMissing
    ? ok(null)
    : tooFew("STOCK_IS_LESS", field, { wanted, left });
}
/** The items of a version as they were confirmed. */
export async function agreedLines(
  ctx: TenantFunctionContext,
  versionId: Id<"salesOrderVersions">,
): Promise<AgreedLine[]> {
  const { lines, deliveries } = await readGoods(ctx, versionId);
  return lines.map(({ no, text, quantity, make, productId, whenNeeded }) => ({
    no,
    text,
    quantity,
    make,
    productId,
    whenNeeded,
    deliveries: deliveries.filter(({ line }) => line === no),
  }));
}

/**
 * The next numbers of the order that no other job or paper sheet in the
 * warehouse has, each with what else is wrong with its job. When nobody can
 * tell which sheets there are (`JOB_SHEETS_NOT_READY`), no other number helps.
 */
export async function numbersOf(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number">,
) {
  // A number of an ended job stays with it, so no new job looks like an old
  // one. One that was passed by makes the last number more than there are jobs.
  const rows = await readJobs(ctx, order._id);
  const last = rows.at(-1);
  const job =
    last &&
    (await ctx.tenantDb.get<Doc<"stockPackJobs">>("stockPackJobs", last.jobId));
  const used = job?.number.startsWith(`${order.number}-`)
    ? Number(job.number.slice(order.number.length + 1))
    : 0;
  let next = Math.max(rows.length, Number.isSafeInteger(used) ? used : 0);
  // The old sheets are read once for each warehouse, not for each number.
  const sheets = new Map<string, ReturnType<typeof sheetChecker>>();
  return async (
    warehouseId: Id<"warehouses">,
    fields: Omit<Parameters<typeof jobProblem>[2], "number">,
  ) => {
    const sheetsOf =
      sheets.get(warehouseId) ?? sheetChecker(ctx.tenantDb, warehouseId);
    sheets.set(warehouseId, sheetsOf);
    for (;;) {
      next += 1;
      const number = `${order.number}-${next}`;
      const problem = await jobProblem(
        ctx,
        warehouseId,
        { ...fields, number },
        undefined,
        sheetsOf,
      );
      const code = problem?.error.code;
      if (code !== "JOB_EXISTS" && code !== "JOB_HAS_SHEETS")
        return { number, problem, sheetsOf };
    }
  };
}

/** Make them all. A job that is refused now undoes everything. */
export async function startWork(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number" | "customerId" | "versionNo">,
  { jobs, shipments }: PlannedWork,
  { now, log }: Pick<OrderChange, "now" | "log">,
) {
  for (const { line, warehouseId, fields, sheetsOf, keeps } of jobs) {
    const jobId = await makeJob(ctx, order, now, {
      line,
      warehouseId,
      fields,
      sheetsOf,
    });
    if (keeps.length > 0) await keepForJob(ctx, warehouseId, jobId, keeps);
  }
  // Stock is booked last, so a job that is refused has booked nothing.
  let pieces = 0;
  for (const shipment of shipments)
    pieces += await sendStock(ctx, order, now, shipment);
  if (jobs.length > 0)
    await log(order, "JOBS_MADE", {
      jobs: jobs.map(({ fields }) => fields.number),
    });
  if (pieces > 0) await log(order, "STOCK_USED", { pieces });
}

/** One job of an order, with its row. */
export async function makeJob(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id">,
  now: number,
  {
    line,
    send,
    warehouseId,
    fields,
    sheetsOf,
  }: Omit<PlannedJob, "keeps"> & { readonly send?: number },
) {
  const { jobId } = await checked(
    addJob(ctx, warehouseId, { ...fields, orderId: order._id }, sheetsOf),
  );
  await ctx.tenantDb.insert(
    "salesOrderJobs",
    defined({
      orderId: order._id,
      line,
      deliveryOn:
        send === undefined ? (fields.deliveryOn ?? undefined) : undefined,
      send,
      jobId,
      warehouseId,
      at: now,
    }),
  );
  return jobId;
}

/** Where a shipment of an order goes, as the storage map says it. */
export async function goesTo(
  ctx: TenantFunctionContext,
  { customerId }: Pick<Order, "customerId">,
  siteId: Id<"customerSites"> | undefined,
) {
  const { name } = await ctx.tenantDb.getX<Doc<"customers">>(
    "customers",
    customerId,
  );
  return {
    kind: "CUSTOMER" as const,
    customerId,
    ...(siteId ? { siteId } : {}),
    name,
  };
}

/** Books what comes from stock, and gives how many pieces. */
export async function sendStock(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "number" | "customerId">,
  now: number,
  {
    line,
    delivery,
    send,
    productId,
    warehouseId,
    on,
    siteId,
    taken,
  }: PlannedShipment,
) {
  const made = await bookFromStock(ctx, {
    warehouseId,
    productId,
    taken,
    orderId: order._id,
    to: await goesTo(ctx, order, siteId),
    leavesOn: on,
    reference: order.number,
  });
  for (const { shipmentId, pieces } of made)
    await ctx.tenantDb.insert(
      "salesOrderShipments",
      defined({
        orderId: order._id,
        line,
        delivery,
        send,
        productId,
        pieces,
        shipmentId,
        warehouseId,
        at: now,
      }),
    );
  return sum(made.map(({ pieces }) => pieces));
}
