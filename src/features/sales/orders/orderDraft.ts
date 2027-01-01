/**
 * What the customer ordered, as somebody types it. A day they did not say
 * stays empty and is sent as no day at all.
 */
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Decimal } from "../../../../convex/model/procurement/money";
import {
  amountOf,
  ORDER_LIMITS as LIMITS,
  quantityOf,
} from "../../../../convex/model/sales/orders";
import { DEFAULT_UNIT } from "../costDraft";
import type {
  KnownItem,
  OrderDetail,
  OrderLine,
  OrderProduct,
} from "./orderApi";

/** `REST`: all that the other days leave. `null`: not typed yet. */
export type DayQuantity = Decimal | "REST" | null;
export interface DayDraft {
  /** For the page only. */
  readonly id: string;
  /** The number it was saved with; it keeps the answers that were given. */
  readonly no?: number;
  readonly quantity: DayQuantity;
  /** `YYYY-MM-DD`, or empty: they did not say. */
  readonly wantedOn: string;
  readonly place: string;
  /** Kept as they are: the page of the deliveries changes them (part O3). */
  readonly siteId?: Id<"customerSites">;
  readonly fromStock?: Decimal;
}
export interface LineDraft {
  readonly id: string;
  readonly no?: number;
  readonly kind: "PRODUCT" | "TEXT";
  readonly productId?: Id<"finishedGoodsProducts">;
  readonly text: string;
  readonly unit: string;
  readonly quantity: Decimal | null;
  /** The price each on their paper; `null` when there is none. */
  readonly theirSatang: number | null;
  /** No jobs until they need it. Kept as it is, like `fromStock`. */
  readonly whenNeeded?: true;
  /** Always one at least. */
  readonly days: readonly DayDraft[];
}
export type OrderCameBy = NonNullable<OrderDetail["cameBy"]>;
/** `LINK` is only said by the customer's own page. */
export const ORDER_CAME_BY: readonly OrderCameBy[] = [
  "LINE",
  "EMAIL",
  "PHONE",
  "PAPER",
  "OTHER",
];
export interface OrderDraft {
  readonly poNumber: string;
  readonly cameBy: OrderCameBy | "";
  /** What they wrote or said, in their words. */
  readonly said: string;
  readonly lines: readonly LineDraft[];
}
export const EMPTY_ORDER: OrderDraft = {
  poNumber: "",
  cameBy: "",
  said: "",
  lines: [],
};

let last = 0;
const newId = () => `new-${(last += 1)}`;
export const newDay = (quantity: DayQuantity): DayDraft => ({
  id: newId(),
  quantity,
  wantedOn: "",
  place: "",
});
/** An item with only what is known of it: how many is never filled in. */
export const newLine = (
  item: Partial<Pick<LineDraft, "kind" | "productId" | "unit">> & {
    readonly text: string;
  },
): LineDraft => ({
  id: newId(),
  kind: "PRODUCT",
  unit: DEFAULT_UNIT,
  quantity: null,
  theirSatang: null,
  days: [newDay("REST")],
  ...item,
});
export const lineOfKnown = ({ kind, productId, text, unit }: KnownItem) =>
  newLine({ kind, text, unit, ...(productId ? { productId } : {}) });
export const lineOfProduct = ({ productId, name, unit }: OrderProduct) =>
  newLine({ productId, text: name, unit });

function lineDraftOf(line: OrderLine, theirSatang: number | undefined) {
  const { no, kind, productId, text, unit, quantity, deliveries } = line;
  // The last day follows the number of pieces when all have a day.
  const follows = line.later === undefined ? deliveries.length - 1 : -1;
  const days = deliveries.map((delivery, index): DayDraft => ({
    id: `day-${delivery.no}`,
    no: delivery.no,
    quantity: index === follows ? "REST" : delivery.quantity,
    wantedOn: delivery.wantedOn ?? "",
    place: delivery.place ?? "",
    ...(delivery.siteId ? { siteId: delivery.siteId } : {}),
    ...(delivery.fromStock ? { fromStock: delivery.fromStock } : {}),
  }));
  return {
    id: `line-${no}`,
    no,
    kind,
    ...(productId ? { productId } : {}),
    text,
    unit,
    quantity,
    theirSatang: theirSatang ?? null,
    ...(line.whenNeeded ? { whenNeeded: true } : {}),
    days:
      days.length > 0
        ? days
        : [
            {
              id: `line-${no}-day`,
              quantity: "REST",
              wantedOn: "",
              place: "",
            },
          ],
  } satisfies LineDraft;
}
export function orderDraftOf(order: OrderDetail): OrderDraft {
  return {
    poNumber: order.poNumber ?? "",
    cameBy: order.cameBy ?? "",
    said: order.offer?.said ?? "",
    lines: order.lines.map((line) =>
      lineDraftOf(
        line,
        order.offer?.lines.find((one) => one.line === line.no)?.theirSatang,
      ),
    ),
  };
}

/** What the days with a number leave, in thousandths; below 0 is too many. */
export function restOf({ quantity, days }: LineDraft): number {
  return days.reduce(
    (rest, day) =>
      day.quantity === null || day.quantity === "REST"
        ? rest
        : rest - amountOf(day.quantity),
    quantity ? amountOf(quantity) : 0,
  );
}
const saysNothing = ({ wantedOn, place, fromStock }: DayDraft) =>
  wantedOn === "" && place.trim() === "" && fromStock === undefined;
/** Never more from stock than what goes that day. */
const stockFor = ({ fromStock }: DayDraft, quantity: Decimal) =>
  fromStock && amountOf(fromStock) > amountOf(quantity) ? quantity : fromStock;
/** Pieces they gave no day for. */
export function withoutDay(line: LineDraft): Decimal | null {
  const dated = line.days.filter(({ wantedOn }) => wantedOn !== "");
  if (dated.some(({ quantity }) => quantity === "REST")) return null;
  const rest = restOf({ ...line, days: dated });
  return rest > 0 ? quantityOf(rest) : null;
}

export interface MissingInOrder {
  readonly code: string;
  /** As the server names it, such as `lines.0.quantity`. */
  readonly field?: string;
}
/** What the server would refuse, said before it is asked. */
export function missingInOrder({ lines }: OrderDraft): MissingInOrder | null {
  if (lines.length === 0) return { code: "LINE_MISSING" };
  for (const [index, line] of lines.entries()) {
    const at = `lines.${index}`;
    if (line.text.trim() === "")
      return { code: "TEXT_MISSING", field: `${at}.text` };
    if (line.quantity === null)
      return { code: "QUANTITY_MISSING", field: `${at}.quantity` };
    if (line.unit.trim() === "")
      return { code: "UNIT_MISSING", field: `${at}.unit` };
    if (line.days.some((day) => day.quantity === null && !saysNothing(day)))
      return { code: "DAY_QUANTITY_MISSING", field: `${at}.deliveries` };
    if (restOf(line) < 0)
      return { code: "MORE_THAN_ORDERED", field: `${at}.deliveries` };
  }
  return null;
}

/** For the server. What they did not say is not in it at all. */
export const orderArgs = ({ poNumber, cameBy, said, lines }: OrderDraft) => ({
  ...(poNumber.trim() ? { poNumber } : {}),
  ...(cameBy ? { cameBy } : {}),
  ...(said.trim() ? { said } : {}),
  lines: lines.map((line) => ({
    ...(line.no === undefined ? {} : { no: line.no }),
    kind: line.kind,
    ...(line.productId ? { productId: line.productId } : {}),
    text: line.text,
    unit: line.unit,
    quantity: line.quantity ?? { units: 0, scale: 0 },
    ...(line.theirSatang === null ? {} : { theirSatang: line.theirSatang }),
    ...(line.whenNeeded && line.kind === "PRODUCT" ? { whenNeeded: true } : {}),
    deliveries: line.days.flatMap((day) => {
      const quantity =
        day.quantity === "REST"
          ? restOf(line) > 0
            ? quantityOf(restOf(line))
            : null
          : day.quantity;
      if (saysNothing(day) || quantity === null) return [];
      const fromStock =
        line.kind === "PRODUCT" ? stockFor(day, quantity) : undefined;
      return [
        {
          ...(day.no === undefined ? {} : { no: day.no }),
          quantity,
          ...(day.wantedOn ? { wantedOn: day.wantedOn } : {}),
          ...(day.place.trim() ? { place: day.place } : {}),
          ...(day.siteId ? { siteId: day.siteId } : {}),
          ...(fromStock ? { fromStock } : {}),
        },
      ];
    }),
  })),
});
export type OrderArgs = ReturnType<typeof orderArgs>;
export const isFull = (draft: OrderDraft) => draft.lines.length >= LIMITS.lines;
