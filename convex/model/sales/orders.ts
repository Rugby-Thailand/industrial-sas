/**
 * The customer's order: who does what, what is asked, and who may see what.
 * Pure. An order is what both sides agreed, and only what does not match needs
 * a person: each difference is one question to one role. No open question
 * means the order can be confirmed. A new rule is only a new question: add its
 * kind to `QUESTIONS` and `choicesFor`, and the rule to `compareOrder`.
 */
import { ORDER_PERMISSION } from "../authorization/navigationPermissions";
import type { Decimal } from "../procurement/money";
import { quotationMoney, type LineDiscount, type WholeDiscount } from "./money";
import { paysForOne } from "./paysEach";
import { QUOTATION_LIMITS } from "./quotations";

/** The people of an order. The Cost maker has no part in it. */
export const ORDER_STEPS = ["CONTACT", "PRICE", "PLAN", "APPROVE"] as const;
export type OrderStep = (typeof ORDER_STEPS)[number];
export const ORDER_STEP_PERMISSION: Readonly<Record<OrderStep, string>> = {
  CONTACT: ORDER_PERMISSION.contact,
  PRICE: ORDER_PERMISSION.price,
  PLAN: ORDER_PERMISSION.plan,
  APPROVE: ORDER_PERMISSION.approve,
};
export type OrderRights = ReadonlySet<OrderStep>;

export const ORDER_STATUSES = [
  /** Being compared, asked and answered. */
  "CHECK",
  /** Confirmed; the customer has to agree to what we kept differently. */
  "SENT",
  /** Agreed; the jobs wait until the deposit came. */
  "DEPOSIT",
  /** The jobs are made. */
  "RUNNING",
  /** Everything arrived, or what was left will not come any more. */
  "CLOSED",
  "DROPPED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** The parts of the list. */
export const ORDER_GROUPS = ["OPEN", "RUNNING", "DONE"] as const;
export type OrderGroup = (typeof ORDER_GROUPS)[number];
export const GROUP: Readonly<Record<OrderStatus, OrderGroup>> = {
  CHECK: "OPEN",
  SENT: "OPEN",
  DEPOSIT: "OPEN",
  RUNNING: "RUNNING",
  CLOSED: "DONE",
  DROPPED: "DONE",
};

/** What somebody does with the order as a whole: Customer contact, mostly. */
export const ORDER_ACTIONS = {
  save: ["CHECK"],
  ask: ["CHECK"],
  confirm: ["CHECK"],
  drop: ["CHECK"],
  /** Also later, when it was started before they agreed. */
  agree: ["SENT", "DEPOSIT", "RUNNING"],
  /** From `DEPOSIT`: they do not want to pay it. */
  refuse: ["SENT", "DEPOSIT"],
  /** Before they agreed, or before the deposit came. */
  startAnyway: ["SENT", "DEPOSIT"],
  /** Money of the deposit came, or was written down by mistake. */
  deposit: ["DEPOSIT", "RUNNING"],
  /** Ask the Price approver to start with less than the deposit. */
  askLess: ["DEPOSIT"],
  /** The Price approver's answer to that. */
  answerLess: ["DEPOSIT"],
  /** Some of what waits, and what the customer said about the rest. */
  sendSome: ["RUNNING"],
  /** Another number, day, place, price or item, as a new version. */
  change: ["RUNNING"],
  /** The change is not made after all. */
  giveUp: ["CHECK", "SENT", "DEPOSIT"],
  /** What is not made will not come any more. */
  closeRest: ["RUNNING"],
} as const satisfies Readonly<Record<string, readonly OrderStatus[]>>;
export type OrderAction = keyof typeof ORDER_ACTIONS;
export const ORDER_ACTION_NAMES = Object.keys(ORDER_ACTIONS) as OrderAction[];
/** Money may still come for what runs, whatever is worked on meanwhile. */
const WHILE_CHANGING: ReadonlySet<OrderAction> = new Set(["deposit"]);
const ACTION_STEP: { readonly [Action in OrderAction]?: OrderStep } = {
  answerLess: "APPROVE",
};

/** How the customer's agreement stands, once an order was confirmed. */
export const AGREEMENTS = [
  /** We took all as they wrote it. */
  "NOT_NEEDED",
  "WAITING",
  "AGREED",
  "STARTED_ANYWAY",
] as const;
export type Agreement = (typeof AGREEMENTS)[number];

/**
 * `status` is the one of the change while a running order is changed: it goes
 * through the same steps as a new order. A change is given up, not dropped.
 */
export function mayDoOrder(
  action: OrderAction,
  order: {
    readonly status: OrderStatus;
    readonly agreement?: Agreement | undefined;
    readonly changing?: boolean | undefined;
  },
  rights: OrderRights,
): boolean {
  const from: readonly OrderStatus[] = ORDER_ACTIONS[action];
  const { changing = false } = order;
  return (
    rights.has(ACTION_STEP[action] ?? "CONTACT") &&
    (from.includes(order.status) || (changing && WHILE_CHANGING.has(action))) &&
    action !== (changing ? "drop" : "giveUp") &&
    (action !== "agree" ||
      order.status === "SENT" ||
      order.agreement === "STARTED_ANYWAY")
  );
}

/** What one person gets of an order. `null`: it is not theirs to open. */
export interface SeesOrder {
  /** Prices, sums, the customer's own words and files, and the paper. */
  readonly money: boolean;
  /** Costs and profit. */
  readonly profit: boolean;
}
export function orderSeen(rights: OrderRights): SeesOrder | null {
  if (rights.size === 0) return null;
  const profit = rights.has("PRICE") || rights.has("APPROVE");
  return { money: profit || rights.has("CONTACT"), profit };
}

export const ORDER_LIMITS = {
  ...QUOTATION_LIMITS,
  /** In one order, over all its items. Each may become a job. */
  deliveries: 60,
  place: 200,
  /** Of one item, on one pallet. */
  perPallet: 999_999,
} as const;
/**
 * So many times the pieces a price was made for are "many more": then the
 * Price setter says the price again.
 */
export const MANY_MORE = 2;
/** The same the other way: for so many times fewer it is said again too. */
export const FAR_FEWER = 2;

/* ---------- amounts ---------- */

/** A quantity in thousandths, so that two can be compared and added. */
export const amountOf = ({ units, scale }: Decimal) =>
  units * 10 ** (ORDER_LIMITS.quantityScale - scale);
/** The shortest way to write an amount again. */
export function quantityOf(amount: number): Decimal {
  let [units, scale] = [amount, ORDER_LIMITS.quantityScale as number];
  while (scale > 0 && units % 10 === 0)
    [units, scale] = [units / 10, scale - 1];
  return { units, scale };
}
export const piecesOf = (amount: number) =>
  amount / 10 ** ORDER_LIMITS.quantityScale;
/** And back: the stock counts in pieces. */
export const amountIn = (pieces: number) =>
  Math.round(pieces * 10 ** ORDER_LIMITS.quantityScale);
export const sum = (all: Iterable<number>) =>
  [...all].reduce((total, one) => total + one, 0);

/** A price for one, and what goes off it. */
export interface Price {
  readonly eachSatang: number;
  readonly discount?: LineDiscount | undefined;
}
/** What they pay for one, in whole satang: what their paper would say. */
export function paysEach({ eachSatang, discount }: Price, amount: number) {
  if (discount === undefined) return eachSatang;
  const quantity = quantityOf(amount);
  const line = quotationMoney(
    [{ quantity, eachSatang, discount, costSatang: null }],
    { limitBps: 0 },
  )?.money.lines[0];
  // More than an order may reach. It is refused as a whole.
  return line
    ? paysForOne({ quantity, eachSatang, discount, ...line })
    : eachSatang;
}
/** `part` of `whole` of an amount in satang, half up. */
export const partOf = (satang: number, part: number, whole: number) => {
  const all = BigInt(whole);
  return Number((BigInt(satang) * BigInt(part) * 2n + all) / (all * 2n));
};
/**
 * The price of fewer than it was made for, as when the rest of an order is
 * closed: they pay for one what was agreed, so an amount off gets smaller with
 * the number. Always counted from the first number, never from a part of it.
 */
export function priceAt(
  {
    eachSatang,
    discount,
    quantity,
  }: Price & { /** It was made for so many. */ readonly quantity: Decimal },
  amount: number,
): Price {
  const whole = amountOf(quantity);
  return {
    eachSatang,
    discount:
      discount?.kind === "AMOUNT" && amount < whole
        ? { ...discount, value: partOf(discount.value, amount, whole) }
        : discount,
  };
}
/**
 * Whether a discount still counts for this many. A percentage always does. An
 * amount off, or a price after it, was given for one number of pieces.
 */
export const discountFits = (
  discount: LineDiscount | undefined,
  isSameNumber: boolean,
) => discount === undefined || discount.kind === "PERCENT" || isSameNumber;

/* ---------- what differs ---------- */

/** A price this customer had before, or has in the quotation of the order. */
export interface KnownPrice extends Price {
  /** It was made for so many. */
  readonly quantity: Decimal;
  readonly from: {
    readonly kind: "QUOTATION" | "ORDER";
    readonly number: string;
  };
  /** In the quotation this order was made from. */
  readonly quoted: boolean;
  /**
   * Ask again: it ran out, its discount was for another number, or it was for
   * words and somebody chose a product for them.
   */
  readonly ask: boolean;
  /** Who made it. Missing in what was saved before this was kept. */
  readonly by?: string | undefined;
  /** The product somebody chose for the words it was for: a yes is for it. */
  readonly chosen?: string | undefined;
  /** In a change: agreed for exactly this number, whatever it was made for. */
  readonly agreed?: true | undefined;
}
/**
 * Whether a price we know says nothing about this number of pieces. Something
 * for nothing was given once, for that number and in that quotation.
 */
export const isNotFor = (known: KnownPrice, amount: number) => {
  const was = amountOf(known.quantity);
  return (
    !known.agreed &&
    (amount >= MANY_MORE * was ||
      amount * FAR_FEWER <= was ||
      (paysEach(priceAt(known, amount), amount) === 0 &&
        !(known.quoted && amount === was)))
  );
};
/** Why no job can be made of an item yet. */
export const MAKE_REASONS = ["NO_PRODUCT", "NO_PIECES_PER_PALLET"] as const;
export type MakeReason = (typeof MAKE_REASONS)[number];

export interface DeliveryFacts {
  /** Stays the same in every version of the order. */
  readonly no: number;
  readonly amount: number;
  /** The day the customer wrote; none is an answer too. */
  readonly wantedOn?: string | undefined;
  /** In a change: the day it has in the version that is agreed. */
  readonly agreedOn?: string | undefined;
}
export interface LineFacts {
  readonly no: number;
  readonly amount: number;
  /** Text lines are not made: delivery, a sample, a repair. */
  readonly kind: "PRODUCT" | "TEXT";
  readonly product?:
    { readonly id: string; readonly perPallet: number | null } | undefined;
  /** What it is, and its unit: a price somebody says is for that. */
  readonly item: readonly string[];
  readonly theirSatang?: number | undefined;
  readonly known?: KnownPrice | undefined;
  /** Customer contact asked for a new price. */
  readonly asksPrice: boolean;
  readonly deliveries: readonly DeliveryFacts[];
}
export interface OrderFacts {
  /** From a quotation, or a change: an item that is not in it is asked. */
  readonly fromQuotation: boolean;
  /** A running order is changed. Only what is not as agreed is asked. */
  readonly change?:
    | {
        /** The first day that is agreed. */
        readonly firstOn?: string | undefined;
      }
    | undefined;
  /** The day the quotation promised. */
  readonly quotedOn?: string | undefined;
  /** What went off the whole quotation, and for which items and numbers. */
  readonly discount?:
    | {
        readonly value: WholeDiscount;
        readonly lines: readonly Pick<LineFacts, "item" | "amount">[];
      }
    | undefined;
  /** Customer contact asked if the days are possible. */
  readonly asksDays: boolean;
  readonly lines: readonly LineFacts[];
}

interface QuestionRule {
  readonly step: OrderStep;
  /** It names a price, so the Planner is not told of it. */
  readonly money: boolean;
  /** It says something about the profit: only who sees that hears of it. */
  readonly profit?: true;
  /** It goes to its role by itself: who made the price cannot hold it back. */
  readonly asksItself?: true;
}
export const QUESTIONS = {
  /** They wrote another price than we quoted. */
  PRICE_DIFFERS: { step: "PRICE", money: true },
  /** No price yet, one that ran out, or many more or far fewer pieces. */
  PRICE_NEEDED: { step: "PRICE", money: true },
  /** Not in the quotation, but sold to them before. */
  NEW_ITEM: { step: "CONTACT", money: true },
  /** The quotation had a discount on the whole, and the order is another. */
  DISCOUNT: { step: "PRICE", money: true },
  /** They wrote another day than we quoted. */
  DAY: { step: "PLAN", money: false },
  /** Are all these days possible? */
  DAYS: { step: "PLAN", money: false },
  /** Which product is it, how many go on a pallet, or is there no job? */
  MAKE: { step: "PLAN", money: false },
  /** The profit of the whole order is under the limit: `orderSums.ts`. */
  LOW_PRICE: { step: "APPROVE", money: true, profit: true, asksItself: true },
  /** They would owe more than their credit limit: `orderSums.ts`. */
  CREDIT: { step: "APPROVE", money: true },
  /**
   * Is the day possible for some of what waits? Only while the order runs, so
   * no comparison makes it: see `ordersSends.ts`.
   */
  SEND: { step: "PLAN", money: false },
} as const satisfies Readonly<Record<string, QuestionRule>>;
export type QuestionKind = keyof typeof QUESTIONS;
const ruleOf = (kind: QuestionKind): QuestionRule => QUESTIONS[kind];
export const asksItself = (kind: QuestionKind) =>
  ruleOf(kind).asksItself === true;
/** Whether somebody may know that this is asked. */
export const questionSeen = (
  kind: QuestionKind,
  sees: SeesOrder | null,
): boolean =>
  sees !== null &&
  (sees.money || !ruleOf(kind).money) &&
  (sees.profit || !ruleOf(kind).profit);
export const QUESTION_KINDS = Object.keys(QUESTIONS) as QuestionKind[];

export const CHOICES = [
  /** As they wrote it. */
  "TAKE",
  /** As we quoted it, the last price, or "yes, possible". */
  "KEEP",
  "OTHER",
  /** Nothing to make on pallets. */
  "NO_JOB",
  /** Let it go, as it is. */
  "ALLOW",
  /** Not at this price: the Price setter says another one. */
  "REFUSE",
  /** A deposit first. */
  "DEPOSIT",
] as const;
export type Choice = (typeof CHOICES)[number];

export interface Answer {
  readonly choice: Choice;
  readonly eachSatang?: number | undefined;
  readonly discount?: WholeDiscount | undefined;
  readonly on?: string | undefined;
  /** For `DAYS`: another day for some deliveries. */
  readonly days?:
    readonly { readonly delivery: number; readonly on: string }[] | undefined;
  readonly productId?: string | undefined;
  readonly perPallet?: number | undefined;
  /** For `DEPOSIT`: so much of the total. */
  readonly depositBps?: number | undefined;
}

/** What a customer would owe with this order. All sums are with VAT. */
export interface Credit {
  readonly limitSatang: number;
  /** Their other orders that were confirmed and are not closed. */
  readonly owedSatang: number;
  readonly totalSatang: number;
  readonly overSatang: number;
}

export interface Question {
  /** Names it for as long as it is the same question. */
  readonly key: string;
  readonly kind: QuestionKind;
  readonly line?: number | undefined;
  /** What it was asked about. When this changes, the answer does not count. */
  readonly basis: string;
  readonly price?:
    | {
        readonly theirSatang?: number | undefined;
        /** What they pay for one with the price we know. */
        readonly ourSatang?: number | undefined;
        readonly from?: KnownPrice["from"] | undefined;
        /** Ours was made for so many, when that is another number. */
        readonly madeFor?: Decimal | undefined;
      }
    | undefined;
  readonly discount?: WholeDiscount | undefined;
  readonly day?: { readonly theirs: string; readonly ours: string } | undefined;
  readonly reason?: MakeReason | undefined;
  readonly credit?: Credit | undefined;
  /** With a low price: an item with a known cost went, see `orderSums.ts`. */
  readonly replaced?: true | undefined;
}
export type Answers = ReadonlyMap<
  string,
  {
    readonly basis: string;
    readonly answer?: Answer | undefined;
    /** Who gave it. */
    readonly by?: string | undefined;
    readonly credit?: Credit | undefined;
    /** It is given with this change, for the sums its person saw. */
    readonly isNew?: boolean;
  }
>;

/** The same text for the same values, in whatever order a row keeps them. */
const textOf = (value: unknown) =>
  JSON.stringify(value, (_key, part: unknown) =>
    part !== null && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );
export const basisOf = (...parts: readonly unknown[]) => textOf(parts);
/** An answer counts for the question it was given to, and for no other. */
export const answerTo = (answers: Answers, { key, basis }: Question) => {
  const saved = answers.get(key);
  return saved?.basis === basis ? saved.answer : undefined;
};
export const lineKey = (kind: "price" | "make", line: number) =>
  `${kind}:${line}`;

function priceQuestion(
  { fromQuotation }: OrderFacts,
  line: LineFacts,
): Question | null {
  const { no, amount, item, known, theirSatang } = line;
  const ourSatang = known && paysEach(priceAt(known, amount), amount);
  const of = (kind: QuestionKind, ...more: unknown[]): Question => ({
    key: lineKey("price", no),
    kind,
    line: no,
    basis: basisOf(kind, theirSatang ?? null, ourSatang ?? null, ...more),
    price: {
      theirSatang,
      ourSatang,
      from: known?.from,
      madeFor:
        kind === "PRICE_NEEDED" && known && amountOf(known.quantity) !== amount
          ? known.quantity
          : undefined,
    },
  });
  // A price is said for a number of pieces, so another number asks again. One
  // we know is of this item already; else it is said for the item as well.
  if (!known || known.ask || isNotFor(known, amount) || line.asksPrice)
    return of(
      "PRICE_NEEDED",
      amount,
      ...(known ? (known.chosen ? [known.chosen] : []) : item),
    );
  if (theirSatang !== undefined && theirSatang !== ourSatang)
    return of("PRICE_DIFFERS", amount, item);
  return fromQuotation && !known.quoted ? of("NEW_ITEM", amount, item) : null;
}

/** The price an order has for a line now; `null` until somebody says one. */
function priceOf(
  line: LineFacts,
  question: Question | null,
  answers: Answers,
): Price | null {
  const { amount, known, theirSatang } = line;
  const ours = known ? priceAt(known, amount) : null;
  if (question === null) return ours;
  const answer = answerTo(answers, question);
  if (answer?.choice === "TAKE" && theirSatang !== undefined)
    return { eachSatang: theirSatang };
  if (answer?.choice === "OTHER" && answer.eachSatang !== undefined)
    return { eachSatang: answer.eachSatang };
  return answer || question.kind !== "PRICE_NEEDED" ? ours : null;
}

/** Who said the price a line has, and for how many. */
export interface PriceMade {
  readonly by?: string | undefined;
  readonly quantity: Decimal;
  /** In this order, and not only before it. */
  readonly here: boolean;
}
/**
 * Whether an answer says a price. Keeping the one we know says nothing new,
 * unless the Price setter was asked if it still counts.
 */
export const saysPrice = (
  kind: QuestionKind,
  answer: Pick<Answer, "choice"> | undefined,
) =>
  answer !== undefined &&
  (kind === "PRICE_NEEDED" ||
    ((kind === "PRICE_DIFFERS" || kind === "NEW_ITEM") &&
      answer.choice !== "KEEP"));
function madeOf(
  { amount, known }: LineFacts,
  question: Question | null,
  answers: Answers,
): PriceMade | null {
  if (question && saysPrice(question.kind, answerTo(answers, question)))
    return {
      by: answers.get(question.key)?.by,
      quantity: quantityOf(amount),
      here: true,
    };
  return known && question?.kind !== "PRICE_NEEDED"
    ? { by: known.by, quantity: known.quantity, here: false }
    : null;
}

export const samePrice = (one: Price | null, other: Price | undefined) =>
  one !== null &&
  other !== undefined &&
  one.eachSatang === other.eachSatang &&
  textOf(one.discount) === textOf(other.discount);

/** A discount on the whole was given for the whole, as it was quoted. */
function discountQuestion(
  { discount, lines }: OrderFacts,
  prices: ReadonlyMap<number, Price | null>,
): Question | null {
  if (discount === undefined) return null;
  // Keep duplicates: two lines of one product may be for different numbers.
  const items = (all: typeof discount.lines) =>
    all.map(({ item, amount }) => basisOf(item, amount)).sort();
  const same =
    basisOf(items(lines)) === basisOf(items(discount.lines)) &&
    lines.every(
      ({ no, amount, known }) =>
        known?.quoted &&
        samePrice(prices.get(no) ?? null, priceAt(known, amount)),
    );
  if (same) return null;
  return {
    key: "discount",
    kind: "DISCOUNT",
    basis: basisOf(
      discount.value,
      lines
        .map(({ no, item, amount }) =>
          basisOf(item, amount, prices.get(no) ?? null),
        )
        .sort(),
    ),
    discount: discount.value,
  };
}

/**
 * The quotation promises one day. A delivery before it is asked, and so is a
 * first delivery on another day; later ones after a first one in time are not.
 */
function dayQuestions({ quotedOn, lines }: OrderFacts): Question[] {
  if (quotedOn === undefined) return [];
  const days = [
    ...new Set(
      lines.flatMap(({ deliveries }) =>
        deliveries.flatMap(({ wantedOn }) => wantedOn ?? []),
      ),
    ),
  ].sort();
  return days
    .filter((day, index) => day < quotedOn || (index === 0 && day > quotedOn))
    .map((theirs) => ({
      key: `day:${theirs}`,
      kind: "DAY",
      basis: basisOf(theirs, quotedOn),
      day: { theirs, ours: quotedOn },
    }));
}

/**
 * In a change a day is asked when it is another one than was agreed, and so is
 * a new delivery before the first one that was agreed.
 */
function changedDays({ change, lines }: OrderFacts): Question[] {
  const ours = new Map<string, string>();
  for (const { wantedOn, agreedOn } of lines.flatMap(
    ({ deliveries }) => deliveries,
  )) {
    if (wantedOn === undefined || wantedOn === agreedOn) continue;
    const first = change?.firstOn;
    const was = agreedOn ?? (first && wantedOn < first ? first : undefined);
    if (was === undefined) continue;
    const known = ours.get(wantedOn);
    ours.set(wantedOn, known === undefined || was < known ? was : known);
  }
  return [...ours]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([theirs, day]) => ({
      key: `day:${theirs}`,
      kind: "DAY",
      basis: basisOf(theirs, day),
      day: { theirs, ours: day },
    }));
}

/**
 * The day a delivery has now, before all days are asked at once. "Ours" is the
 * day that was agreed for this delivery. A new one in a change has none: it
 * keeps its own day, or takes the first one that was agreed if it was earlier.
 */
function dayOf(
  { wantedOn, agreedOn }: DeliveryFacts,
  firstOn: string | undefined,
  questions: readonly Question[],
  answers: Answers,
): string | undefined {
  const question = questions.find(({ day }) => day?.theirs === wantedOn);
  if (wantedOn === undefined || question === undefined || wantedOn === agreedOn)
    return wantedOn;
  const answer = answerTo(answers, question);
  if (answer?.choice === "TAKE") return wantedOn;
  if (answer?.choice === "OTHER" && answer.on) return answer.on;
  if (agreedOn !== undefined) return agreedOn;
  if (firstOn === undefined) return question.day!.ours;
  return wantedOn < firstOn ? firstOn : wantedOn;
}

function makeQuestion({ no, kind, product, item }: LineFacts): Question | null {
  if (kind === "TEXT" || (product && product.perPallet !== null)) return null;
  const reason = product ? "NO_PIECES_PER_PALLET" : "NO_PRODUCT";
  return {
    key: lineKey("make", no),
    kind: "MAKE",
    line: no,
    basis: basisOf(reason, product?.id ?? item),
    reason,
  };
}

/** How an item is made; `null` when there is no job for it. */
export interface Make {
  readonly productId: string;
  readonly perPallet?: number | undefined;
}

export interface Compared {
  readonly questions: readonly Question[];
  readonly open: readonly Question[];
  /** By the number of the line. */
  readonly prices: ReadonlyMap<number, Price | null>;
  /** The same for who made them; `null` where there is no price. */
  readonly made: ReadonlyMap<number, PriceMade | null>;
  readonly makes: ReadonlyMap<number, Make | null>;
  /** By the number of the delivery. */
  readonly days: ReadonlyMap<number, string | undefined>;
  readonly discount: WholeDiscount | undefined;
  /** Asked over the credit limit, besides what the conditions say. */
  readonly depositBps?: number | undefined;
}

/**
 * Compare an order with what we quoted or sold before. `answers` are the ones
 * that were given so far, by the key of their question.
 */
export function compareOrder(order: OrderFacts, answers: Answers): Compared {
  const { lines } = order;
  const asked = lines.map((line) => priceQuestion(order, line));
  const prices = new Map(
    lines.map((line, index) => [
      line.no,
      priceOf(line, asked[index]!, answers),
    ]),
  );
  const discount = discountQuestion(order, prices);
  const discountAnswer = discount && answerTo(answers, discount);

  const day = order.change ? changedDays(order) : dayQuestions(order);
  const deliveries = lines.flatMap(({ deliveries: own }) => own);
  const days = new Map(
    deliveries.map((delivery) => [
      delivery.no,
      dayOf(delivery, order.change?.firstOn, day, answers),
    ]),
  );
  const dated = deliveries.filter(({ no }) => days.get(no) !== undefined);
  const allDays: Question | null =
    order.asksDays && dated.length > 0
      ? {
          key: "days",
          kind: "DAYS",
          basis: basisOf(
            dated.map(({ no, amount }) => [no, amount, days.get(no)]),
          ),
        }
      : null;
  for (const { delivery, on } of (allDays &&
    answerTo(answers, allDays)?.days) ??
    [])
    days.set(delivery, on);

  const making = lines.map(makeQuestion);
  const makes = new Map(
    lines.map(({ no, kind, product }, index) => {
      const question = making[index]!;
      const answer = question && answerTo(answers, question);
      const productId = answer?.productId ?? product?.id;
      return [
        no,
        kind === "TEXT" || answer?.choice === "NO_JOB" || !productId
          ? null
          : {
              productId,
              perPallet: answer?.perPallet ?? product?.perPallet ?? undefined,
            },
      ];
    }),
  );

  const questions = [...asked, discount, ...day, allDays, ...making].filter(
    (question) => question !== null,
  );
  return {
    questions,
    open: questions.filter((question) => !answerTo(answers, question)),
    prices,
    made: new Map(
      lines.map((line, index) => [
        line.no,
        madeOf(line, asked[index]!, answers),
      ]),
    ),
    makes,
    days,
    discount:
      discountAnswer?.choice === "OTHER"
        ? discountAnswer.discount
        : order.discount?.value,
  };
}

/** What we send and the customer wrote otherwise: they have to agree. */
export interface Differs {
  readonly prices: {
    readonly line: number;
    readonly theirSatang: number;
    readonly ourSatang: number;
  }[];
  readonly days: {
    readonly line: number;
    readonly delivery: number;
    readonly theirs: string;
    readonly ours: string;
  }[];
}
export const differsOf = (
  lines: readonly {
    readonly no: number;
    readonly amount: number;
    readonly theirSatang?: number | undefined;
    readonly price?: Price | undefined;
    readonly deliveries: readonly {
      readonly no: number;
      readonly wantedOn?: string | undefined;
      readonly on?: string | undefined;
    }[];
  }[],
): Differs => ({
  prices: lines.flatMap(({ no, amount, theirSatang, price }) => {
    const ourSatang = price && paysEach(price, amount);
    return theirSatang === undefined ||
      ourSatang === undefined ||
      ourSatang === theirSatang
      ? []
      : [{ line: no, theirSatang, ourSatang }];
  }),
  days: lines.flatMap(({ no: line, deliveries }) =>
    deliveries.flatMap(({ no: delivery, wantedOn, on }) =>
      wantedOn === undefined || on === undefined || on === wantedOn
        ? []
        : [{ line, delivery, theirs: wantedOn, ours: on }],
    ),
  ),
});
/** The questions behind them, which open again when the customer says no. */
export const questionsBehind = ({ prices, days }: Differs) =>
  new Set([
    ...prices.map(({ line }) => lineKey("price", line)),
    ...days.map(({ theirs }) => `day:${theirs}`),
    ...(days.length > 0 ? ["days"] : []),
  ]);

/* ---------- who may answer ---------- */

/**
 * What this person may answer. Customer contact can always keep what was
 * quoted; only the role of a question can go away from it.
 */
export function choicesFor(
  question: Pick<Question, "kind" | "price">,
  rights: OrderRights,
): Choice[] {
  const { kind, price } = question;
  const ours = price?.ourSatang !== undefined;
  const theirs = price?.theirSatang !== undefined;
  const contact = rights.has("CONTACT");
  switch (kind) {
    case "PRICE_DIFFERS":
      return rights.has("PRICE")
        ? ["TAKE", "KEEP", "OTHER"]
        : contact
          ? ["KEEP"]
          : [];
    case "PRICE_NEEDED":
      return rights.has("PRICE")
        ? [
            ...(theirs ? (["TAKE"] as const) : []),
            ...(ours ? (["KEEP"] as const) : []),
            "OTHER",
          ]
        : [];
    case "NEW_ITEM":
      return rights.has("PRICE") ? ["KEEP", "OTHER"] : contact ? ["KEEP"] : [];
    case "DISCOUNT":
      return rights.has("PRICE") ? ["KEEP", "OTHER"] : [];
    case "DAY":
      return rights.has("PLAN")
        ? ["TAKE", "KEEP", "OTHER"]
        : contact
          ? ["KEEP"]
          : [];
    case "DAYS":
      return rights.has("PLAN") ? ["KEEP", "OTHER"] : [];
    case "MAKE":
      return rights.has("PLAN") ? ["OTHER", "NO_JOB"] : [];
    case "LOW_PRICE":
      return rights.has("APPROVE") ? ["ALLOW", "REFUSE"] : [];
    case "CREDIT":
      return rights.has("APPROVE")
        ? ["ALLOW", "DEPOSIT"]
        : contact
          ? ["DEPOSIT"]
          : [];
    case "SEND":
      return rights.has("PLAN") ? ["TAKE", "OTHER"] : [];
  }
}

export const QUESTION_STATES = [
  /** With Customer contact, who answers it or asks its role. */
  "NEW",
  "ASKED",
  "ANSWERED",
] as const;
export type QuestionState = (typeof QUESTION_STATES)[number];

/** The steps an order waits for while it is checked. */
export function orderWaitsFor(
  questions: readonly {
    readonly kind: QuestionKind;
    readonly state: QuestionState;
  }[],
): OrderStep[] {
  const open = questions.filter(({ state }) => state !== "ANSWERED");
  // Nothing open: Customer contact confirms it.
  if (open.length === 0) return ["CONTACT"];
  const steps = new Set(
    open.map(({ kind, state }): OrderStep =>
      state === "NEW" ? "CONTACT" : QUESTIONS[kind].step,
    ),
  );
  return ORDER_STEPS.filter((step) => steps.has(step));
}

/**
 * The open questions by who has them, as somebody may know them. A low price
 * is with the Price approver; who may not see profit reads that the Price
 * setter is not finished, as with a quotation.
 */
export function openSeen(
  order: {
    readonly open: readonly {
      readonly step: OrderStep;
      readonly count: number;
    }[];
    readonly asksLowPrice?: boolean | undefined;
  },
  sees: SeesOrder | null,
): { step: OrderStep; count: number }[] {
  const counts = new Map(order.open.map(({ step, count }) => [step, count]));
  if (order.asksLowPrice && !sees?.profit) {
    counts.set("APPROVE", (counts.get("APPROVE") ?? 1) - 1);
    counts.set("PRICE", (counts.get("PRICE") ?? 0) + 1);
  }
  return ORDER_STEPS.flatMap((step) => {
    const count = counts.get(step) ?? 0;
    return count > 0 ? [{ step, count }] : [];
  });
}

/* ---------- the history ---------- */

export const ORDER_EVENT_KINDS = [
  "CREATED",
  "CHANGED",
  "ASKED",
  "ANSWERED",
  "REOPENED",
  "CONFIRMED",
  "AGREED",
  "REFUSED",
  "STARTED_BEFORE_AGREED",
  "DEPOSIT_CAME",
  /** Written down by mistake. */
  "DEPOSIT_TAKEN_BACK",
  /** Less came than agreed, and somebody asked if the work may start. */
  "LESS_DEPOSIT_ASKED",
  "LESS_DEPOSIT_ALLOWED",
  "LESS_DEPOSIT_REFUSED",
  "STARTED_BEFORE_DEPOSIT",
  "JOBS_MADE",
  /** With a change of the order, or when its rest was closed. */
  "JOBS_CHANGED",
  "NEW_VERSION",
  "CHANGE_STARTED",
  "CHANGE_GIVEN_UP",
  /** The change is agreed, and the order runs by it now. */
  "CHANGE_APPLIED",
  "REST_CLOSED",
  /** Everything arrived, or nothing is left to come. */
  "CLOSED",
  /** It was closed, and something came back. */
  "OPENED_AGAIN",
  "DROPPED",
  "FILE_ADDED",
  "FILE_REMOVED",
  /** Boxes that were here were booked for a delivery, or kept. */
  "STOCK_USED",
  /** Some of what waits goes on a day. */
  "SENDS",
  /** A truck took more than was sent, so less of it is asked. */
  "SEND_LESS",
  "SEND_TAKEN_BACK",
  /** The reminder: the customer was asked, or the boxes stay longer. */
  "ASKED_CUSTOMER",
  "KEPT_LONGER",
] as const;
export type OrderEventKind = (typeof ORDER_EVENT_KINDS)[number];

/** Not for the Planner, whatever they say. */
const SECRET_EVENTS: ReadonlySet<OrderEventKind> = new Set([
  "FILE_ADDED",
  "FILE_REMOVED",
  "DEPOSIT_CAME",
  "DEPOSIT_TAKEN_BACK",
  "LESS_DEPOSIT_ASKED",
  "LESS_DEPOSIT_ALLOWED",
  "LESS_DEPOSIT_REFUSED",
]);
/** Seen as a line of the history, and with the words somebody wrote. */
export function orderEventSeen(
  event: {
    readonly kind: OrderEventKind;
    readonly question?: QuestionKind | undefined;
  },
  sees: SeesOrder,
) {
  // A file of theirs shows prices, and its name may say one.
  const secret = SECRET_EVENTS.has(event.kind);
  return {
    line:
      (sees.money || !secret) &&
      (event.question === undefined || questionSeen(event.question, sees)),
    words: sees.money,
  };
}
