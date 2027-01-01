/**
 * The order as it runs, ready to be changed. The server asks only about what
 * differs from it, so each delivery is sent with the day it has, and no price
 * of theirs unless somebody types a new one.
 */
import type { OrderDetail } from "./orderApi";
import { orderDraftOf, type OrderDraft } from "./orderDraft";

export function changeDraftOf(order: OrderDetail): OrderDraft {
  const draft = orderDraftOf(order);
  return {
    ...draft,
    lines: draft.lines.map((line) => {
      const agreed = order.lines.find(({ no }) => no === line.no);
      return {
        ...line,
        theirSatang: null,
        days: line.days.map((day) => ({
          ...day,
          wantedOn:
            agreed?.deliveries.find(({ no }) => no === day.no)?.on ?? "",
        })),
      };
    }),
  };
}
