/**
 * The steps of a quotation: who does what, when, and who may see what. Pure:
 * the server refuses by these rules and the screens show buttons by them.
 */
import { SALES_PERMISSION } from "../authorization/navigationPermissions";

/** The four people of a quotation. The Planner of an order joins later. */
export const STEPS = ["CONTACT", "COST", "PRICE", "APPROVE"] as const;
export type Step = (typeof STEPS)[number];
export const STEP_PERMISSION: Readonly<Record<Step, string>> = {
  CONTACT: SALES_PERMISSION.contact,
  COST: SALES_PERMISSION.cost,
  PRICE: SALES_PERMISSION.price,
  APPROVE: SALES_PERMISSION.approve,
};
export type Rights = ReadonlySet<Step>;

export const QUOTATION_STATUSES = [
  /** Written down; nobody works on a cost yet. */
  "REQUEST",
  "COSTING",
  /** The Cost maker asked Customer contact something. */
  "QUESTION",
  "PRICING",
  /** Finished paper, not sent. */
  "READY",
  "SENT",
  /** The customer wants something else. */
  "CHANGE_ASKED",
  "ACCEPTED",
  "LOST",
  /** Not a price request after all. */
  "DROPPED",
] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export const WAITS_FOR = [...STEPS, "CUSTOMER", "NOBODY"] as const;
export type WaitsFor = (typeof WAITS_FOR)[number];

/**
 * Who has the next step. Part S3 adds a status that waits for `APPROVE`; the
 * customer's order adds one that locks the quotation.
 */
export const NEXT: Readonly<Record<QuotationStatus, WaitsFor>> = {
  REQUEST: "CONTACT",
  COSTING: "COST",
  QUESTION: "CONTACT",
  PRICING: "PRICE",
  READY: "CONTACT",
  SENT: "CUSTOMER",
  CHANGE_ASKED: "PRICE",
  /** Makes the order. */
  ACCEPTED: "CONTACT",
  LOST: "NOBODY",
  DROPPED: "NOBODY",
};
export const isOpen = (status: QuotationStatus) => NEXT[status] !== "NOBODY";

interface Rule {
  readonly step: Step;
  readonly from: readonly QuotationStatus[];
}
export const ACTIONS = {
  saveRequest: { step: "CONTACT", from: ["REQUEST", "QUESTION"] },
  askForCost: { step: "CONTACT", from: ["REQUEST", "QUESTION"] },
  useEarlierCost: { step: "CONTACT", from: ["REQUEST", "QUESTION"] },
  drop: { step: "CONTACT", from: ["REQUEST", "QUESTION"] },
  bringBack: { step: "CONTACT", from: ["DROPPED"] },
  saveCost: { step: "COST", from: ["COSTING"] },
  askContact: { step: "COST", from: ["COSTING"] },
  takeCostBack: { step: "COST", from: ["PRICING"] },
  priceWithoutCost: {
    step: "PRICE",
    from: ["REQUEST", "QUESTION", "COSTING"],
  },
  savePrice: { step: "PRICE", from: ["PRICING"] },
  askCostMaker: { step: "PRICE", from: ["PRICING"] },
  takePriceBack: { step: "PRICE", from: ["READY"] },
  newVersion: {
    step: "PRICE",
    from: ["SENT", "CHANGE_ASKED", "ACCEPTED", "LOST"],
  },
  /** Again from SENT: the same version by another way. */
  send: { step: "CONTACT", from: ["READY", "SENT"] },
  /** Again from CHANGE_ASKED: the customer takes it as it was after all. */
  answer: { step: "CONTACT", from: ["SENT", "CHANGE_ASKED"] },
} as const satisfies Readonly<Record<string, Rule>>;
export type QuotationAction = keyof typeof ACTIONS;
export const QUOTATION_ACTIONS = Object.keys(ACTIONS) as QuotationAction[];

export function mayDo(
  action: QuotationAction,
  status: QuotationStatus,
  rights: Rights,
): boolean {
  const rule: Rule = ACTIONS[action];
  if (!rights.has(rule.step)) return false;
  // Somebody with both steps goes on without a hand-over.
  if (action === "saveCost" && status === "PRICING") return rights.has("PRICE");
  return rule.from.includes(status);
}

/** What one person gets of one quotation. */
export interface Sees {
  /** Prices, discounts, totals, conditions, the paper and the answer. */
  readonly price: boolean;
  /** What a line costs. */
  readonly cost: boolean;
  /** Profit, the limit and whether the price is under it. */
  readonly profit: boolean;
}
/**
 * `null` when the quotation is not theirs to open at all: the Cost maker
 * opens one from the moment a cost was asked. Customer contact gets a price
 * only when it is finished.
 */
export function whatIsSeen(
  rights: Rights,
  quotation: { readonly costAsked: boolean; readonly priceFinished: boolean },
): Sees | null {
  const all = rights.has("PRICE") || rights.has("APPROVE");
  if (!all && !rights.has("CONTACT")) {
    if (!rights.has("COST") || !quotation.costAsked) return null;
  }
  return {
    price: all || (rights.has("CONTACT") && quotation.priceFinished),
    cost: all || rights.has("COST"),
    profit: all,
  };
}

export const EVENT_KINDS = [
  "CREATED",
  "COST_ASKED",
  "EARLIER_COST_USED",
  "COST_DONE",
  "COST_TAKEN_BACK",
  "CONTACT_ASKED",
  "COST_MAKER_ASKED",
  "PRICED_WITHOUT_COST",
  "PRICE_READY",
  /** Ready under the limit, by the only person who may say yes. */
  "LOW_PRICE_ALLOWED",
  "PRICE_TAKEN_BACK",
  "NEW_VERSION",
  "SENT",
  /** By LINE, and back before it left. */
  "SENDING_TAKEN_BACK",
  /** The words are the reason, as a code (`customerLine/schema.ts`). */
  "LINE_NOT_SENT",
  "ANSWERED_YES",
  "ANSWERED_NO",
  "ANSWERED_CHANGE",
  "DROPPED",
  "BROUGHT_BACK",
  "FILE_ADDED",
  "FILE_REMOVED",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** Seen as a line of the history, and with the words somebody wrote. */
type Audience = { readonly line: keyof Sees | "all"; readonly words: Step[] };
const EVERYBODY: Step[] = [...STEPS];
/** Words may name a cost or a price, so each kind says who reads them. */
const RESTRICTED: Partial<Record<EventKind, Audience>> = {
  COST_MAKER_ASKED: { line: "all", words: ["COST", "PRICE", "APPROVE"] },
  LOW_PRICE_ALLOWED: { line: "profit", words: ["PRICE", "APPROVE"] },
  ANSWERED_YES: { line: "all", words: ["CONTACT", "PRICE", "APPROVE"] },
  ANSWERED_NO: { line: "all", words: ["CONTACT", "PRICE", "APPROVE"] },
  ANSWERED_CHANGE: { line: "all", words: ["CONTACT", "PRICE", "APPROVE"] },
};
export function eventSeen(kind: EventKind, rights: Rights, sees: Sees) {
  const rule = RESTRICTED[kind] ?? { line: "all", words: EVERYBODY };
  return {
    line: rule.line === "all" || sees[rule.line],
    words: rule.words.some((step) => rights.has(step)),
  };
}

export const DEFAULT_LOW_PRICE_BPS = 1_200;

export const QUOTATION_LIMITS = {
  /** One line of words, such as a name. */
  short: 200,
  /** What the customer wants, a line of the paper, a question or a note. */
  text: 2_000,
  unit: 30,
  lines: 20,
  quantities: 5,
  extras: 10,
  files: 20,
  /** Pieces, with at most three decimals. */
  quantityUnits: 1_000_000_000,
  quantityScale: 3,
  /** One million baht for one. */
  eachSatang: 100_000_000,
  costE4: 10_000_000_000,
  paymentDays: 365,
} as const;
