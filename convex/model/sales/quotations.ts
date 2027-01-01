/**
 * The steps of a quotation: who does what, when, and who may see what. Pure:
 * the server refuses by these rules and the screens show buttons by them.
 */
import { SALES_PERMISSION } from "../authorization/navigationPermissions";

/** The four people of a quotation. Those of an order are in `orders.ts`. */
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
  /** Under the limit: a Price approver is asked. See `shownStatus`. */
  "TO_APPROVE",
  /** Finished paper, not sent. */
  "READY",
  "SENT",
  /** The customer wants something else. */
  "CHANGE_ASKED",
  "ACCEPTED",
  /** The customer's order was made from it, so it stays as it is. */
  "ORDERED",
  "LOST",
  /** Not a price request after all. */
  "DROPPED",
] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export const WAITS_FOR = [...STEPS, "CUSTOMER", "NOBODY"] as const;
export type WaitsFor = (typeof WAITS_FOR)[number];

/** Who has the next step. */
export const NEXT: Readonly<Record<QuotationStatus, WaitsFor>> = {
  REQUEST: "CONTACT",
  COSTING: "COST",
  QUESTION: "CONTACT",
  PRICING: "PRICE",
  TO_APPROVE: "APPROVE",
  READY: "CONTACT",
  SENT: "CUSTOMER",
  CHANGE_ASKED: "PRICE",
  /** Makes the order. */
  ACCEPTED: "CONTACT",
  ORDERED: "NOBODY",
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
  /** From TO_APPROVE too: the Cost maker is not told that it is not PRICING. */
  takeCostBack: { step: "COST", from: ["PRICING", "TO_APPROVE"] },
  priceWithoutCost: {
    step: "PRICE",
    from: ["REQUEST", "QUESTION", "COSTING"],
  },
  savePrice: { step: "PRICE", from: ["PRICING"] },
  askCostMaker: { step: "PRICE", from: ["PRICING"] },
  /** From TO_APPROVE it takes the question back. */
  takePriceBack: { step: "PRICE", from: ["READY", "TO_APPROVE"] },
  answerLowPrice: { step: "APPROVE", from: ["TO_APPROVE"] },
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

/** Who may know what is earned, and with it that a price is under the limit. */
export const seesProfit = (rights: Rights) =>
  rights.has("PRICE") || rights.has("APPROVE");

/**
 * The status in the words of who reads it. For everybody else a low price that
 * waits for a yes is a price that is being set, and so is one after a no.
 */
export const shownStatus = (
  status: QuotationStatus,
  rights: Rights,
): QuotationStatus =>
  status === "TO_APPROVE" && !seesProfit(rights) ? "PRICING" : status;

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
  const all = seesProfit(rights);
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
  /** By the Price setter; the words are the lines. See `replacesCost`. */
  "COST_LINE_TAKEN",
  /** By the Price setter: first lines before and after. */
  "COST_LINE_REWORDED",
  "PRICE_READY",
  /** Under the limit: asked, taken back before an answer, and answered. */
  "LOW_PRICE_ASKED",
  "LOW_PRICE_NOT_ASKED",
  "LOW_PRICE_ALLOWED",
  "LOW_PRICE_REFUSED",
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
  /** An order was made of it, or that order was dropped again. */
  "ORDERED",
  "ORDER_DROPPED",
  /** The customer's link. */
  "LINK_MADE",
  "LINK_CLOSED",
  /** The first time this version was opened by it. */
  "LINK_OPENED",
  "DROPPED",
  "BROUGHT_BACK",
  "FILE_ADDED",
  "FILE_REMOVED",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** Seen as a line of the history, and with the words somebody wrote. */
type Audience = { readonly line: keyof Sees | "all"; readonly words: Step[] };
const EVERYBODY: Step[] = [...STEPS];
const LOW_PRICE: Audience = { line: "profit", words: ["PRICE", "APPROVE"] };
/** Words may name a cost or a price, so each kind says who reads them. */
const RESTRICTED: Partial<Record<EventKind, Audience>> = {
  COST_MAKER_ASKED: { line: "all", words: ["COST", "PRICE", "APPROVE"] },
  COST_LINE_TAKEN: LOW_PRICE,
  COST_LINE_REWORDED: LOW_PRICE,
  LOW_PRICE_ASKED: LOW_PRICE,
  LOW_PRICE_NOT_ASKED: LOW_PRICE,
  LOW_PRICE_ALLOWED: LOW_PRICE,
  LOW_PRICE_REFUSED: LOW_PRICE,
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

/**
 * Whether a line of the Price setter's own may stand for one of the Cost
 * maker's that they took away. Its cost is then not what the Cost maker said,
 * so the price needs a yes whatever its profit. Only taking one away does not.
 */
export const replacesCost = (
  costLineTaken: boolean | undefined,
  lines: readonly {
    readonly addedBy: "COST" | "PRICE";
    readonly quantities: readonly {
      readonly eachSatang?: number | null | undefined;
    }[];
  }[],
) =>
  costLineTaken === true &&
  lines.some(
    ({ addedBy, quantities }) =>
      addedBy === "PRICE" &&
      quantities.some(({ eachSatang }) => typeof eachSatang === "number"),
  );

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
