/**
 * The rest of a running order will not come any more. What was sent stays
 * sent, what is not made is not made, and somebody says of the boxes that are
 * made and here if the customer still gets them or anybody may have them. The
 * order gets a version with the smaller numbers. Nothing is asked for that.
 */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { ok, type Result } from "../model/result";
import { quotationMoney } from "../model/sales/money";
import { closeRest as restOf } from "../model/sales/orderChange";
import { amountOf, piecesOf, quantityOf } from "../model/sales/orders";
import { toMakeOf } from "../model/stock/packJobs";
import { freePallets, planFreeing } from "../stock";
import { newVersion } from "./ordersChangeRows";
import {
  amountIn,
  endJob,
  jobsNow,
  type Job,
  type OrderJob,
} from "./ordersChangeWork";
import { doneOrClosed } from "./ordersClosing";
import {
  readOrderContent,
  writeOrder,
  type Judged,
  type OrderContent,
  type OrderDraft,
} from "./ordersContent";
import {
  changeOrder,
  loadOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  saveOrder,
  type OrderRefusal,
} from "./ordersShared";
import { nameOnPaper, paperParties } from "./paper";
import { defined, refuse, todayOf } from "./shared";
import { sentWay } from "./validators";

/** Made for this customer and still here: for them, or for anybody. */
const made = v.union(v.literal("KEEP"), v.literal("FREE"));
type Chosen = {
  readonly line: number;
  readonly here: number;
  readonly made?: "KEEP" | "FREE";
};

const sumOf = (jobs: readonly OrderJob[], of: (job: Job) => number) =>
  jobs.reduce((sum, { job }) => sum + amountIn(of(job)), 0);
const hereOf = (jobs: readonly OrderJob[]) => sumOf(jobs, ({ here }) => here);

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
        /** Made and here. Send it back as `here`. */
        here: v.number(),
        toMake: v.number(),
        /** No job is made of it, so nothing says how far it is. */
        noJob: v.boolean(),
      }),
    ),
  ),
  handler: async (ctx, args) => {
    const order = await loadOrder(ctx, args.orderId);
    if (order?.status !== "RUNNING" || !order.versionId) return null;
    const [{ lines }, jobs] = await Promise.all([
      readOrderContent(ctx, order.versionId),
      jobsNow(ctx, order._id),
    ]);
    return lines.map(({ no, text, unit, quantity, make }) => {
      const own = jobs.filter(({ row }) => row.line === no);
      return {
        line: no,
        text,
        unit,
        ordered: piecesOf(amountOf(quantity)),
        sent: piecesOf(sumOf(own, ({ left }) => left)),
        here: piecesOf(hereOf(own)),
        toMake: piecesOf(
          sumOf(own, (job) =>
            job.closedBecause === "CANCELLED" ? 0 : toMakeOf(job),
          ),
        ),
        noJob: make === undefined,
      };
    });
  },
});

/** What stays of the items, and which jobs and pallets that is about. */
async function planRest(
  ctx: TenantFunctionContext,
  { drafts, lines, deliveries }: OrderContent,
  jobs: readonly OrderJob[],
  chosen: readonly Chosen[],
): Promise<
  Result<
    {
      readonly drafts: readonly OrderDraft[];
      readonly days: ReadonlyMap<number, string | undefined>;
      readonly ends: readonly OrderJob[];
      readonly frees: ReadonlyMap<
        Id<"warehouses">,
        readonly Id<"finishedGoodsPallets">[]
      >;
      readonly freed: number;
    },
    OrderRefusal
  >
> {
  const stays = new Map(drafts.map((draft) => [draft.no, draft]));
  const ends: OrderJob[] = [];
  const freeing: OrderJob[] = [];
  let freed = 0;
  for (const [index, { line: no, here, made: what }] of chosen.entries()) {
    const field = `lines.${index}`;
    const draft = drafts.find((one) => one.no === no);
    if (!draft || chosen.findIndex(({ line }) => line === no) !== index)
      return refuse("FIELD_INVALID", `${field}.line`);
    const own = jobs.filter(({ row }) => row.line === no);
    const now = hereOf(own);
    // More or fewer were made since: that is another question.
    if (now !== amountIn(here)) return withPacked("MADE_SINCE", field, now);
    if (now > 0 && what === undefined)
      return withPacked("SAY_WHAT_WITH_MADE", `${field}.made`, now);
    for (const { job } of own)
      if (!(await canAccessWarehouse(ctx, job.warehouseId)))
        return refuse("WAREHOUSE_NOT_YOURS", field);
    if (!lines.find((line) => line.no === no)?.make) continue;

    const frees = what === "FREE" && now > 0;
    if (frees) {
      freeing.push(...own);
      freed += now;
    }
    ends.push(...own.filter(({ job }) => frees || toMakeOf(job) > 0));
    const byDay = new Map<string | null, number>();
    for (const { row, job } of own) {
      const day = row.deliveryOn ?? null;
      const amount = amountIn(job.left) + (frees ? 0 : amountIn(job.here));
      byDay.set(day, (byDay.get(day) ?? 0) + amount);
    }
    const on = (delivery: number) =>
      deliveries.find((one) => one.no === delivery)?.on;
    const left = restOf(
      amountOf(draft.quantity),
      draft.deliveries.map((one) => ({
        ...one,
        amount: amountOf(one.quantity),
        on: on(one.no),
      })),
      byDay,
    );
    if (left.amount === 0) stays.delete(no);
    else
      stays.set(no, {
        ...draft,
        quantity: quantityOf(left.amount),
        deliveries: left.deliveries.map(({ amount, on: _on, ...one }) => ({
          ...one,
          quantity: quantityOf(amount),
        })),
      });
  }
  const plan = await planFreeing(
    ctx,
    freeing.map(({ job }) => job),
  );
  if ("written" in plan) {
    const { code } = plan.error;
    return withReason("BOXES_NOT_FREE", code);
  }
  const warehouses = new Map<Id<"warehouses">, Id<"finishedGoodsPallets">[]>();
  for (const palletId of plan.palletIds) {
    const { warehouseId } = await ctx.tenantDb.getX<{
      readonly _id: string;
      readonly orgId: Id<"organizations">;
      readonly warehouseId: Id<"warehouses">;
    }>("finishedGoodsPallets", palletId);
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
    freed,
  });
}
const withReason = (
  code: string,
  reason: string,
): { readonly ok: false; readonly error: OrderRefusal } => ({
  ok: false,
  error: { code, reason },
});
const withPacked = (
  code: string,
  field: string,
  amount: number,
): { readonly ok: false; readonly error: OrderRefusal } => ({
  ok: false,
  error: { code, field, packed: piecesOf(amount) },
});

/** The agreed version with these items: the same prices, and nothing to ask. */
function smaller(
  { prices, lines, sums }: OrderContent,
  drafts: readonly OrderDraft[],
  days: ReadonlyMap<number, string | undefined>,
): Judged {
  const priceOf = (no: number) =>
    prices.find(({ line }) => line === no)?.price ?? null;
  const worked = quotationMoney(
    drafts.map(({ no, quantity }) => ({
      quantity,
      eachSatang: priceOf(no)?.eachSatang ?? 0,
      discount: priceOf(no)?.discount,
      costSatang: null,
    })),
    {
      discount: sums.discount,
      depositBps: sums.depositBps ?? sums.terms.depositBps,
      limitBps: 0,
    },
  );
  if (worked === null) throw new Error("A smaller order became too large");
  const { lines: _lines, ...money } = worked.money;
  return {
    drafts,
    sums,
    asksDays: false,
    compared: {
      questions: [],
      open: [],
      prices: new Map(drafts.map(({ no }) => [no, priceOf(no)])),
      makes: new Map(
        drafts.map(({ no }) => [
          no,
          lines.find((line) => line.no === no)?.make ?? null,
        ]),
      ),
      days,
      discount: sums.discount,
      depositBps: sums.depositBps,
    },
    money,
    // Those of the agreed version stay as they were answered.
    rows: [],
    given: new Map(),
  };
}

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
    lines: v.array(
      v.object({
        line: v.number(),
        /** What `rest` said is made and here. */
        here: v.number(),
        /** Needed when there is something. */
        made: v.optional(made),
      }),
    ),
    /** How they get the version with the smaller numbers. */
    way: sentWay,
  },
  returns: orderOutcome,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "closeRest", args, fields: ["lines", "version"] },
      async ({ order, version, ...change }) => {
        const content = await readOrderContent(ctx, version._id);
        const jobs = await jobsNow(ctx, order._id);
        const plan = await planRest(ctx, content, jobs, args.lines);
        if (!plan.ok) return plan;
        const { drafts, days, ends, frees, freed } = plan.value;
        const { lines } = content;
        const amounts = new Map(
          drafts.map(({ no, quantity }) => [no, amountOf(quantity)]),
        );
        const isSmaller = lines.some(
          ({ no, quantity }) => amounts.get(no) !== amountOf(quantity),
        );
        // Nothing says when an item without a job is done, but this does.
        const onlyWords =
          lines.every(({ make }) => !make) &&
          args.lines.length === lines.length;
        if (!isSmaller && ends.length === 0 && !onlyWords)
          return refuse("NOTHING_LEFT");

        for (const [warehouseId, palletIds] of frees) {
          const done = await freePallets(ctx, warehouseId, palletIds);
          if ("written" in done)
            throw new Error(`Boxes could not be freed: ${done.error.code}`);
        }
        for (const { row, job } of ends)
          await endJob(ctx, {
            row,
            job: await ctx.tenantDb.getX<Job>("stockPackJobs", job._id),
          });

        // Nothing of it stays: then there is no paper with nothing on it.
        const isEmpty = drafts.length === 0;
        const next =
          isSmaller && !isEmpty
            ? await newVersion(ctx, order._id, change)
            : null;
        const { row } = next
          ? await writeOrder(ctx, {
              orderId: order._id,
              versionId: next.versionId,
              before: null,
              judged: smaller(content, drafts, days),
              change,
            })
          : { row: {} };
        if (next) {
          const [parties, sentBy] = await Promise.all([
            paperParties(ctx, order.customerId),
            nameOnPaper(ctx, change.actor),
          ]);
          await ctx.tenantDb.patch("salesOrderVersions", next.versionId, {
            confirmed: {
              way: args.way,
              byUserId: change.actor,
              at: change.now,
            },
            paper: {
              ...parties,
              files: [],
              date: todayOf(ctx, change.now),
              ...(sentBy ? { sentBy } : {}),
            },
          });
        }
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
        const done = await saveOrder(ctx, order, change, {
          ...row,
          ...next,
          ...(over
            ? {
                status: "CLOSED" as const,
                closed: { because: "REST_CLOSED" as const, at: change.now },
              }
            : {}),
        });
        // What stays of it may all have left already.
        return ok(over ? done : await doneOrClosed(ctx, done, change));
      },
    ),
});
