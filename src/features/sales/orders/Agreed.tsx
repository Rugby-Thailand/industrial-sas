"use client";

import { useTranslations } from "next-intl";

import { amountOf, quantityOf } from "../../../../convex/model/sales/orders";
import { quantityText, satangText } from "../numbers";
import { Lead } from "../parts";
import type { OrderLine } from "./orderApi";
import { itemName } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** The days of an item as we have them now, in words. */
export function useDayWords({ format }: Pick<OrderDesk, "format">) {
  const t = useTranslations("SalesOrders.agreed");
  return ({ deliveries, later }: OrderLine): string => {
    // Two deliveries on one day are read as one.
    const days = new Set(deliveries.map(({ on }) => on));
    if (later === undefined && days.size === 1) {
      const [on] = days;
      return on ? format.weekday(on) : t("noDay");
    }
    const dated = deliveries.filter(({ on }) => on !== undefined);
    if (dated.length === 0) return t("noDay");
    // What has no day is one number, however many parts it came in.
    const waits = deliveries
      .filter(({ on }) => on === undefined)
      .reduce(
        (sum, { quantity }) => sum + amountOf(quantity),
        later ? amountOf(later) : 0,
      );
    return [
      ...dated.map(({ quantity, on }) =>
        t("some", {
          quantity: quantityText(quantity),
          day: format.weekday(on!),
        }),
      ),
      ...(waits > 0
        ? [t("someNoDay", { quantity: quantityText(quantityOf(waits)) })]
        : []),
    ].join(", ");
  };
}

/** What both sides agree when this is confirmed as it stands. */
export function Agreed({
  desk,
}: {
  readonly desk: Pick<OrderDesk, "order" | "format">;
}) {
  const t = useTranslations("SalesOrders.agreed");
  const { lines, offer, closed } = desk.order;
  // Nothing of it was sent, so no sum of it is to be paid.
  const empty = closed?.empty === true;
  const days = useDayWords(desk);
  const missing = offer?.lines.filter(({ price }) => !price).length ?? 0;
  return (
    <section aria-label={t("title")} className="grid gap-1">
      <Lead>{t("title")}</Lead>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {lines.map((line) => {
          const money = offer?.lines.find((one) => one.line === line.no);
          return (
            <li
              key={line.no}
              className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm"
            >
              <div className="min-w-0">
                <p className="font-semibold wrap-anywhere">
                  {itemName(line.text)}
                </p>
                <p className="text-muted tabular-nums">
                  {[
                    money?.paysSatang === undefined
                      ? `${quantityText(line.quantity)} ${line.unit}`
                      : `${quantityText(line.quantity)} ${line.unit} × ${satangText(money.paysSatang)}`,
                    days(line),
                  ].join(" · ")}
                </p>
              </div>
              {money && !empty ? (
                <span className="shrink-0 font-semibold tabular-nums">
                  {money.price ? (
                    satangText(money.netSatang)
                  ) : (
                    <span className="font-normal text-warning">
                      {t("noPrice")}
                    </span>
                  )}
                </span>
              ) : null}
            </li>
          );
        })}
        {offer && !empty && missing < lines.length ? (
          <li className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
            <span>
              {t("total")}
              {offer.money.offSatang > 0 ? (
                <span className="block text-xs text-muted">
                  {t("less", { baht: satangText(offer.money.offSatang) })}
                </span>
              ) : null}
              {missing > 0 ? (
                <span className="block text-xs text-warning">
                  {t("notWhole", { count: missing })}
                </span>
              ) : null}
            </span>
            <span className="font-semibold tabular-nums">
              {satangText(offer.money.totalSatang)}
            </span>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
