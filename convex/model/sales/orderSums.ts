/**
 * What the sums of an order ask: a price under the low-price limit, and more
 * than the customer's credit limit. Both are asked of the Price approver, by
 * the same rules as every other question (`orders.ts`). Also what a deposit
 * needs before the work starts. Pure.
 */
import { WHOLE_BPS, type QuotationMoney } from "./money";
import {
  answerTo,
  basisOf,
  QUESTIONS,
  type Answers,
  type Compared,
  type Credit,
  type Question,
} from "./orders";

/** Until somebody with the right says another percent. */
export const DEPOSIT_BPS = 3_000;
/** The deposit that is asked first, over the credit limit. */
export const firstDeposit = (agreedBps: number | undefined) =>
  Math.max(DEPOSIT_BPS, agreedBps ?? 0);

export const CREDIT_KEY = "credit";
export const LOW_PRICE_KEY = "lowPrice";

export interface SumsFacts {
  /** With every discount and VAT, by the prices as they are now. */
  readonly totalSatang: number;
  /** Missing: the customer has no limit, so nothing is asked. */
  readonly credit?:
    | {
        readonly limitSatang: number;
        readonly owedSatang: number;
        /** There are more orders than one look adds up. */
        readonly more: boolean;
      }
    | undefined;
  /** Missing: the profit is fine, or this price was allowed already. */
  readonly low?:
    | {
        /** Stands for exactly these prices, costs, discounts and numbers. */
        readonly priceKey: string;
        /**
         * Asked whatever the profit: an item with a known cost went, and one
         * without a known cost has a price that was said in this order.
         */
        readonly replaced?: boolean;
      }
    | undefined;
}

/**
 * Asked once every item has a price. A yes counts for a total, and for a sum
 * over the limit, up to those it was given for. So it is asked again when the
 * order gets bigger or they owe more, and not when either gets smaller.
 */
function creditQuestion(
  { totalSatang, credit }: SumsFacts,
  answers: Answers,
): Question | null {
  if (credit === undefined) return null;
  const { limitSatang, owedSatang, more } = credit;
  const overSatang = owedSatang + totalSatang - limitSatang;
  if (overSatang <= 0 && !more) return null;
  const facts: Credit = {
    limitSatang,
    owedSatang,
    totalSatang,
    overSatang: Math.max(0, overSatang),
  };
  const given = answers.get(CREDIT_KEY);
  const stands =
    given?.answer !== undefined &&
    !given.isNew &&
    given.credit !== undefined &&
    given.credit.totalSatang >= totalSatang &&
    given.credit.overSatang >= facts.overSatang;
  return {
    key: CREDIT_KEY,
    kind: "CREDIT",
    basis: stands
      ? given.basis
      : basisOf(totalSatang, owedSatang, limitSatang, more),
    credit: facts,
  };
}

/**
 * While an item waits for its price there is no total to ask about, but what
 * was answered for another total is not forgotten.
 */
function creditKept({ credit }: SumsFacts, answers: Answers): Question | null {
  const given = answers.get(CREDIT_KEY);
  return credit && given?.answer && given.credit
    ? {
        key: CREDIT_KEY,
        kind: "CREDIT",
        basis: given.basis,
        credit: given.credit,
      }
    : null;
}

/** The questions of `compareOrder`, with those its sums ask. */
export function withSums(
  compared: Compared,
  facts: SumsFacts,
  answers: Answers,
): Compared {
  const priced =
    compared.prices.size > 0 &&
    [...compared.prices.values()].every((price) => price !== null);
  // Whether a price is low is clear once nobody changes it any more.
  const settled =
    priced && !compared.open.some(({ kind }) => QUESTIONS[kind].money);
  const credit = (priced ? creditQuestion : creditKept)(facts, answers);
  const low: Question | null =
    settled && facts.low
      ? {
          key: LOW_PRICE_KEY,
          kind: "LOW_PRICE",
          basis: facts.low.priceKey,
          replaced: facts.low.replaced ? true : undefined,
        }
      : null;
  const more = [credit, low].filter((question) => question !== null);
  const answer = credit && answerTo(answers, credit);
  return {
    ...compared,
    questions: [...compared.questions, ...more],
    open: [
      ...compared.open,
      ...more.filter((question) => !answerTo(answers, question)),
    ],
    depositBps: answer?.choice === "DEPOSIT" ? answer.depositBps : undefined,
  };
}

/**
 * The items a low price comes from: those that are under the limit with their
 * part of the discount on the whole and the one for paying early. When the
 * whole is under it, one is.
 */
export function linesUnder(
  {
    lines,
    subtotalSatang,
    netSatang,
  }: Pick<QuotationMoney, "lines" | "subtotalSatang" | "netSatang">,
  costs: readonly (number | null)[],
  limitBps: number,
  earlyBps = 0,
): number[] {
  const part =
    subtotalSatang === 0
      ? 0
      : (netSatang / subtotalSatang) * (1 - earlyBps / WHOLE_BPS);
  const known = lines.flatMap((_, index) => (costs[index] ? [index] : []));
  const under = known.filter((index) => {
    const pays = lines[index]!.netSatang * part;
    return (pays - costs[index]!) * WHOLE_BPS < pays * limitBps;
  });
  return under.length > 0 ? under : known;
}

/* ---------- the deposit ---------- */

export const DEPOSIT_WAYS = ["TRANSFER", "CASH", "CHEQUE", "OTHER"] as const;

/** How the deposit of an agreed order stands. */
export interface DepositState {
  readonly dueSatang: number;
  readonly cameSatang: number;
  /** All of it came, or none was agreed. */
  readonly complete: boolean;
  /**
   * The work may start without all of it only after the Price approver's yes:
   * less than agreed came, or it was the way past the credit limit.
   */
  readonly needsYes: boolean;
}
export function depositOf(input: {
  readonly dueSatang: number;
  readonly cameSatang: number;
  readonly overCredit: boolean;
}): DepositState {
  const { dueSatang, cameSatang, overCredit } = input;
  const complete = cameSatang >= dueSatang;
  return {
    dueSatang,
    cameSatang,
    complete,
    needsYes: !complete && (overCredit || cameSatang > 0),
  };
}
