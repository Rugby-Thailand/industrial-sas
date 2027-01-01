/**
 * One quotation in full, as `reads.get` answers it. Registers no functions.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { eventSeen, mayDo, QUOTATION_ACTIONS } from "../model/sales/quotations";
import { defined } from "./common";
import { readCostNote, readCosts, readLines, readProfit } from "./content";
import { readDocuments } from "./fileRows";
import { customer, namesOf, NO_NAME } from "./lists";
import { newestAsk } from "./lowPrice";
import { buildPaper } from "./paper";
import {
  rightsOf,
  seenBy,
  turnOf,
  type Quotation,
  type Version,
} from "./shared";
import {
  answerFields,
  costFields,
  lineDiscount,
  lineFields,
  moneyFields,
  paperFields,
  profitFields,
  quantityFields,
  quotationAction,
  quotationStatus,
  requestFields,
  sentWay,
  step,
  termsFields,
  waitsFor,
  wholeDiscount,
} from "./validators";

const MAX_VERSIONS = 50;

/** A Price approver has no yes for what they asked themselves. */
export const isOwnAsk = (ctx: TenantFunctionContext, quotation: Quotation) =>
  quotation.status === "TO_APPROVE" &&
  quotation.priceUserId === ctx.tenant.actor._id;

export const detail = v.object({
  quotationId: v.id("salesQuotations"),
  number: v.string(),
  status: quotationStatus,
  waitsFor,
  waitsSince: v.number(),
  /** Send it back as `expectedRevision`. */
  revision: v.number(),
  customer,
  request: v.object(requestFields),
  /** What is asked, until it is answered. */
  question: v.optional(
    v.object({ from: step, text: v.string(), by: v.string(), at: v.number() }),
  ),
  /** The customer's order that was made from it. Not for the Cost maker. */
  orderId: v.optional(v.id("salesOrders")),
  /** The quotation whose cost was used again. */
  costFrom: v.optional(v.string()),
  /** Who does each step here, once somebody did. */
  people: v.object({
    contact: v.string(),
    cost: v.optional(v.string()),
    price: v.optional(v.string()),
  }),
  /** What this person may do now. */
  actions: v.array(quotationAction),
  /** The newest first. */
  versions: v.array(
    v.object({ versionNo: v.number(), sentAt: v.optional(v.number()) }),
  ),
  /** The version the rest of the answer is about. */
  versionNo: v.number(),
  lines: v.array(
    v.object({
      lineId: v.id("salesQuotationLines"),
      ...lineFields,
      quantities: v.array(v.object(quantityFields)),
      addedBy: v.union(v.literal("COST"), v.literal("PRICE")),
    }),
  ),
  files: v.array(
    v.object({
      documentId: v.id("customerDocuments"),
      title: v.string(),
      kind: v.string(),
      mimeType: v.string(),
      size: v.number(),
      addedBy: step,
      by: v.string(),
      at: v.number(),
      toCustomer: v.boolean(),
      sent: v.boolean(),
    }),
  ),
  /** Not for the Cost maker; for Customer contact once it is finished. */
  offer: v.optional(
    v.object({
      /** In the order of `lines`. */
      lines: v.array(
        v.object({
          lineId: v.id("salesQuotationLines"),
          chosen: v.number(),
          eachSatang: v.array(v.union(v.number(), v.null())),
          discount: v.optional(lineDiscount),
        }),
      ),
      discount: v.optional(wholeDiscount),
      terms: v.object(termsFields),
      note: v.optional(v.string()),
      money: v.object(moneyFields),
      readyAt: v.optional(v.number()),
      sentAt: v.optional(v.number()),
      sentWays: v.array(sentWay),
      paper: v.object(paperFields),
    }),
  ),
  /** The customer's last answer; not for the Cost maker. */
  answer: v.optional(
    v.object({
      ...answerFields,
      versionNo: v.number(),
      /** Who wrote it down, or the customer when it came by their link. */
      by: v.string(),
      byLink: v.optional(v.literal(true)),
      at: v.number(),
    }),
  ),
  /** For the Cost maker, the Price setter and the Price approver. */
  costs: v.optional(
    v.array(v.object({ lineId: v.id("salesQuotationLines"), ...costFields })),
  ),
  /** The same three: what the Cost maker wrote with it. */
  costNote: v.optional(
    v.object({
      text: v.string(),
      by: v.string(),
      /** Whether the reader wrote it. */
      mine: v.boolean(),
    }),
  ),
  /**
   * For the Price setter and the Price approver: the last time a yes was asked
   * for this version.
   */
  lowPrice: v.optional(
    v.object({
      reason: v.string(),
      by: v.string(),
      at: v.number(),
      /** Missing while it waits, or when it was taken back before one. */
      answer: v.optional(
        v.object({
          yes: v.boolean(),
          words: v.optional(v.string()),
          by: v.string(),
          at: v.number(),
        }),
      ),
    }),
  ),
  /** For the Price setter and the Price approver. */
  profit: v.optional(
    v.object({
      ...profitFields,
      /** Who let it pass under the limit. */
      allowed: v.optional(v.object({ by: v.string(), at: v.number() })),
      /** The Price setter took a line of the Cost maker away (`replacesCost`). */
      costLineTaken: v.optional(v.literal(true)),
    }),
  ),
});

/** `null` when it is not this person's to open, or has no such version. */
export async function readDetail(
  ctx: TenantFunctionContext,
  quotation: Quotation,
  versionNo: number | undefined,
) {
  const { tenantDb } = ctx;
  const [rights, versions] = await Promise.all([
    rightsOf(ctx),
    tenantDb
      .byIndex<Version>("salesQuotationVersions", "by_orgId_quotationId_no", [
        { field: "quotationId", value: quotation._id },
      ])
      .take(MAX_VERSIONS, "desc"),
  ]);
  const newest = versions.find(({ _id }) => _id === quotation.versionId);
  const version =
    versionNo === undefined
      ? newest
      : versions.find(({ no }) => no === versionNo);
  if (newest === undefined || version === undefined) return null;
  const sees = seenBy(rights, quotation, version);
  if (sees === null) return null;

  const nameOf = namesOf(ctx);
  const [
    lines,
    costs,
    costNote,
    profit,
    ask,
    files,
    who,
    contact,
    cost,
    price,
  ] = await Promise.all([
    readLines(ctx, version._id),
    sees.cost ? readCosts(ctx, version._id) : null,
    sees.cost ? readCostNote(ctx, version._id) : null,
    sees.profit ? readProfit(ctx, version._id) : null,
    sees.profit ? newestAsk(ctx, version._id) : undefined,
    readDocuments(ctx, quotation._id),
    tenantDb.get<Doc<"customers">>("customers", quotation.customerId),
    nameOf(quotation.contactUserId),
    quotation.costUserId && nameOf(quotation.costUserId),
    quotation.priceUserId && nameOf(quotation.priceUserId),
  ]);
  const { question, answer } = quotation;
  // A question to the Cost maker may name a cost or a price.
  const asked =
    question &&
    eventSeen(
      question.from === "COST" ? "CONTACT_ASKED" : "COST_MAKER_ASKED",
      rights,
      sees,
    ).words
      ? {
          from: question.from,
          text: question.text,
          by: await nameOf(question.byUserId),
          at: question.at,
        }
      : undefined;
  // An answer may name a price. It is about what was sent, so Customer
  // contact keeps it while the next version is worked on.
  const answered =
    answer && eventSeen("ANSWERED_CHANGE", rights, sees).words
      ? (({ byUserId, ...said }) => ({
          ...said,
          by: byUserId ? nameOf(byUserId) : (who?.name ?? NO_NAME),
        }))(answer)
      : undefined;

  return defined({
    quotationId: quotation._id,
    number: quotation.number,
    ...turnOf(quotation, rights),
    revision: quotation.revision,
    customer: {
      customerId: quotation.customerId,
      name: who?.name ?? NO_NAME,
    },
    request: quotation.request,
    question: asked,
    orderId: sees.price ? quotation.orderId : undefined,
    costFrom: quotation.costFrom,
    people: defined({
      contact,
      cost: cost || undefined,
      price: price || undefined,
    }),
    // An older version is only to look at.
    actions:
      version._id === newest._id
        ? QUOTATION_ACTIONS.filter(
            (action) =>
              mayDo(action, quotation.status, rights) &&
              !(action === "answerLowPrice" && isOwnAsk(ctx, quotation)),
          )
        : [],
    versions: versions.map(({ no, sentAt }) =>
      defined({ versionNo: no, sentAt }),
    ),
    versionNo: version.no,
    lines: lines.map((line) =>
      defined({
        lineId: line._id,
        kind: line.kind,
        productId: line.productId,
        text: line.text,
        unit: line.unit,
        quantities: line.quantities.map(({ units, scale }) => ({
          units,
          scale,
        })),
        addedBy: line.addedBy,
      }),
    ),
    files: await Promise.all(
      files.map(async ({ link, document }) => ({
        documentId: document._id,
        title: document.title,
        kind: document.kind,
        mimeType: document.mimeType,
        size: document.size,
        addedBy: link.addedBy,
        by: await nameOf(link.byUserId),
        at: link.at,
        toCustomer: link.toCustomer,
        sent: link.sent,
      })),
    ),
    offer: sees.price
      ? defined({
          lines: lines.map(({ _id, chosen, quantities, discount }) =>
            defined({
              lineId: _id,
              chosen,
              eachSatang: quantities.map(
                ({ eachSatang }) => eachSatang ?? null,
              ),
              discount,
            }),
          ),
          discount: version.discount,
          terms: version.terms,
          note: version.note,
          money: version.money,
          readyAt: version.readyAt,
          sentAt: version.sentAt,
          // The quotation keeps the ways of the version before until this
          // one goes out.
          sentWays:
            version._id === newest._id && version.sentAt !== undefined
              ? quotation.sentWays
              : [],
          paper: version.paper ?? (await buildPaper(ctx, quotation)),
        })
      : undefined,
    answer: answered && { ...answered, by: await answered.by },
    costs:
      costs === null
        ? undefined
        : lines.flatMap(({ _id }) => {
            const found = costs.get(_id);
            return found
              ? [{ lineId: _id, eachE4: found.eachE4, extras: found.extras }]
              : [];
          }),
    costNote: costNote
      ? {
          text: costNote.text,
          by: await nameOf(costNote.byUserId),
          mine: costNote.byUserId === ctx.tenant.actor._id,
        }
      : undefined,
    lowPrice:
      ask &&
      defined({
        reason: ask.reason,
        by: await nameOf(ask.byUserId),
        at: ask.at,
        answer:
          ask.answer &&
          defined({
            yes: ask.answer.yes,
            words: ask.answer.words,
            by: await nameOf(ask.answer.byUserId),
            at: ask.answer.at,
          }),
      }),
    profit: profit
      ? defined({
          costSatang: profit.costSatang,
          baseSatang: profit.baseSatang,
          profitSatang: profit.profitSatang,
          marginBps: profit.marginBps,
          under: profit.under,
          linesWithoutCost: profit.linesWithoutCost,
          limitBps: profit.limitBps,
          allowed: profit.allowed && {
            by: await nameOf(profit.allowed.byUserId),
            at: profit.allowed.at,
          },
          costLineTaken: version.costLineTaken,
        })
      : undefined,
  });
}
