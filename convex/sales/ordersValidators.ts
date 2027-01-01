/** Stored shapes the tables, the arguments and the answers of orders share. */
import { v } from "convex/values";

import {
  AGREEMENTS,
  CHOICES,
  MAKE_REASONS,
  ORDER_ACTION_NAMES,
  ORDER_GROUPS,
  ORDER_STATUSES,
  ORDER_STEPS,
  QUESTION_KINDS,
  QUESTION_STATES,
} from "../model/sales/orders";
import { ORDER_EVENT_KINDS } from "../model/sales/orderEvents";
import { DELIVERY_STATES, PAYS } from "../model/sales/deliveries";
import { DEPOSIT_WAYS } from "../model/sales/orderSums";
import { lineDiscount, quantityFields, wholeDiscount } from "./validators";

const literals = <const T extends string>(values: readonly T[]) =>
  v.union(...values.map((value) => v.literal(value)));

export const orderStep = literals(ORDER_STEPS);
export const orderStatus = literals(ORDER_STATUSES);
export const orderGroup = literals(ORDER_GROUPS);
export const orderAction = literals(ORDER_ACTION_NAMES);
export const orderEventKind = literals(ORDER_EVENT_KINDS);
export const agreement = literals(AGREEMENTS);
export const questionKind = literals(QUESTION_KINDS);
export const questionState = literals(QUESTION_STATES);
export const choice = literals(CHOICES);
export const makeReason = literals(MAKE_REASONS);
export const pays = literals(PAYS);
export const deliveryState = literals(DELIVERY_STATES);

/** How the order came in. */
export const orderCameBy = literals([
  "LINE",
  "EMAIL",
  "PHONE",
  "PAPER",
  "LINK",
  "OTHER",
]);

export const priceFields = {
  eachSatang: v.number(),
  discount: v.optional(lineDiscount),
};
export const priceFrom = v.object({
  kind: v.union(v.literal("QUOTATION"), v.literal("ORDER")),
  number: v.string(),
});
/** See `KnownPrice` in `model/sales/orders.ts`. */
export const knownPrice = v.object({
  ...priceFields,
  quantity: v.object(quantityFields),
  from: priceFrom,
  quoted: v.boolean(),
  ask: v.boolean(),
});
/** As it is saved. Nobody is told the rest: it is for the questions. */
export const savedKnownPrice = v.object({
  ...knownPrice.fields,
  by: v.optional(v.id("users")),
  chosen: v.optional(v.id("finishedGoodsProducts")),
  agreed: v.optional(v.literal(true)),
});

/** What an answer says besides who gave it. */
export const answerValues = {
  choice,
  eachSatang: v.optional(v.number()),
  discount: v.optional(wholeDiscount),
  on: v.optional(v.string()),
  days: v.optional(v.array(v.object({ delivery: v.number(), on: v.string() }))),
  productId: v.optional(v.id("finishedGoodsProducts")),
  perPallet: v.optional(v.number()),
  depositBps: v.optional(v.number()),
};
/** What they would owe with this order, all with VAT. */
export const creditFields = {
  limitSatang: v.number(),
  /** Their other orders that were confirmed and are not closed. */
  owedSatang: v.number(),
  totalSatang: v.number(),
  overSatang: v.number(),
};
export const depositWay = literals(DEPOSIT_WAYS);
/** What a question is about. A price is only in one that is about money. */
export const questionFacts = {
  price: v.optional(
    v.object({
      theirSatang: v.optional(v.number()),
      ourSatang: v.optional(v.number()),
      from: v.optional(priceFrom),
      /** Ours was made for so many, when that is another number. */
      madeFor: v.optional(v.object(quantityFields)),
    }),
  ),
  discount: v.optional(wholeDiscount),
  day: v.optional(v.object({ theirs: v.string(), ours: v.string() })),
  reason: v.optional(makeReason),
  credit: v.optional(v.object(creditFields)),
  /**
   * Only with `LOW_PRICE`, which only who may see profit gets: an item with a
   * known cost went, and one without has a price somebody said here.
   */
  replaced: v.optional(v.literal(true)),
  /** Some of what waits, and the day somebody asks for. */
  send: v.optional(
    v.object({
      no: v.number(),
      quantity: v.object(quantityFields),
      on: v.string(),
      place: v.optional(v.string()),
    }),
  ),
};
/** Money that came for the deposit, as somebody wrote it down. */
export const depositFields = {
  amountSatang: v.number(),
  /** The day it came. */
  on: v.string(),
  way: depositWay,
  note: v.optional(v.string()),
};
/** How an item is made: one job for each day, with so many on a pallet. */
export const make = v.object({
  productId: v.id("finishedGoodsProducts"),
  perPallet: v.optional(v.number()),
});
/** The first items, for a row of the list. */
export const summaryItem = v.object({
  text: v.string(),
  unit: v.string(),
  quantity: v.object(quantityFields),
});
