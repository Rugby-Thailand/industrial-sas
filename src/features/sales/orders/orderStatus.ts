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
    | "deposit"
    | "running"
    | "startedAnyway"
    | "changing"
    | "closed"
    | "askCustomer"
    | "onlyWaits"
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

const countOf = (open: OrderRow["open"], step: OrderStep) =>
  open.find((one) => one.step === step)?.count ?? 0;

/** One word for where an order is, as this person sees it. */
export function orderTag(
  {
    status,
    open,
    agreement,
    onlyWaits,
    change,
  }: Pick<OrderRow, "status" | "open" | "agreement" | "onlyWaits" | "change">,
  rights: OrderRights,
): OrderTag {
  switch (status) {
    case "SENT":
      return { tone: "accent", key: "sent", count: 0 };
    case "DEPOSIT":
      return { tone: "accent", key: "deposit", count: 0 };
    case "RUNNING": {
      // The days somebody asks for, and boxes that are ready for long.
      const days = countOf(open, "PLAN");
      if (days > 0 && rights.has("PLAN"))
        return { tone: "warning", key: "toAnswer", count: days };
      if (countOf(open, "CONTACT") > 0 && rights.has("CONTACT"))
        return { tone: "warning", key: "askCustomer", count: 0 };
      // What the change asks of this person.
      const asked = mineOf(change?.open ?? [], rights);
      if (asked > 0) return { tone: "warning", key: "toAnswer", count: asked };
      if (change) return { tone: "accent", key: "changing", count: 0 };
      if (onlyWaits) return { tone: "neutral", key: "onlyWaits", count: 0 };
      return agreement === "STARTED_ANYWAY" && rights.has("CONTACT")
        ? { tone: "warning", key: "startedAnyway", count: 0 }
        : { tone: "accent", key: "running", count: 0 };
    }
    case "CLOSED":
      return { tone: "success", key: "closed", count: 0 };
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
