/**
 * The rest of a running order will not come any more. What was sent stays
 * sent, what is not made is not made, and somebody says of the boxes that are
 * made and here if the customer still gets them or anybody may have them. The
 * order gets a version with the smaller numbers. Nothing is asked for that.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { fail, ok, type Result } from "../model/result";
import {
  pricedLine,
  quotationMoney,
  withoutLines,
  type WholeDiscount,
} from "../model/sales/money";
import { closeRest as leftOf } from "../model/sales/orderChange";
import {
  sum,
  amountIn,
  amountOf,
  partOf,
  piecesOf,
  priceAt,
  quantityOf,
} from "../model/sales/orders";
import { toMakeOf } from "../model/stock/packJobs";
import {
  checked,
  dropShipment,
  freePallets,
  planFreeing,
  planShipment,
  readOnceWriter,
} from "../stock";
import { defined, refuse } from "./common";
import { toldPieces } from "./ordersChangeStock";
import { endJob } from "./ordersChangeWork";
import { doneOrClosed } from "./ordersClosing";
import {
  productOf,
  readGoods,
  readOrderContent,
  type OrderContent,
  type OrderDraft,
} from "./ordersContent";
import type { Judged } from "./ordersJudge";
import { endKept, endSend, settle } from "./ordersKept";
import {
  hereOf,
  isTracked,
  ofLine,
  sentOf,
  workNow,
  type Job,
  type OrderJob,
  type OrderStock,
  type OrderWork,
} from "./ordersNow";
import { madeFor } from "./ordersPrices";
import { readSends, type Send } from "./ordersProgress";
import {
  withPacked,
  changeOrder,
  loadOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  saveOrder,
  type OrderRefusal,
} from "./ordersShared";
import { stockAmountProblem } from "./ordersWork";
import { writeOrder, newVersion, confirmVersion } from "./ordersWrite";
import { moneyFields, sentWay } from "./validators";

/** Made for this customer and still here: for them, or for anybody. */
const made = v.union(v.literal("KEEP"), v.literal("FREE"));
const closing = v.object({
  line: v.number(),
  /** What `rest` said is made and here. */
  here: v.number(),
  /** Needed when there is something. */
  made: v.optional(made),
});

/**
 * Convex stops a change after 4,096 reads, so one that frees boxes stays well
 * below it. So many take a job that ends, a later delivery that ends, a
 * shipment that is dropped, a pallet that comes free, and all the rest.
 * `sales-order-size` measures them on the largest order there is.
 */
const MOST_READS = 3_000;
const READS = { job: 4, send: 1, shipment: 9, pallet: 15, rest: 30 } as const;
/** What each item of a running order still has. Nothing is about money. */
export const rest = queryWithOrg({
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: { table: "salesOrders" },
  args: { orderId: v.string() },
  returns: v.union(
    v.null(),
    v.array(
      v.object({
        line: v.number(),
        text: v.string(),
        unit: v.string(),
        /** All in pieces of the item. */
        ordered: v.number(),
        sent: v.number(),
        /** Made or from stock, and here. Send it back as `here`. */
        here: v.number(),
        /** Not made yet, also when nobody has to make it until they need it. */
        toMake: v.number(),
        /** Nothing is made of it or booked, so nothing says how far it is. */
        noJob: v.boolean(),
      }),
    ),
  ),
  handler: async (ctx, args) => {
    const order = await loadOrder(ctx, args.orderId);
    if (order?.status !== "RUNNING" || !order.versionId) return null;
    const [{ lines }, parts] = await Promise.all([
      readGoods(ctx, order.versionId),
      workNow(ctx, order._id),
    ]);
    return lines.map((line) => {
      const own = ofLine(parts, line.no);
      const ordered = amountOf(line.quantity);
      const [sent, here] = [sentOf(own), hereOf(own)];
      const tracked = isTracked(line, own);
      return {
        line: line.no,
        text: line.text,
        unit: line.unit,
        ordered: piecesOf(ordered),
        sent: piecesOf(sent),
        here: piecesOf(here),
        toMake: piecesOf(tracked ? Math.max(0, ordered - sent - here) : 0),
        noJob: !tracked,
      };
    });
  },
});

interface RestPlan {
  readonly drafts: readonly OrderDraft[];
  readonly days: ReadonlyMap<number, string | undefined>;
  readonly ends: readonly OrderJob[];
  readonly frees: ReadonlyMap<
    Id<"warehouses">,
    readonly Id<"finishedGoodsPallets">[]
  >;
  /** Shipments that do not go any more, also those with nothing on them. */
  readonly drops: readonly OrderStock[];
  /** What the order has of its shipments then, where that is another number. */
  readonly told: readonly {
    readonly of: OrderStock;
    readonly amount: number;
  }[];
  /** Later deliveries with fewer pieces, or none. */
  readonly sends: readonly { readonly send: Send; readonly amount: number }[];
  readonly freed: number;
}

/** What stays of the items, and which jobs and pallets that is about. */
async function planRest(
  ctx: TenantFunctionContext,
  { drafts, lines, deliveries }: OrderContent,
  parts: OrderWork,
  allSends: readonly Send[],
  chosen: readonly Infer<typeof closing>[],
): Promise<Result<RestPlan, OrderRefusal>> {
  const stays = new Map(drafts.map((draft) => [draft.no, draft]));
  const ends: OrderJob[] = [];
  const freeing: OrderJob[] = [];
  const drops: OrderStock[] = [];
  const told: { of: OrderStock; amount: number }[] = [];
  const sends: { send: Send; amount: number }[] = [];
  let freed = 0;
  for (const [index, { line: no, here, made: what }] of chosen.entries()) {
    const field = `lines.${index}`;
    const draft = drafts.find((one) => one.no === no);
    if (!draft || chosen.findIndex(({ line }) => line === no) !== index)
      return refuse("FIELD_INVALID", `${field}.line`);
    const own = ofLine(parts, no);
    const now = hereOf(own);
    // More or fewer were made since: that is another question.
    if (now !== amountIn(here)) return withPacked("MADE_SINCE", field, now);
    if (now > 0 && what === undefined)
      return withPacked("SAY_WHAT_WITH_MADE", `${field}.made`, now);
    for (const { row } of [...own.jobs, ...own.stock])
      if (!(await canAccessWarehouse(ctx, row.warehouseId)))
        return refuse("WAREHOUSE_NOT_YOURS", field);
    const line = lines.find((line) => line.no === no)!;
    if (!isTracked(line, own)) continue;

    const frees = what === "FREE" && now > 0;
    if (frees) {
      if (own.stock.some(({ fixed }) => fixed > 0))
        return notFree("PALLET_BOOKED");
      freeing.push(...own.jobs);
      freed += now;
    }
    for (const of of own.stock) {
      const { row, shipment, left, here: booked, fixed, pallets } = of;
      const isDropped =
        shipment.status === "PLANNED" && (frees || pallets === 0);
      if (isDropped) drops.push(of);
      const amount = left + (isDropped ? 0 : booked + fixed);
      if (amount !== amountIn(row.pieces)) told.push({ of, amount });
    }
    ends.push(
      ...own.jobs.filter(
        ({ job }) => frees || (job.status === "OPEN" && toMakeOf(job) > 0),
      ),
    );
    /** Pieces that left, and those that are kept for them. */
    const ofJob = ({ job }: OrderJob) =>
      amountIn(job.left) + (frees ? 0 : amountIn(job.here));
    const ofStock = (all: readonly OrderStock[]) =>
      sum(all.map((one) => one.left + (frees ? 0 : one.here + one.fixed)));
    const byDay = new Map<string | null, number>();
    for (const one of own.jobs)
      if (one.row.send === undefined) {
        const day = one.row.deliveryOn ?? null;
        byDay.set(day, (byDay.get(day) ?? 0) + ofJob(one));
      }
    let sent = 0;
    for (const send of allSends) {
      if (send.line !== no || send.state === "TAKEN_BACK") continue;
      // The Planner has not said yes: what is here of it waits as before.
      const amount =
        send.state === "ASKED"
          ? 0
          : Math.min(
              amountOf(send.quantity),
              sum(
                own.jobs.filter(({ row }) => row.send === send.no).map(ofJob),
              ) + ofStock(own.stock.filter(({ row }) => row.send === send.no)),
            );
      sent += amount;
      if (amount < amountOf(send.quantity)) sends.push({ send, amount });
    }
    const left = leftOf(
      amountOf(draft.quantity),
      draft.deliveries.map((one) => ({
        no: one.no,
        amount: amountOf(one.quantity),
        fromStock: one.fromStock && amountOf(one.fromStock),
        on: deliveries.find(({ no: own_ }) => own_ === one.no)?.on,
        one,
      })),
      byDay,
      new Map(
        draft.deliveries.map((one) => [
          one.no,
          ofStock(own.stock.filter(({ row }) => row.delivery === one.no)),
        ]),
      ),
      sent,
    );
    if (left.amount === 0) stays.delete(no);
    else {
      const kept = {
        ...draft,
        quantity: quantityOf(left.amount),
        deliveries: left.deliveries.map(({ of, amount, fromStock }) => ({
          ...of.one,
          quantity: quantityOf(amount),
          fromStock: fromStock > 0 ? quantityOf(fromStock) : undefined,
        })),
      };
      const problem = await stockAmountProblem(
        ctx,
        productOf(line),
        kept,
        `${field}.`,
      );
      if (problem) return problem;
      stays.set(no, kept);
    }
  }
  const pallets =
    sum(freeing.map(({ job }) => job.palletsHere)) +
    sum(drops.map((one) => one.pallets));
  /** Together, made for them or booked: with less to end there are more. */
  const most = Math.floor(
    (MOST_READS -
      READS.rest -
      READS.job * ends.length -
      READS.send * sends.length -
      READS.shipment * drops.length) /
      READS.pallet,
  );
  if (pallets > most)
    return notFree("TOO_MANY_PALLETS", { wanted: pallets, left: most });
  const plan = await planFreeing(
    ctx,
    freeing.map(({ job }) => job),
  );
  if ("written" in plan) return notFree(plan.error.code);
  for (const { row, shipment } of drops) {
    const can = await planShipment(ctx, {
      today: null,
      warehouseId: row.warehouseId,
      shipmentId: shipment._id,
      productId: row.productId,
      pieces: 0,
    });
    if ("written" in can) return notFree(can.error.code);
  }
  const warehouses = new Map<Id<"warehouses">, Id<"finishedGoodsPallets">[]>();
  for (const palletId of plan.palletIds) {
    const { warehouseId } = await ctx.tenantDb.getX<
      Doc<"finishedGoodsPallets">
    >("finishedGoodsPallets", palletId);
    warehouses.set(warehouseId, [
      ...(warehouses.get(warehouseId) ?? []),
      palletId,
    ]);
  }
  return ok({
    drafts: [...stays.values()],
    days: new Map(deliveries.map(({ no, on }) => [no, on])),
    ends,
    frees: warehouses,
    drops,
    told,
    sends,
    freed,
  });
}
const notFree = (reason: string, numbers?: OrderRefusal["numbers"]) =>
  fail<OrderRefusal>({
    code: "BOXES_NOT_FREE",
    reason,
    ...(numbers ? { numbers } : {}),
  });

/** Off the whole for items of this much, counted from what was agreed first. */
function wholeOf(
  { discount, discountWas, money }: OrderContent["sums"],
  subtotalSatang: number,
): {
  readonly discount: WholeDiscount | undefined;
  readonly discountWas?: OrderContent["sums"]["discountWas"];
} {
  const was =
    discountWas ??
    (discount?.kind === "AMOUNT"
      ? { satang: discount.value, subtotalSatang: money.subtotalSatang }
      : undefined);
  if (was === undefined || was.subtotalSatang === 0) return { discount };
  const value = partOf(was.satang, subtotalSatang, was.subtotalSatang);
  return {
    discount: value > 0 ? { kind: "AMOUNT", value } : undefined,
    discountWas: was,
  };
}

/**
 * The agreed version with these items. They pay for one what was agreed, so a
 * discount in baht gets smaller: on an item with its number, and on the whole
 * by what is left of the sums of the items. Nothing of it is asked.
 */
function smaller(
  { drafts: agreed, prices, lines, sums }: OrderContent,
  drafts: readonly OrderDraft[],
  days: ReadonlyMap<number, string | undefined>,
): Judged {
  const made = new Map(
    drafts.map(({ no }) => {
      const row = prices.find(({ line }) => line === no);
      const was = agreed.find((one) => one.no === no)!;
      return [
        no,
        row?.price
          ? {
              ...madeFor(was.quantity, { ...row, price: row.price }),
              here: false,
            }
          : null,
      ];
    }),
  );
  const priceOf = new Map(
    drafts.map(({ no, quantity }) => {
      const was = made.get(no);
      return [no, was ? priceAt(was, amountOf(quantity)) : null];
    }),
  );
  const workOut = (discount?: WholeDiscount) => {
    const worked = quotationMoney(
      drafts.map(({ no, quantity }) => pricedLine(quantity, priceOf.get(no))),
      {
        discount,
        depositBps: sums.depositBps ?? sums.terms.depositBps,
        limitBps: 0,
      },
    );
    if (worked === null) throw new Error("A smaller order became too large");
    return worked;
  };
  const { discount, discountWas } = wholeOf(
    sums,
    workOut().money.subtotalSatang,
  );
  return {
    drafts,
    sums: { ...sums, discountWas },
    asksDays: false,
    compared: {
      questions: [],
      open: [],
      prices: priceOf,
      made,
      makes: new Map(
        drafts.map(({ no }) => [
          no,
          lines.find((line) => line.no === no)?.make ?? null,
        ]),
      ),
      days,
      discount,
      depositBps: sums.depositBps,
    },
    money: withoutLines(workOut(discount).money),
    // Those of the agreed version stay as they were answered.
    rows: [],
    given: new Map(),
  };
}

/**
 * What the order comes to when the rest of these items is closed like this,
 * to show before the last tap: the same sums that `closeRest` saves. `null`
 * when it would refuse, as when more was made since.
 */
export const moneyAfter = queryWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: { table: "salesOrders" },
  args: { orderId: v.string(), lines: v.array(closing) },
  returns: v.union(v.null(), v.object(moneyFields)),
  handler: async (ctx, args) => {
    const order = await loadOrder(ctx, args.orderId);
    // Nothing of it is closed while somebody changes it.
    if (order?.status !== "RUNNING" || order.change || !order.versionId)
      return null;
    const [content, parts, sends] = await Promise.all([
      readOrderContent(ctx, order.versionId),
      workNow(ctx, order._id),
      readSends(ctx, order._id),
    ]);
    const plan = await planRest(ctx, content, parts, sends, args.lines);
    return plan.ok
      ? smaller(content, plan.value.drafts, plan.value.days).money
      : null;
  },
});

/**
 * Close the rest of these items; all of them for the whole order. It is one
 * change: the jobs, the boxes and the new version, or nothing. When nothing is
 * left to come the order is closed too.
 */
export const closeRest = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: {
    ...orderArgs,
    lines: v.array(closing),
    /** How they get the version with the smaller numbers. */
    way: sentWay,
  },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "closeRest", args, fields: ["lines", "version"] },
      async ({ order, version, ...change }) => {
        const content = await readOrderContent(ctx, version._id);
        const parts = await workNow(ctx, order._id);
        const plan = await planRest(
          ctx,
          content,
          parts,
          await readSends(ctx, order._id),
          args.lines,
        );
        if (!plan.ok) return plan;
        const { drafts, days, ends, frees, drops, told, sends, freed } =
          plan.value;
        const { lines } = content;
        const amounts = new Map(
          drafts.map(({ no, quantity }) => [no, amountOf(quantity)]),
        );
        const isSmaller = lines.some(
          ({ no, quantity }) => amounts.get(no) !== amountOf(quantity),
        );
        // Nothing says when an item without a job is done, but this does, when
        // no other item has anything left to come.
        const onlyWords =
          args.lines.length === lines.length &&
          lines.every(
            (line) =>
              !amounts.has(line.no) || !isTracked(line, ofLine(parts, line.no)),
          );
        if (!isSmaller && ends.length + drops.length === 0 && !onlyWords)
          return refuse("NOTHING_LEFT");

        for (const [warehouseId, palletIds] of frees)
          await checked(freePallets(ctx, warehouseId, palletIds));
        for (const { row, job } of ends)
          await endJob(ctx, {
            row,
            job: await ctx.tenantDb.getX<Job>("stockPackJobs", job._id),
          });
        for (const { row: booked, shipment } of drops)
          await dropShipment(ctx, booked.warehouseId, shipment._id);
        for (const { of, amount } of told)
          await toldPieces(ctx, of.row, piecesOf(amount));
        for (const { send, amount } of sends) await endSend(ctx, send, amount);

        // Nothing of it stays: then there is no paper with nothing on it.
        const isEmpty = drafts.length === 0;
        const next =
          isSmaller && !isEmpty
            ? await newVersion(ctx, order._id, change)
            : null;
        const { row } = next
          ? await writeOrder(ctx, {
              order,
              versionId: next.versionId,
              before: null,
              judged: smaller(content, drafts, days),
              change,
            })
          : { row: {} };
        if (next)
          await confirmVersion(ctx, order, next.versionId, change, {
            way: args.way,
            pays: version.pays,
          });
        const now = { ...order, ...next };
        await change.log(
          now,
          "REST_CLOSED",
          defined({
            way: next ? args.way : undefined,
            jobs:
              ends.length > 0 ? ends.map(({ job }) => job.number) : undefined,
            pieces: freed > 0 ? piecesOf(freed) : undefined,
          }),
        );
        const over = isEmpty || onlyWords;
        if (over) await change.log(now, "CLOSED");
        if (over) await endKept(ctx, order._id);
        const settled = over
          ? { row: { open: [], onlyWaits: undefined }, waitsFor: [] }
          : await settle(ctx, now, change);
        const done = await saveOrder(
          ctx,
          order,
          change,
          {
            ...row,
            ...settled.row,
            ...next,
            ...(over
              ? {
                  status: "CLOSED" as const,
                  closed: {
                    because: "REST_CLOSED" as const,
                    at: change.now,
                    ...(isEmpty ? { empty: true as const } : {}),
                  },
                }
              : {}),
          },
          { waitsFor: settled.waitsFor },
        );
        // What stays of it may all have left already.
        return ok(over ? done : await doneOrClosed(ctx, done, change));
      },
    ),
});
