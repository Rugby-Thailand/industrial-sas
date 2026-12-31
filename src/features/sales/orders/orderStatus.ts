import type { StatusTone } from "@/components/ui/statusTones";
import type {
  OrderRights,
  OrderStep,
} from "../../../../convex/model/sales/orders";
import type { OrderRow } from "./orderApi";

export interface OrderTag {
  readonly tone: StatusTone;
  /** In `SalesOrders.status`. */
  readonly key:
    | "toAnswer"
    | "ready"
    | "allAnswered"
    | "with"
    | "asked"
    | "sent"
    | "running"
    | "startedAnyway"
    | "dropped";
  readonly count: number;
  /** Whose name the word needs. */
  readonly step?: OrderStep;
}

/** Everything open that this person may answer or pass on. */
export const mineOf = (open: OrderRow["open"], rights: OrderRights) =>
  open.reduce(
    (sum, { step, count }) => sum + (rights.has(step) ? count : 0),
    0,
  );

/** One word for where an order is, as this person sees it. */
export function orderTag(
  { status, open, agreement }: Pick<OrderRow, "status" | "open" | "agreement">,
  rights: OrderRights,
): OrderTag {
  switch (status) {
    case "SENT":
      return { tone: "accent", key: "sent", count: 0 };
    case "RUNNING":
      return agreement === "STARTED_ANYWAY" && rights.has("CONTACT")
        ? { tone: "warning", key: "startedAnyway", count: 0 }
        : { tone: "accent", key: "running", count: 0 };
    case "DROPPED":
      return { tone: "neutral", key: "dropped", count: 0 };
    case "CHECK": {
      const mine = mineOf(open, rights);
      if (mine > 0) return { tone: "warning", key: "toAnswer", count: mine };
      if (open.length === 0)
        return {
          tone: "success",
          key: rights.has("CONTACT") ? "ready" : "allAnswered",
          count: 0,
        };
      return open.length === 1
        ? { tone: "neutral", key: "with", count: 0, step: open[0]!.step }
        : { tone: "neutral", key: "asked", count: open.length };
    }
  }
}
