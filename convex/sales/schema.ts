import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import { salesOrderTables } from "./ordersSchema";
import {
  answerFields,
  costFields,
  eventKind,
  lineDiscount,
  lineFields,
  moneyFields,
  paperFields,
  profitFields,
  quantityFields,
  quotationStatus,
  requestFields,
  saidBy,
  sentWay,
  step,
  termsFields,
  waitsFor,
  wholeDiscount,
} from "./validators";

const quotation = { quotationId: v.id("salesQuotations") };
const version = { ...quotation, versionId: v.id("salesQuotationVersions") };
const by = { byUserId: v.id("users"), at: v.number() };
const tries = v.object({ windowStart: v.number(), count: v.number() });

/**
 * Quotations. A cost and a profit are never on a row that also has a price or
 * that Customer contact reads: they are `salesLineCosts`, `salesCostNotes`
 * and `salesQuotationProfits`, and only `convex/sales/content.ts` opens those.
 */
export const salesTables = {
  ...salesOrderTables,
  /** One quotation: the request, whose turn it is, and the customer's answer. */
  salesQuotations: defineTable(
    tenantFields({
      number: v.string(),
      customerId: v.id("customers"),
      status: quotationStatus,
      /** From the status (`model/sales/quotations.ts`), for the list. */
      waitsFor,
      waitsSince: v.number(),
      /**
       * `waitsSince` for people who are not told of a low price, while the two
       * differ (`shownStatus`).
       */
      shownSince: v.optional(v.number()),
      open: v.boolean(),
      /** Counts every save: a save names the one it started from. */
      revision: v.number(),
      /** The version people work on or sent last. */
      versionId: v.optional(v.id("salesQuotationVersions")),
      versionNo: v.number(),
      request: v.object(requestFields),
      /** What the step before is asked, until it is answered. */
      question: v.optional(v.object({ from: step, text: v.string(), ...by })),
      /** Opens it for the Cost maker. */
      costAsked: v.boolean(),
      /** The number of the quotation whose cost was used again. */
      costFrom: v.optional(v.string()),
      contactUserId: v.id("users"),
      costUserId: v.optional(v.id("users")),
      priceUserId: v.optional(v.id("users")),
      /** How the version went out; the same way twice does nothing. */
      sentWays: v.array(sentWay),
      /** The last answer, kept while a change is worked on. */
      answer: v.optional(
        v.object({ ...answerFields, versionNo: v.number(), ...saidBy }),
      ),
      /** What sending took out of `answer`, for taking that sending back. */
      answerBefore: v.optional(
        v.object({ ...answerFields, versionNo: v.number(), ...saidBy }),
      ),
      /** The customer's order that was made from it. */
      orderId: v.optional(v.id("salesOrders")),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      /** Missing: the customer, by the link. */
      updatedByUserId: v.optional(v.id("users")),
      /** Whom others are told instead, when the last save was a yes or a no. */
      shownByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_number", byOrg("number"))
    .index("by_orgId_waitsFor_waitsSince", byOrg("waitsFor", "waitsSince"))
    .index("by_orgId_open_updatedAt", byOrg("open", "updatedAt"))
    .index("by_orgId_customerId_updatedAt", byOrg("customerId", "updatedAt")),

  /**
   * One version of the paper. After `sentAt` no function writes the row, its
   * lines or its costs again: a change copies them to the next version.
   */
  salesQuotationVersions: defineTable(
    tenantFields({
      ...quotation,
      no: v.number(),
      discount: v.optional(wholeDiscount),
      terms: v.object(termsFields),
      note: v.optional(v.string()),
      money: v.object(moneyFields),
      /**
       * The Price setter took a line of the Cost maker away, until the next
       * cost is saved (`replacesCost`). Only for who may see profit.
       */
      costLineTaken: v.optional(v.literal(true)),
      readyAt: v.optional(v.number()),
      /** Who made the price that is ready. Missing in old rows. */
      readyBy: v.optional(v.id("users")),
      /**
       * The `sentAt` of an earlier sending that was taken back, so the next
       * sending of this version always gets a newer `sentAt`.
       */
      sentBefore: v.optional(v.number()),
      sentAt: v.optional(v.number()),
      paper: v.optional(v.object(paperFields)),
      createdAt: v.number(),
    }),
  ).index("by_orgId_quotationId_no", byOrg("quotationId", "no")),

  salesQuotationLines: defineTable(
    tenantFields({
      ...version,
      position: v.number(),
      ...lineFields,
      quantities: v.array(
        v.object({ ...quantityFields, eachSatang: v.optional(v.number()) }),
      ),
      /** The quantity that counts in the total. */
      chosen: v.number(),
      discount: v.optional(lineDiscount),
      /** Whose line it is: a cost save leaves the Price setter's lines. */
      addedBy: v.union(v.literal("COST"), v.literal("PRICE")),
    }),
  ).index("by_orgId_versionId_position", byOrg("versionId", "position")),

  /**
   * What a line costs, typed for now. The box calculator puts its sizes and
   * rates in a table of its own and writes its result here.
   */
  salesLineCosts: defineTable(
    tenantFields({
      ...version,
      lineId: v.id("salesQuotationLines"),
      ...costFields,
      ...by,
    }),
  )
    .index("by_orgId_versionId", byOrg("versionId"))
    .index("by_orgId_lineId", byOrg("lineId")),

  /**
   * What the Cost maker tells the Price setter with the cost of a version. It
   * may name a cost, so it is read by who may see one (`readCosts`).
   */
  salesCostNotes: defineTable(
    tenantFields({ ...version, text: v.string(), ...by }),
  ).index("by_orgId_versionId", byOrg("versionId")),

  /** The profit of one version, worked out on every save. */
  salesQuotationProfits: defineTable(
    tenantFields({
      ...version,
      ...profitFields,
      /** Ready although under the limit (`convex/sales/lowPrice.ts`). */
      allowed: v.optional(v.object(by)),
    }),
  ).index("by_orgId_versionId", byOrg("versionId")),

  /**
   * A price under the limit that a Price approver was asked about. Only read
   * for who may see profit: the words may name it. Without `answer` it waits,
   * or the Price setter or the Cost maker took it back.
   */
  salesLowPriceAsks: defineTable(
    tenantFields({
      ...version,
      /** Hash of every price, cost and discount: the yes is for these. */
      priceKey: v.string(),
      reason: v.string(),
      ...by,
      answer: v.optional(
        v.object({ yes: v.boolean(), words: v.optional(v.string()), ...by }),
      ),
    }),
  )
    .index("by_orgId_versionId_at", byOrg("versionId", "at"))
    .index(
      "by_orgId_versionId_priceKey_at",
      byOrg("versionId", "priceKey", "at"),
    ),

  /**
   * The customer's links to a quotation, at most one of them open. One link has
   * many codes. They are nowhere: `salesLinkRoutes` finds the row by their hash.
   */
  salesQuotationLinks: defineTable(
    tenantFields({
      ...quotation,
      no: v.number(),
      open: v.boolean(),
      /** How many codes were made for it (`LINK_LIMITS.codes`). */
      codes: v.number(),
      /** Who made the first one. */
      ...by,
      /** The newest version somebody opened by it, and when they first did. */
      opened: v.optional(v.object({ versionNo: v.number(), at: v.number() })),
      /** Uses in the last window (`usedInWindow`). */
      looks: v.optional(tries),
      answers: v.optional(tries),
    }),
  ).index("by_orgId_quotationId_no", byOrg("quotationId", "no")),

  /** Files of the request and of the cost. The file is a customer document. */
  salesQuotationFiles: defineTable(
    tenantFields({
      ...quotation,
      documentId: v.id("customerDocuments"),
      addedBy: step,
      /** Goes out with the paper. Off until Customer contact turns it on. */
      toCustomer: v.boolean(),
      /** Went out with a version, so it stays. */
      sent: v.boolean(),
      ...by,
    }),
  )
    .index("by_orgId_quotationId", byOrg("quotationId"))
    .index("by_orgId_documentId", byOrg("documentId")),

  /** The history. Who reads the words follows from the kind. */
  salesQuotationEvents: defineTable(
    tenantFields({
      ...quotation,
      versionNo: v.number(),
      kind: eventKind,
      text: v.optional(v.string()),
      way: v.optional(sentWay),
      ...saidBy,
    }),
  ).index("by_orgId_quotationId_at", byOrg("quotationId", "at")),

  /** One row for each organization; none means the defaults. */
  salesSettings: defineTable(
    tenantFields({
      /** A quotation with less profit than this needs a yes. */
      lowPriceBps: v.number(),
      /**
       * Who changed it last, and what it was before all their changes in a
       * row. Missing: it counts for everybody (`limitFor`).
       */
      lowPriceChange: v.optional(
        v.object({ byUserId: v.id("users"), beforeBps: v.number() }),
      ),
      /** Days that kept boxes wait before Customer contact asks about them. */
      remindDays: v.optional(v.number()),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId", byOrg()),
};

/** Without a login nothing says whose quotation it is. */
export const salesGlobalTables = {
  /** Finds a link by the hash of one of its codes, and nothing else. */
  salesLinkRoutes: defineTable({
    codeHash: v.string(),
    ownerOrganizationId: v.id("organizations"),
    linkId: v.id("salesQuotationLinks"),
  }).index("by_codeHash", ["codeHash"]),

  /** Who tried codes that open nothing. Gone when the window ends. */
  salesLinkCallers: defineTable({
    callerHash: v.string(),
    ...tries.fields,
  }).index("by_callerHash", ["callerHash"]),
};
