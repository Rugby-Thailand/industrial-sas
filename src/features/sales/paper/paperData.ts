import type { Decimal } from "../../../../convex/model/procurement/money";
import {
  quotationMoney,
  type LineDiscount,
  type QuotationMoney,
  type WholeDiscount,
} from "../../../../convex/model/sales/money";
import { priceArgs, type PriceDraft } from "../priceDraft";
import type { QuotationDetail, QuotationOffer } from "../salesApi";

export interface PaperMoney extends Omit<
  QuotationMoney,
  "goodsSatang" | "lines"
> {
  readonly lines: readonly {
    readonly offSatang: number;
    readonly netSatang: number;
  }[];
}

/**
 * Everything on a paper, and nothing else: no cost, no profit, and nothing
 * about who looks at it. The customer's own page and the order confirmation
 * can give the same.
 */
export interface PaperData {
  readonly number: string;
  readonly versionNo: number;
  readonly lines: readonly {
    readonly text: string;
    readonly unit: string;
    /** `null` is a price nobody set yet. */
    readonly quantities: readonly (Decimal & {
      readonly eachSatang: number | null;
    })[];
    readonly chosen: number;
    readonly discount?: LineDiscount | undefined;
  }[];
  readonly discount?: WholeDiscount | undefined;
  readonly terms: QuotationOffer["terms"];
  readonly note?: string | undefined;
  readonly names: Omit<QuotationOffer["paper"], "files">;
  /** The sums under the lines; `null` when an amount is too large. */
  readonly money: PaperMoney | null;
  /** The customer said yes to this version. */
  readonly accepted?:
    | {
        readonly name?: string | undefined;
        readonly poNumber?: string | undefined;
        /** `YYYY-MM-DD` */
        readonly on?: string | undefined;
      }
    | undefined;
}

type Accepted = PaperData["accepted"];

/** The sums of a paper, with the server's own function. */
function withMoney(paper: Omit<PaperData, "money">): PaperData {
  const sums = quotationMoney(
    paper.lines.map(({ quantities, chosen, discount }) => ({
      quantity: quantities[chosen]!,
      eachSatang: quantities[chosen]!.eachSatang ?? 0,
      discount,
      costSatang: null,
    })),
    {
      discount: paper.discount,
      depositBps: paper.terms.depositBps,
      limitBps: 0,
    },
  );
  return { ...paper, money: sums?.money ?? null };
}

/** The paper as it is saved; `null` when this person may not see a price. */
export function paperOf(
  quotation: QuotationDetail,
  accepted?: Accepted,
): PaperData | null {
  const { offer } = quotation;
  if (offer === undefined) return null;
  const priced = new Map(offer.lines.map((line) => [line.lineId, line]));
  return withMoney({
    number: quotation.number,
    versionNo: quotation.versionNo,
    lines: quotation.lines.map(({ lineId, text, unit, quantities }) => {
      const price = priced.get(lineId);
      return {
        text,
        unit,
        quantities: quantities.map((quantity, index) => ({
          ...quantity,
          eachSatang: price?.eachSatang[index] ?? null,
        })),
        chosen: price?.chosen ?? 0,
        discount: price?.discount,
      };
    }),
    discount: offer.discount,
    terms: offer.terms,
    note: offer.note,
    names: offer.paper,
    accepted,
  });
}

/** The paper with what is typed and not saved yet. */
export function paperOfDraft(
  quotation: QuotationDetail,
  draft: PriceDraft,
  today: string | undefined,
): PaperData | null {
  const saved = paperOf(quotation);
  if (saved === null) return null;
  const { discount, terms, note } = priceArgs(draft, false);
  return withMoney({
    ...saved,
    lines: draft.lines,
    discount,
    terms,
    note,
    names: { ...saved.names, ...(today === undefined ? {} : { date: today }) },
  });
}
