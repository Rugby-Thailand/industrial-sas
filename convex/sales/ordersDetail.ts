/**
 * One order in full, as `ordersReads.get` answers it. The part with the money,
 * which is only read for who may see a price, is in `ordersOffer.ts`.
 * Registers no functions.
 */
import { v } from "convex/values";

import { memoizeLookup } from "../lib/tenantContextLookups";
import { openSeen, type SeesOrder } from "../model/sales/orders";
import { type TenantFunctionContext } from "../lib/tenantFunctions";
import type { Order } from "./ordersShared";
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
  pays,
  priceFields,
  questionFacts,
  questionKind,
  questionState,
} from "./ordersValidators";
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
  /** Its own open questions. Empty in `CHECK`: it can be confirmed. */
  open: waits,
});
export const changeOf = (
  { change }: Pick<Order, "change">,
  sees: SeesOrder | null,
) =>
  change && {
    status: change.status,
    versionNo: change.versionNo,
    open: openSeen(change, sees),
  };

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
      /** Nothing of it was sent. Its last version still has its old sums. */
      empty: v.optional(v.literal(true)),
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
          siteId: v.optional(v.id("customerSites")),
          /** So many come from stock; the rest is made. */
          fromStock: v.optional(v.object(quantityFields)),
        }),
      ),
      /** What has no day is only made when the customer needs it. */
      whenNeeded: v.optional(v.literal(true)),
      /** What no delivery has: the customer says later. */
      later: v.optional(v.object(quantityFields)),
    }),
  ),
  /**
   * Only of the newest version, and only those this person may know of. One
   * about a later delivery (`SEND`) is with the version the order runs by.
   */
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
      /** It is of a delivery that came later, see `ordersFollow.get`. */
      send: v.optional(v.number()),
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
      /** When they pay. Missing: it goes in one part, or is not confirmed. */
      pays: v.optional(pays),
      /** To confirm an order in more than one part: what they had last time. */
      paysSuggested: v.optional(pays),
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
      /** The deposit does not stop the work: it came, or it may start anyway. */
      mayStart: v.boolean(),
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
  /**
   * In `CHECK` and `SENT`: confirmed or agreed as it is now, the work waits
   * for a deposit first. Not for the Planner.
   */
  depositFirst: v.optional(v.literal(true)),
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
