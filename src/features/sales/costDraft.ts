/** The cost while it is worked out: the lines of the paper and their costs. */
import type { Id } from "../../../convex/_generated/dataModel";
import type { Decimal } from "../../../convex/model/procurement/money";
import type { QuantityCost } from "../../../convex/model/sales/money";
import { quantitiesIn } from "./numbers";
import type { QuotationDetail } from "./salesApi";

export interface ExtraDraft {
  readonly name: string;
  readonly amountE4: number | null;
  readonly per: "ONCE" | "EACH";
}
export interface CostLine {
  readonly lineId?: string | undefined;
  readonly kind: "PRODUCT" | "TEXT";
  readonly productId?: string | undefined;
  readonly text: string;
  readonly unit: string;
  readonly addedBy: "COST" | "PRICE";
  /** `null` is a quantity nobody typed yet. */
  readonly quantities: readonly (Decimal | null)[];
  readonly eachE4: readonly (number | null)[];
  /** Typed for this quantity. The others follow the last typed cost. */
  readonly own: readonly boolean[];
  readonly extras: readonly ExtraDraft[];
}
export interface CostDraft {
  readonly lines: readonly CostLine[];
  /** For the Price setter, about all lines together. */
  readonly note: string;
}

export const DEFAULT_UNIT = "ชิ้น";

export const newCostLine = (
  text = "",
  quantities: readonly (Decimal | null)[] = [null],
): CostLine => ({
  kind: "PRODUCT",
  text,
  unit: DEFAULT_UNIT,
  addedBy: "COST",
  quantities,
  eachE4: quantities.map(() => null),
  own: quantities.map(() => false),
  extras: [],
});

/** What is saved, or a first line from what the customer asks for. */
export function costDraftOf(quotation: QuotationDetail): CostDraft {
  const { lines, costs, request } = quotation;
  const note = quotation.costNote?.text ?? "";
  if (lines.length === 0) {
    const asked = quantitiesIn(request.quantities);
    return {
      note,
      lines: [newCostLine(request.what, asked.length > 0 ? asked : [null])],
    };
  }
  const costed = new Map(costs?.map((cost) => [cost.lineId, cost]));
  return {
    note,
    lines: lines.map((line) => {
      const cost = costed.get(line.lineId);
      const eachE4 = cost?.eachE4 ?? line.quantities.map(() => null);
      return {
        lineId: line.lineId,
        kind: line.kind,
        productId: line.productId,
        text: line.text,
        unit: line.unit,
        addedBy: line.addedBy,
        quantities: line.quantities,
        eachE4,
        own: eachE4.map((each) => each !== null && new Set(eachE4).size > 1),
        extras: cost?.extras ?? [],
      };
    }),
  };
}

export const setCostEach = (
  line: CostLine,
  index: number,
  e4: number | null,
): CostLine => {
  const own = line.own.map((mine, place) => (place === index ? true : mine));
  return {
    ...line,
    own,
    eachE4: line.eachE4.map((each, place) =>
      place === index || !own[place] ? e4 : each,
    ),
  };
};

export const addQuantity = (line: CostLine): CostLine => ({
  ...line,
  quantities: [...line.quantities, null],
  eachE4: [...line.eachE4, line.eachE4.at(-1) ?? null],
  own: [...line.own, false],
});
export const removeQuantity = (line: CostLine, index: number): CostLine => {
  const rest = <T>(list: readonly T[]) =>
    list.filter((_, place) => place !== index);
  return {
    ...line,
    quantities: rest(line.quantities),
    eachE4: rest(line.eachE4),
    own: rest(line.own),
  };
};

export const quantityCost = (line: CostLine, index: number): QuantityCost => ({
  eachE4: line.eachE4[index] ?? null,
  extras: line.extras.flatMap(({ name, amountE4, per }) =>
    amountE4 === null ? [] : [{ name, amountE4, per }],
  ),
});

/** What one costs with everything in it, for the eye; `null` is not known. */
export function costEachE4(line: CostLine, index: number): number | null {
  const quantity = line.quantities[index];
  const cost = quantityCost(line, index);
  if (!quantity || (cost.eachE4 === null && cost.extras.length === 0))
    return null;
  const pieces = quantity.units / 10 ** quantity.scale;
  return Math.round(
    cost.extras.reduce(
      (total, { amountE4, per }) =>
        total + (per === "EACH" ? amountE4 : amountE4 / pieces),
      cost.eachE4 ?? 0,
    ),
  );
}

/** Whether a number is typed that would be lost without a name for it. */
const nameless = ({ name, amountE4 }: ExtraDraft) =>
  amountE4 !== null && name.trim() === "";

export type CostMissing = {
  readonly code:
    | "TEXT_MISSING"
    | "UNIT_MISSING"
    | "QUANTITY_MISSING"
    | "COST_PARTLY"
    | "EXTRA_NAME_MISSING"
    | "COST_MISSING";
  readonly line: number;
};
/** The first thing in the way of saving, or with `finish` of handing over. */
export function missingInCost(
  { lines }: Pick<CostDraft, "lines">,
  finish: boolean,
): CostMissing | null {
  for (const [line, one] of lines.entries()) {
    if (!one.text.trim()) return { code: "TEXT_MISSING", line };
    if (one.quantities.includes(null))
      return { code: "QUANTITY_MISSING", line };
    if (!one.unit.trim()) return { code: "UNIT_MISSING", line };
    if (one.extras.some(nameless)) return { code: "EXTRA_NAME_MISSING", line };
    const known = one.eachE4.filter((each) => each !== null).length;
    if (known > 0 && known < one.eachE4.length)
      return { code: "COST_PARTLY", line };
  }
  const any = lines.some((line) => costEachE4(line, 0) !== null);
  return finish && !any ? { code: "COST_MISSING", line: 0 } : null;
}

/** The arguments of `costs.save`, once `missingInCost` finds nothing. */
export const costArgs = ({ lines, note }: CostDraft) => ({
  ...(note.trim() ? { note: note.trim() } : {}),
  lines: lines.map((line) => ({
    ...(line.lineId === undefined
      ? {}
      : { lineId: line.lineId as Id<"salesQuotationLines"> }),
    kind: line.kind,
    ...(line.productId === undefined
      ? {}
      : { productId: line.productId as Id<"finishedGoodsProducts"> }),
    text: line.text,
    unit: line.unit,
    quantities: line.quantities.flatMap((quantity) =>
      quantity ? [{ units: quantity.units, scale: quantity.scale }] : [],
    ),
    eachE4: [...line.eachE4],
    extras: [...quantityCost(line, 0).extras],
  })),
});
