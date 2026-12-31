import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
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
  sentWay,
  step,
  termsFields,
  waitsFor,
  wholeDiscount,
} from "./validators";

const quotation = { quotationId: v.id("salesQuotations") };
const version = { ...quotation, versionId: v.id("salesQuotationVersions") };
const by = { byUserId: v.id("users"), at: v.number() };

/**
 * Quotations. A cost and a profit are never on a row that also has a price or
 * that Customer contact reads: they are `salesLineCosts` and
 * `salesQuotationProfits`, and only `convex/sales/content.ts` opens those.
 */
export const salesTables = {
  /** One quotation: the request, whose turn it is, and the customer's answer. */
  salesQuotations: defineTable(
    tenantFields({
      number: v.string(),
      customerId: v.id("customers"),
      status: quotationStatus,
      /** From the status (`model/sales/quotations.ts`), for the list. */
      waitsFor,
      waitsSince: v.number(),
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
        v.object({ ...answerFields, versionNo: v.number(), ...by }),
      ),
      /** What sending took out of `answer`, for taking that sending back. */
      answerBefore: v.optional(
        v.object({ ...answerFields, versionNo: v.number(), ...by }),
      ),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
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
      readyAt: v.optional(v.number()),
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

  /** The profit of one version, worked out on every save. */
  salesQuotationProfits: defineTable(
    tenantFields({
      ...version,
      ...profitFields,
      /** Ready although under the limit (`convex/sales/lowPrice.ts`). */
      allowed: v.optional(v.object(by)),
    }),
  ).index("by_orgId_versionId", byOrg("versionId")),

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
      ...by,
    }),
  ).index("by_orgId_quotationId_at", byOrg("quotationId", "at")),

  /** One row for each organization; none means the defaults. */
  salesSettings: defineTable(
    tenantFields({
      /** A quotation with less profit than this needs a yes. */
      lowPriceBps: v.number(),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId", byOrg()),
};
