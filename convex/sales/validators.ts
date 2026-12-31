/** Stored shapes the tables, the arguments and the answers of Sales share. */
import { v } from "convex/values";

import {
  EVENT_KINDS,
  QUOTATION_ACTIONS,
  QUOTATION_STATUSES,
  STEPS,
  WAITS_FOR,
} from "../model/sales/quotations";

const literals = <const T extends string>(values: readonly T[]) =>
  v.union(...values.map((value) => v.literal(value)));

export const step = literals(STEPS);
export const quotationStatus = literals(QUOTATION_STATUSES);
export const waitsFor = literals(WAITS_FOR);
export const quotationAction = literals(QUOTATION_ACTIONS);
export const eventKind = literals(EVENT_KINDS);

/** How the request came in. */
export const cameBy = literals(["LINE", "EMAIL", "PHONE", "PAPER", "OTHER"]);
export const sentWay = literals(["LINE", "EMAIL", "PRINT"]);
export type SentWay = typeof sentWay.type;

/** What the customer asks for, in the words of who wrote it down. */
export const requestFields = {
  what: v.string(),
  /** As they said it, such as "8,000, 12,000 or 20,000". */
  quantities: v.optional(v.string()),
  /** The price each they hope for. The Cost maker may see this one. */
  hopedSatang: v.optional(v.number()),
  neededOn: v.optional(v.string()),
  conditions: v.optional(v.string()),
  cameBy: v.optional(cameBy),
};

const percent = v.object({ kind: v.literal("PERCENT"), value: v.number() });
const amount = v.object({ kind: v.literal("AMOUNT"), value: v.number() });
/** Hundredths of a percent, or satang. */
export const wholeDiscount = v.union(percent, amount);
/** Or what the customer pays for one, in satang. */
export const lineDiscount = v.union(
  percent,
  amount,
  v.object({ kind: v.literal("EACH"), value: v.number() }),
);

/** `units` = the quantity × 10^`scale`. */
export const quantityFields = { units: v.number(), scale: v.number() };

/**
 * A product is something the factory makes, a text line is anything else:
 * delivery, a sample, artwork. Both print their `text`.
 */
export const lineFields = {
  kind: v.union(v.literal("PRODUCT"), v.literal("TEXT")),
  /** One of the customer's products, when it is already in the app. */
  productId: v.optional(v.id("finishedGoodsProducts")),
  text: v.string(),
  unit: v.string(),
};

export const extraCost = v.object({
  name: v.string(),
  /** Ten-thousandths of a baht. */
  amountE4: v.number(),
  per: v.union(v.literal("ONCE"), v.literal("EACH")),
});
export const costFields = {
  /** Ten-thousandths of a baht for one, by the line's quantities. */
  eachE4: v.array(v.union(v.number(), v.null())),
  extras: v.array(extraCost),
};

/** What the paper promises besides the price. */
export const termsFields = {
  /** 0 is paid at once. */
  paymentDays: v.number(),
  depositBps: v.optional(v.number()),
  /** Less for paying within `earlyDays`; printed, not in the total. */
  earlyBps: v.optional(v.number()),
  earlyDays: v.optional(v.number()),
  /** How much more or fewer pieces may arrive. */
  toleranceBps: v.optional(v.number()),
  /** The last day of the price; needed before it can be ready. */
  validUntil: v.optional(v.string()),
  deliveryOn: v.optional(v.string()),
};

export const moneyFields = {
  goodsSatang: v.number(),
  subtotalSatang: v.number(),
  offSatang: v.number(),
  netSatang: v.number(),
  vatSatang: v.number(),
  totalSatang: v.number(),
  depositSatang: v.number(),
};

export const profitFields = {
  costSatang: v.number(),
  baseSatang: v.number(),
  profitSatang: v.number(),
  marginBps: v.union(v.number(), v.null()),
  under: v.boolean(),
  linesWithoutCost: v.number(),
  /** The organization's limit when this was worked out. */
  limitBps: v.number(),
};

/** A change the customer asks for, line by line. */
export const wish = v.object({
  /** The line's place, which stays the same in the next version. */
  position: v.number(),
  quantity: v.optional(v.object(quantityFields)),
  eachSatang: v.optional(v.number()),
});
export const answerFields = {
  kind: v.union(v.literal("YES"), v.literal("NO"), v.literal("CHANGE")),
  /** Who at the customer said it. */
  name: v.optional(v.string()),
  poNumber: v.optional(v.string()),
  message: v.optional(v.string()),
  wishes: v.optional(v.array(wish)),
};

/** Who said it: one of us, or the customer by their link. */
export const saidBy = {
  /** Missing when it came by the link: the customer has no login. */
  byUserId: v.optional(v.id("users")),
  byLink: v.optional(v.literal(true)),
  at: v.number(),
};

/** Names and addresses as they stood when the version was sent. */
export const paperFields = {
  /** The day it was sent, in the organization's time zone. */
  date: v.optional(v.string()),
  company: v.union(
    v.null(),
    v.object({
      name: v.string(),
      nameEn: v.optional(v.string()),
      taxId: v.string(),
      address: v.string(),
      addressEn: v.optional(v.string()),
      phone: v.optional(v.string()),
      fax: v.optional(v.string()),
    }),
  ),
  customer: v.object({
    name: v.string(),
    legalNameTh: v.optional(v.string()),
    legalNameEn: v.optional(v.string()),
    taxId: v.optional(v.string()),
    /** `null` is the head office. */
    branchCode: v.optional(v.union(v.string(), v.null())),
    address: v.optional(v.string()),
    addressName: v.optional(v.string()),
    contact: v.optional(v.string()),
  }),
  /** Who set the price and who sent it. */
  preparedBy: v.optional(v.string()),
  sentBy: v.optional(v.string()),
  /** The files the customer gets with it. */
  files: v.array(
    v.object({ documentId: v.id("customerDocuments"), title: v.string() }),
  ),
};
