import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import {
  agreement,
  answerValues,
  depositFields,
  make,
  orderCameBy,
  orderEventKind,
  orderGroup,
  orderStatus,
  orderStep,
  pays,
  priceFields,
  questionFacts,
  questionKind,
  questionState,
  savedKnownPrice,
  summaryItem,
} from "./ordersValidators";
import {
  costFields,
  lineFields,
  moneyFields,
  paperFields,
  quantityFields,
  sentWay,
  termsFields,
  wholeDiscount,
} from "./validators";

const order = { orderId: v.id("salesOrders") };
const version = { ...order, versionId: v.id("salesOrderVersions") };
const by = { byUserId: v.id("users"), at: v.number() };
/** What a change of a running order has of its own while it is worked on. */
const worksOn = {
  /** One of its versions, newer than the one that is agreed. */
  versionId: v.id("salesOrderVersions"),
  versionNo: v.number(),
  status: orderStatus,
  asksDays: v.boolean(),
  items: v.array(summaryItem),
  moreItems: v.number(),
  open: v.array(v.object({ step: orderStep, count: v.number() })),
  asksLowPrice: v.optional(v.boolean()),
  agreement: v.optional(agreement),
  agreedBy: v.optional(v.string()),
  poNumber: v.optional(v.string()),
  poKey: v.optional(v.string()),
  cameBy: v.optional(orderCameBy),
  pays: v.optional(pays),
};

/**
 * The customer's orders. No price is on a row the Planner's reads open: they
 * are in `salesOrderPrices` and `salesOrderSums`, costs in `salesOrderCosts`,
 * and in the questions about money. Lines and deliveries have a number of
 * their own (`no`) that stays the same in every version; jobs, questions and
 * answers go by it.
 */
export const salesOrderTables = {
  salesOrders: defineTable(
    tenantFields({
      number: v.string(),
      customerId: v.id("customers"),
      status: orderStatus,
      /** From the status, for the parts of the list. */
      group: orderGroup,
      /** Counts every save of the order itself: a save names its start. */
      revision: v.number(),
      /**
       * Counts the answers. They have no part in `revision`, so nobody's
       * answer is in the way of somebody else's or of an open page. Only
       * confirming names both.
       */
      answers: v.number(),
      versionId: v.optional(v.id("salesOrderVersions")),
      versionNo: v.number(),
      /** The accepted quotation it was made from, and the day that promised. */
      quotation: v.optional(
        v.object({
          quotationId: v.id("salesQuotations"),
          versionId: v.id("salesQuotationVersions"),
          number: v.string(),
          deliveryOn: v.optional(v.string()),
        }),
      ),
      /** Their own number of the order, and as it is looked up. */
      poNumber: v.optional(v.string()),
      poKey: v.optional(v.string()),
      cameBy: v.optional(orderCameBy),
      /** Customer contact asked the Planner about all days. */
      asksDays: v.boolean(),
      /** The last number a line and a delivery got. No number is given twice. */
      lastLine: v.number(),
      lastDelivery: v.number(),
      /** The same for what was sent of the rest (`salesOrderSends`). */
      lastSend: v.optional(v.number()),
      /** Only when it goes in more than one part. */
      pays: v.optional(pays),
      /**
       * All that has a day left, and the rest is made or not to be made yet:
       * it only waits until the customer needs it.
       */
      onlyWaits: v.optional(v.literal(true)),
      items: v.array(summaryItem),
      moreItems: v.number(),
      /** The open questions, by who has them, for the list. */
      open: v.array(v.object({ step: orderStep, count: v.number() })),
      /**
       * One of the open ones is the yes for a low price. Never given out: who
       * may not see profit reads it as the Price setter's (`openSeen`).
       */
      asksLowPrice: v.optional(v.boolean()),
      agreement: v.optional(agreement),
      agreedBy: v.optional(v.string()),
      /**
       * A running order is changed. The fields above stay as they are agreed,
       * and become these when the change is.
       */
      change: v.optional(v.object(worksOn)),
      /** Why it is over: all arrived by itself, or somebody closed the rest. */
      closed: v.optional(
        v.object({
          because: v.union(v.literal("ALL_ARRIVED"), v.literal("REST_CLOSED")),
          at: v.number(),
          /** Nothing of it was sent. Its last version still has its old sums. */
          empty: v.optional(v.literal(true)),
        }),
      ),
      contactUserId: v.id("users"),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_number", byOrg("number"))
    .index("by_orgId_poKey", byOrg("poKey"))
    .index("by_orgId_group_updatedAt", byOrg("group", "updatedAt"))
    .index("by_orgId_customerId_updatedAt", byOrg("customerId", "updatedAt"))
    .index("by_orgId_customerId_status", byOrg("customerId", "status"))
    .index(
      "by_orgId_group_onlyWaits_updatedAt",
      byOrg("group", "onlyWaits", "updatedAt"),
    ),

  /**
   * What both sides agree. Once it is confirmed no function writes the row,
   * its lines, deliveries, prices or sums again: a change copies them.
   */
  salesOrderVersions: defineTable(
    tenantFields({
      ...order,
      no: v.number(),
      confirmed: v.optional(v.object({ way: sentWay, ...by })),
      /** It was a change, and it was not made after all. */
      givenUp: v.optional(v.object(by)),
      paper: v.optional(v.object(paperFields)),
      /** When they pay, as the paper says it. */
      pays: v.optional(pays),
      createdAt: v.number(),
    }),
  ).index("by_orgId_orderId_no", byOrg("orderId", "no")),

  salesOrderLines: defineTable(
    tenantFields({
      ...version,
      no: v.number(),
      position: v.number(),
      ...lineFields,
      quantity: v.object(quantityFields),
      /** Missing: it is a text line, not known yet, or needs no job. */
      make: v.optional(make),
      /** What waits is only made when the customer needs it. */
      whenNeeded: v.optional(v.literal(true)),
    }),
  ).index("by_orgId_versionId_position", byOrg("versionId", "position")),

  /**
   * Pieces that go together. What no delivery has, and one without a day,
   * waits until the customer needs it.
   */
  salesOrderDeliveries: defineTable(
    tenantFields({
      ...version,
      line: v.number(),
      no: v.number(),
      quantity: v.object(quantityFields),
      /** The day the customer wrote. */
      wantedOn: v.optional(v.string()),
      /** The day it has now, after the answers. */
      on: v.optional(v.string()),
      place: v.optional(v.string()),
      /** One of the customer's places. `place` is how it was called then. */
      siteId: v.optional(v.id("customerSites")),
      /** So many come from stock that is here; the rest is made. */
      fromStock: v.optional(v.object(quantityFields)),
    }),
  ).index("by_orgId_versionId_no", byOrg("versionId", "no")),

  /** Not for the Planner. */
  salesOrderPrices: defineTable(
    tenantFields({
      ...version,
      line: v.number(),
      /** What the customer wrote. */
      theirSatang: v.optional(v.number()),
      known: v.optional(savedKnownPrice),
      asksPrice: v.boolean(),
      /** The price now, after the answers; missing until somebody says one. */
      price: v.optional(v.object(priceFields)),
      /** Who made that price, and for how many. Missing in old rows. */
      by: v.optional(v.id("users")),
      madeFor: v.optional(v.object(quantityFields)),
    }),
  ).index("by_orgId_versionId", byOrg("versionId")),

  /** The sums of a version, its conditions and their words. Not for the Planner. */
  salesOrderSums: defineTable(
    tenantFields({
      ...version,
      /** What they wrote or said, in their own words. */
      said: v.optional(v.string()),
      /** Off the whole quotation, with the numbers it was given for. */
      quoted: v.optional(
        v.object({
          discount: wholeDiscount,
          lines: v.array(
            v.object({ item: v.array(v.string()), amount: v.number() }),
          ),
        }),
      ),
      discount: v.optional(wholeDiscount),
      /**
       * Some of the rest was closed: `discount` is the part of this amount
       * that is left, and the items were this much after their own discounts.
       */
      discountWas: v.optional(
        v.object({ satang: v.number(), subtotalSatang: v.number() }),
      ),
      terms: v.object(termsFields),
      /** Asked over the credit limit. It counts instead of the one in `terms`. */
      depositBps: v.optional(v.number()),
      money: v.object(moneyFields),
    }),
  ).index("by_orgId_versionId", byOrg("versionId")),

  /** What a line costs, taken with its price. Only for who sees profit. */
  salesOrderCosts: defineTable(
    tenantFields({
      ...version,
      line: v.number(),
      eachE4: v.union(v.number(), v.null()),
      extras: costFields.extras,
    }),
  ).index("by_orgId_versionId", byOrg("versionId")),

  /**
   * One row for each thing that differs. Each has a revision of its own. While
   * a running order is changed, those of the agreed version have a key that
   * starts with `old:` (`ordersChangeRows.ts`).
   */
  salesOrderQuestions: defineTable(
    tenantFields({
      ...order,
      key: v.string(),
      kind: questionKind,
      line: v.optional(v.number()),
      basis: v.string(),
      ...questionFacts,
      state: questionState,
      asked: v.optional(v.object(by)),
      answer: v.optional(v.object({ ...answerValues, ...by })),
      revision: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_orderId_key", byOrg("orderId", "key")),

  /** The steps an order waits for now: more than one at the same time. */
  salesOrderWaits: defineTable(
    tenantFields({ ...order, step: orderStep, since: v.number() }),
  )
    .index("by_orgId_step_since", byOrg("step", "since"))
    .index("by_orgId_orderId", byOrg("orderId")),

  /**
   * The jobs an order made, one for each item with its own day. `deliveryOn`
   * is what the order last told the job; somebody may have changed it since.
   * Those of a line without `deliveryOn` and `send` keep what waits.
   */
  salesOrderJobs: defineTable(
    tenantFields({
      ...order,
      line: v.number(),
      deliveryOn: v.optional(v.string()),
      /** It is of this one of `salesOrderSends`. */
      send: v.optional(v.number()),
      jobId: v.id("stockPackJobs"),
      warehouseId: v.id("warehouses"),
      /** A change of the order ended it. It has no part in the order now. */
      over: v.optional(v.literal(true)),
      at: v.number(),
    }),
  )
    .index("by_orgId_orderId", byOrg("orderId"))
    .index("by_orgId_jobId", byOrg("jobId")),

  /** What an order gets from stock: planned shipments with their pallets. */
  salesOrderShipments: defineTable(
    tenantFields({
      ...order,
      line: v.number(),
      /** The delivery it is for, or the one of `salesOrderSends`. */
      delivery: v.optional(v.number()),
      send: v.optional(v.number()),
      productId: v.id("finishedGoodsProducts"),
      /** Pieces that were booked. Fewer in it now are missing. */
      pieces: v.number(),
      shipmentId: v.id("stockShipments"),
      warehouseId: v.id("warehouses"),
      at: v.number(),
    }),
  )
    .index("by_orgId_orderId", byOrg("orderId"))
    .index("by_orgId_shipmentId", byOrg("shipmentId")),

  /** Some of what waited, on a day that came later. No new version. */
  salesOrderSends: defineTable(
    tenantFields({
      ...order,
      no: v.number(),
      line: v.number(),
      quantity: v.object(quantityFields),
      /** The day that was asked for, and the day it has. */
      wantedOn: v.string(),
      on: v.string(),
      place: v.optional(v.string()),
      siteId: v.optional(v.id("customerSites")),
      state: v.union(
        /** With the Planner. */
        v.literal("ASKED"),
        v.literal("GOES"),
        /** It waits again. */
        v.literal("TAKEN_BACK"),
      ),
      ...by,
    }),
  ).index("by_orgId_orderId_no", byOrg("orderId", "no")),

  /**
   * Boxes of a line that are ready here and wait. The row is there as long as
   * they are, and says when Customer contact is told to ask.
   */
  salesOrderKept: defineTable(
    tenantFields({
      ...order,
      line: v.number(),
      since: v.number(),
      remindAt: v.number(),
      /** Somebody chose this day. */
      until: v.optional(v.string()),
      /** The time came, and nobody has answered it yet. */
      due: v.boolean(),
    }),
  ).index("by_orgId_orderId_line", byOrg("orderId", "line")),

  /** Their order as a photo or file. It shows prices. Not for the Planner. */
  salesOrderFiles: defineTable(
    tenantFields({ ...order, documentId: v.id("customerDocuments"), ...by }),
  )
    .index("by_orgId_orderId", byOrg("orderId"))
    .index("by_orgId_documentId", byOrg("documentId")),

  /** What came of the deposit. Not for the Planner. */
  salesOrderDeposits: defineTable(
    tenantFields({
      ...order,
      ...depositFields,
      ...by,
      /** Written down by mistake: it does not count. */
      takenBack: v.optional(v.object(by)),
    }),
  ).index("by_orgId_orderId_at", byOrg("orderId", "at")),

  /**
   * Somebody asked if the work may start with less than the deposit. It is for
   * this version and these two sums only. Not for the Planner.
   */
  salesOrderDepositAsks: defineTable(
    tenantFields({
      ...version,
      dueSatang: v.number(),
      cameSatang: v.number(),
      reason: v.optional(v.string()),
      ...by,
      answer: v.optional(
        v.object({ yes: v.boolean(), words: v.optional(v.string()), ...by }),
      ),
    }),
  ).index("by_orgId_orderId_at", byOrg("orderId", "at")),

  /**
   * How much a customer may owe. The newest row counts and the others are its
   * history; without `limitSatang` there is none any more. Not for the Planner.
   */
  salesCreditLimits: defineTable(
    tenantFields({
      customerId: v.id("customers"),
      /** 1 for the first, one more for each change. */
      no: v.number(),
      limitSatang: v.optional(v.number()),
      ...by,
    }),
  ).index("by_orgId_customerId_no", byOrg("customerId", "no")),

  /** The history. Who reads a line follows from its kind and its question. */
  salesOrderEvents: defineTable(
    tenantFields({
      ...order,
      versionNo: v.number(),
      kind: orderEventKind,
      question: v.optional(questionKind),
      /** The item it was about, or the step that was asked. */
      item: v.optional(v.string()),
      step: v.optional(orderStep),
      answer: v.optional(v.object(answerValues)),
      ...questionFacts,
      jobs: v.optional(v.array(v.string())),
      /** From stock, or made boxes that were freed for others. */
      pieces: v.optional(v.number()),
      /** Kept until this day. */
      until: v.optional(v.string()),
      way: v.optional(sentWay),
      deposit: v.optional(v.object(depositFields)),
      text: v.optional(v.string()),
      ...by,
      /** The customer did it in LINE, and not the user it is kept with. */
      byCustomer: v.optional(v.literal(true)),
    }),
  ).index("by_orgId_orderId_at", byOrg("orderId", "at")),
};
