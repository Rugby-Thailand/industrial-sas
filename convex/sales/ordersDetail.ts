/**
 * One order in full, as `ordersReads.get` answers it: its shape, and the part
 * with the money that is only read for who may see a price. Registers no
 * functions.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { memoizeLookup } from "../lib/tenantContextLookups";
import { type TenantFunctionContext } from "../lib/tenantFunctions";
import { costOfQuantity, quotationMoney } from "../model/sales/money";
import { amountOf, paysEach } from "../model/sales/orders";
import { limitOf, readSettings } from "./content";
import { readMoney, readOrderCosts } from "./ordersContent";
import { readOrderFiles } from "./ordersFiles";
import { type Order, type OrderVersion } from "./ordersShared";
import {
  agreement,
  answerValues,
  choice,
  depositFields,
  knownPrice,
  make,
  orderAction,
  orderCameBy,
  orderStatus,
  orderStep,
  priceFields,
  questionFacts,
  questionKind,
  questionState,
} from "./ordersValidators";
import { paperParties } from "./paper";
import { defined } from "./shared";
import {
  costFields,
  lineFields,
  moneyFields,
  paperFields,
  profitFields,
  quantityFields,
  sentWay,
  termsFields,
  wholeDiscount,
} from "./validators";

export const namesOf = (ctx: TenantFunctionContext) =>
  memoizeLookup(
    async (userId: string) => (await ctx.members.displayName(userId)) ?? "—",
  );

export const customer = v.object({
  customerId: v.id("customers"),
  name: v.string(),
});
export const waits = v.array(v.object({ step: orderStep, count: v.number() }));
/** A running order that is changed: how far the change is, and its version. */
export const changing = v.object({
  status: orderStatus,
  versionNo: v.number(),
});
export const changeOf = ({ change }: Pick<Order, "change">) =>
  change && { status: change.status, versionNo: change.versionNo };

export const stamp = { by: v.string(), at: v.number() };
export const detail = v.object({
  orderId: v.id("salesOrders"),
  number: v.string(),
  /** Of the change, when that is the version that is looked at. */
  status: orderStatus,
  /**
   * The order runs and is changed. Without `versionNo` the answer is about the
   * version it runs by; ask for this one to work on the change.
   */
  change: v.optional(changing),
  /** Why it is over, and since when. */
  closed: v.optional(
    v.object({
      because: v.union(v.literal("ALL_ARRIVED"), v.literal("REST_CLOSED")),
      at: v.number(),
    }),
  ),
  /** Send it back as `expectedRevision`. */
  revision: v.number(),
  /** Send it back as `expectedAnswers` to confirm. */
  answers: v.number(),
  updatedAt: v.number(),
  customer,
  quotation: v.optional(
    v.object({
      quotationId: v.id("salesQuotations"),
      number: v.string(),
      deliveryOn: v.optional(v.string()),
    }),
  ),
  poNumber: v.optional(v.string()),
  cameBy: v.optional(orderCameBy),
  /** The Planner was asked about all days. */
  asksDays: v.boolean(),
  agreement: v.optional(agreement),
  agreedBy: v.optional(v.string()),
  /** The Customer contact of this order. */
  contact: v.string(),
  /** What this person may do with the order now. */
  actions: v.array(orderAction),
  /** Who has something open, as in a row of the list. */
  open: waits,
  /** The newest first. */
  versions: v.array(
    v.object({
      versionNo: v.number(),
      confirmed: v.optional(v.object({ way: sentWay, ...stamp })),
      /** A change that was not made after all. */
      givenUp: v.optional(v.object(stamp)),
    }),
  ),
  /** The version the rest of the answer is about. */
  versionNo: v.number(),
  lines: v.array(
    v.object({
      no: v.number(),
      ...lineFields,
      quantity: v.object(quantityFields),
      /** Missing: no job is made of it, or not yet. */
      make: v.optional(make),
      deliveries: v.array(
        v.object({
          no: v.number(),
          quantity: v.object(quantityFields),
          /** The day they wrote, and the day it has now. */
          wantedOn: v.optional(v.string()),
          on: v.optional(v.string()),
          place: v.optional(v.string()),
        }),
      ),
      /** What no delivery has: the customer says later. */
      later: v.optional(v.object(quantityFields)),
    }),
  ),
  /** Only of the newest version, and only those this person may know of. */
  questions: v.array(
    v.object({
      key: v.string(),
      /** Send it back as `expectedRevision` with the answer. */
      revision: v.number(),
      kind: questionKind,
      /** Whose question it is. */
      step: orderStep,
      line: v.optional(v.number()),
      ...questionFacts,
      state: questionState,
      asked: v.optional(v.object(stamp)),
      answer: v.optional(v.object({ ...answerValues, ...stamp })),
      /** What this person may answer now. */
      choices: v.array(choice),
      mayReopen: v.boolean(),
      /**
       * Their own low price: `ALLOW` is refused, unless nobody else may say
       * yes. Only with `LOW_PRICE`.
       */
      own: v.optional(v.literal(true)),
    }),
  ),
  /** What we send and they wrote otherwise. They have to agree to it. */
  differs: v.object({
    /** Only for who may see a price. */
    prices: v.optional(
      v.array(
        v.object({
          line: v.number(),
          theirSatang: v.number(),
          ourSatang: v.number(),
        }),
      ),
    ),
    days: v.array(
      v.object({
        line: v.number(),
        delivery: v.number(),
        theirs: v.string(),
        ours: v.string(),
      }),
    ),
  }),
  jobs: v.array(
    v.object({
      jobId: v.id("stockPackJobs"),
      warehouseId: v.id("warehouses"),
      number: v.string(),
      line: v.number(),
      pieces: v.number(),
      perPallet: v.number(),
      deliveryOn: v.union(v.string(), v.null()),
      status: v.union(v.literal("OPEN"), v.literal("CLOSED")),
    }),
  ),
  /** Not for the Planner. */
  offer: v.optional(
    v.object({
      /** In the order of `lines`. */
      lines: v.array(
        v.object({
          line: v.number(),
          theirSatang: v.optional(v.number()),
          known: v.optional(knownPrice),
          asksPrice: v.boolean(),
          /** Missing until somebody says a price; it counts as 0. */
          price: v.optional(v.object(priceFields)),
          paysSatang: v.optional(v.number()),
          netSatang: v.number(),
        }),
      ),
      /** What they wrote or said. */
      said: v.optional(v.string()),
      discount: v.optional(wholeDiscount),
      terms: v.object(termsFields),
      money: v.object(moneyFields),
      paper: v.object(paperFields),
      files: v.array(
        v.object({
          documentId: v.id("customerDocuments"),
          title: v.string(),
          mimeType: v.string(),
          size: v.number(),
          ...stamp,
        }),
      ),
    }),
  ),
  /** Only when one was agreed, and not for the Planner. */
  deposit: v.optional(
    v.object({
      dueSatang: v.number(),
      cameSatang: v.number(),
      complete: v.boolean(),
      /** Without all of it the work starts only after an approver's yes. */
      needsYes: v.boolean(),
      /** Somebody asked for that yes, for these two sums. */
      ask: v.optional(
        v.object({
          reason: v.optional(v.string()),
          ...stamp,
          answer: v.optional(
            v.object({
              yes: v.boolean(),
              words: v.optional(v.string()),
              ...stamp,
            }),
          ),
        }),
      ),
      /** What came, as it was written down. */
      came: v.array(
        v.object({
          depositId: v.id("salesOrderDeposits"),
          ...depositFields,
          ...stamp,
          /** By mistake: it does not count. */
          takenBack: v.optional(v.object(stamp)),
        }),
      ),
    }),
  ),
  /** For the Price setter and the Price approver. */
  costs: v.optional(
    v.array(
      v.object({
        line: v.number(),
        eachE4: v.union(v.number(), v.null()),
        extras: costFields.extras,
      }),
    ),
  ),
  profit: v.optional(v.object(profitFields)),
});

/** Prices and sums, for who may see them. */
export async function offerOf(
  ctx: TenantFunctionContext,
  order: Order,
  version: OrderVersion,
  lines: readonly Doc<"salesOrderLines">[],
  profit: boolean,
  nameOf: (userId: string) => Promise<string>,
) {
  const [{ prices, sums }, files, paper, costs, settings] = await Promise.all([
    readMoney(ctx, version._id),
    readOrderFiles(ctx, order._id),
    version.paper ??
      paperParties(ctx, order.customerId).then((parties) => ({
        ...parties,
        files: [],
      })),
    profit ? readOrderCosts(ctx, version._id) : null,
    profit ? readSettings(ctx) : null,
  ]);
  const limitBps = limitOf(settings);
  const priceOf = (no: number) => prices.find(({ line }) => line === no);
  const worked = quotationMoney(
    lines.map(({ no, quantity }) => {
      const price = priceOf(no)?.price;
      const cost = costs?.find(({ line }) => line === no);
      return {
        quantity,
        eachSatang: price?.eachSatang ?? 0,
        discount: price?.discount,
        costSatang: cost ? costOfQuantity(quantity, cost) : null,
      };
    }),
    {
      discount: sums.discount,
      depositBps: sums.terms.depositBps,
      limitBps,
    },
  );
  return {
    prices,
    sums,
    offer: defined({
      lines: lines.map(({ no, quantity }, index) => {
        const {
          theirSatang,
          known,
          asksPrice = false,
          price,
        } = priceOf(no) ?? {};
        return defined({
          line: no,
          theirSatang,
          known,
          asksPrice,
          price,
          paysSatang: price && paysEach(price, amountOf(quantity)),
          netSatang: worked?.money.lines[index]?.netSatang ?? 0,
        });
      }),
      said: sums.said,
      discount: sums.discount,
      terms: {
        ...sums.terms,
        ...(sums.depositBps === undefined
          ? {}
          : { depositBps: sums.depositBps }),
      },
      money: sums.money,
      paper,
      files: await Promise.all(
        files.map(async ({ link, document }) => ({
          documentId: document._id,
          title: document.title,
          mimeType: document.mimeType,
          size: document.size,
          by: await nameOf(link.byUserId),
          at: link.at,
        })),
      ),
    }),
    costs: costs?.map(({ line, eachE4, extras }) => ({ line, eachE4, extras })),
    profit: profit && worked ? { ...worked.profit, limitBps } : undefined,
  };
}
