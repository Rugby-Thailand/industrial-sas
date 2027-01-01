"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { Decimal } from "../../../../convex/model/procurement/money";
import {
  amountOf,
  ORDER_LIMITS,
  piecesOf,
} from "../../../../convex/model/sales/orders";
import { useSalesCommand, type SalesRefusal } from "../useSalesCommand";
import type { OrderAnswer, OrderSaved } from "./orderApi";
import { piecesText } from "./orderModel";

/** The first line of what an item is. */
export const itemName = (text: string | undefined) =>
  text?.split("\n")[0]?.trim() ?? "";

/** The items as they are sent, in their order: the server counts them. */
type SentLines = readonly {
  readonly text: string;
  readonly quantity?: Decimal | null;
}[];

/**
 * A refusal about an order in a sentence. One about an item names that item,
 * and one of the stock says in words why no job can be made.
 */
export function useOrderRefusal(
  lines: SentLines = [],
  /** The item it is about when the refusal names none of them. */
  about = "",
  /** Words of the caller's own, by the code or the field of a refusal. */
  own: Readonly<Record<string, string>> = {},
) {
  const t = useTranslations("SalesOrders.errors");
  return function describe({
    code: sent,
    field,
    reason,
    changedBy,
    numbers,
    packed,
    item: gone,
  }: SalesRefusal) {
    const said = own[(sent === "FIELD_INVALID" && field) || sent];
    if (said) return said;
    const ofItem = field?.startsWith("lines.") || gone !== undefined;
    // A change of an item meets these otherwise than a single delivery does,
    // and an item that was taken out has no number or days to change.
    const code =
      (ofItem || field === "quantity") && sent === "ON_A_TRUCK"
        ? "ON_A_TRUCK_NOW"
        : ofItem && sent === "KEPT_ARE_HERE"
          ? "KEPT_ARE_MADE"
          : gone !== undefined &&
              (sent === "LESS_THAN_PACKED" || sent === "HAS_LATER_DAYS")
            ? `${sent}_GONE`
            : sent === "NOT_FOUND" && field === "send"
              ? "SEND_GONE"
              : // Not one item needs too many, but all of them together.
                sent === "TOO_MANY_PALLETS" && field === "lines" && !ofItem
                ? "CHANGE_TOO_LARGE"
                : sent;
    const index = /^lines\.(\d+)/u.exec(field ?? "")?.[1];
    const item =
      itemName(gone) ||
      itemName(index === undefined ? "" : lines[Number(index)]?.text) ||
      about ||
      t("anItem");
    if (code === "JOB_NOT_POSSIBLE") {
      const known = `job.${reason}`;
      return t("JOB_NOT_POSSIBLE", {
        item,
        why: t(t.has(known as never) ? (known as "job.OTHER") : "job.OTHER"),
      });
    }
    if (code === "BOXES_NOT_FREE") {
      // So many pallets at once is too much: the numbers are pallets.
      if (reason === "TOO_MANY_PALLETS" && numbers && numbers.left > 0)
        return t("BOXES_TOO_MANY", {
          wanted: piecesText(numbers.wanted),
          left: piecesText(numbers.left),
        });
      const known = `boxes.${reason}`;
      return t("BOXES_NOT_FREE", {
        why: t(
          t.has(known as never) ? (known as "boxes.OTHER") : "boxes.OTHER",
        ),
      });
    }
    if (code === "FIELD_INVALID") {
      // A field has its own sentence; a place of the app is a place too.
      const last = field?.split(".").at(-1);
      const known = `field.${last === "siteId" ? "place" : last}`;
      if (t.has(known as never)) return t(known as "field.quantity", { item });
    }
    const quantity =
      index === undefined ? null : lines[Number(index)]?.quantity;
    /** The fewest pieces the item can have with its days as they are. */
    const lowest =
      code === "HAS_LATER_DAYS" && quantity && numbers
        ? piecesOf(amountOf(quantity)) + numbers.left - numbers.wanted
        : null;
    if (code === "VERSION_CONFLICT" && field === "answers")
      return changedBy
        ? t("ANSWERED_BY", { name: changedBy })
        : t("NEW_ANSWERS");
    return t.has(code as never)
      ? t(code as "STOCK_IS_LESS", {
          item,
          packed: piecesText(packed ?? 0),
          wanted: piecesText(numbers?.wanted ?? 0),
          left: piecesText(numbers?.left ?? 0),
          lowest: piecesText(lowest ?? 0),
          lines: ORDER_LIMITS.lines,
        })
      : null;
  };
}

export interface OrderRevIds {
  readonly requestId: string;
  readonly orderId: Id<"salesOrders">;
  readonly expectedRevision: number;
}

/** What a write is about: an order as it was at a revision. */
interface OrderAt {
  readonly orderId: Id<"salesOrders">;
  readonly revision: number;
}

/** One write at a time on an order. */
export function useOrderCommand(
  scope: string,
  lines: SentLines = [],
  about = "",
  own?: Readonly<Record<string, string>>,
) {
  const describe = useOrderRefusal(lines, about, own);
  const feature = useTranslations("SalesOrders")("title");
  const command = useSalesCommand<OrderSaved>(`order:${scope}`, {
    describe,
    feature,
  });
  return {
    ...command,
    /** Runs a revision-checked write on an order, sharing one request ID per content. */
    write: <Args extends object>(
      order: OrderAt,
      name: string,
      args: Args,
      mutate: (full: OrderRevIds & Args) => Promise<OrderAnswer>,
      onDone?: (saved: OrderSaved) => void,
    ) =>
      command.run(
        name,
        [order.orderId, order.revision, args],
        (requestId) =>
          mutate({
            requestId,
            orderId: order.orderId,
            expectedRevision: order.revision,
            ...args,
          }),
        onDone,
      ),
  };
}
export type OrderCommand = ReturnType<typeof useOrderCommand>;

/**
 * The order as it was when somebody began, for a write that must not land on
 * what a colleague did since: the same deposit is not written down twice. Once
 * the conflict was said, the next try is about the order as it is now.
 */
export function useOrderAsSeen(
  { orderId, revision }: OrderAt,
  { failure }: Pick<OrderCommand, "failure">,
) {
  const [seen, setSeen] = useState(revision);
  if (seen !== revision && failure?.code === "VERSION_CONFLICT")
    setSeen(revision);
  return {
    seen: { orderId, revision: seen },
    /** They begin now. */
    look: () => setSeen(revision),
  };
}
