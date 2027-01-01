import { withMoney, type PaperData } from "../paper/paperData";
import { quantityOf, amountOf } from "../../../../convex/model/sales/orders";
import type { OrderDetail } from "./orderApi";
import { itemName } from "./useOrderCommand";

/**
 * The confirmation of an order as the customer gets it; `null` for the
 * Planner, who has no price. It says no cost, and nothing about who looks.
 */
export function orderPaperOf(
  order: OrderDetail,
  dayOf: (instant: number) => string,
  today: string | undefined,
  /** Chosen on the page and not confirmed yet. */
  pays = order.offer?.pays,
): PaperData | null {
  const { offer, lines, differs } = order;
  if (!offer) return null;
  const name = (no: number) =>
    itemName(lines.find((line) => line.no === no)?.text);
  const confirmed = order.versions.find(
    ({ versionNo }) => versionNo === order.versionNo,
  )?.confirmed;
  // Not confirmed yet: it would carry today's date.
  const date = offer.paper.date ?? (confirmed ? dayOf(confirmed.at) : today);
  // Whoever has no name yet is known by their email address, and that is
  // never on a paper. Once confirmed, the server says who it was, or nobody.
  const sentBy =
    offer.paper.sentBy ??
    (confirmed || !order.contact || order.contact.includes("@")
      ? undefined
      : order.contact);
  const { validUntil: _, deliveryOn: __, ...terms } = offer.terms;
  return withMoney({
    number: order.number,
    versionNo: order.versionNo,
    lines: lines.map(({ no, text, unit, quantity }) => {
      const price = offer.lines.find(({ line }) => line === no)?.price;
      return {
        text,
        unit,
        quantities: [{ ...quantity, eachSatang: price?.eachSatang ?? null }],
        chosen: 0,
        discount: price?.discount,
      };
    }),
    discount: offer.discount,
    terms,
    names: {
      ...offer.paper,
      ...(date !== undefined && { date }),
      ...(sentBy !== undefined && { sentBy }),
    },
    accepted:
      order.agreement === "AGREED" ? { name: order.agreedBy } : undefined,
    order: {
      poNumber: order.poNumber,
      quotation: order.quotation?.number,
      pays,
      differs: {
        prices: (differs.prices ?? []).map(
          ({ line, theirSatang, ourSatang }) => ({
            item: name(line),
            theirSatang,
            ourSatang,
          }),
        ),
        days: differs.days.flatMap(({ line: no, delivery, theirs, ours }) => {
          const line = lines.find((one) => one.no === no);
          const quantity = line?.deliveries.find(
            (one) => one.no === delivery,
          )?.quantity;
          return line && quantity
            ? [{ item: name(no), quantity, unit: line.unit, theirs, ours }]
            : [];
        }),
      },
      deliveries: lines.flatMap(({ no, kind, unit, deliveries, later }, at) => {
        const item = { no: at + 1, item: name(no), unit };
        // What has neither a day nor a place is one row: when they ask.
        const open = deliveries
          .filter(({ on, place }) => on === undefined && !place)
          .reduce(
            (sum, { quantity }) => sum + amountOf(quantity),
            later ? amountOf(later) : 0,
          );
        const said = deliveries.filter(({ on, place }) => on ?? place);
        return [
          ...said.map(({ quantity, on, place }) => ({
            ...item,
            quantity,
            on: on ?? null,
            place,
          })),
          // Nobody waits for a day of a repair or a delivery itself.
          ...(open > 0 && (kind === "PRODUCT" || said.length > 0)
            ? [{ ...item, quantity: quantityOf(open), on: null }]
            : []),
        ];
      }),
    },
  });
}
