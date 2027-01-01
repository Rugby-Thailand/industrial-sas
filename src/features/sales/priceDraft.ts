/** The whole price while it is being set, and what is sent to save it. */
import {
  offeredMoney,
  quotationMoney,
  type WholeDiscount,
} from "../../../convex/model/sales/money";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  replacesCost,
  type Rights,
} from "../../../convex/model/sales/quotations";
import {
  firstPrice,
  otherQuantities,
  pricedLine,
  setPays,
  setQuantity,
  sameQuantity,
  type PriceLine,
} from "./priceLine";
import { DEFAULT_UNIT } from "./costDraft";
import { quantitiesIn } from "./numbers";
import type {
  QuotationDetail,
  QuotationRequest,
  QuotationTerms,
} from "./salesApi";

export interface PriceDraft {
  readonly lines: readonly PriceLine[];
  readonly discount?: WholeDiscount | undefined;
  readonly terms: QuotationTerms;
  readonly note: string;
}

/** 30 days, the way a price usually holds. */
const HOLDS_DAYS = 30;
const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

/**
 * What the Price setter starts with: what is saved, a proposed price for a
 * line with a cost, the day the customer needs it and a last day of the price.
 */
export function priceDraftOf(
  quotation: QuotationDetail,
  {
    today,
    limitBps,
  }: { readonly today?: string | undefined; readonly limitBps: number },
): PriceDraft {
  const { offer, costs, lines, request } = quotation;
  const priced = new Map(offer?.lines.map((line) => [line.lineId, line]));
  const costed = new Map(costs?.map((cost) => [cost.lineId, cost]));
  // An older version stays as it was.
  const open =
    quotation.status === "PRICING" &&
    quotation.versionNo === quotation.versions[0]?.versionNo;
  const terms: QuotationTerms = offer?.terms ?? { paymentDays: 30 };
  const deliveryOn = terms.deliveryOn ?? (open ? request.neededOn : undefined);
  const past =
    today !== undefined &&
    (terms.validUntil === undefined || terms.validUntil < today);
  const validUntil =
    open && past ? addDays(today, HOLDS_DAYS) : terms.validUntil;
  return {
    lines:
      open && lines.length === 0
        ? [askedLine(request)]
        : lines.map((line) => {
            const price = priced.get(line.lineId);
            const saved = costed.get(line.lineId);
            const cost = saved
              ? { eachE4: saved.eachE4, extras: saved.extras }
              : null;
            return {
              lineId: line.lineId,
              kind: line.kind,
              productId: line.productId,
              text: line.text,
              unit: line.unit,
              addedBy: line.addedBy,
              quantities: line.quantities.map((quantity, index) => ({
                ...quantity,
                eachSatang:
                  price?.eachSatang[index] ??
                  (open ? firstPrice(quantity, cost, index, limitBps) : null),
              })),
              chosen: price?.chosen ?? 0,
              discount: price?.discount,
              cost,
            };
          }),
    discount: offer?.discount,
    terms: {
      ...terms,
      ...(deliveryOn === undefined ? {} : { deliveryOn }),
      ...(validUntil === undefined ? {} : { validUntil }),
    },
    note: offer?.note ?? "",
  };
}

/** Priced without a cost: what the customer asked for is the first line. */
function askedLine({ what, quantities }: QuotationRequest): PriceLine {
  const asked = quantitiesIn(quantities);
  return {
    ...newPriceLine(what, DEFAULT_UNIT),
    kind: "PRODUCT",
    quantities: (asked.length > 0 ? asked : [ONE]).map((quantity) => ({
      ...quantity,
      eachSatang: null,
    })),
  };
}
const ONE = { units: 1, scale: 0 } as const;
/** A line of the Price setter's own, such as delivery. */
export const newPriceLine = (text: string, unit: string): PriceLine => ({
  kind: "TEXT",
  text,
  unit,
  addedBy: "PRICE",
  quantities: [{ ...ONE, eachSatang: null }],
  chosen: 0,
  cost: null,
});

/** As the server does it (`workOut`). */
export const priceSums = (draft: PriceDraft, limitBps: number) =>
  offeredMoney(
    draft.lines.map((line) => ({
      chosen: pricedLine(line),
      others: otherQuantities(line).map((index) => pricedLine(line, index)),
    })),
    {
      discount: draft.discount,
      depositBps: draft.terms.depositBps,
      earlyBps: draft.terms.earlyBps,
      limitBps,
    },
  );
/** Whether it is only under the limit for somebody who pays early. */
export const underByEarly = (draft: PriceDraft, limitBps: number) =>
  priceSums(draft, limitBps)?.profit.under === true &&
  priceSums({ ...draft, terms: { ...draft.terms, earlyBps: 0 } }, limitBps)
    ?.profit.under === false;

/** Whether only a quantity that does not count in the total is under it. */
export const underByOther = (draft: PriceDraft, limitBps: number) =>
  priceSums(draft, limitBps)?.profit.under === true &&
  quotationMoney(
    draft.lines.map((line) => pricedLine(line)),
    { discount: draft.discount, earlyBps: draft.terms.earlyBps, limitBps },
  )?.profit.under === false;

/** What is missing before it can go to the customer, the first thing first. */
export type Missing =
  | { readonly code: "LINE_MISSING" | "VALID_UNTIL_NEEDED" }
  | {
      readonly code: "TEXT_MISSING" | "UNIT_MISSING" | "PRICE_MISSING";
      readonly line: number;
    };
export function missingInPrice(
  draft: PriceDraft,
  today: string | undefined,
): Missing | null {
  if (draft.lines.length === 0) return { code: "LINE_MISSING" };
  for (const [index, line] of draft.lines.entries()) {
    if (!line.text.trim()) return { code: "TEXT_MISSING", line: index };
    if (!line.unit.trim()) return { code: "UNIT_MISSING", line: index };
    if (line.quantities.some(({ eachSatang }) => eachSatang === null))
      return { code: "PRICE_MISSING", line: index };
  }
  const { validUntil } = draft.terms;
  return validUntil === undefined || (today !== undefined && validUntil < today)
    ? { code: "VALID_UNTIL_NEEDED" }
    : null;
}

type Filled<T> = {
  [Key in keyof T as undefined extends T[Key] ? never : Key]: T[Key];
} & {
  [Key in keyof T as undefined extends T[Key] ? Key : never]?: Exclude<
    T[Key],
    undefined
  >;
};
/** Without the fields that are not there. */
const filled = <T extends object>(value: T) =>
  Object.fromEntries(
    Object.entries(value).filter(([, one]) => one !== undefined),
  ) as Filled<T>;

/** The arguments of `prices.save`, besides who and when. */
export function priceArgs(draft: PriceDraft, mayCost: boolean) {
  const { discount, terms, note } = draft;
  return {
    lines: draft.lines.map((line) =>
      filled({
        lineId: line.lineId as Id<"salesQuotationLines"> | undefined,
        kind: line.kind,
        productId: line.productId as Id<"finishedGoodsProducts"> | undefined,
        text: line.text,
        unit: line.unit,
        quantities: line.quantities.map(({ units, scale, eachSatang }) => ({
          units,
          scale,
          ...(eachSatang === null ? {} : { eachSatang }),
        })),
        chosen: line.chosen,
        discount: line.discount?.value ? line.discount : undefined,
        // Only somebody who may set it says what a Cost maker's line costs.
        cost:
          line.addedBy === "COST" && !mayCost
            ? undefined
            : line.cost && {
                eachE4: [...line.cost.eachE4],
                extras: [...line.cost.extras],
              },
      }),
    ),
    ...(discount?.value ? { discount } : {}),
    terms: filled({ ...terms }),
    ...(note.trim() ? { note } : {}),
  };
}

type Wishes = NonNullable<NonNullable<QuotationDetail["answer"]>["wishes"]>;
/**
 * What the customer asked for, put into the price. `unknown` is a quantity
 * whose cost is not known: only the Cost maker can say what it costs.
 */
export function withWishes(
  draft: PriceDraft,
  wishes: Wishes,
  mayCost: boolean,
): { readonly draft: PriceDraft; readonly unknown: boolean } {
  let unknown = false;
  const lines = [...draft.lines];
  for (const { position, quantity, eachSatang } of wishes) {
    let line = lines[position];
    if (!line) continue;
    if (quantity) {
      const place = line.quantities.findIndex((one) =>
        sameQuantity(one, quantity),
      );
      if (place !== -1) line = { ...line, chosen: place };
      else if (line.cost === null || line.addedBy === "PRICE" || mayCost) {
        const changed = setQuantity(line, line.chosen, quantity);
        if (changed.ok) line = changed.value;
      } else unknown = true;
    }
    if (eachSatang !== undefined) {
      const changed = setPays(line, eachSatang);
      if (changed.ok) line = changed.value;
    }
    lines[position] = line;
  }
  return { draft: { ...draft, lines }, unknown };
}

/**
 * An item of the Cost maker is gone from the price. The server keeps this from
 * the first save without it. Whoever makes the cost too may take it out.
 */
export const costLineTaken = (
  { profit, lines }: Pick<QuotationDetail, "profit" | "lines">,
  draft: PriceDraft,
  rights: Rights,
) =>
  profit?.costLineTaken === true ||
  (!rights.has("COST") &&
    lines.some(
      ({ lineId, addedBy }) =>
        addedBy === "COST" &&
        !draft.lines.some((line) => line.lineId === lineId),
    ));

/** Why the price, as it is typed, needs a yes or a second look. */
export function priceNeeds(
  draft: PriceDraft,
  sums: ReturnType<typeof priceSums>,
  taken: boolean,
) {
  // A line without a price yet is not a low price.
  const complete = draft.lines.every((line) =>
    line.quantities.every(({ eachSatang }) => eachSatang !== null),
  );
  return {
    under: complete && (sums?.profit.under ?? false),
    replaced: complete && replacesCost(taken, draft.lines),
    loses: complete && sums !== null && sums.profit.profitSatang < 0,
  };
}
