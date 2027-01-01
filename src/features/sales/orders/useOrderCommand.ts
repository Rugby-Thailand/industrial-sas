"use client";

import { useTranslations } from "next-intl";

import { useSalesCommand, type SalesRefusal } from "../useSalesCommand";
import type { OrderSaved } from "./orderApi";

/** The first line of what an item is. */
export const itemName = (text: string | undefined) =>
  text?.split("\n")[0]?.trim() ?? "";

/**
 * One write at a time on an order. A refusal about an item names that item,
 * and one of the stock says in words why no job can be made.
 */
export function useOrderCommand(
  scope: string,
  /** As they are saved, in their order: the server counts them. */
  lines: readonly { readonly text: string }[] = [],
  /** The item it is about when the refusal names none of them. */
  about = "",
) {
  const t = useTranslations("SalesOrders.errors");
  const feature = useTranslations("SalesOrders")("title");
  function describe({
    code: sent,
    field,
    reason,
    changedBy,
    numbers,
    packed,
  }: SalesRefusal) {
    // A change of an item meets these otherwise than a single delivery does.
    const code =
      field?.startsWith("lines.") && sent === "ON_A_TRUCK"
        ? "ON_A_TRUCK_NOW"
        : field?.startsWith("lines.") && sent === "KEPT_ARE_HERE"
          ? "KEPT_ARE_MADE"
          : sent;
    const index = /^lines\.(\d+)/u.exec(field ?? "")?.[1];
    const item =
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
    if (code === "VERSION_CONFLICT" && field === "answers")
      return changedBy
        ? t("ANSWERED_BY", { name: changedBy })
        : t("NEW_ANSWERS");
    return t.has(code as never)
      ? t(code as "STOCK_IS_LESS", {
          item,
          packed: (packed ?? 0).toLocaleString("en-US"),
          wanted: (numbers?.wanted ?? 0).toLocaleString("en-US"),
          left: (numbers?.left ?? 0).toLocaleString("en-US"),
        })
      : null;
  }
  return useSalesCommand<OrderSaved>(`order:${scope}`, { describe, feature });
}
export type OrderCommand = ReturnType<typeof useOrderCommand>;
