/**
 * How far a running order is, delivery by delivery, and what the stock has for
 * one that is written down. Nothing here is about money, so whoever has any
 * part in orders reads all of it.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { isIsoDate } from "../model/hr/calendar";
import { ORDER_LIMITS as LIMITS, piecesOf } from "../model/sales/orders";
import { arrivalReader, freeStock, productForJob } from "../stock";
import { defined } from "./common";
import { makesAnother } from "./ordersChangeWork";
import { readKept } from "./ordersKept";
import type { Job } from "./ordersNow";
import { placesOf } from "./ordersPlaces";
import { readProgress, type LineProgress } from "./ordersProgress";
import { loadOrder } from "./ordersShared";
import { deliveryState, make } from "./ordersValidators";
import { readJobs } from "./ordersWork";
import { lineFields, quantityFields } from "./validators";

const anyOrder = {
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: { table: "salesOrders" },
} as const;
/** Other jobs of the same item that are told of. */
const MAX_OTHERS = 10;
/** Open jobs of the customer that are looked at to find them. */
const MAX_LOOKED_AT = 100;

const job = v.object({
  jobId: v.id("stockPackJobs"),
  warehouseId: v.id("warehouses"),
  number: v.string(),
  /** As the job is now: somebody may have changed it on the Jobs page. */
  deliveryOn: v.union(v.string(), v.null()),
  status: v.union(v.literal("OPEN"), v.literal("CLOSED")),
  cancelled: v.boolean(),
  /** Somebody gave it another product than the order has. It still counts. */
  otherProduct: v.optional(
    v.object({
      productId: v.id("finishedGoodsProducts"),
      sku: v.string(),
      name: v.string(),
    }),
  ),
  ordered: v.number(),
  here: v.number(),
  left: v.number(),
});
const shipment = v.object({
  shipmentId: v.id("stockShipments"),
  number: v.string(),
  leavesOn: v.string(),
  status: v.union(
    v.literal("PLANNED"),
    v.literal("LOADING"),
    v.literal("SENT"),
    v.literal("CANCELLED"),
  ),
  here: v.number(),
  left: v.number(),
  returned: v.optional(v.number()),
});
type JobView = Infer<typeof job>;
const productOf = ({ make, productId }: LineProgress["line"]) =>
  make?.productId ?? productId;
const jobView = (one: Job): JobView => ({
  jobId: one._id,
  warehouseId: one.warehouseId,
  number: one.number,
  deliveryOn: one.deliveryOn ?? null,
  status: one.status,
  cancelled: one.closedBecause === "CANCELLED",
  ordered: one.ordered,
  here: one.here,
  left: one.left,
});

/** All numbers are pieces. */
const follow = v.object({
  revision: v.number(),
  lines: v.array(
    v.object({
      no: v.number(),
      ...lineFields,
      quantity: v.object(quantityFields),
      make: v.optional(make),
      whenNeeded: v.optional(v.literal(true)),
      /**
       * The app knows how far it is. Without it (a text line, or one that needs
       * no job) only the days count, and every state is `WAITING`.
       */
      tracked: v.boolean(),
      left: v.number(),
      arrived: v.number(),
      /**
       * Of what left: the customer sent it back. It still counts as sent, and
       * nothing is made or sent again by itself. Missing when nothing came back.
       */
      returned: v.optional(v.number()),
      /** The first day first. */
      deliveries: v.array(
        v.object({
          /** Agreed with the order, or sent later of what waited. */
          kind: v.union(v.literal("DELIVERY"), v.literal("SEND")),
          no: v.number(),
          state: deliveryState,
          pieces: v.number(),
          on: v.string(),
          /** The day that was asked for, when it is another one now. */
          wantedOn: v.optional(v.string()),
          place: v.optional(v.string()),
          /** Packed, or booked in stock, and still here. */
          here: v.number(),
          left: v.number(),
          arrived: v.number(),
          returned: v.optional(v.number()),
          /** Nobody makes or has these: a job or shipment was made smaller. */
          short: v.number(),
          jobs: v.array(job),
          shipments: v.array(shipment),
          /** It may wait again. A `SEND` of which nothing left. */
          mayTakeBack: v.boolean(),
        }),
      ),
      /** Without a day: `NO_DAY`. Missing when nothing waits. */
      waits: v.optional(
        v.object({
          pieces: v.number(),
          /** Packed or kept for them, and here. */
          here: v.number(),
          /** Still to make by the jobs that keep it. */
          toMake: v.number(),
          jobs: v.array(job),
          /** All of it that is made is ready: since when, and when to ask. */
          ready: v.optional(
            v.object({
              since: v.number(),
              remindAt: v.number(),
              until: v.optional(v.string()),
              /** It is time to ask the customer. */
              due: v.boolean(),
            }),
          ),
        }),
      ),
      /**
       * Open jobs of this product for this customer that are not of this
       * order, such as one an import made again. They change nothing here.
       * Only of warehouses this person may work with.
       */
      otherJobs: v.array(job),
    }),
  ),
  /** There were more trucks than one look goes through: more may have arrived. */
  more: v.boolean(),
});

/** One order, by its newest version. `null`: no such order, or not theirs. */
export const get = queryWithOrg({
  ...anyOrder,
  args: { orderId: v.string() },
  returns: v.union(v.null(), follow),
  handler: async (ctx, args) => {
    const order = await loadOrder(ctx, args.orderId);
    if (order === null) return null;
    const reader = arrivalReader(ctx);
    let more = false;
    const [lines, kept, own] = await Promise.all([
      readProgress(ctx, order, async (one) => {
        const { cut, ...went } = await reader(one);
        more ||= cut;
        return went;
      }),
      readKept(ctx, order._id),
      readJobs(ctx, order._id),
    ]);
    const others = await otherJobs(
      ctx,
      order.customerId,
      new Set(own.map(({ jobId }) => jobId)),
      lines,
    );
    const nameOf = await otherProducts(ctx, lines);
    const ofOrder =
      (line: LineProgress["line"]): typeof jobView =>
      (one) => ({
        ...jobView(one),
        ...(makesAnother(one, productOf(line)) && {
          otherProduct: nameOf.get(one.productId!)!,
        }),
      });
    return {
      revision: order.revision,
      lines: lines.map((one) => {
        const { line, waits, keeping } = one;
        const row = kept.find(({ line: no }) => no === line.no);
        return defined({
          no: line.no,
          kind: line.kind,
          productId: line.productId,
          text: line.text,
          unit: line.unit,
          quantity: line.quantity,
          make: line.make,
          whenNeeded: line.whenNeeded,
          tracked: one.tracked,
          left: piecesOf(one.left),
          arrived: piecesOf(one.arrived),
          returned: piecesOf(one.returned) || undefined,
          deliveries: one.parts.map((part) => partView(part, ofOrder(line))),
          waits:
            waits > 0
              ? defined({
                  pieces: piecesOf(waits),
                  here: piecesOf(one.here),
                  toMake: piecesOf(one.toMake),
                  jobs: keeping.map(ofOrder(line)),
                  ready:
                    row &&
                    defined({
                      since: row.since,
                      remindAt: row.remindAt,
                      until: row.until,
                      due: row.due,
                    }),
                })
              : undefined,
          otherJobs: others(productOf(line)),
        });
      }),
      more,
    };
  },
});
function partView(
  {
    kind,
    no,
    state,
    amount,
    on,
    of,
    progress,
    short,
    jobs,
    shipments,
  }: LineProgress["parts"][number],
  viewOf: typeof jobView,
) {
  return defined({
    kind,
    no,
    state,
    pieces: piecesOf(amount),
    on,
    wantedOn: of.wantedOn === on ? undefined : of.wantedOn,
    place: of.place,
    here: piecesOf(progress.here),
    left: piecesOf(progress.left),
    arrived: piecesOf(progress.arrived),
    returned: piecesOf(progress.returned) || undefined,
    short: piecesOf(short),
    jobs: jobs.map(viewOf),
    shipments: shipments.map((one) =>
      defined({
        shipmentId: one.shipmentId,
        number: one.number,
        leavesOn: one.leavesOn,
        status: one.status,
        here: one.here,
        left: one.left,
        returned: one.returned || undefined,
      }),
    ),
    mayTakeBack:
      kind === "SEND" &&
      progress.left === 0 &&
      shipments.every(({ status, loaded }) => !loaded && status !== "LOADING"),
  });
}

/** What the jobs make that somebody gave another product. */
async function otherProducts(
  ctx: TenantFunctionContext,
  lines: readonly LineProgress[],
) {
  const ids = new Set(
    lines.flatMap(({ line, parts, keeping }) =>
      [...parts.flatMap(({ jobs }) => jobs), ...keeping].flatMap((one) =>
        makesAnother(one, productOf(line)) ? [one.productId!] : [],
      ),
    ),
  );
  return new Map(
    await Promise.all(
      [...ids].map(async (productId) => {
        const { sku, name } = await ctx.tenantDb.getX<
          Doc<"finishedGoodsProducts">
        >("finishedGoodsProducts", productId);
        return [productId, { productId, sku, name }] as const;
      }),
    ),
  );
}

async function otherJobs(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  own: ReadonlySet<string>,
  lines: readonly LineProgress[],
) {
  const products = new Map<Id<"finishedGoodsProducts">, Id<"warehouses">>();
  for (const { line } of lines) {
    const id = productOf(line);
    if (id === undefined || products.has(id)) continue;
    const found = await productForJob(ctx, id);
    if (found && (await canAccessWarehouse(ctx, found.product.warehouseId)))
      products.set(id, found.product.warehouseId);
  }
  const rows = (
    await Promise.all(
      [...new Set(products.values())].map((warehouseId) =>
        ctx.tenantDb
          .byIndex<Job>(
            "stockPackJobs",
            "by_orgId_warehouseId_customerId_status_deliveryOn",
            [
              { field: "warehouseId", value: warehouseId },
              { field: "customerId", value: customerId },
              { field: "status", value: "OPEN" },
            ],
          )
          .take(MAX_LOOKED_AT),
      ),
    )
  ).flat();
  return (productId: Doc<"salesOrderLines">["productId"]) =>
    productId === undefined
      ? []
      : rows
          .filter(
            (one) =>
              one.productId === productId &&
              one.orderId === undefined &&
              !own.has(one._id),
          )
          .slice(0, MAX_OTHERS)
          .map(jobView);
}

/**
 * How much of each product is here and free: in no job, shipment or move, and
 * nothing holds it back. Of products this person may work with; one that is
 * not in the answer is not known. `today` is the reader's day.
 */
export const stock = queryWithOrg({
  ...anyOrder,
  args: {
    productIds: v.array(v.id("finishedGoodsProducts")),
    today: v.string(),
  },
  returns: v.array(
    v.object({
      productId: v.id("finishedGoodsProducts"),
      pieces: v.number(),
      /**
       * These are found, and there may be more: the products stand in more
       * places than one look goes through.
       */
      more: v.boolean(),
    }),
  ),
  handler: async (ctx, { productIds, today }) => {
    if (!isIsoDate(today)) return [];
    const stocks = new Map<string, ReturnType<typeof freeStock>>();
    const found = [];
    const asked = [...new Set(productIds)].slice(0, LIMITS.lines);
    for (const productId of asked) {
      const product = await productForJob(ctx, productId);
      if (!product) continue;
      const { warehouseId } = product.product;
      if (!(await canAccessWarehouse(ctx, warehouseId))) continue;
      const free =
        stocks.get(warehouseId) ??
        freeStock(ctx, warehouseId, { products: asked.length, today });
      stocks.set(warehouseId, free);
      found.push({ productId, ...(await free.free(productId)) });
    }
    return found;
  },
});

/** The customer's places in use, their usual one first. */
export const places = queryWithOrg({
  ...anyOrder,
  args: { customerId: v.id("customers") },
  returns: v.array(
    v.object({
      siteId: v.id("customerSites"),
      name: v.string(),
      address: v.string(),
    }),
  ),
  handler: (ctx, { customerId }) => placesOf(ctx, customerId),
});
